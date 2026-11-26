/**
 * The collective sky: every message ever mapped on this machine.
 * Stored in localStorage (the installation always runs on the same origin),
 * never sent anywhere.
 */
import type { SkyEntry } from '../engine/Stage.ts';
import { createRng } from './random.ts';

const KEY = 'binary-constellations.sky.v1';
const MAX_STORED = 2000;

export function loadSky(): SkyEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    return sanitize(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveSky(entries: SkyEntry[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries.slice(-MAX_STORED)));
    return true;
  } catch {
    return false;
  }
}

function sanitize(data: unknown): SkyEntry[] {
  if (!Array.isArray(data)) return [];
  const out: SkyEntry[] = [];
  for (const d of data) {
    if (!d || typeof d !== 'object') continue;
    const e = d as Record<string, unknown>;
    const slot = e.slot as Record<string, unknown> | undefined;
    if (typeof e.id !== 'string' || typeof e.text !== 'string' || !e.text.trim()) continue;
    if (!slot || typeof slot.x !== 'number' || typeof slot.y !== 'number') continue;
    out.push({
      id: e.id,
      text: e.text.slice(0, 600),
      no: typeof e.no === 'number' ? e.no : out.length + 1,
      createdAt: typeof e.createdAt === 'number' ? e.createdAt : Date.now(),
      slot: { x: clamp01(slot.x), y: clamp01(slot.y) },
    });
  }
  return out;
}

const clamp01 = (v: number) => (v < 0.02 ? 0.02 : v > 0.98 ? 0.98 : v);

/** Best-candidate placement: each new constellation finds the emptiest patch of sky. */
export function pickSlot(entries: SkyEntry[], seed: string): { x: number; y: number } {
  const rng = createRng('slot:' + seed + ':' + entries.length);
  const recent = entries.slice(-400);
  const ASPECT = 1.6; // measure distances as on a landscape screen
  let best = { x: rng.range(0.1, 0.9), y: rng.range(0.1, 0.9) };
  let bestScore = -1;
  for (let i = 0; i < 60; i++) {
    const c = { x: rng.range(0.05, 0.95), y: rng.range(0.07, 0.93) };
    let d = Infinity;
    for (const e of recent) {
      d = Math.min(d, Math.hypot((c.x - e.slot.x) * ASPECT, c.y - e.slot.y));
    }
    // a little reluctance towards the very centre-left, where the headline sits
    const textZone = c.x < 0.55 && c.y > 0.25 && c.y < 0.75 ? 0.75 : 1;
    const score = (recent.length ? d : 1) * textZone + rng.next() * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export function makeEntry(entries: SkyEntry[], text: string): SkyEntry {
  const no = entries.reduce((m, e) => Math.max(m, e.no), 0) + 1;
  const id = `${Date.now().toString(36)}-${Math.floor(performance.now() * 1000).toString(36)}-${no}`;
  return { id, text, no, createdAt: Date.now(), slot: pickSlot(entries, text) };
}

export function exportSkyJSON(entries: SkyEntry[]): Blob {
  return new Blob([JSON.stringify({ format: 'binary-constellations-sky', version: 1, entries }, null, 2)], {
    type: 'application/json',
  });
}

export function parseSkyJSON(text: string): SkyEntry[] {
  const data = JSON.parse(text);
  return sanitize(Array.isArray(data) ? data : data?.entries);
}
