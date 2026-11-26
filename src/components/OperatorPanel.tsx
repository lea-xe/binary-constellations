import { useEffect, useRef, useState } from 'react';
import type { SkyEntry } from '../engine/Stage.ts';
import type { Settings } from '../lib/settings.ts';
import { formatDate, pad3 } from '../engine/poster.ts';

interface Props {
  settings: Settings;
  onSettings: (s: Settings) => void;
  sky: SkyEntry[];
  onDelete: (id: string) => void;
  onClear: () => void;
  onExport: () => void;
  onImport: (file: File) => void;
  onSavePNG: (() => void) | null;
  onTestPrint: (() => void) | null;
  onOpenSky: () => void;
  skyLive: boolean;
  onClose: () => void;
}

/** Hidden operator controls (Ctrl + Shift + O). Not visible to visitors. */
export function OperatorPanel(p: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [armed, setArmed] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => p.onSettings({ ...p.settings, [k]: v });
  const list = p.sky
    .filter((e) => !query || e.text.toLowerCase().includes(query.toLowerCase()))
    .slice()
    .reverse()
    .slice(0, 200);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else document.documentElement.requestFullscreen().catch(() => undefined);
  };

  return (
    <div className="operator" role="dialog" aria-modal="true" aria-labelledby="operator-title">
      <header className="operator__head">
        <h2 id="operator-title">Operator</h2>
        <button ref={closeRef} type="button" className="textbtn" onClick={p.onClose}>
          Close <kbd>Esc</kbd>
        </button>
      </header>

      <section>
        <h3>Collective sky · {p.sky.length} messages</h3>
        <div className="operator__row">
          <button type="button" className="textbtn" onClick={p.onExport}>Export JSON</button>
          <button type="button" className="textbtn" onClick={() => fileRef.current?.click()}>Import JSON</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) p.onImport(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className={`textbtn ${armed ? 'is-danger' : ''}`}
            onClick={() => {
              if (armed) {
                p.onClear();
                setArmed(false);
              } else setArmed(true);
            }}
          >
            {armed ? 'Click again to erase all' : 'Clear sky'}
          </button>
        </div>
        <label className="operator__field">
          <span>Search</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="filter messages" />
        </label>
        <ul className="operator__list">
          {list.map((e) => (
            <li key={e.id}>
              <span className="operator__no">{pad3(e.no)}</span>
              <span className="operator__text" title={e.text}>{e.text}</span>
              <span className="operator__date">{formatDate(e.createdAt)}</span>
              <button type="button" className="textbtn" aria-label={`Remove message ${e.no}`} onClick={() => p.onDelete(e.id)}>
                Remove
              </button>
            </li>
          ))}
          {!list.length && <li className="operator__empty">No messages yet.</li>}
        </ul>
      </section>

      <section>
        <h3>Timing</h3>
        <label className="operator__field">
          <span>Return finished constellation after (s)</span>
          <input type="number" min={15} max={900} value={p.settings.idleResultSec} onChange={(e) => set('idleResultSec', clampNum(e.target.value, 15, 900))} />
        </label>
        <label className="operator__field">
          <span>Start attract loop after (s)</span>
          <input type="number" min={5} max={900} value={p.settings.attractAfterSec} onChange={(e) => set('attractAfterSec', clampNum(e.target.value, 5, 900))} />
        </label>
        <label className="operator__check">
          <input type="checkbox" checked={p.settings.showCaptions} onChange={(e) => set('showCaptions', e.target.checked)} />
          <span>Show past messages as captions in the attract loop</span>
        </label>
        <label className="operator__check">
          <input type="checkbox" checked={p.settings.hideCursor} onChange={(e) => set('hideCursor', e.target.checked)} />
          <span>Hide the mouse cursor when idle</span>
        </label>
      </section>

      <section>
        <h3>Poster</h3>
        <div className="operator__row">
          <label className="operator__field operator__field--inline">
            <span>Size</span>
            <select value={p.settings.posterSize} onChange={(e) => set('posterSize', e.target.value as Settings['posterSize'])}>
              <option value="A4">A4</option>
              <option value="A3">A3</option>
            </select>
          </label>
          <label className="operator__field operator__field--inline">
            <span>Theme</span>
            <select value={p.settings.posterTheme} onChange={(e) => set('posterTheme', e.target.value as Settings['posterTheme'])}>
              <option value="night">Night (dark)</option>
              <option value="paper">Paper (ink-saving)</option>
            </select>
          </label>
        </div>
        <label className="operator__field">
          <span>Edition label</span>
          <input type="text" value={p.settings.editionLabel} maxLength={48} onChange={(e) => set('editionLabel', e.target.value)} />
        </label>
        <label className="operator__field">
          <span>Poster footer</span>
          <input type="text" value={p.settings.posterFooter} maxLength={80} onChange={(e) => set('posterFooter', e.target.value)} />
        </label>
      </section>

      <section>
        <h3>Sky view (projection) · {p.skyLive ? 'live' : 'not open'}</h3>
        <div className="operator__row">
          <button type="button" className="textbtn" onClick={p.onOpenSky}>
            Open sky view window
          </button>
        </div>
        <label className="operator__check">
          <input type="checkbox" checked={p.settings.autoOpenSky} onChange={(e) => set('autoOpenSky', e.target.checked)} />
          <span>Open the sky view automatically when the installation starts</span>
        </label>
      </section>

      <section>
        <h3>Display</h3>
        <div className="operator__row">
          <button type="button" className="textbtn" onClick={toggleFullscreen}>Toggle fullscreen</button>
          {p.onSavePNG && <button type="button" className="textbtn" onClick={p.onSavePNG}>Save current as PNG</button>}
          {p.onTestPrint && <button type="button" className="textbtn" onClick={p.onTestPrint}>Print current poster</button>}
        </div>
      </section>
    </div>
  );
}

function clampNum(v: string, lo: number, hi: number) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}
