import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Stage, type AttractInfo, type SkyEntry } from './engine/Stage.ts';
import {
  MAX_CODE_POINTS,
  clampCodePoints,
  countCodePoints,
  encodeMessage,
  formatBinary,
  normalizeMessage,
  type EncodedMessage,
} from './lib/encoding.ts';
import { generateConstellation, type Constellation } from './lib/constellation.ts';
import { exportSkyJSON, loadSky, makeEntry, parseSkyJSON, saveSky } from './lib/archive.ts';
import { getMode, loadSettings, saveSettings, type Settings } from './lib/settings.ts';
import { fetchBackup, pushBackup } from './lib/backup.ts';
import { openLink, openSkyWindow, type LinkMessage } from './lib/link.ts';
import { copyText, downloadBlob, downloadCanvas, printCanvas, slugify } from './lib/output.ts';
import { formatDate, pad3, renderArtworkPNG, renderPoster } from './engine/poster.ts';
import { BinaryPanel } from './components/BinaryPanel.tsx';
import { OperatorPanel } from './components/OperatorPanel.tsx';
import { AttractCaption } from './components/AttractCaption.tsx';

type View = 'intro' | 'forming' | 'result';

interface Current {
  msg: EncodedMessage;
  model: Constellation;
  entry: SkyEntry;
}

