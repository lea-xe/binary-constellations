/**
 * The living canvas. Imperative and self-contained so React never re-renders
 * per frame. It owns:
 *   • the ambient sky (dust, slow twinkles, occasional faint lines)
 *   • the collective sky (every previous message as a miniature constellation)
 *   • the formation sequence (binary digits flowing into stars)
 *   • the settled artwork (static layer + a few breathing stars + pointer light)
 *   • the absorption of a finished constellation back into the collective sky
 */
import type { Constellation } from '../lib/constellation.ts';
import { generateConstellation } from '../lib/constellation.ts';
import { encodeMessage, byteToBits, visibleChar, toHex } from '../lib/encoding.ts';
import { createRng, type Rng } from '../lib/random.ts';
import { TAU, clamp, easeInOutCubic, easeOutCubic, lerp, smoothstep, type Rect } from '../lib/geometry.ts';
import { NIGHT, rgba, type Palette } from './palette.ts';
import { dot, drawAnnotations, drawBackground, drawEdges, drawStars, edgeLine, halo, makeCanvas, MONO } from './render.ts';
import { fitView, lerpView, project, type Projected, type View } from './view.ts';

export interface SkyEntry {
  id: string;
  text: string;
  no: number;
  createdAt: number;
  /** Normalised position in the sky (0–1). */
  slot: { x: number; y: number };
}

export interface AttractInfo {
  entry: SkyEntry;
  x: number;
  y: number;
  r: number;
}

export interface StageCallbacks {
  onAttract?: (info: AttractInfo | null) => void;
}

type Phase = 'ambient' | 'forming' | 'settled' | 'absorbing';

interface Dust {
  x: number; // normalised
  y: number;
  r: number;
  a: number;
  tw: boolean;
  phase: number;
  speed: number;
}

interface FormStar {
  sx: number;
  sy: number;
  nx: number;
  ny: number;
  amp: number;
  appear: number;
  start: number;
}

const FORM = {
  sweep: 0.34,
  travelStart: 0.26,
  travelSpread: 0.55,
  travel: 0.8,
  edgeStart: 0.95,
  edgeSpread: 0.6,
  edgeDur: 0.45,
  haloStart: 1.5,
  labelStart: 1.8,
  end: 2.45,
};

const MAX_SKY = 600;

