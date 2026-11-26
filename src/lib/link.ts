/**
 * Live link between the input terminal and the sky projection.
 * Both run in the same browser (same origin, same profile), so they share
 * localStorage and can talk through a BroadcastChannel. Nothing leaves the machine.
 */
import type { SkyEntry } from '../engine/Stage.ts';

export type LinkMessage =
  | { type: 'submit'; entry: SkyEntry } // a visitor mapped a new message
  | { type: 'release'; id: string } // the visitor is done – let it join the sky
  | { type: 'sync' } // the sky changed (delete / import / clear)
  | { type: 'sky-hello' } // heartbeat from the projection
  | { type: 'ping' }; // terminal asks: is a projection open?

const NAME = 'binary-constellations';

export function openLink(onMessage: (m: LinkMessage) => void) {
  if (typeof BroadcastChannel === 'undefined') {
    return { post: (_m: LinkMessage) => undefined, close: () => undefined };
  }
  const ch = new BroadcastChannel(NAME);
  ch.onmessage = (e) => onMessage(e.data as LinkMessage);
  return {
    post: (m: LinkMessage) => {
      try {
        ch.postMessage(m);
      } catch {
        /* closed */
      }
    },
    close: () => ch.close(),
  };
}

export function skyViewURL(): string {
  const url = new URL(location.href);
  url.searchParams.set('view', 'sky');
  url.hash = '';
  return url.toString();
}

export const isSkyView = () => {
  try {
    return new URLSearchParams(location.search).get('view') === 'sky';
  } catch {
    return false;
  }
};

type ScreenLike = { availLeft: number; availTop: number; availWidth: number; availHeight: number; isPrimary?: boolean };

/**
 * Open the projection in its own window. When the browser allows window
 * management, the window is placed on the other display (the beamer).
 */
export async function openSkyWindow(): Promise<'opened' | 'blocked'> {
  let features = 'popup,width=1280,height=800';
  try {
    const w = window as Window & { getScreenDetails?: () => Promise<{ screens: ScreenLike[]; currentScreen: ScreenLike }> };
    if (w.getScreenDetails) {
      const d = await w.getScreenDetails();
      const other = d.screens.find((s) => s !== d.currentScreen) ?? null;
      if (other) {
        features = `popup,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight},fullscreen`;
      }
    }
  } catch {
    /* permission denied or unsupported – open on this screen instead */
  }
  const win = window.open(skyViewURL(), 'binary-constellations-sky', features);
  return win ? 'opened' : 'blocked';
}
