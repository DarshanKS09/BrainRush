/** Paint Studio pattern definitions + progressive paint engine.

 *  A pattern is an ordered stack of spray layers. Each layer has:
 *   - a `field(u, y)` in UV/canvas space (0 = sprayed first, >1 = never):
 *     the layer reveals where field <= progress, so paint sweeps, grows
 *     from blob centres, or speckles outward exactly like real spraying.
 *   - a `colorAt(u, y)` giving the paint colour at that point.
 *
 *  The painter composites one layer at a time onto a canvas that becomes
 *  the object's THREE.CanvasTexture, so colour accumulates on the real
 *  3D surface and stays glued to it while the object rotates. Fields are
 *  periodic in u (integer frequencies / wrapped distances) so the texture
 *  seam on spheres, cylinders, the vase, the egg and the ring is invisible.
 */

export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.min(1, Math.max(0, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Deterministic hash -> 0..1 (stable between runs, no Math.random). */
export function hash2(ix: number, iy: number, seed = 0): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 974634211) | 0;
  h = Math.imul(h ^ (h >> 13), 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

/** Wrap-aware value noise. `cellsX` must be an integer so the u seam tiles. */
export function noise2(u: number, y: number, cellsX: number, cellsY: number, seed = 0): number {
  const gx = u * cellsX;
  const gy = y * cellsY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % cellsX) + cellsX) % cellsX;
  const x1 = (x0 + 1) % cellsX;
  const v00 = hash2(x0, iy, seed);
  const v10 = hash2(x1, iy, seed);
  const v01 = hash2(x0, iy + 1, seed);
  const v11 = hash2(x1, iy + 1, seed);
  const top = v00 + (v10 - v00) * sx;
  const bot = v01 + (v11 - v01) * sx;
  return top + (bot - top) * sy;
}

/** Field for expanding dots on a jittered grid (stars, gold speckles).
 *  Returns distance to the nearest dot centre normalised so that
 *  field <= 1 means "inside the fully grown dot". */
export function dotField(u: number, y: number, cellsX: number, cellsY: number, seed: number, radiusFrac = 0.42): number {
  const gx = u * cellsX;
  const gy = y * cellsY;
  const cx = Math.floor(gx);
  const cy = Math.floor(gy);
  let best = Infinity;
  for (let j = cy - 1; j <= cy + 1; j++) {
    for (let i = cx - 1; i <= cx + 1; i++) {
      const wx = ((i % cellsX) + cellsX) % cellsX;
      const jx = hash2(wx, j, seed) * 0.7 + 0.15;
      const jy = hash2(wx, j, seed + 7) * 0.7 + 0.15;
      // Distance in cell units; allow the dot just across the u seam.
      let dx = i + jx - gx;
      if (i < 0) dx = i + cellsX + jx - gx;
      if (i >= cellsX) dx = i - cellsX + jx - gx;
      const dy = j + jy - gy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < best) best = d;
    }
  }
  return best / radiusFrac;
}

/** Marble swirl scalar field, periodic in u. */
export function swirlField(u: number, y: number): number {
  const warp =
    2.2 * Math.sin(2 * Math.PI * (2 * u)) +
    1.1 * Math.sin(2 * Math.PI * (5 * u) + 1.7) +
    0.9 * Math.sin(2 * Math.PI * (3 * u) + 0.4 * Math.sin(2 * Math.PI * 2 * y));
  const s = 0.5 + 0.5 * Math.sin(2 * Math.PI * (3 * y + warp * 0.45));
  return s;
}

export interface PatternLayer {
  /** Short name shown in the status line, e.g. "Orange". */
  label: string;
  /** Nozzle / paint colour used for the mist while this layer sprays. */
  hex: string;
  /** Relative spray duration for this layer. */
  weight: number;
  field: (u: number, y: number) => number;
  colorAt: (u: number, y: number, out: Rgb) => void;
}

export interface PatternFinish {
  roughness: number;
  metalness: number;
  clearcoat: number;
}

export interface PatternDef {
  id: string;
  name: string;
  /** CSS gradient approximating the pattern, for the picker swatch. */
  swatch: string;
  finish: PatternFinish;
  layers: PatternLayer[];
}

