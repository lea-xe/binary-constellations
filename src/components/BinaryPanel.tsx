import { useEffect, useRef } from 'react';
import type { EncodedMessage } from '../lib/encoding.ts';
import { visibleChar } from '../lib/encoding.ts';

interface Props {
  open: boolean;
  message: EncodedMessage;
  copied: boolean;
  onCopy: () => void;
  onClose: () => void;
}

/** The real UTF-8 sequence, grouped per character so every byte can be traced back. */
export function BinaryPanel({ open, message, copied, onCopy, onClose }: Props) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, [open]);

  return (
    <section
      ref={ref}
      id="binary-panel"
      className={`binary ${open ? 'is-open' : ''}`}
      aria-label="UTF-8 binary representation"
      aria-hidden={!open}
      inert={!open}
    >
      <div className="binary__head">
        <p className="mono-label">
          UTF-8 <span aria-hidden="true">·</span> {message.byteCount} bytes <span aria-hidden="true">·</span>{' '}
          {message.bitCount} bits
        </p>
        <div className="binary__actions">
          <button type="button" className="textbtn" onClick={onCopy}>
            {copied ? 'Copied' : 'Copy sequence'} <kbd>C</kbd>
          </button>
          <button type="button" className="textbtn" onClick={onClose}>
            Close <kbd>B</kbd>
          </button>
        </div>
      </div>
      <ol className="binary__grid">
        {message.chars.map((c, i) => (
          <li key={i} className={c.char === ' ' || c.char === '\n' ? 'is-space' : ''}>
            <span className="binary__char" aria-label={c.char === ' ' ? 'space' : c.char === '\n' ? 'line break' : undefined}>
              {visibleChar(c.char)}
            </span>
            <span className="binary__bytes">
              {message.binary.slice(c.byteStart, c.byteStart + c.byteLength).map((b, k) => (
                <span key={k}>{b}</span>
              ))}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
