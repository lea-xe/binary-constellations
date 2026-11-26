export type PosterSize = 'A4' | 'A3';
export type PosterTheme = 'night' | 'paper';

export interface Settings {
  /** Seconds without input before a finished constellation returns to the sky. */
  idleResultSec: number;
  /** Seconds without input on the start screen before the attract loop begins. */
  attractAfterSec: number;
  /** Show the text of past messages during the attract loop. */
  showCaptions: boolean;
  posterSize: PosterSize;
  posterTheme: PosterTheme;
  /** Small label under the wordmark, e.g. the exhibition / edition. */
  editionLabel: string;
  /** Line at the bottom of the printed poster. */
  posterFooter: string;
  /** Hide the mouse cursor after a few seconds without movement. */
  hideCursor: boolean;
  /** Open the projection window on start (kiosk launcher allows the pop-up). */
  autoOpenSky: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  idleResultSec: 75,
  attractAfterSec: 30,
  showCaptions: true,
  posterSize: 'A4',
  posterTheme: 'night',
  editionLabel: 'GENERATIVE ART / 001',
  posterFooter: 'Every message has a sky.',
  hideCursor: true,
  autoOpenSky: false,
};

const KEY = 'binary-constellations.settings.v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable – settings stay in memory */
  }
}

export type AppMode = 'installation' | 'web';

/** `?mode=web` turns off kiosk behaviour (cursor hiding, print-first controls, wake lock). */
export function getMode(): AppMode {
  try {
    const m = new URLSearchParams(location.search).get('mode');
    return m === 'web' ? 'web' : 'installation';
  } catch {
    return 'installation';
  }
}