const layer = (
  label: string,
  hex: string,
  weight: number,
  field: PatternLayer['field'],
  colorAt: PatternLayer['colorAt'],
): PatternLayer => ({ label, hex, weight, field, colorAt });

const ORANGE: Rgb = hexToRgb('#f26d21');
const BLUE: Rgb = hexToRgb('#1668c9');
const RAINBOW: Rgb[] = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'].map(hexToRgb);

export const PATTERN_DEFS: Record<string, PatternDef> = {
  orange_blue: {
    id: 'orange_blue',
    name: 'Orange–Blue Gradient',
    swatch: 'linear-gradient(180deg,#1668c9 0%,#7a7fb8 45%,#f26d21 100%)',
    finish: { roughness: 0.32, metalness: 0.05, clearcoat: 0.7 },
    layers: [
      layer('Orange', '#f26d21', 1.2, (_u, y) => (1 - y) / 0.72, (u, y, out) => {
        const c = mixRgb(ORANGE, hexToRgb('#ff8a3c'), noise2(u, y, 6, 6, 11) * 0.35);
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
      layer('Blue', '#1668c9', 1.2, (_u, y) => y / 0.78, (_u, y, out) => {
        const c = mixRgb(ORANGE, BLUE, smoothstep(0.62, 0.16, y));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
    ],
  },
  marble: {
    id: 'marble',
    name: 'Black–White Marble Swirl',
    swatch: 'radial-gradient(circle at 30% 40%, #f5f5f5 0%, #9aa0a8 28%, #14161a 60%, #f5f5f5 100%)',
    finish: { roughness: 0.18, metalness: 0.0, clearcoat: 1.0 },
    layers: [
      layer('Black base', '#17191d', 1.1, (_u, y) => y, (u, y, out) => {
        const c = mixRgb(hexToRgb('#101215'), hexToRgb('#23262c'), noise2(u, y, 8, 8, 23));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
      layer('White swirl', '#f5f3ee', 1.5, (u, y) => swirlField(u, y) * 1.15, (u, y, out) => {
        const c = mixRgb(hexToRgb('#e8e6e0'), hexToRgb('#ffffff'), noise2(u, y, 10, 10, 31));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
      layer('Grey veins', '#8a8f98', 1.0, (u, y) => Math.abs(2 * swirlField(u, y) - 1) * 1.25, (u, y, out) => {
        const c = mixRgb(hexToRgb('#6f757e'), hexToRgb('#a7adb6'), noise2(u, y, 14, 14, 41));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
    ],
  },
  galaxy: {
    id: 'galaxy',
    name: 'Purple–Pink Galaxy',
    swatch: 'radial-gradient(circle at 35% 35%, #ff7ad9 0%, #9333ea 45%, #160a33 100%)',
    finish: { roughness: 0.24, metalness: 0.1, clearcoat: 0.9 },
    layers: [
      layer('Deep purple', '#22104a', 1.1, (_u, y) => y, (u, y, out) => {
        const c = mixRgb(hexToRgb('#160a33'), hexToRgb('#331a66'), noise2(u, y, 7, 7, 53));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
      layer('Pink nebula', '#e84fd0', 1.5, (u, y) => {
        const blobs: Array<[number, number, number]> = [[0.24, 0.34, 0.42], [0.72, 0.62, 0.46], [0.52, 0.18, 0.34]];
        let best = Infinity;
        for (const [cx, cy, r] of blobs) {
          const du = Math.min(Math.abs(u - cx), 1 - Math.abs(u - cx));
          const d = Math.sqrt(du * du + (y - cy) * (y - cy)) / r;
          if (d < best) best = d;
        }
        return best * (0.85 + 0.3 * noise2(u, y, 5, 5, 61));
      }, (u, y, out) => {
        const c = mixRgb(hexToRgb('#9333ea'), hexToRgb('#ff7ad9'), clamp01(noise2(u, y, 6, 6, 67) * 1.3));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
      layer('Stars', '#ffffff', 1.2, (u, y) => dotField(u, y, 90, 90, 71, 0.4), (u, y, out) => {
        const c = mixRgb(hexToRgb('#cfd8ff'), hexToRgb('#ffffff'), hash2(Math.floor(u * 90), Math.floor(y * 90), 73));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
    ],
  },
  stripes: {
    id: 'stripes',
    name: 'Multicolour Stripes',
    swatch: 'linear-gradient(90deg,#e53935 0 16%,#fb8c00 16% 33%,#fdd835 33% 50%,#43a047 50% 66%,#1e88e5 66% 83%,#8e24aa 83% 100%)',
    finish: { roughness: 0.45, metalness: 0.0, clearcoat: 0.35 },
    layers: RAINBOW.map((c, i) => {
      const center = (i + 0.5) / 6;
      const hex = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'][i];
      return layer(
        ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple'][i],
        hex,
        0.8,
        (u) => Math.abs(u - center) * 6 * 0.95,
        (u, y, out) => {
          const cc = mixRgb(c, hexToRgb('#ffffff'), noise2(u, y, 5, 5, 80 + i) * 0.12);
          out[0] = cc[0]; out[1] = cc[1]; out[2] = cc[2];
        },
      );
    }),
  },
  gold: {
    id: 'gold',
    name: 'Metallic Gold Speckles',
    swatch: 'radial-gradient(circle at 40% 40%, #f3d27a 0%, #d4af37 22%, #2b2b2e 55%, #d4af37 82%, #232326 100%)',
    finish: { roughness: 0.34, metalness: 0.85, clearcoat: 0.4 },
    layers: [
      layer('Charcoal base', '#26262a', 1.1, (_u, y) => y, (u, y, out) => {
        const c = mixRgb(hexToRgb('#1d1d20'), hexToRgb('#333338'), noise2(u, y, 8, 8, 83));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
      layer('Gold speckles', '#d4af37', 1.6, (u, y) => dotField(u, y, 64, 64, 89, 0.46), (u, y, out) => {
        const sparkle = hash2(Math.floor(u * 260), Math.floor(y * 260), 97);
        const c = mixRgb(hexToRgb('#a87f1f'), hexToRgb('#f6dd8f'), clamp01(sparkle * 1.4));
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      }),
    ],
  },
  rainbow: {
    id: 'rainbow',
    name: 'Rainbow Gradient',
    swatch: 'linear-gradient(180deg,#e53935,#fb8c00,#fdd835,#43a047,#1e88e5,#8e24aa)',
    finish: { roughness: 0.3, metalness: 0.05, clearcoat: 0.7 },
    layers: RAINBOW.map((c, i) => {
      const next = RAINBOW[Math.min(RAINBOW.length - 1, i + 1)];
      const hex = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'][i];
      return layer(
        ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple'][i],
        hex,
        0.85,
        (_u, y) => {
          const lo = i / 6;
          const hi = (i + 1) / 6;
          if (y < lo || y > hi) return 2;
          return (y - lo) * 6;
        },
        (_u, y, out) => {
          const t = clamp01(y * 6 - i);
          const cc = mixRgb(c, next, t);
          out[0] = cc[0]; out[1] = cc[1]; out[2] = cc[2];
        },
      );
    }),
  },
};

export const PATTERN_ORDER = Object.keys(PATTERN_DEFS);

export function getPattern(id: string): PatternDef {
  return PATTERN_DEFS[id] ?? PATTERN_DEFS.orange_blue;
}

/** Precompute a layer's reveal field on a mask grid (pure, testable). */
export function computeFieldArray(layerDef: PatternLayer, res: number): Float32Array {
  const out = new Float32Array(res * res);
  for (let y = 0; y < res; y++) {
    const v = (y + 0.5) / res;
    for (let x = 0; x < res; x++) {
      out[y * res + x] = layerDef.field((x + 0.5) / res, v);
    }
  }
  return out;
}

/** Render one layer's colours into an RGBA pixel buffer (pure, testable). */
export function renderLayerPixels(layerDef: PatternLayer, res: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(res * res * 4);
  const rgb: Rgb = [0, 0, 0];
  for (let y = 0; y < res; y++) {
    const v = (y + 0.5) / res;
    for (let x = 0; x < res; x++) {
      const u = (x + 0.5) / res;
      layerDef.colorAt(u, v, rgb);
      const o = (y * res + x) * 4;
      out[o] = rgb[0];
      out[o + 1] = rgb[1];
      out[o + 2] = rgb[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Progressive painter: owns the canvases that become the object's texture.
 * Layers are composited in order; `applyProgress` reveals more of the
 * active layer each call and reports whether anything changed.
 */
export class PatternPainter {
  readonly canvas: HTMLCanvasElement;
  private readonly def: PatternDef;
  private readonly size: number;
  private readonly maskRes: number;
  private readonly paintedCtx: CanvasRenderingContext2D;
  private readonly maskCanvas: HTMLCanvasElement;
  private readonly maskCtx: CanvasRenderingContext2D;
  private readonly layerCanvas: HTMLCanvasElement;
  private readonly layerCtx: CanvasRenderingContext2D;
  private readonly tmpCanvas: HTMLCanvasElement;
  private readonly tmpCtx: CanvasRenderingContext2D;
  private field: Float32Array | null = null;
  private lastProgress = -1;

  constructor(def: PatternDef, size = 1024, maskRes = 512) {
    this.def = def;
    this.size = size;
    this.maskRes = maskRes;
    const make = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    };
    this.canvas = make(size, size);
    this.paintedCtx = this.canvas.getContext('2d')!;
    this.maskCanvas = make(maskRes, maskRes);
    this.maskCtx = this.maskCanvas.getContext('2d')!;
    this.layerCanvas = make(size, size);
    this.layerCtx = this.layerCanvas.getContext('2d')!;
    this.tmpCanvas = make(size, size);
    this.tmpCtx = this.tmpCanvas.getContext('2d')!;
    this.reset();
  }

  /** Back to plain white primer, ready for layer 0. */
  reset(): void {
    this.paintedCtx.save();
    this.paintedCtx.globalCompositeOperation = 'source-over';
    this.paintedCtx.fillStyle = '#f4f1ea';
    this.paintedCtx.fillRect(0, 0, this.size, this.size);
    // A whisper of primer texture so the unpainted object is not dead flat.
    this.paintedCtx.fillStyle = 'rgba(120,110,90,0.05)';
    for (let i = 0; i < 900; i++) {
      const x = hash2(i, 7, 101) * this.size;
      const y = hash2(i, 13, 103) * this.size;
      this.paintedCtx.fillRect(x, y, 3, 3);
    }
    this.paintedCtx.restore();
    this.field = null;
    this.lastProgress = -1;
  }

  /** Prepare layer `index`: render its colours + reveal field once. */
  beginLayer(index: number): void {
    const layerDef = this.def.layers[index];
    if (!layerDef) return;
    const pixels = renderLayerPixels(layerDef, this.size);
    const img = this.layerCtx.createImageData(this.size, this.size);
    img.data.set(pixels);
    this.layerCtx.putImageData(img, 0, 0);
    this.field = computeFieldArray(layerDef, this.maskRes);
    this.lastProgress = -1;
  }

  /** Reveal the active layer up to `progress` (0..1). True if it changed. */
  applyProgress(progress: number): boolean {
    if (!this.field) return false;
    const p = clamp01(progress);
    if (Math.abs(p - this.lastProgress) < 0.0015) return false;
    this.lastProgress = p;

    const res = this.maskRes;
    const img = this.maskCtx.createImageData(res, res);
    const data = img.data;
    const feather = 0.05;
    for (let i = 0; i < res * res; i++) {
      const f = this.field[i];
      const a = clamp01((p - f) / feather + 0.5);
      const o = i * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = Math.round(a * 255);
    }
    this.maskCtx.putImageData(img, 0, 0);

    // tmp = layer colours masked to the revealed region, painted over.
    this.tmpCtx.save();
    this.tmpCtx.globalCompositeOperation = 'source-over';
    this.tmpCtx.clearRect(0, 0, this.size, this.size);
    this.tmpCtx.drawImage(this.layerCanvas, 0, 0);
    this.tmpCtx.globalCompositeOperation = 'destination-in';
    this.tmpCtx.drawImage(this.maskCanvas, 0, 0, this.size, this.size);
    this.tmpCtx.restore();

    this.paintedCtx.save();
    this.paintedCtx.globalCompositeOperation = 'source-over';
    this.paintedCtx.drawImage(this.tmpCanvas, 0, 0);
    this.paintedCtx.restore();
    return true;
  }

  dispose(): void {
    this.field = null;
  }
}
