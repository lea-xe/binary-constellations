/**
 * High-resolution renders that leave the screen:
 *  • the printable poster (A4 / A3, night or paper)
 *  • the plain artwork PNG (background + constellation, no interface)
 */
import type { Constellation } from '../lib/constellation.ts';
import type { PosterSize, PosterTheme } from '../lib/settings.ts';
import { NIGHT, PAPER, rgba, type Palette } from './palette.ts';
import { drawAnnotations, drawBackground, drawEdges, drawGrain, drawStars, makeCanvas, MONO, SANS, SERIF } from './render.ts';
import { fitView, project } from './view.ts';

export interface PosterMeta {
  text: string;
  no: number;
  createdAt: number;
  byteCount: number;
  bitCount: number;
  binary: string[];
  editionLabel: string;
  footer: string;
}

const SIZES: Record<PosterSize, [number, number]> = {
  // portrait, 200 dpi
  A4: [1654, 2339],
  A3: [2339, 3307],
};

export function posterPixelSize(size: PosterSize) {
  return SIZES[size];
}

type C2D = CanvasRenderingContext2D;

function spaced(ctx: C2D, em: number) {
  if ('letterSpacing' in ctx) (ctx as C2D & { letterSpacing: string }).letterSpacing = `${em}em`;
}

function wrap(ctx: C2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (ctx.measureText(test).width > maxW && line.trim()) {
        out.push(line.trimEnd());
        line = w.trimStart();
        // break very long single tokens
        while (ctx.measureText(line).width > maxW && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      } else line = test;
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function formatDate(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} · ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const pad3 = (n: number) => String(n).padStart(3, '0');

export function renderPoster(model: Constellation, meta: PosterMeta, size: PosterSize, theme: PosterTheme): HTMLCanvasElement {
  const [W, H] = SIZES[size];
  const pal: Palette = theme === 'paper' ? PAPER : NIGHT;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  const u = W / 1000; // design unit
  const M = 72 * u;
  const ink = pal.tones[0];

  drawBackground(ctx, W, H, pal);

  // ── header
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = rgba(ink, 0.92);
  ctx.font = `500 ${13 * u}px ${SANS}`;
  spaced(ctx, 0.32);
  ctx.fillText('BINARY CONSTELLATIONS', M, M + 12 * u);
  ctx.fillStyle = rgba(pal.muted, 0.95);
  ctx.font = `300 ${10.5 * u}px ${MONO}`;
  spaced(ctx, 0.18);
  ctx.fillText(meta.editionLabel.toUpperCase(), M, M + 32 * u);

  ctx.textAlign = 'right';
  ctx.fillStyle = rgba(ink, 0.92);
  ctx.font = `italic 400 ${30 * u}px ${SERIF}`;
  spaced(ctx, 0);
  ctx.fillText(`No. ${pad3(meta.no)}`, W - M, M + 22 * u);
  ctx.fillStyle = rgba(pal.muted, 0.95);
  ctx.font = `300 ${10.5 * u}px ${MONO}`;
  spaced(ctx, 0.14);
  ctx.fillText(formatDate(meta.createdAt), W - M, M + 42 * u);
  ctx.textAlign = 'left';

  // fine graticule ticks along the art frame
  const art = { x: M, y: M + 80 * u, w: W - 2 * M, h: H * 0.56 };
  ctx.strokeStyle = rgba(pal.muted, 0.35);
  ctx.lineWidth = Math.max(1, 0.8 * u);
  const tick = 6 * u;
  for (let i = 0; i <= 10; i++) {
    const x = art.x + (art.w * i) / 10;
    ctx.beginPath();
    ctx.moveTo(x, art.y);
    ctx.lineTo(x, art.y - (i % 5 === 0 ? tick * 1.8 : tick));
    ctx.moveTo(x, art.y + art.h);
    ctx.lineTo(x, art.y + art.h + (i % 5 === 0 ? tick * 1.8 : tick));
    ctx.stroke();
  }

  // ── constellation
  const inner = { x: art.x + 20 * u, y: art.y + 30 * u, w: art.w - 40 * u, h: art.h - 60 * u };
  const view = fitView(model, inner, {
    maxUnitPx: Math.min(inner.w, inner.h) * 0.3,
    maxPx: 2.6 * u,
    minPx: 0.9 * u,
  });
  const proj = project(model, view);
  const pctx = ctx as unknown as CanvasRenderingContext2D;
  drawEdges(pctx, model, proj, pal, { lineWidth: 1.5 * u, lineAlpha: theme === 'paper' ? 1.5 : 1.15 });
  drawStars(pctx, model, proj, pal, { haloAlpha: 1, zeroAlpha: theme === 'paper' ? 1.4 : 1.3 });
  drawAnnotations(pctx, model, proj, pal, { labels: 1, labelSize: 10 * u, viewW: W, viewH: H });

  // ── caption
  let y = art.y + art.h + 70 * u;
  const capW = W - 2 * M;
  // reserve room for a legible binary block (≥ 7.5 units) below the caption
  const footerLimit = H - M - 50 * u;
  ctx.font = `300 ${7.5 * u}px ${MONO}`;
  spaced(ctx, 0.06);
  const binLines = wrap(ctx, meta.binary.join(' '), capW).length;
  const binNeed = binLines * 7.5 * u * 1.6 + 30 * u;
  let fs = 62;
  let lines: string[] = [];
  for (; fs >= 24; fs -= 2) {
    ctx.font = `italic 400 ${fs * u}px ${SERIF}`;
    spaced(ctx, -0.005);
    lines = wrap(ctx, `“${meta.text}”`, capW);
    const capH = Math.min(lines.length, 5) * fs * u * 1.08 + fs * u * 0.32 + 30 * u + 11 * u;
    if (lines.length <= 4 && y + capH + binNeed <= footerLimit) break;
  }
  ctx.fillStyle = rgba(ink, 0.96);
  spaced(ctx, -0.005);
  const lh = fs * u * 1.08;
  for (const l of lines.slice(0, 5)) {
    y += lh;
    ctx.fillText(l, M, y);
  }
  y += fs * u * 0.32 + 30 * u;
  ctx.font = `300 ${11 * u}px ${MONO}`;
  spaced(ctx, 0.16);
  ctx.fillStyle = rgba(pal.muted, 1);
  ctx.fillText(`UTF-8  ·  ${meta.byteCount} BYTES  ·  ${meta.bitCount} BITS  ·  ${model.stars.filter((s) => s.bit).length} BRIGHT STARS`, M, y);

  // ── binary block, fitted to the remaining space
  const footerY = H - M;
  void footerLimit;
  const top = y + 30 * u;
  const avail = footerY - 50 * u - top;
  const seq = meta.binary.join(' ');
  let bs = 11;
  let blines: string[] = [];
  for (; bs >= 4; bs -= 0.5) {
    ctx.font = `300 ${bs * u}px ${MONO}`;
    spaced(ctx, 0.06);
    blines = wrap(ctx, seq, capW);
    if (blines.length * bs * u * 1.6 <= avail) break;
  }
  ctx.fillStyle = rgba(pal.muted, 0.75);
  let by = top;
  for (const l of blines) {
    by += bs * u * 1.6;
    if (by > footerY - 40 * u) break;
    ctx.fillText(l, M, by);
  }

  // ── footer
  ctx.strokeStyle = rgba(pal.muted, 0.3);
  ctx.lineWidth = Math.max(1, 0.8 * u);
  ctx.beginPath();
  ctx.moveTo(M, footerY - 26 * u);
  ctx.lineTo(W - M, footerY - 26 * u);
  ctx.stroke();
  ctx.fillStyle = rgba(ink, 0.85);
  ctx.font = `italic 400 ${19 * u}px ${SERIF}`;
  spaced(ctx, 0);
  ctx.fillText(meta.footer, M, footerY);
  ctx.textAlign = 'right';
  ctx.fillStyle = rgba(pal.muted, 0.95);
  ctx.font = `300 ${9.5 * u}px ${MONO}`;
  spaced(ctx, 0.16);
  ctx.fillText('1 BYTE = 1 CLUSTER  ·  1 BIT = 1 STAR  ·  ADJACENT 1s ARE JOINED', W - M, footerY);
  ctx.textAlign = 'left';
  spaced(ctx, 0);

  if (theme === 'night') drawGrain(ctx, W, H, 0.05, 'poster-grain');
  return c;
}

/** The artwork alone: background + constellation, no interface. */
export function renderArtworkPNG(model: Constellation, width = 3200, height = 2000): HTMLCanvasElement {
  const c = makeCanvas(width, height);
  const ctx = c.getContext('2d')!;
  drawBackground(ctx, width, height, NIGHT);
  const u = Math.min(width, height) / 900;
  const rect = { x: width * 0.07, y: height * 0.09, w: width * 0.86, h: height * 0.82 };
  const view = fitView(model, rect, { maxUnitPx: Math.min(width, height) * 0.3, maxPx: 2.4 * u, minPx: 0.8 * u });
  const proj = project(model, view);
  drawEdges(ctx, model, proj, NIGHT, { lineWidth: 1.25 * u });
  drawStars(ctx, model, proj, NIGHT, { haloAlpha: 1 });
  drawAnnotations(ctx, model, proj, NIGHT, { labels: 1, labelSize: 10 * u, viewW: width, viewH: height });
  drawGrain(ctx, width, height, 0.045, 'png-grain');
  return c;
}
