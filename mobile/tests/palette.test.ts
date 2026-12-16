import { describe, expect, it } from 'vitest';
import { appColors, paletteIds, parsePalette, parseThemeMode, resolveColorScheme } from '../src/palette';
import { parseReaderPrefs, readerPalettes, readerThemes, resolveReaderPalette } from '../src/readerModel';

function luminance(hex: string) {
  const weights = [0.2126, 0.7152, 0.0722];
  return weights.reduce((value, weight, index) => {
    const channel = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
    return value + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
}

function contrast(a: string, b: string) {
  const light = luminance(a), dark = luminance(b);
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
}

describe('application appearance', () => {
  it('defaults to Amber, preserves saved accents and respects the selected screen mode', () => {
    expect(parsePalette(null)).toBe('vanilla');
    expect(parsePalette('sage')).toBe('vanilla');
    expect(parsePalette('constructor')).toBe('vanilla');
    expect(parsePalette('classic')).toBe('classic');
    expect(parsePalette('vanilla')).toBe('vanilla');
    expect(resolveColorScheme(parseThemeMode(null), 'dark')).toBe('light');
    expect(resolveColorScheme(parseThemeMode('system'), 'dark')).toBe('dark');
    expect(resolveColorScheme('system', 'unspecified')).toBe('light');
    expect(resolveColorScheme(parseThemeMode('light'), 'dark')).toBe('light');
    expect(resolveColorScheme(parseThemeMode('dark'), 'light')).toBe('dark');
  });

  it.each(paletteIds)('gives %s accessible text, states, and controls in both modes', id => {
    for (const scheme of ['light', 'dark'] as const) {
      const c = appColors(id, scheme);
      const surfaces = ['background', 'surface', 'surfaceSecondary', 'surfaceRaised', 'inputSurface',
        'modalSurface', 'navigationSurface', 'pressedSurface', 'selectedSurface', 'disabledSurface'] as const;
      const foregrounds = ['textPrimary', 'textSecondary', 'textHelper', 'placeholder', 'textDisabled',
        'accent', 'accentSecondary', 'success', 'error', 'warning', 'info'] as const;
      for (const surface of surfaces) {
        for (const foreground of foregrounds) {
          expect(contrast(c[foreground], c[surface]), `${scheme}: ${foreground} / ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
        for (const icon of ['iconPrimary', 'iconSecondary'] as const) {
          expect(contrast(c[icon], c[surface]), `${scheme}: ${icon} / ${surface}`).toBeGreaterThanOrEqual(3);
        }
        for (const border of ['inputBorder', 'focusBorder', 'selectedBorder'] as const) {
          expect(contrast(c[border], c[surface]), `${scheme}: ${border} / ${surface}`).toBeGreaterThanOrEqual(3);
        }
      }
      expect(contrast(c.onAccent, c.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.onAccent, c.accentPressed)).toBeGreaterThanOrEqual(4.5);
      for (const status of ['success', 'error', 'warning', 'info'] as const) {
        const surface = c[`${status}Surface`];
        expect(contrast(c[status], surface), `${scheme}: ${status} feedback`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.textPrimary, surface)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(c.accent, c.errorSurface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('uses independent reading themes and preserves a stored independent Sepia choice', () => {
    expect(parseReaderPrefs(null).theme).toBe('paper');
    expect(parseReaderPrefs('{"theme":"system"}').theme).toBe('paper');
    expect(parseReaderPrefs('{"theme":"dark"}').theme).toBe('night');
    expect(parseReaderPrefs('{"theme":"sepia","size":25}')).toMatchObject({ theme: 'sepia', size: 25 });
    expect(resolveReaderPalette('system', 'sky', true).colors).toBe(readerPalettes.paper);
    for (const { id } of readerThemes) expect(resolveReaderPalette(id, 'lilac', true).colors).toBe(readerPalettes[id]);
  });

  it.each(readerThemes)('keeps %s readable across text, controls and panels', ({ id }) => {
    const { paper, panel, toolbar, soft, selection, ink, muted, accent, onAccent, marker, bookmark } = readerPalettes[id];
    for (const background of [paper, panel, toolbar, soft]) {
      for (const foreground of [ink, muted, accent]) expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(ink, selection)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(onAccent, accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(marker, paper)).toBeGreaterThanOrEqual(3);
    expect(contrast(bookmark, paper)).toBeGreaterThanOrEqual(3);
  });

  it('keeps neutral surfaces stable when users switch accents and distinguishes those surfaces in each mode', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const byAccent = paletteIds.map(id => appColors(id, scheme));
      for (const role of ['background', 'surface', 'surfaceSecondary', 'inputSurface', 'modalSurface', 'navigationSurface', 'textPrimary'] as const) {
        expect(new Set(byAccent.map(colors => colors[role])).size).toBe(1);
      }
      expect(new Set(byAccent.map(colors => colors.accent)).size).toBe(paletteIds.length);
      expect(new Set(byAccent.map(colors => colors.selectedSurface)).size).toBe(paletteIds.length);
      const c = appColors('classic', scheme);
      expect(new Set([c.background, c.surface, c.surfaceSecondary, c.navigationSurface]).size).toBe(4);
      expect(appColors('classic', scheme)).toBe(appColors('classic', scheme));
    }
  });
});
