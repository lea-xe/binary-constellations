import type { Constellation } from '../lib/constellation.ts';
import { clamp, lerp, type Rect } from '../lib/geometry.ts';

/**
 * Maps the canonical constellation into screen space.
 * Cluster centres may stretch a little to fill the rect's aspect ratio;
 * the clusters themselves are scaled isotropically, so the byte glyphs and
 * connection structure never change when the window resizes.
 */
export interface View {
  ox: number;
  oy: number;
  mx: number;
  my: number;
  kx: number;
  ky: number;
  s: number;
  /** pixels per unit of star size */
  px: number;
}

export interface FitOptions {
  /** Upper bound for the on-screen distance between neighbouring bytes. */
  maxUnitPx: number;
  /** How much the path may stretch to fill a wide/tall rect (1 = none). */
  stretch?: number;
  /** Upper bound for star pixel size. */
  maxPx?: number;
  minPx?: number;
}

export function fitView(model: Constellation, rect: Rect, opts: FitOptions): View {
  const { minX, maxX, minY, maxY } = model.bounds;
  const bw = Math.max(maxX - minX, 1e-6);
  const bh = Math.max(maxY - minY, 1e-6);
  const e = model.extent * 1.15;
  let s = Math.min(rect.w / (bw + 2 * e), rect.h / (bh + 2 * e));
  s = Math.min(s, opts.maxUnitPx / model.unit);
  const stretch = opts.stretch ?? 1.3;
  const kx = bw > 1e-4 ? clamp((rect.w - 2 * e * s) / bw, s, s * stretch) : s;
  const ky = bh > 1e-4 ? clamp((rect.h - 2 * e * s) / bh, s, s * stretch) : s;
  const base = clamp(Math.min(rect.w, rect.h) / 560, opts.minPx ?? 0.7, opts.maxPx ?? 2.6);
  // Keep stars small when bytes are packed tightly (long messages).
  const px = clamp(Math.min(base, model.unit * s * 0.09), opts.minPx ?? 0.55, base);
  return {
    ox: rect.x + rect.w / 2,
    oy: rect.y + rect.h / 2,
    mx: (minX + maxX) / 2,
    my: (minY + maxY) / 2,
    kx,
    ky,
    s,
    px,
  };
}

export function lerpView(a: View, b: View, t: number): View {
  return {
    ox: lerp(a.ox, b.ox, t),
    oy: lerp(a.oy, b.oy, t),
    mx: lerp(a.mx, b.mx, t),
    my: lerp(a.my, b.my, t),
    kx: lerp(a.kx, b.kx, t),
    ky: lerp(a.ky, b.ky, t),
    s: lerp(a.s, b.s, t),
    px: lerp(a.px, b.px, t),
  };
}

export interface Projected {
  x: Float32Array;
  y: Float32Array;
  r: Float32Array;
}

export const STAR_SCALE = 1.25;

export function project(model: Constellation, v: View, out?: Projected): Projected {
  const n = model.stars.length;
  const p = out && out.x.length === n ? out : { x: new Float32Array(n), y: new Float32Array(n), r: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const st = model.stars[i];
    const c = model.clusters[st.cluster];
    p.x[i] = v.ox + (c.cx - v.mx) * v.kx + st.ox * v.s;
    p.y[i] = v.oy + (c.cy - v.my) * v.ky + st.oy * v.s;
    p.r[i] = st.size * v.px * STAR_SCALE;
  }
  return p;
}
