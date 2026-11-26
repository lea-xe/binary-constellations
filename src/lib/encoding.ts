/**
 * Text → UTF-8 → bits.
 * Everything here is real encoding: no simulated digits.
 */

export const MAX_CODE_POINTS = 120;

export interface CharInfo {
  /** The character (one Unicode code point). */
  char: string;
  /** Index of the first UTF-8 byte belonging to this character. */
  byteStart: number;
  /** Number of UTF-8 bytes (1–4). */
  byteLength: number;
}

export interface EncodedMessage {
  /** NFC-normalised, trimmed message. */
  text: string;
  bytes: Uint8Array;
  /** One 8-character "0"/"1" string per byte (leading zeros preserved). */
  binary: string[];
  chars: CharInfo[];
  codePoints: number;
  byteCount: number;
  bitCount: number;
}

const encoder = new TextEncoder();

export function normalizeMessage(raw: string): string {
  return raw.normalize('NFC').replace(/\r\n?/g, '\n');
}

export function countCodePoints(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Cut a string to at most `max` Unicode code points (never splits a surrogate pair). */
export function clampCodePoints(s: string, max = MAX_CODE_POINTS): string {
  if (s.length <= max) return s; // fast path: UTF-16 length ≥ code points
  let out = '';
  let n = 0;
  for (const ch of s) {
    if (n >= max) break;
    out += ch;
    n++;
  }
  return out;
}

export function byteToBits(byte: number): string {
  return (byte & 0xff).toString(2).padStart(8, '0');
}

export function popcount8(byte: number): number {
  let b = byte & 0xff;
  let c = 0;
  while (b) {
    c += b & 1;
    b >>= 1;
  }
  return c;
}

export type ValidationResult =
  | { ok: true; message: EncodedMessage }
  | { ok: false; reason: 'empty' | 'too-long' };

/** Normalise, validate and encode a message typed by a visitor. */
export function encodeMessage(raw: string): ValidationResult {
  const text = normalizeMessage(raw).trim();
  if (text.length === 0) return { ok: false, reason: 'empty' };
  const codePoints = countCodePoints(text);
  if (codePoints > MAX_CODE_POINTS) return { ok: false, reason: 'too-long' };

  const bytes = encoder.encode(text);
  const chars: CharInfo[] = [];
  let cursor = 0;
  for (const ch of text) {
    const len = encoder.encode(ch).length;
    chars.push({ char: ch, byteStart: cursor, byteLength: len });
    cursor += len;
  }
  // Sanity: per-character encoding must add up to the whole-string encoding.
  if (cursor !== bytes.length) throw new Error('UTF-8 length mismatch');

  return {
    ok: true,
    message: {
      text,
      bytes,
      binary: Array.from(bytes, byteToBits),
      chars,
      codePoints,
      byteCount: bytes.length,
      bitCount: bytes.length * 8,
    },
  };
}

/** The full sequence as space-separated 8-bit groups, e.g. "01001000 01101001". */
export function formatBinary(msg: Pick<EncodedMessage, 'binary'>): string {
  return msg.binary.join(' ');
}

/** Human-readable label for a character (spaces and line breaks made visible). */
export function visibleChar(ch: string): string {
  if (ch === ' ') return '␣';
  if (ch === '\n') return '↵';
  if (ch === '\t') return '⇥';
  return ch;
}

export function toHex(byte: number): string {
  return '0x' + byte.toString(16).toUpperCase().padStart(2, '0');
}
