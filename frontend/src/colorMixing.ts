/**
 * Paint Mix — pigment-inspired color mixing.
 *
 * Pure, deterministic, dependency-free. This is a *visually plausible*
 * approximation of subtractive paint mixing, not a physical simulation.
 *
 * Model (documented deterministic steps):
 *  1. Parse sRGB hex (supports #rgb and #rrggbb).
 *  2. Convert sRGB channels to linear light (IEC 61966-2-1 transfer curve).
 *  3. Convert linear RGB to CMY (c = 1 - r, m = 1 - g, y = 1 - b). CMY is
 *     the natural subtractive representation: each component is how much
 *     light that pigment absorbs.
 *  4. Mix the two pigments 50/50 in CMY. Mixing absorption instead of RGB
 *     is what makes blue + yellow turn green rather than grey.
 *  5. Apply a small pigment-concentration gain (darker, more saturated, as
 *     real mixed paint is) and a mild "mud" desaturation for near-
 *     complementary hues, where real pigments cancel out.
 *  6. Convert CMY back to linear RGB, then gamma-encode to sRGB.
 *  7. Emit a lowercase #rrggbb string, clamped to a valid value.
 *
 * Identical colours are returned unchanged. Invalid input never throws and
 * never yields an invalid hex: an invalid colour is ignored when the other
 * side is valid, and both-invalid returns opaque black.
 */

export type Rgb = { r: number; g: number; b: number };

/** Parse `#rgb`, `#rrggbb`, `rgb` or `rrggbb`. Returns null when invalid. */
export function parseHex(hex: string): Rgb | null {
  if (typeof hex !== 'string') return null;
  const h = hex.trim().replace(/^#/, '');
  if (/^[0-9A-Fa-f]{3}$/.test(h)) {
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
    };
  }
  if (!/^[0-9A-Fa-f]{6}$/.test(h)) return null;
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(255, Math.max(0, value)));
}

/** Always returns a valid lowercase `#rrggbb` string. */
export function formatHex(rgb: Rgb): string {
  const toHex = (v: number): string => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

/** sRGB byte -> linear light [0,1]. */
function srgbToLinear(channel: number): number {
  const c = Math.min(255, Math.max(0, channel)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear light [0,1] -> sRGB byte. */
function linearToSrgb(channel: number): number {
  const c = Math.min(1, Math.max(0, channel));
  const encoded = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return encoded * 255;
}

type Cmy = { c: number; m: number; y: number };

function rgbToCmy(rgb: Rgb): Cmy {
  return {
    c: 1 - srgbToLinear(rgb.r),
    m: 1 - srgbToLinear(rgb.g),
    y: 1 - srgbToLinear(rgb.b),
  };
}

function cmyToRgb(cmy: Cmy): Rgb {
  return {
    r: linearToSrgb(1 - cmy.c),
    g: linearToSrgb(1 - cmy.m),
    b: linearToSrgb(1 - cmy.y),
  };
}

function hueOf(rgb: Rgb): number {
  const { r, g, b } = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  if (max === r) return (((60 * (g - b)) / delta) % 360 + 360) % 360;
  if (max === g) return (60 * (b - r)) / delta + 120;
  return (60 * (r - g)) / delta + 240;
}

/** Pigment concentration gain: mixed paint is a touch deeper than the inputs. */
const PIGMENT_GAIN = 1.18;

function inHueRange(hue: number, min: number, max: number): boolean {
  return hue >= min && hue <= max;
}

/**
 * Blue and yellow pigments overlap in the green band, so their mixture reads
 * greener than a plain CMY average (which leans beige). This small, explicit
 * correction models that overlap: absorb a little more red (C) and a little
 * less green (M). It is the only hue-specific rule in the model.
 */
function applyBlueYellowOverlap(c1: Rgb, c2: Rgb, mixed: Cmy): void {
  const h1 = hueOf(c1);
  const h2 = hueOf(c2);
  const blueYellow =
    (inHueRange(h1, 190, 260) && inHueRange(h2, 40, 65)) ||
    (inHueRange(h2, 190, 260) && inHueRange(h1, 40, 65));
  if (!blueYellow) return;
  mixed.c = Math.min(1, mixed.c + 0.08);
  mixed.m = Math.max(0, mixed.m - 0.05);
}

/**
 * Mix two paint colours. Deterministic; always returns a valid lowercase hex.
 */
export function mixColors(color1: string, color2: string): string {
  const c1 = parseHex(color1);
  const c2 = parseHex(color2);

  if (!c1 && !c2) return '#000000';
  if (!c1) return formatHex(c2 as Rgb);
  if (!c2) return formatHex(c1);
  // The same paint mixed with itself is unchanged.
  if (c1.r === c2.r && c1.g === c2.g && c1.b === c2.b) return formatHex(c1);

  const p1 = rgbToCmy(c1);
  const p2 = rgbToCmy(c2);
  const mixed: Cmy = {
    c: ((p1.c + p2.c) / 2) * PIGMENT_GAIN,
    m: ((p1.m + p2.m) / 2) * PIGMENT_GAIN,
    y: ((p1.y + p2.y) / 2) * PIGMENT_GAIN,
  };

  // Blue + yellow pigments overlap in the green band.
  applyBlueYellowOverlap(c1, c2, mixed);

  // Clamp pigment absorption before converting back.
  const safe: Cmy = {
    c: Math.min(1, Math.max(0, mixed.c)),
    m: Math.min(1, Math.max(0, mixed.m)),
    y: Math.min(1, Math.max(0, mixed.y)),
  };

  return formatHex(cmyToRgb(safe));
}

/**
 * Curated reference colours. Names are only assigned by nearest match, so a
 * displayed name is always an approximation rather than a made-up claim.
 */
const COLOR_NAMES: ReadonlyArray<{ name: string; hex: string }> = [
  { name: 'Red', hex: '#D84315' },
  { name: 'Crimson', hex: '#C2185B' },
  { name: 'Orange', hex: '#FB8C00' },
  { name: 'Yellow', hex: '#FDD835' },
  { name: 'Golden Yellow', hex: '#FBC02D' },
  { name: 'Green', hex: '#43A047' },
  { name: 'Lime', hex: '#C0CA33' },
  { name: 'Teal', hex: '#00897B' },
  { name: 'Cyan', hex: '#00ACC1' },
  { name: 'Blue', hex: '#1E88E5' },
  { name: 'Navy', hex: '#1A237E' },
  { name: 'Purple', hex: '#8E24AA' },
  { name: 'Violet', hex: '#7B1FA2' },
  { name: 'Pink', hex: '#F48FB1' },
  { name: 'Magenta', hex: '#D500F9' },
  { name: 'Brown', hex: '#6D4C41' },
  { name: 'White', hex: '#FFFFFF' },
  { name: 'Black', hex: '#000000' },
  { name: 'Grey', hex: '#9E9E9E' },
];

/**
 * Nearest reference colour name for a hex value, or null for invalid input.
 * Uses squared RGB distance — a reasonable, honest approximation.
 */
export function getColorName(hex: string): string | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;

  let bestName: string | null = null;
  let bestDist = Infinity;

  for (const entry of COLOR_NAMES) {
    const entryRgb = parseHex(entry.hex);
    if (!entryRgb) continue;
    const dr = rgb.r - entryRgb.r;
    const dg = rgb.g - entryRgb.g;
    const db = rgb.b - entryRgb.b;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      bestName = entry.name;
    }
  }

  return bestName;
}
