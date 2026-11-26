/**
 * Optional mirror of the collective sky to disk, provided by scripts/kiosk.mjs
 * (a server bound to 127.0.0.1 on the installation machine). When the app is
 * served any other way the endpoint is simply absent and nothing is sent.
 */
import type { SkyEntry } from '../engine/Stage.ts';
import { parseSkyJSON } from './archive.ts';

let available: boolean | null = null;

export async function fetchBackup(): Promise<SkyEntry[] | null> {
  try {
    const r = await fetch('./api/sky', { cache: 'no-store' });
    const isJson = (r.headers.get('content-type') ?? '').includes('application/json');
    if (r.status === 404) {
      available = true; // endpoint exists, no backup yet
      return null;
    }
    if (!r.ok || !isJson) {
      available = false;
      return null;
    }
    available = true;
    return parseSkyJSON(await r.text());
  } catch {
    available = false;
    return null;
  }
}

export function pushBackup(entries: SkyEntry[]) {
  if (available !== true) return;
  fetch('./api/sky', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'binary-constellations-sky', version: 1, savedAt: Date.now(), entries }),
  }).catch(() => {
    available = false;
  });
}
