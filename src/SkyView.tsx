/**
 * The projection: the whole collective sky, for a beamer or the ceiling.
 *
 * • Every new message is shown once, large, forming from its binary in the
 *   middle of the sky – then it folds into its own place among the others.
 * • In between, past constellations light up one by one with their message.
 * • No interface. Keys for the operator: F fullscreen · R rotate 180° ·
 *   M mirror · C captions · I info line.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Stage, type AttractInfo, type SkyEntry } from './engine/Stage.ts';
import { encodeMessage, type EncodedMessage } from './lib/encoding.ts';
import { generateConstellation } from './lib/constellation.ts';
import { loadSky } from './lib/archive.ts';
import { openLink, type LinkMessage } from './lib/link.ts';
import { formatDate, pad3 } from './engine/poster.ts';
import { AttractCaption } from './components/AttractCaption.tsx';

interface ViewPrefs {
  rotate: boolean;
  mirror: boolean;
  captions: boolean;
  info: boolean;
}

const PREFS_KEY = 'binary-constellations.skyview.v1';
const DEFAULT_PREFS: ViewPrefs = { rotate: false, mirror: false, captions: true, info: true };

/** How long a new constellation stays centre stage (seconds). */
const MIN_HOLD = 9;
const MAX_HOLD = 28;

function loadPrefs(): ViewPrefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

interface Showing {
  entry: SkyEntry;
  msg: EncodedMessage;
  phase: 'forming' | 'shown' | 'leaving';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function SkyView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const [sky, setSky] = useState<SkyEntry[]>(loadSky);
  const [prefs, setPrefs] = useState<ViewPrefs>(loadPrefs);
  const [attract, setAttract] = useState<AttractInfo | null>(null);
  const [showing, setShowing] = useState<Showing | null>(null);
  const [hint, setHint] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  const skyRef = useRef(sky);
  const seen = useRef(new Set(sky.map((e) => e.id)));
  const queue = useRef<SkyEntry[]>([]);
  const released = useRef(new Set<string>());
  const pumping = useRef(false);
  const showingId = useRef<string | null>(null);
  const waiting = useRef(new Set<string>());

