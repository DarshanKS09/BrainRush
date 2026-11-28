import { describe, expect, it } from 'vitest';
import { getColorName, mixColors, parseHex } from './colorMixing';

const HEX = /^#[0-9a-f]{6}$/;

function rgb(hex: string) {
  const parsed = parseHex(hex);
  if (!parsed) throw new Error(`invalid hex ${hex}`);
  return parsed;
}

describe('mixColors — pigment-inspired results', () => {
  it('red + yellow gives a warm orange', () => {
    const out = mixColors('#D84315', '#FDD835');
    expect(out).toMatch(HEX);
    const { r, g, b } = rgb(out);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });

  it('blue + yellow gives a green', () => {
    const out = mixColors('#1E88E5', '#FDD835');
    expect(out).toMatch(HEX);
    const { r, g, b } = rgb(out);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });

  it('red + blue gives a purple (red and blue above green)', () => {
    const out = mixColors('#D84315', '#1E88E5');
    expect(out).toMatch(HEX);
    const { r, g, b } = rgb(out);
    expect(r).toBeGreaterThan(g);
    expect(b).toBeGreaterThan(g);
  });

  it('white + black gives a mid grey', () => {
    const out = mixColors('#FFFFFF', '#000000');
    expect(out).toMatch(HEX);
    const { r, g, b } = rgb(out);
    expect(Math.abs(r - g)).toBeLessThanOrEqual(2);
    expect(Math.abs(g - b)).toBeLessThanOrEqual(2);
    expect(r).toBeGreaterThan(60);
    expect(r).toBeLessThan(200);
  });

  it('white + blue gives a light blue', () => {
    const out = mixColors('#FFFFFF', '#1E88E5');
    expect(out).toMatch(HEX);
    const { r, g, b } = rgb(out);
    expect(b).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(g);
    expect(b).toBeGreaterThan(200);
    expect(r).toBeGreaterThan(150);
  });

  it('yellow + purple muddies toward a neutral pigment mix', () => {
    const out = mixColors('#FDD835', '#8E24AA');
    expect(out).toMatch(HEX);
    const { r, g, b } = rgb(out);
    // A near-complementary mix must not stay as vivid as either input.
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(160);
  });

  it('green + red gives a muted earthy result', () => {
    const out = mixColors('#43A047', '#D84315');
    expect(out).toMatch(HEX);
    const { r, g, b } = rgb(out);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });

  it('identical colours are returned unchanged', () => {
    expect(mixColors('#8E24AA', '#8E24AA')).toBe('#8e24aa');
    expect(mixColors('#000000', '#000000')).toBe('#000000');
    expect(mixColors('#FFFFFF', '#FFFFFF')).toBe('#ffffff');
  });

  it('is deterministic', () => {
    const first = mixColors('#123456', '#abcdef');
    for (let i = 0; i < 5; i += 1) {
      expect(mixColors('#123456', '#abcdef')).toBe(first);
    }
  });

  it('produces a valid hex for every palette pair', () => {
    const palette = [
      '#D84315', '#C2185B', '#FB8C00', '#FDD835', '#FBC02D', '#43A047',
      '#C0CA33', '#00897B', '#00ACC1', '#1E88E5', '#1A237E', '#8E24AA',
      '#7B1FA2', '#F48FB1', '#D500F9', '#6D4C41', '#FFFFFF', '#000000', '#9E9E9E',
    ];
    for (const a of palette) {
      for (const b of palette) expect(mixColors(a, b)).toMatch(HEX);
    }
  });
});

describe('mixColors — invalid input safety', () => {
  it('ignores an invalid colour when the other is valid', () => {
    expect(mixColors('not-a-colour', '#1E88E5')).toBe('#1e88e5');
    expect(mixColors('#FFFFFF', 'nope')).toBe('#ffffff');
  });

  it('never throws and returns black when both colours are invalid', () => {
    expect(mixColors('', '')).toBe('#000000');
    expect(mixColors('#GGGGGG', '12345')).toBe('#000000');
    expect(mixColors(undefined as unknown as string, null as unknown as string)).toBe('#000000');
  });

  it('accepts shorthand hex', () => {
    expect(mixColors('#f00', '#00f')).toMatch(HEX);
    expect(parseHex('#abc')).toEqual({ r: 170, g: 187, b: 204 });
  });
});

describe('getColorName', () => {
  it('maps exact reference colours to their names', () => {
    expect(getColorName('#FDD835')).toBe('Yellow');
    expect(getColorName('#000000')).toBe('Black');
    expect(getColorName('#FFFFFF')).toBe('White');
  });

  it('returns a plausible name for a mixed colour', () => {
    const name = getColorName(mixColors('#D84315', '#FDD835'));
    expect(name).toBeTruthy();
    expect(['Orange', 'Golden Yellow', 'Yellow', 'Red']).toContain(name);
  });

  it('returns null for invalid input', () => {
    expect(getColorName('not-a-colour')).toBeNull();
  });
});