export class Stage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private ro: ResizeObserver;
  private raf = 0;
  private running = false;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private pal: Palette = NIGHT;
  private reduced: boolean;
  private cb: StageCallbacks;

  private bgLayer: HTMLCanvasElement = makeCanvas(1, 1);
  private skyLayer: HTMLCanvasElement = makeCanvas(1, 1);
  private artLayer: HTMLCanvasElement | null = null;

  private dust: Dust[] = [];
  private ambientRng: Rng = createRng('ambient-lines');
  private ambientLines: { a: number; b: number; born: number; life: number }[] = [];
  private nextLineAt = 3;

  private sky: SkyEntry[] = [];
  private skyModels = new Map<string, Constellation>();
  private pendingId: string | null = null;
  private skyR = 40;

  private model: Constellation | null = null;
  private view: View | null = null;
  private proj: Projected | null = null;
  private tmpProj: Projected | null = null;
  private form: FormStar[] = [];
  private digitW = 7;
  private digitSprites: HTMLCanvasElement[] = [];
  private absorbFrom: View | null = null;
  private absorbTo: View | null = null;
  private absorbResolve: (() => void) | null = null;
  private formResolve: (() => void) | null = null;

  private phase: Phase = 'ambient';
  private phaseStart = 0;
  private skyDim = 1;
  private skyDimTarget = 1;

  private pointer = { x: -9999, y: -9999, active: false, last: 0, touch: false };
  private pointerI = 0;

  private attractOn = false;
  private attract: { entry: SkyEntry; start: number } | null = null;
  private nextAttractAt = 0;
  private attractRng: Rng = createRng('attract');

  /** 'input' = the visitor terminal, 'sky' = the projection of the whole sky. */
  private display: 'input' | 'sky';
  private attractHold: number;
  /** Brightness of past constellations – higher on the projection, where a beamer washes out faint light. */
  private miniLine = 0.26;
  private miniStar = 0.42;

  constructor(
    canvas: HTMLCanvasElement,
    opts: { reducedMotion: boolean; callbacks?: StageCallbacks; display?: 'input' | 'sky'; attractHold?: number },
  ) {
    this.display = opts.display ?? 'input';
    this.attractHold = opts.attractHold ?? 8.5;
    if (this.display === 'sky') {
      this.miniLine = 0.34;
      this.miniStar = 0.62;
    }
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.reduced = opts.reducedMotion;
    this.cb = opts.callbacks ?? {};
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.makeDigitSprites();
    this.resize();
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    document.addEventListener('visibilitychange', this.onVisibility);
    if (document.fonts) {
      document.fonts.ready.then(() => {
        this.makeDigitSprites();
        if (this.phase === 'settled') this.renderArtLayer();
      });
    }
    this.start();
  }

  destroy() {
    this.stop();
    this.ro.disconnect();
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  // ───────────────────────────────────────────────────────────── public API

  setReducedMotion(r: boolean) {
    this.reduced = r;
  }

  setSky(entries: SkyEntry[], pendingId: string | null = this.pendingId) {
    this.sky = entries.slice(-MAX_SKY);
    this.pendingId = pendingId;
    const live = new Set(this.sky.map((e) => e.id));
    for (const id of this.skyModels.keys()) if (!live.has(id)) this.skyModels.delete(id);
    if (this.attract && !live.has(this.attract.entry.id)) this.endAttract();
    this.renderSkyLayer();
  }

  setAttract(on: boolean) {
    if (on === this.attractOn) return;
    this.attractOn = on;
    if (on) this.nextAttractAt = this.now() + 1.5;
    else this.endAttract();
  }

  /** Begin the formation sequence. Resolves when the artwork has settled. */
  showMessage(model: Constellation, source: Rect | null): Promise<void> {
    this.finishPending();
    this.endAttract();
    this.model = model;
    this.computeView();
    this.prepareForm(source);
    this.skyDimTarget = 0.32;
    this.setPhase(this.reduced ? 'settled' : 'forming');
    if (this.reduced) {
      this.renderArtLayer();
      return Promise.resolve();
    }
    return new Promise((res) => (this.formResolve = res));
  }

  /** Jump to the end of the formation sequence. */
  skipFormation() {
    if (this.phase === 'forming') this.settle();
  }

  /**
   * Fold the current constellation into its slot in the collective sky.
   * If `entry` is null the artwork simply fades away.
   */
  release(entry: SkyEntry | null): Promise<void> {
    this.finishPending();
    this.skyDimTarget = 1;
    if (!this.model || !this.view) {
      this.clearModel();
      return Promise.resolve();
    }
    this.pendingId = entry?.id ?? null;
    if (!entry || this.reduced) {
      this.clearModel();
      this.pendingId = null;
      this.renderSkyLayer();
      return Promise.resolve();
    }
    this.absorbFrom = { ...this.view };
    this.absorbTo = this.miniView(this.model, entry);
    this.setPhase('absorbing');
    return new Promise((res) => (this.absorbResolve = res));
  }

  /** Current artwork rect in CSS pixels (for overlay placement). */
  getArtRect(): Rect {
    return this.artRect();
  }

  // ─────────────────────────────────────────────────────────── lifecycle

  private start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.frame();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private onVisibility = () => {
    if (document.hidden) this.stop();
    else this.start();
  };

  private now() {
    return performance.now() / 1000;
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseStart = this.now();
  }

  private finishPending() {
    if (this.phase === 'forming') this.settle();
    if (this.phase === 'absorbing') this.completeAbsorb();
  }

  private clearModel() {
    this.model = null;
    this.view = null;
    this.proj = null;
    this.artLayer = null;
    this.setPhase('ambient');
  }

  // ─────────────────────────────────────────────────────────────── sizing

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.w && h === this.h && dpr === this.dpr && this.dust.length) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);

    this.bgLayer = makeCanvas(w * dpr, h * dpr);
    const b = this.bgLayer.getContext('2d')!;
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBackground(b, w, h, this.pal);

    this.makeDust();
    this.renderSkyLayer();

    if (this.model) {
      if (this.phase === 'forming') this.settle();
      if (this.phase === 'absorbing') this.completeAbsorb();
      if (this.model) {
        this.computeView();
        this.renderArtLayer();
      }
    }
    if (this.attract) this.emitAttract();
  }

  private artRect(): Rect {
    const { w, h } = this;
    if (this.display === 'sky') return { x: w * 0.1, y: h * 0.08, w: w * 0.8, h: h * 0.66 };
    if (w < 720) return { x: w * 0.05, y: h * 0.13, w: w * 0.9, h: h * 0.56 };
    return { x: w * 0.06, y: h * 0.1, w: w * 0.88, h: h * 0.68 };
  }

  private computeView() {
    if (!this.model) return;
    const r = this.artRect();
    this.view = fitView(this.model, r, { maxUnitPx: Math.min(this.w, this.h) * 0.3 });
    this.proj = project(this.model, this.view, this.proj ?? undefined);
  }

  // ───────────────────────────────────────────────────────────── ambient sky

  private makeDust() {
    const rng = createRng('ambient-dust');
    const count = Math.min(700, Math.round((this.w * this.h) / 4200));
    this.dust = [];
    for (let i = 0; i < count; i++) {
      const bright = rng.chance(0.05);
      const a = bright ? rng.range(0.35, 0.6) : Math.pow(rng.next(), 2.2) * 0.32 + 0.05;
      this.dust.push({
        x: rng.next(),
        y: rng.next(),
        r: bright ? rng.range(0.8, 1.25) : rng.range(0.3, 0.75),
        a,
        tw: rng.chance(0.08),
        phase: rng.range(0, TAU),
        speed: rng.range(0.15, 0.45),
      });
    }
  }

  private skyRadius() {
    const n = this.sky.length;
    if (this.display === 'sky') {
      // the projection has room: fewer messages → larger constellations
      return clamp(Math.sqrt((this.w * this.h) / (n + 4)) * 0.34, 22, Math.min(this.w, this.h) * 0.13);
    }
    return clamp(Math.sqrt((this.w * this.h) / (n + 6)) * 0.3, 18, Math.min(this.w, this.h) * 0.085);
  }

  private skyModel(e: SkyEntry): Constellation | null {
    let m = this.skyModels.get(e.id);
    if (!m) {
      const r = encodeMessage(e.text);
      if (!r.ok) return null;
      m = generateConstellation(r.message);
      this.skyModels.set(e.id, m);
    }
    return m;
  }

  private miniView(m: Constellation, e: SkyEntry): View {
    const R = this.skyR;
    const cx = e.slot.x * this.w;
    const cy = e.slot.y * this.h;
    return fitView(m, { x: cx - R, y: cy - R, w: R * 2, h: R * 2 }, { maxUnitPx: R * 0.55, stretch: 1, maxPx: 0.85, minPx: 0.42 });
  }

  private drawMini(ctx: CanvasRenderingContext2D, m: Constellation, v: View, alpha: number, haloA = 0) {
    const p = project(m, v, this.tmpProj ?? undefined);
    this.tmpProj = p;
    drawEdges(ctx, m, p, this.pal, { alpha, lineAlpha: this.miniLine, lineWidth: 0.8 });
    drawStars(ctx, m, p, this.pal, { alpha: alpha * this.miniStar, zeroAlpha: 0, haloAlpha: haloA });
  }

  private renderSkyLayer() {
    const { w, h, dpr } = this;
    if (this.skyLayer.width !== Math.round(w * dpr) || this.skyLayer.height !== Math.round(h * dpr)) {
      this.skyLayer = makeCanvas(w * dpr, h * dpr);
    }
    const ctx = this.skyLayer.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.skyLayer.width, this.skyLayer.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const d of this.dust) {
      if (d.tw) continue;
      dot(ctx, d.x * w, d.y * h, d.r, this.pal.tones[0], d.a);
    }
    this.skyR = this.skyRadius();
    for (const e of this.sky) {
      if (e.id === this.pendingId) continue;
      const m = this.skyModel(e);
      if (!m) continue;
      this.drawMini(ctx, m, this.miniView(m, e), 1);
    }
  }

  private drawAmbient(t: number, dt: number) {
    const ctx = this.ctx;
    const { w, h } = this;
    const dim = this.skyDim;
    // twinkling dust
    for (const d of this.dust) {
      if (!d.tw) continue;
      const k = this.reduced ? 0.75 : 0.55 + 0.45 * Math.sin(t * d.speed + d.phase);
      dot(ctx, d.x * w, d.y * h, d.r, this.pal.tones[0], d.a * k * dim);
    }
    // occasional faint lines hinting at the constellations to come
    if (!this.reduced && this.phase === 'ambient' && t > this.nextLineAt && this.ambientLines.length < 3) {
      this.spawnAmbientLine(t);
      this.nextLineAt = t + this.ambientRng.range(3.5, 7.5);
    }
    this.ambientLines = this.ambientLines.filter((l) => t - l.born < l.life);
    for (const l of this.ambientLines) {
      const age = t - l.born;
      const a = smoothstep(0, 2.2, age) * (1 - smoothstep(l.life - 2.4, l.life, age));
      const A = this.dust[l.a], B = this.dust[l.b];
      if (!A || !B) continue;
      edgeLine(ctx, A.x * w, A.y * h, A.r, B.x * w, B.y * h, B.r, this.pal.line, 0.16 * a * dim, 0.6, false, smoothstep(0, 2.6, age));
    }
    void dt;
  }

  private spawnAmbientLine(t: number) {
    const n = this.dust.length;
    if (n < 2) return;
    for (let tries = 0; tries < 12; tries++) {
      const i = this.ambientRng.int(0, n - 1);
      const A = this.dust[i];
      if (A.a < 0.2) continue;
      let best = -1, bd = Infinity;
      for (let j = 0; j < n; j++) {
        if (j === i || this.dust[j].a < 0.18) continue;
        const d = Math.hypot((A.x - this.dust[j].x) * this.w, (A.y - this.dust[j].y) * this.h);
        if (d > 40 && d < 170 && d < bd) {
          bd = d;
          best = j;
        }
      }
      if (best >= 0) {
        this.ambientLines.push({ a: i, b: best, born: t, life: this.ambientRng.range(8, 12) });
        return;
      }
    }
  }

  // ───────────────────────────────────────────────────────── attract loop

  private endAttract() {
    if (this.attract) {
      this.attract = null;
      this.cb.onAttract?.(null);
    }
  }

  private emitAttract() {
    if (!this.attract) return;
    const e = this.attract.entry;
    if (this.display === 'sky') {
      const [x, y] = this.spotCenter(e);
      this.cb.onAttract?.({ entry: e, x, y, r: this.skyR * (1 + this.spotlightZoom) * 0.9 });
      return;
    }
    this.cb.onAttract?.({ entry: e, x: e.slot.x * this.w, y: e.slot.y * this.h, r: this.skyR });
  }

  private drawAttract(t: number) {
    if (!this.attractOn || this.phase !== 'ambient') return;
    const visible = this.sky.filter((e) => e.id !== this.pendingId);
    if (!this.attract && t >= this.nextAttractAt && visible.length) {
      let entry = visible[this.attractRng.int(0, visible.length - 1)];
      if (visible.length > 1 && this.lastAttractId === entry.id) entry = visible[(visible.indexOf(entry) + 1) % visible.length];
      this.lastAttractId = entry.id;
      this.attract = { entry, start: t };
      this.emitAttract();
    }
    if (!this.attract) return;
    const age = t - this.attract.start;
    const HOLD = this.attractHold;
    const k = smoothstep(0, 1.4, age) * (1 - smoothstep(HOLD - 1.4, HOLD, age));
    if (age >= HOLD) {
      this.endAttract();
      this.nextAttractAt = t + 2.5;
      return;
    }
    const m = this.skyModel(this.attract.entry);
    if (!m) return;
    const v = this.miniView(m, this.attract.entry);
    let cx = this.attract.entry.slot.x * this.w, cy = this.attract.entry.slot.y * this.h;
    let ringR = this.skyR * 1.35;
    if (this.display === 'sky') {
      // spotlight: the constellation swells gently, stays on screen and shows its full structure
      const e = easeInOutCubic(k);
      const z = 1 + this.spotlightZoom * e;
      const [tx, ty] = this.spotCenter(this.attract.entry);
      cx = lerp(cx, tx, e);
      cy = lerp(cy, ty, e);
      const sv: View = { ...v, ox: cx, oy: cy, kx: v.kx * z, ky: v.ky * z, s: v.s * z, px: Math.max(v.px * z, lerp(v.px, 1.5, e)) };
      const p = project(m, sv, this.tmpProj ?? undefined);
      this.tmpProj = p;
      drawEdges(this.ctx, m, p, this.pal, { alpha: k, lineAlpha: 0.9 });
      drawStars(this.ctx, m, p, this.pal, { alpha: k, zeroAlpha: 0.7, haloAlpha: k });
      ringR = this.skyR * 1.15 * z;
    } else {
      this.drawMini(this.ctx, m, v, k * 1.1, k * 0.6);
    }
    this.ctx.strokeStyle = rgba(this.pal.tones[1], 0.22 * k);
    this.ctx.lineWidth = 0.6;
    this.ctx.beginPath();
    this.ctx.arc(cx, cy, ringR, 0, TAU);
    this.ctx.stroke();
  }
  private lastAttractId = '';
  private spotlightZoom = 0.6;

  /** Where a spotlit constellation sits so that its enlarged form stays fully visible. */
  private spotCenter(e: SkyEntry): [number, number] {
    const R = this.skyR * (1 + this.spotlightZoom) * 1.2 + 16;
    return [clamp(e.slot.x * this.w, R, this.w - R), clamp(e.slot.y * this.h, R, this.h - R)];
  }

  // ───────────────────────────────────────────────────── formation sequence

  private makeDigitSprites() {
    this.digitSprites = ['0', '1'].map((d) => {
      const c = makeCanvas(48, 64);
      const g = c.getContext('2d')!;
      g.fillStyle = rgba(this.pal.tones[0], 1);
      g.font = `300 52px ${MONO}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(d, 24, 34);
      return c;
    });
  }

  private prepareForm(source: Rect | null) {
    const m = this.model!;
    const p = this.proj!;
    const nb = m.clusters.length;
    const centerW = Math.min(this.w * 0.56, 980);
    const src: Rect =
      source ??
      (this.display === 'sky'
        ? { x: (this.w - centerW) / 2, y: this.h * 0.42, w: centerW, h: 80 }
        : { x: this.w * 0.12, y: this.h * 0.55, w: Math.min(this.w * 0.6, 640), h: 60 });
    // fit the binary text block into roughly the area the message occupied
    const maxH = Math.max(src.h * 1.6, this.h * 0.3);
    let cw = 8.5, bpl = 1, lines = 1, lh = 16;
    for (; cw >= 2.5; cw -= 0.5) {
      bpl = Math.max(1, Math.floor((src.w + cw) / (9 * cw)));
      lines = Math.ceil(nb / bpl);
      lh = cw * 2;
      if (lines * lh <= maxH) break;
    }
    this.digitW = cw;
    const blockH = lines * lh;
    const y0 = clamp(src.y + src.h / 2 - blockH / 2, 8, this.h - blockH - 8);
    const rng = createRng('form:' + m.seed);
    this.form = m.stars.map((st, i) => {
      const b = st.cluster;
      const line = Math.floor(b / bpl), col = b % bpl;
      const sx = src.x + (col * 9 + st.bitIndex) * cw + cw / 2;
      const sy = y0 + line * lh + lh / 2;
      const dx = p.x[i] - sx, dy = p.y[i] - sy;
      const len = Math.hypot(dx, dy) || 1;
      return {
        sx,
        sy,
        nx: -dy / len,
        ny: dx / len,
        amp: rng.range(-0.18, 0.18) * Math.min(len, 400),
        appear: FORM.sweep * (i / Math.max(1, m.stars.length - 1)),
        start: FORM.travelStart + FORM.travelSpread * (nb > 1 ? b / (nb - 1) : 0) + (st.bitIndex / 8) * 0.05,
      };
    });
  }

  private drawForming(T: number) {
    const m = this.model!, p = this.proj!, ctx = this.ctx;
    const pal = this.pal;
    // edges draw in reading order once their stars have (mostly) arrived
    drawEdges(ctx, m, p, pal, {}, (e) => (T - (FORM.edgeStart + FORM.edgeSpread * e.order)) / FORM.edgeDur);
    // halos bloom late
    const hk = smoothstep(FORM.haloStart, FORM.haloStart + 0.6, T);
    if (hk > 0) this.drawHalos(ctx, m, p, hk, T, 0, 0);
    const s0 = this.digitSprites[0], s1 = this.digitSprites[1];
    for (let i = 0; i < m.stars.length; i++) {
      const st = m.stars[i];
      const f = this.form[i];
      const appear = smoothstep(f.appear, f.appear + 0.18, T);
      if (appear <= 0) continue;
      const q = clamp((T - f.start) / FORM.travel, 0, 1);
      const e = easeInOutCubic(q);
      const bend = Math.sin(Math.PI * e) * f.amp;
      const x = lerp(f.sx, p.x[i], e) + f.nx * bend;
      const y = lerp(f.sy, p.y[i], e) + f.ny * bend;
      const da = appear * (1 - smoothstep(0.2, 0.7, q)) * (st.bit ? 0.95 : 0.42);
      if (da > 0.01) {
        const size = lerp(this.digitW * 1.25, this.digitW * 0.5, e);
        ctx.globalAlpha = da;
        ctx.drawImage(st.bit ? s1 : s0, x - size * 0.375, y - size * 0.5, size * 0.75, size);
        ctx.globalAlpha = 1;
      }
      const sa = st.alpha * smoothstep(0.3, 1, q);
      if (sa > 0.005) dot(ctx, x, y, p.r[i] * lerp(0.4, 1, e), pal.tones[st.tone], sa);
    }
    const la = smoothstep(FORM.labelStart, FORM.labelStart + 0.6, T);
    if (la > 0) drawAnnotations(ctx, m, p, pal, { labels: la, viewW: this.w, viewH: this.h, labelSize: this.labelSize() });
    if (T >= FORM.end) this.settle();
  }

  private settle() {
    this.renderArtLayer();
    this.setPhase('settled');
    this.formResolve?.();
    this.formResolve = null;
  }

  private labelSize() {
    return this.w < 720 ? 9 : 10;
  }

  // ─────────────────────────────────────────────────────── settled artwork

  private renderArtLayer() {
    if (!this.model || !this.proj) return;
    const { w, h, dpr } = this;
    this.artLayer = makeCanvas(w * dpr, h * dpr);
    const ctx = this.artLayer.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawEdges(ctx, this.model, this.proj, this.pal, {});
    drawStars(ctx, this.model, this.proj, this.pal, { skipTwinklers: true, haloAlpha: 0 });
    drawAnnotations(ctx, this.model, this.proj, this.pal, { labels: 1, viewW: w, viewH: h, labelSize: this.labelSize() });
  }

  private drawHalos(ctx: CanvasRenderingContext2D, m: Constellation, p: Projected, k: number, t: number, dx: number, dy: number) {
    for (let i = 0; i < m.stars.length; i++) {
      const st = m.stars[i];
      if (st.halo <= 0) continue;
      const breathe = this.reduced ? 1 : 0.82 + 0.18 * Math.sin(t * 0.55 + st.phase);
      const tone = this.pal.tones[st.tone === 0 ? (i % 2 ? 1 : 2) : st.tone];
      halo(ctx, p.x[i] + dx, p.y[i] + dy, p.r[i], tone, st.halo * k * breathe * 0.9, this.pal);
      if (st.halo === 1) {
        ctx.strokeStyle = rgba(this.pal.tones[0], 0.16 * k);
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.arc(p.x[i] + dx, p.y[i] + dy, p.r[i] * 5.5 + 6, 0, TAU);
        ctx.stroke();
      }
    }
  }

  private drift(t: number): [number, number] {
    if (this.reduced) return [0, 0];
    return [Math.sin(t * 0.021) * 5, Math.cos(t * 0.017) * 4];
  }

  private drawSettled(t: number, dt: number) {
    const m = this.model!, p = this.proj!, ctx = this.ctx;
    const [dx, dy] = this.drift(t);
    if (this.artLayer) ctx.drawImage(this.artLayer, dx, dy, this.w, this.h);
    this.drawHalos(ctx, m, p, 1, t, dx, dy);
    for (let i = 0; i < m.stars.length; i++) {
      const st = m.stars[i];
      if (!st.twinkle) continue;
      const k = this.reduced ? 1 : 0.6 + 0.4 * Math.sin(t * st.speed * 2.2 + st.phase);
      dot(ctx, p.x[i] + dx, p.y[i] + dy, p.r[i], this.pal.tones[st.tone], st.alpha * k);
    }
    this.drawPointerLight(t, dt, dx, dy);
  }

  // pointer / touch illumination
  private onPointerMove = (e: PointerEvent) => {
    this.pointer.x = e.clientX - this.canvas.getBoundingClientRect().left;
    this.pointer.y = e.clientY - this.canvas.getBoundingClientRect().top;
    this.pointer.active = true;
    this.pointer.touch = e.pointerType === 'touch';
    this.pointer.last = this.now();
  };
  private onPointerDown = (e: PointerEvent) => this.onPointerMove(e);
  private onPointerLeave = () => {
    this.pointer.active = false;
  };

  private drawPointerLight(t: number, dt: number, dx: number, dy: number) {
    const idle = t - this.pointer.last;
    const target = this.pointer.active && idle < (this.pointer.touch ? 2.5 : 4) ? 1 : 0;
    this.pointerI += (target - this.pointerI) * Math.min(1, dt * (target ? 6 : 1.5));
    if (this.pointerI < 0.01) return;
    const m = this.model!, p = this.proj!, ctx = this.ctx, pal = this.pal;
    const px = this.pointer.x - dx, py = this.pointer.y - dy;
    const R = Math.min(170, Math.max(this.w, this.h) * 0.12);
    const I = this.pointerI;
    const near = new Uint8Array(m.stars.length);
    let nearest = -1, nd = 44;
    for (let i = 0; i < m.stars.length; i++) {
      const ex = p.x[i] - px, ey = p.y[i] - py;
      if (ex > R || ex < -R || ey > R || ey < -R) continue;
      const d = Math.hypot(ex, ey);
      if (d >= R) continue;
      near[i] = 1;
      if (m.stars[i].bit && d < nd) {
        nd = d;
        nearest = i;
      }
    }
    for (const e of m.edges) {
      if (!near[e.a] && !near[e.b]) continue;
      const d = Math.min(Math.hypot(p.x[e.a] - px, p.y[e.a] - py), Math.hypot(p.x[e.b] - px, p.y[e.b] - py));
      const f = Math.pow(1 - Math.min(1, d / R), 1.5) * I;
      edgeLine(ctx, p.x[e.a] + dx, p.y[e.a] + dy, p.r[e.a], p.x[e.b] + dx, p.y[e.b] + dy, p.r[e.b], pal.line, 0.5 * f, e.width * 1.1, e.kind === 'bridge');
    }
    for (let i = 0; i < m.stars.length; i++) {
      if (!near[i]) continue;
      const st = m.stars[i];
      const d = Math.hypot(p.x[i] - px, p.y[i] - py);
      const f = Math.pow(1 - d / R, 2) * I;
      dot(ctx, p.x[i] + dx, p.y[i] + dy, p.r[i] * (1 + 0.5 * f), pal.tones[st.tone], (st.bit ? 0.55 : 0.5) * f);
    }
    if (nearest >= 0) {
      // reveal the whole byte under the cursor: its zeros light up too
      const ci = m.stars[nearest].cluster;
      const c = m.clusters[ci];
      for (let k = 0; k < 8; k++) {
        const si = c.starStart + k;
        dot(ctx, p.x[si] + dx, p.y[si] + dy, p.r[si] * 1.2, pal.tones[m.stars[si].tone], (m.stars[si].bit ? 0.5 : 0.55) * I);
      }
      const ch = this.charForCluster(ci);
      const label = `${ch}  ${byteToBits(c.byte)}  ${toHex(c.byte)}`;
      ctx.font = `300 ${this.labelSize() + 1}px ${MONO}`;
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(label).width;
      let lx = this.pointer.x + 16, ly = this.pointer.y - 18;
      if (lx + tw > this.w - 12) lx = this.pointer.x - 16 - tw;
      if (ly < 14) ly = this.pointer.y + 22;
      ctx.fillStyle = rgba(pal.tones[0], 0.85 * I);
      ctx.fillText(label, lx, ly);
    }
  }

  private charForCluster(ci: number): string {
    // decode the character a byte belongs to from the model's own bytes
    const m = this.model!;
    const c = m.clusters[ci];
    let start = ci;
    while (start > 0 && m.clusters[start].charIndex === c.charIndex) start--;
    if (m.clusters[start].charIndex !== c.charIndex) start++;
    let end = ci;
    while (end + 1 < m.clusters.length && m.clusters[end + 1].charIndex === c.charIndex) end++;
    const bytes = new Uint8Array(m.clusters.slice(start, end + 1).map((k) => k.byte));
    return visibleChar(new TextDecoder().decode(bytes));
  }

  // ───────────────────────────────────────────────────────────── absorption

  private drawAbsorbing(T: number) {
    const DUR = 1.9;
    const q = clamp(T / DUR, 0, 1);
    const e = easeInOutCubic(q);
    const m = this.model!, ctx = this.ctx;
    const v = lerpView(this.absorbFrom!, this.absorbTo!, e);
    const [ddx, ddy] = this.drift(this.phaseStart);
    v.ox += ddx * (1 - e);
    v.oy += ddy * (1 - e);
    const p = project(m, v, this.tmpProj ?? undefined);
    this.tmpProj = p;
    drawEdges(ctx, m, p, this.pal, { lineAlpha: lerp(1, this.miniLine, e), lineWidth: lerp(1, 0.8, e) });
    if (e < 1) this.drawHalos(ctx, m, p, 1 - easeOutCubic(q), this.now(), 0, 0);
    drawStars(ctx, m, p, this.pal, { alpha: lerp(1, this.miniStar, e), zeroAlpha: 1 - smoothstep(0, 0.6, q), haloAlpha: 0 });
    const la = 1 - smoothstep(0, 0.25, q);
    if (la > 0) drawAnnotations(ctx, m, p, this.pal, { labels: la, viewW: this.w, viewH: this.h, labelSize: this.labelSize() });
    if (q >= 1) this.completeAbsorb();
  }

  private completeAbsorb() {
    this.pendingId = null;
    this.clearModel();
    this.renderSkyLayer();
    this.absorbResolve?.();
    this.absorbResolve = null;
  }

  // ──────────────────────────────────────────────────────────────── frame

  private lastT = 0;

  private frame() {
    const t = this.now();
    const dt = this.lastT ? Math.min(0.1, t - this.lastT) : 0.016;
    this.lastT = t;
    const ctx = this.ctx;
    this.skyDim += (this.skyDimTarget - this.skyDim) * Math.min(1, dt * 2.2);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.bgLayer, 0, 0);
    ctx.globalAlpha = this.skyDim;
    ctx.drawImage(this.skyLayer, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.drawAmbient(t, dt);
    this.drawAttract(t);

    const T = t - this.phaseStart;
    switch (this.phase) {
      case 'forming':
        this.drawForming(T);
        break;
      case 'settled':
        this.drawSettled(t, dt);
        break;
      case 'absorbing':
        this.drawAbsorbing(T);
        break;
    }
  }
}