function useReducedMotion() {
  const q = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduced;
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000 * 15);
    return () => clearInterval(id);
  }, []);
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export default function App() {
  const mode = useMemo(getMode, []);
  const kiosk = mode === 'installation';
  const reduced = useReducedMotion();
  const clock = useClock();

  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [sky, setSkyState] = useState<SkyEntry[]>(loadSky);
  const [view, setView] = useState<View>('intro');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<Current | null>(null);
  const [binaryOpen, setBinaryOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [operator, setOperator] = useState(false);
  const [attract, setAttract] = useState<AttractInfo | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [printing, setPrinting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastActivity = useRef(performance.now());
  const lastPointer = useRef(performance.now());
  const runToken = useRef(0);
  const limitAnnounced = useRef(false);
  const formStarted = useRef(0);
  const lastSkySeen = useRef(0);
  const [skyLive, setSkyLive] = useState(false);
  const linkRef = useRef<ReturnType<typeof openLink> | null>(null);

  // ── live link to the projection window
  useEffect(() => {
    const link = openLink((m: LinkMessage) => {
      if (m.type === 'sky-hello') {
        lastSkySeen.current = performance.now();
        setSkyLive(true);
      }
    });
    linkRef.current = link;
    link.post({ type: 'ping' });
    return () => {
      link.close();
      linkRef.current = null;
    };
  }, []);

  const say = useCallback((text: string) => {
    setAnnouncement('');
    window.setTimeout(() => setAnnouncement(text), 40);
  }, []);

  const setSky = useCallback((entries: SkyEntry[], pendingId?: string | null) => {
    setSkyState(entries);
    if (!saveSky(entries)) console.warn('[binary-constellations] could not persist sky');
    pushBackup(entries);
    stageRef.current?.setSky(entries, pendingId);
  }, []);

  const updateSettings = useCallback((s: Settings) => {
    setSettingsState(s);
    saveSettings(s);
  }, []);

  // ── the canvas engine
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new Stage(canvas, { reducedMotion: reduced, callbacks: { onAttract: setAttract } });
    stageRef.current = stage;
    stage.setSky(loadSky(), null);
    return () => {
      stage.destroy();
      stageRef.current = null;
    };
    // the stage lives for the whole session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => stageRef.current?.setReducedMotion(reduced), [reduced]);

  // ── restore / merge the on-disk backup written by the kiosk launcher
  useEffect(() => {
    if (!kiosk) return;
    let cancelled = false;
    fetchBackup().then((backup) => {
      if (cancelled) return;
      const local = loadSky();
      if (!backup) {
        if (local.length) pushBackup(local);
        return;
      }
      const known = new Set(local.map((e) => e.id));
      const missing = backup.filter((e) => !known.has(e.id));
      if (missing.length) {
        const merged = [...local, ...missing].sort((a, b) => a.createdAt - b.createdAt);
        setSkyState(merged);
        saveSky(merged);
        stageRef.current?.setSky(merged, null);
      }
      pushBackup(missing.length ? loadSky() : local);
    });
    return () => {
      cancelled = true;
    };
  }, [kiosk]);

  // ── auto-growing textarea
  useLayoutEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, parseFloat(getComputedStyle(ta).lineHeight) * 3.2 + 24)}px`;
  }, [draft]);

  const focusInput = useCallback(() => {
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    focusInput();
  }, [focusInput]);

  // ── actions
  const submit = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || view !== 'intro') return;
    const r = encodeMessage(draft);
    if (!r.ok) {
      const text = r.reason === 'empty' ? 'Write a word, a memory or a thought first.' : `Please keep it to ${MAX_CODE_POINTS} characters.`;
      setError(text);
      say(text);
      inputRef.current?.focus();
      return;
    }
    const msg = r.message;
    const model = generateConstellation(msg);
    const entry = makeEntry(sky, msg.text);
    const next = [...sky, entry];
    setSky(next, entry.id);

    linkRef.current?.post({ type: 'submit', entry });
    const rect = inputRef.current?.getBoundingClientRect();
    const token = ++runToken.current;
    formStarted.current = performance.now();
    setCurrent({ msg, model, entry });
    setBinaryOpen(false);
    setCopied(false);
    setError(null);
    setView('forming');
    stage.setAttract(false);
    inputRef.current?.blur();
    lastActivity.current = performance.now();
    stage
      .showMessage(model, rect ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height } : null)
      .then(() => {
        if (runToken.current !== token) return;
        setView((v) => (v === 'forming' ? 'result' : v));
        const bright = model.stars.filter((s) => s.bit).length;
        say(
          `Constellation number ${entry.no} formed from ${msg.byteCount} bytes and ${msg.bitCount} bits: ${bright} bright stars.`,
        );
      });
  }, [draft, sky, view, say, setSky]);

  const newMessage = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !current) return;
    runToken.current++;
    const entry = current.entry;
    setView('intro');
    setBinaryOpen(false);
    setCopied(false);
    setCurrent(null);
    setDraft('');
    setError(null);
    setCountdown(null);
    limitAnnounced.current = false;
    lastActivity.current = performance.now();
    stage.release(entry);
    linkRef.current?.post({ type: 'release', id: entry.id });
    say('Your constellation has joined the sky. Ready for a new message.');
    focusInput();
  }, [current, say, focusInput]);

  const copyBinary = useCallback(async () => {
    if (!current) return;
    const ok = await copyText(formatBinary(current.msg));
    if (ok) {
      setCopied(true);
      say('Binary sequence copied to the clipboard.');
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      say('Copying is not available here.');
    }
  }, [current, say]);

  const posterFor = useCallback(
    (c: Current) =>
      renderPoster(
        c.model,
        {
          text: c.msg.text,
          no: c.entry.no,
          createdAt: c.entry.createdAt,
          byteCount: c.msg.byteCount,
          bitCount: c.msg.bitCount,
          binary: c.msg.binary,
          editionLabel: settings.editionLabel,
          footer: settings.posterFooter,
        },
        settings.posterSize,
        settings.posterTheme,
      ),
    [settings],
  );

  const print = useCallback(async () => {
    if (!current || printing) return;
    setPrinting(true);
    say('Preparing your poster.');
    try {
      await document.fonts?.ready;
      const canvas = posterFor(current);
      await printCanvas(canvas, settings.posterSize);
      say('Your poster is printing.');
    } catch (e) {
      console.error(e);
      say('The poster could not be printed.');
    } finally {
      setPrinting(false);
      lastActivity.current = performance.now();
    }
  }, [current, printing, posterFor, settings.posterSize, say]);

  const savePNG = useCallback(async () => {
    if (!current) return;
    await document.fonts?.ready;
    await downloadCanvas(renderArtworkPNG(current.model), `binary-constellation-${slugify(current.msg.text)}.png`);
    say('Constellation saved as PNG.');
  }, [current, say]);

  // ── keyboard: the installation is played with a physical keyboard
  const keyState = useRef({ view, operator, binaryOpen, submit, newMessage, copyBinary, print, savePNG });
  keyState.current = { view, operator, binaryOpen, submit, newMessage, copyBinary, print, savePNG };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyState.current;
      if (e.ctrlKey && e.shiftKey && (e.key === 'O' || e.key === 'o')) {
        e.preventDefault();
        setOperator((o) => !o);
        return;
      }
      if (s.operator) {
        if (e.key === 'Escape') setOperator(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const inField = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT';

      if (s.view === 'forming') {
        // ignore the very keystroke that submitted the message
        if (e.repeat || performance.now() - formStarted.current < 400) return;
        if (e.key.length === 1 || e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          stageRef.current?.skipFormation();
        }
        return;
      }
      if (s.view === 'result' && !inField) {
        const k = e.key.toLowerCase();
        if (k === 'b') {
          e.preventDefault();
          setBinaryOpen((o) => !o);
        } else if (k === 'p') {
          e.preventDefault();
          s.print();
        } else if (k === 'c' && s.binaryOpen) {
          e.preventDefault();
          s.copyBinary();
        } else if (k === 's' && mode === 'web') {
          e.preventDefault();
          s.savePNG();
        } else if (k === 'n' || e.key === 'Escape') {
          e.preventDefault();
          if (e.key === 'Escape' && s.binaryOpen) setBinaryOpen(false);
          else s.newMessage();
        } else if (e.key === 'Enter' && (target === document.body || !target || target.id === 'root')) {
          e.preventDefault();
          s.newMessage();
        }
        return;
      }
      if (s.view === 'intro' && !inField && e.key.length === 1) {
        // any typing on the start screen goes straight into the message field
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  // ── activity, idle return, attract loop, cursor
  useEffect(() => {
    const onActivity = (e: Event) => {
      lastActivity.current = performance.now();
      if (e.type === 'pointermove' || e.type === 'pointerdown') {
        lastPointer.current = performance.now();
        document.body.classList.remove('cursor-hidden');
      }
      stageRef.current?.setAttract(false);
    };
    const evs = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'] as const;
    evs.forEach((t) => window.addEventListener(t, onActivity, { passive: true }));
    return () => evs.forEach((t) => window.removeEventListener(t, onActivity));
  }, []);

  const tickState = useRef({ view, draft, operator, settings, newMessage, printing });
  tickState.current = { view, draft, operator, settings, newMessage, printing };

  useEffect(() => {
    const id = window.setInterval(() => {
      const s = tickState.current;
      const now = performance.now();
      const idle = (now - lastActivity.current) / 1000;
      if (kiosk && s.settings.hideCursor && now - lastPointer.current > 3500) {
        document.body.classList.add('cursor-hidden');
      }
      setSkyLive(now - lastSkySeen.current < 5000);
      if (s.operator || s.printing) {
        setCountdown(null);
        return;
      }
      if (s.view === 'result') {
        const remaining = s.settings.idleResultSec - idle;
        if (remaining <= 0) s.newMessage();
        else setCountdown(remaining <= 10 ? Math.ceil(remaining) : null);
      } else {
        setCountdown(null);
      }
      if (s.view === 'intro') {
        const empty = s.draft.trim() === '';
        stageRef.current?.setAttract(empty && idle >= s.settings.attractAfterSec);
        // someone walked away mid-sentence
        if (!empty && idle > Math.max(120, s.settings.idleResultSec * 2)) setDraft('');
      }
    }, 500);
    return () => clearInterval(id);
  }, [kiosk]);

  // ── kiosk hardening
  useEffect(() => {
    if (!kiosk) return;
    const noMenu = (e: Event) => e.preventDefault();
    window.addEventListener('contextmenu', noMenu);
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    const requestLock = () => {
      if (document.visibilityState === 'visible' && nav.wakeLock) {
        nav.wakeLock.request('screen').then((l) => (lock = l)).catch(() => undefined);
      }
    };
    requestLock();
    document.addEventListener('visibilitychange', requestLock);
    // recover from unexpected errors by reloading (at most once per minute)
    const onError = () => {
      try {
        const last = Number(sessionStorage.getItem('bc.reloadAt') || 0);
        if (Date.now() - last > 60000) {
          sessionStorage.setItem('bc.reloadAt', String(Date.now()));
          window.setTimeout(() => location.reload(), 6000);
        }
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onError);
    return () => {
      window.removeEventListener('contextmenu', noMenu);
      document.removeEventListener('visibilitychange', requestLock);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onError);
      lock?.release().catch(() => undefined);
    };
  }, [kiosk]);

  // ── input handling
  const onDraft = (raw: string) => {
    let v = raw;
    if (countCodePoints(normalizeMessage(v)) > MAX_CODE_POINTS) {
      v = clampCodePoints(normalizeMessage(v), MAX_CODE_POINTS);
      if (!limitAnnounced.current) {
        say(`Character limit of ${MAX_CODE_POINTS} reached.`);
        limitAnnounced.current = true;
      }
    } else if (countCodePoints(normalizeMessage(v)) < MAX_CODE_POINTS) {
      limitAnnounced.current = false;
    }
    setDraft(v);
    if (error) setError(null);
  };

  const used = countCodePoints(normalizeMessage(draft));
  const atLimit = used >= MAX_CODE_POINTS;
  const canSubmit = draft.trim().length > 0;
  const nearLimit = used >= MAX_CODE_POINTS - 15;

  // ── operator actions
  const removeEntry = (id: string) => {
    setSky(sky.filter((e) => e.id !== id), current?.entry.id ?? null);
    linkRef.current?.post({ type: 'sync' });
  };
  const clearSky = () => {
    setSky([], null);
    linkRef.current?.post({ type: 'sync' });
  };
  const exportSky = () => downloadBlob(exportSkyJSON(sky), `binary-constellations-sky-${new Date().toISOString().slice(0, 10)}.json`);
  const importSky = async (file: File) => {
    try {
      const entries = parseSkyJSON(await file.text());
      const known = new Set(sky.map((e) => e.id));
      const merged = [...sky, ...entries.filter((e) => !known.has(e.id))].sort((a, b) => a.createdAt - b.createdAt);
      setSky(merged, current?.entry.id ?? null);
      linkRef.current?.post({ type: 'sync' });
      say(`Imported ${merged.length - sky.length} messages.`);
    } catch {
      say('That file could not be read.');
    }
  };

  const openSky = useCallback(async () => {
    const r = await openSkyWindow();
    if (r === 'blocked') say('The browser blocked the sky window. Allow pop-ups for this page and try again.');
  }, [say]);

  // optionally open the projection automatically (kiosk launcher allows pop-ups)
  useEffect(() => {
    if (!kiosk || !settings.autoOpenSky) return;
    const t = window.setTimeout(() => {
      if (performance.now() - lastSkySeen.current > 5000 || lastSkySeen.current === 0) openSkyWindow();
    }, 2500);
    return () => clearTimeout(t);
    // only on start
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bodyClass = `app is-${view}${binaryOpen ? ' has-binary' : ''}${operator ? ' has-operator' : ''}`;
  const skyCount = sky.length;

  return (
    <div className={bodyClass}>
      <canvas ref={canvasRef} className="stage" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />

      <header className="masthead">
        <div className="wordmark">
          <span className="wordmark__name">Binary Constellations</span>
          <span className="wordmark__sub">{settings.editionLabel}</span>
        </div>
        <div className="masthead__meta" aria-live="off">
          {current && view !== 'intro' ? (
            <>
              <span className="masthead__no">Constellation No. {pad3(current.entry.no)}</span>
              <span className="legend" aria-label="Legend: bright star is a 1 bit, faint point is a 0 bit, lines join adjacent 1 bits">
                <span><i className="legend__one" aria-hidden="true" /> 1</span>
                <span><i className="legend__zero" aria-hidden="true" /> 0</span>
                <span><i className="legend__line" aria-hidden="true" /> adjacent 1s</span>
              </span>
            </>
          ) : (
            <>
              <span>
                {pad3(skyCount)} <span className="hide-sm">{skyCount === 1 ? 'message' : 'messages'} </span>in this sky
              </span>
              <span className="masthead__clock">{clock}</span>
              <button
                type="button"
                className={`skylink ${skyLive ? 'is-live' : ''}`}
                onClick={openSky}
                tabIndex={skyLive ? -1 : 0}
                aria-label={skyLive ? 'Sky view is open' : 'Open the sky view in a new window'}
              >
                <i className="skylink__dot" aria-hidden="true" />
                {skyLive ? 'Sky view live' : 'Open sky view ↗'}
              </button>
            </>
          )}
        </div>
      </header>

      {/* ── start screen */}
      <main className="intro" aria-hidden={view !== 'intro'} inert={view !== 'intro'}>
        <h1 className="intro__title">
          Every message <br />
          has a <em>sky.</em>
        </h1>
        <p className="intro__lede">Turn a thought into a constellation.</p>

        <form
          className={`field ${error ? 'has-error' : ''}`}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor="message" className="mono-label field__label">
            <span aria-hidden="true">01 —</span> Your message
          </label>
          <textarea
            id="message"
            ref={inputRef}
            className="field__input"
            rows={1}
            value={draft}
            placeholder="a word, a memory, a thought…"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby="message-help message-count"
            aria-invalid={!!error}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <span className="field__line" aria-hidden="true" />
          <div className="field__row">
            <span id="message-count" className={`counter ${nearLimit ? 'is-near' : ''} ${atLimit ? 'is-full' : ''}`}>
              {String(used).padStart(3, '0')} / {MAX_CODE_POINTS}
              <span className="sr-only"> characters used</span>
            </span>
            <span id="message-help" className={`field__hint ${error ? '' : 'is-keys'}`}>
              {error ?? (
                <>
                  <kbd>↵</kbd> map <span aria-hidden="true">·</span> <kbd>⇧ ↵</kbd> new line
                </>
              )}
            </span>
            <button type="submit" className="cta" disabled={!canSubmit} aria-disabled={!canSubmit}>
              <span>Map your message</span>
              <svg className="cta__arrow" viewBox="0 0 60 10" aria-hidden="true">
                <path d="M0 5 H58 M53 1 L58 5 L53 9" fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              </svg>
            </button>
          </div>
        </form>
      </main>

      <p className="privacy" aria-hidden={view !== 'intro'}>
        {kiosk
          ? 'Your message stays on this machine and joins the shared sky.'
          : 'Your message never leaves this browser.'}
        <br />
        <span>UTF-8 → bits → light</span>
      </p>

      {/* ── attract-loop caption: a past message surfaces */}
      {attract && settings.showCaptions && view === 'intro' && (
        <AttractCaption info={attract} />
      )}

      {/* ── result */}
      {current && (
        <section className="result" aria-hidden={view === 'intro'} inert={view !== 'result'} aria-label="Your constellation">
          <figure className="caption">
            <p className="caption__meta mono-label">
              {current.msg.byteCount} bytes <span aria-hidden="true">·</span> {current.msg.bitCount} bits{' '}
              <span aria-hidden="true">·</span> {formatDate(current.entry.createdAt)}
            </p>
            <blockquote className="caption__text">
              “{current.msg.text}”
            </blockquote>
          </figure>

          <nav className="controls" aria-label="Constellation controls">
            <button
              type="button"
              className="textbtn"
              aria-expanded={binaryOpen}
              aria-controls="binary-panel"
              onClick={() => setBinaryOpen((o) => !o)}
            >
              {binaryOpen ? 'Hide binary' : 'View binary'} <kbd>B</kbd>
            </button>
            {kiosk ? (
              <button type="button" className="textbtn" onClick={print} disabled={printing}>
                {printing ? 'Printing…' : 'Print poster'} <kbd>P</kbd>
              </button>
            ) : (
              <button type="button" className="textbtn" onClick={savePNG}>
                Save constellation <kbd>S</kbd>
              </button>
            )}
            <button type="button" className="textbtn textbtn--primary" onClick={newMessage}>
              New message <kbd>N</kbd>
            </button>
          </nav>

          {countdown !== null && (
            <p className="countdown mono-label" aria-hidden="true">
              Returning to the sky in {countdown}
            </p>
          )}

          <BinaryPanel
            open={binaryOpen}
            message={current.msg}
            copied={copied}
            onCopy={copyBinary}
            onClose={() => setBinaryOpen(false)}
          />
        </section>
      )}

      {operator && (
        <OperatorPanel
          settings={settings}
          onSettings={updateSettings}
          sky={sky}
          onDelete={removeEntry}
          onClear={clearSky}
          onExport={exportSky}
          onImport={importSky}
          onSavePNG={current && view === 'result' ? savePNG : null}
          onTestPrint={current && view === 'result' ? print : null}
          onOpenSky={openSky}
          skyLive={skyLive}
          onClose={() => setOperator(false)}
        />
      )}

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </div>
  );
}
