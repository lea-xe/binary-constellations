import type { CSSProperties } from 'react';
import type { AttractInfo } from '../engine/Stage.ts';
import { formatDate, pad3 } from '../engine/poster.ts';

/** A past message surfacing next to its constellation. */
export function AttractCaption({ info, large = false }: { info: AttractInfo; large?: boolean }) {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const h = typeof window !== 'undefined' ? window.innerHeight : 800;
  const boxW = large ? Math.min(460, w * 0.32) : 300;
  const right = info.x < w * 0.62;
  const style: CSSProperties = {
    top: Math.min(Math.max(info.y - 20, 70), h - (large ? 220 : 140)),
    ...(right
      ? { left: Math.min(info.x + info.r * 1.5, w - boxW - 16) }
      : { right: Math.max(w - info.x + info.r * 1.5, 16) }),
    textAlign: right ? 'left' : 'right',
  };
  const max = large ? 140 : 90;
  const text = info.entry.text.length > max ? info.entry.text.slice(0, max - 2).trimEnd() + '…' : info.entry.text;
  return (
    <div key={info.entry.id} className={`attract ${large ? 'attract--large' : ''}`} style={style} aria-hidden="true">
      <span className="attract__no mono-label">
        No. {pad3(info.entry.no)} · {formatDate(info.entry.createdAt)}
      </span>
      <span className="attract__text">“{text}”</span>
    </div>
  );
}