  /** Entries the projection may draw: new ones stay hidden until their own entrance. */
  const visible = () => skyRef.current.filter((e) => seen.current.has(e.id) && !waiting.current.has(e.id));

  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── stage
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new Stage(canvas, { reducedMotion: reduced, display: 'sky', attractHold: 10, callbacks: { onAttract: setAttract } });
    stageRef.current = stage;
    stage.setSky(visible(), null);
    stage.setAttract(true);
    return () => {
      stage.destroy();
      stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  }, [prefs]);

  // ── the showcase: one new constellation at a time
  const showcase = useCallback(async (entry: SkyEntry) => {
    const stage = stageRef.current;
    const r = encodeMessage(entry.text);
    if (!stage || !r.ok) return;
    const model = generateConstellation(r.message);
    showingId.current = entry.id;
    waiting.current.delete(entry.id);
    stage.setAttract(false);
    stage.setSky(visible(), entry.id);
    setShowing({ entry, msg: r.message, phase: 'forming' });
    await stage.showMessage(model, null);
    setShowing((s) => (s && s.entry.id === entry.id ? { ...s, phase: 'shown' } : s));

    // hold centre stage until the visitor moves on (within bounds),
    // or sooner when the next message is already waiting
    const t0 = performance.now();
    for (;;) {
      await sleep(250);
      const el = (performance.now() - t0) / 1000;
      if (el >= MAX_HOLD) break;
      if (el >= MIN_HOLD && released.current.has(entry.id)) break;
      if (el >= 4 && queue.current.length) break;
      if (!skyRef.current.some((e) => e.id === entry.id)) break; // removed by the operator
    }
    setShowing((s) => (s && s.entry.id === entry.id ? { ...s, phase: 'leaving' } : s));
    const stillThere = skyRef.current.find((e) => e.id === entry.id) ?? null;
    await stage.release(stillThere);
    showingId.current = null;
    setShowing((s) => (s && s.entry.id === entry.id ? null : s));
  }, []);

  const pump = useCallback(async () => {
    if (pumping.current) return;
    pumping.current = true;
    while (queue.current.length) {
      const next = queue.current.shift()!;
      await showcase(next);
      await sleep(600);
    }
    pumping.current = false;
    stageRef.current?.setAttract(true);
  }, [showcase]);

  const enqueue = useCallback(
    (entry: SkyEntry) => {
      if (seen.current.has(entry.id)) return;
      seen.current.add(entry.id);
      waiting.current.add(entry.id);
      queue.current.push(entry);
      pump();
    },
    [pump],
  );

  const reloadSky = useCallback(() => {
    const entries = loadSky();
    skyRef.current = entries;
    setSky(entries);
    stageRef.current?.setSky(visible(), showingId.current);
    return entries;
  }, []);

  // ── live link to the input terminal
  useEffect(() => {
    const link = openLink((m: LinkMessage) => {
      if (m.type === 'submit') {
        enqueue(m.entry);
        reloadSky();
        if (!skyRef.current.some((e) => e.id === m.entry.id)) skyRef.current = [...skyRef.current, m.entry];
      } else if (m.type === 'release') {
        released.current.add(m.id);
      } else if (m.type === 'sync') {
        reloadSky();
      } else if (m.type === 'ping') {
        link.post({ type: 'sky-hello' });
      }
    });
    link.post({ type: 'sky-hello' });
    const beat = setInterval(() => link.post({ type: 'sky-hello' }), 2000);
    // storage events: a safety net if a message was missed
    const onStorage = (e: StorageEvent) => {
      if (e.key && !e.key.startsWith('binary-constellations.sky')) return;
      for (const en of loadSky()) if (!seen.current.has(en.id)) enqueue(en);
      reloadSky();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(beat);
      window.removeEventListener('storage', onStorage);
      link.close();
    };
  }, [enqueue, reloadSky]);

  // ── operator keys
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else
      document.documentElement
        .requestFullscreen()
        .then(() => {
          // hand the keyboard back to the visitor terminal
          try {
            window.opener?.focus();
          } catch {
            /* ignore */
          }
        })
        .catch(() => undefined);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'f') toggleFullscreen();
      else if (k === 'r') setPrefs((p) => ({ ...p, rotate: !p.rotate }));
      else if (k === 'm') setPrefs((p) => ({ ...p, mirror: !p.mirror }));
      else if (k === 'c') setPrefs((p) => ({ ...p, captions: !p.captions }));
      else if (k === 'i') setPrefs((p) => ({ ...p, info: !p.info }));
      else return;
      setHint(true);
    };
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [toggleFullscreen]);

  // operator hint: visible at start and whenever the mouse moves
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(false), 7000);
    return () => clearTimeout(t);
  }, [hint]);

  useEffect(() => {
    const onMove = () => setHint(true);
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  const transform = [prefs.rotate ? 'rotate(180deg)' : '', prefs.mirror ? 'scaleX(-1)' : ''].join(' ').trim();

  return (
    <div
      className={`skyview ${hint ? 'show-hint' : ''}`}
      style={transform ? { transform } : undefined}
      onDoubleClick={toggleFullscreen}
    >
      <canvas ref={canvasRef} className="stage" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />

      {attract && prefs.captions && !showing && <AttractCaption info={attract} large />}

      {showing && (
        <div className={`showcase is-${showing.phase}`} aria-live="polite">
          <p className="showcase__meta mono-label">
            New constellation <span aria-hidden="true">·</span> No. {pad3(showing.entry.no)}{' '}
            <span aria-hidden="true">·</span> {formatDate(showing.entry.createdAt)}
          </p>
          <p className="showcase__text">“{showing.msg.text}”</p>
          <p className="showcase__bits mono-label">
            {showing.msg.byteCount} bytes <span aria-hidden="true">·</span> {showing.msg.bitCount} bits{' '}
            <span aria-hidden="true">·</span> {showing.msg.binary.join('').split('').filter((b) => b === '1').length} stars
          </p>
        </div>
      )}

      {prefs.info && (
        <p className="skyview__info mono-label">
          Binary Constellations <span aria-hidden="true">·</span> {pad3(sky.length)}{' '}
          {sky.length === 1 ? 'message' : 'messages'} in this sky
        </p>
      )}

      <div className="skyview__hint mono-label" aria-hidden={!hint}>
        {!fullscreen && <span className="skyview__fs">Double-click or press F for fullscreen</span>}
        <span>
          <kbd>F</kbd> fullscreen <kbd>R</kbd> rotate 180° <kbd>M</kbd> mirror <kbd>C</kbd> captions <kbd>I</kbd> info
        </span>
      </div>
    </div>
  );
}
