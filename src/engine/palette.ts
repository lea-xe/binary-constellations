export type RGB = [number, number, number];

export interface Palette {
  name: 'night' | 'paper';
  bg: string;
  bg2: string;
  /** ivory, lavender, icy blue */
  tones: [RGB, RGB, RGB];
  line: RGB;
  label: RGB;
  muted: RGB;
  /** Multiplier for halos (paper prints get almost none). */
  glow: number;
}

export const NIGHT: Palette = {
  name: 'night',
  bg: '#070910',
  bg2: '#0C1020',
  tones: [
    [243, 241, 250],
    [185, 166, 255],
    [140, 206, 255],
  ],
  line: [214, 214, 236],
  label: [150, 155, 178],
  muted: [116, 121, 140],
  glow: 1,
};

export const PAPER: Palette = {
  name: 'paper',
  bg: '#F2EFE7',
  bg2: '#E9E5DA',
  tones: [
    [16, 19, 31],
    [86, 64, 196],
    [33, 104, 160],
  ],
  line: [30, 34, 52],
  label: [84, 88, 104],
  muted: [120, 122, 132],
  glow: 0.25,
};

export const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a < 0 ? 0 : a > 1 ? 1 : a})`;
