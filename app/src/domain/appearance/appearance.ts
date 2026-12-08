import { paletteTokens, type Palette, type ThemeColors } from '../../shared/themes.ts';
import type { AccentColors } from './accent-presets.ts';

/** Which colors the browser uses: those of the system, or always light or dark. */
export const colorModes = ['system', 'light', 'dark'] as const;

/** A color mode. */
export type ColorMode = (typeof colorModes)[number];

/** How much space the browser's controls take. */
export const densities = ['compact', 'normal', 'comfortable'] as const;

/** A density. */
export type Density = (typeof densities)[number];

/** How large the text of the browser's own UI is. */
export const textSizes = ['small', 'medium', 'large', 'larger'] as const;

/** A text size. */
export type TextSize = (typeof textSizes)[number];

/**
 * The sizes of each density, in CSS pixels: the toolbar, the tabs, the controls, the rows of
 * lists, and the spacing steps `--space-1` to `--space-7`.
 */
const densitySizes: Readonly<Record<Density, Readonly<Record<string, number>>>> = {
  compact: {
    'toolbar-height': 36,
    'tab-height': 32,
    'control-small': 24,
    'control-height': 28,
    'control-large': 32,
    'row-height': 44,
    ...spacing([4, 6, 8, 12, 16, 24, 32]),
  },
  normal: {
    'toolbar-height': 44,
    'tab-height': 36,
    'control-small': 28,
    'control-height': 32,
    'control-large': 36,
    'row-height': 52,
    ...spacing([4, 8, 12, 16, 24, 32, 48]),
  },
  comfortable: {
    'toolbar-height': 52,
    'tab-height': 44,
    'control-small': 32,
    'control-height': 36,
    'control-large': 44,
    'row-height': 60,
    ...spacing([6, 12, 16, 20, 32, 40, 56]),
  },
};

/**
 * A size of a density in CSS pixels, such as `control-large`, for what the browser process sizes
 * to fit a page of its own, such as a list in the overlay.
 * @param density - The density.
 * @param name - The name of the design token, without its dashes.
 */
export function densitySize(density: Density, name: string): number {
  return densitySizes[density][name] ?? 0;
}

/** The font sizes and line heights of each text size, in CSS pixels. */
const textSizeTokens: Readonly<Record<TextSize, Readonly<Record<string, number>>>> = {
  small: text([11, 12, 13, 14, 16, 20, 28], [18, 20, 24, 28, 36]),
  medium: text([12, 13, 14, 15, 17, 22, 30], [20, 20, 24, 28, 36]),
  large: text([13, 14, 15, 16, 18, 24, 32], [20, 24, 24, 32, 40]),
  larger: text([14, 15, 17, 18, 20, 26, 34], [24, 24, 28, 32, 44]),
};

/** The spacing tokens for the steps of a density. */
function spacing(steps: readonly number[]): Record<string, number> {
  return Object.fromEntries(steps.map((size, index) => [`space-${String(index + 1)}`, size]));
}

/** The font size and line height tokens of a text size, from the smallest to the largest. */
function text(sizes: readonly number[], lines: readonly number[]): Record<string, number> {
  const names = ['tiny', 'small', 'ui', 'large', 'larger', 'title', 'display'];
  const lineNames = ['ui', 'large', 'larger', 'title', 'display'];
  return Object.fromEntries([
    ...sizes.map((size, index) => [`font-size-${names[index] ?? ''}`, size]),
    ...lines.map((size, index) => [`line-height-${lineNames[index] ?? ''}`, size]),
  ]);
}

/**
 * The names of fonts that the browser may use as its font: letters, digits, spaces, dots,
 * hyphens and underscores, so a name can be quoted in a style sheet.
 */
export const fontNamePattern = /^[\p{L}\p{N} ._-]{0,64}$/u;

/**
 * The style sheet that applies the accent, the density, the text size and the font to the
 * browser's own pages. It sets design tokens only; `tokens.css` picks the accent of the
 * current color mode.
 * @param appearance - The colors of the accent, the density, the text size, the name of the
 *   font, where an empty name keeps the font of the system, and the colors of the theme,
 *   where none keep those of `tokens.css`.
 */
export function appearanceCss(appearance: {
  readonly accent: AccentColors;
  readonly density: Density;
  readonly textSize: TextSize;
  readonly font: string;
  readonly theme?: ThemeColors | undefined;
}): string {
  const accent = appearance.accent;
  const sizes = { ...densitySizes[appearance.density], ...textSizeTokens[appearance.textSize] };
  const tokens = Object.entries(sizes).map(([name, size]) => `--${name}:${String(size)}px`);
  const font = appearance.font.trim();
  if (font !== '' && fontNamePattern.test(font))
    tokens.push(`--font-ui:"${font}",var(--font-system)`);
  const theme = appearance.theme;
  // Two :root selectors outrank the defaults in tokens.css, whatever the order of sheets; a
  // private window is dark in both modes, so it gets the dark colors of the theme.
  return (
    `:root:root{--accent-light:${accent.light};--accent-dark:${accent.dark};` +
    (accent.secondary === undefined
      ? ''
      : `--accent-secondary-light:${accent.secondary.light};` +
        `--accent-secondary-dark:${accent.secondary.dark};`) +
    `${tokens.join(';')}${theme === undefined ? '' : `;${paletteCss(theme.light)}`}}` +
    (theme === undefined
      ? ''
      : `@media (prefers-color-scheme: dark){:root:root{${paletteCss(theme.dark)}}}` +
        `:root:root[data-private]{${paletteCss(theme.dark)}}`)
  );
}

/** The design tokens of a palette, as declarations. */
function paletteCss(palette: Palette): string {
  return paletteTokens.map((token) => `--${token}:${palette[token]}`).join(';');
}

/** The fonts that web pages use where they name none, by family; empty keeps Chromium's. */
export interface WebFonts {
  readonly standard: string;
  readonly serif: string;
  readonly sansSerif: string;
  readonly fixed: string;
}

/**
 * The web preferences that give a new web page the default fonts and the text size of the
 * settings; a font without a name keeps the one that Chromium picks.
 * @param fonts - The fonts of the settings.
 * @param size - The text size of the settings, in CSS pixels.
 */
export function webFontPreferences(
  fonts: WebFonts,
  size: number,
): {
  readonly defaultFontFamily: {
    readonly standard?: string;
    readonly serif?: string;
    readonly sansSerif?: string;
    readonly monospace?: string;
  };
  readonly defaultFontSize: number;
} {
  return {
    defaultFontFamily: {
      ...(fonts.standard === '' ? {} : { standard: fonts.standard }),
      ...(fonts.serif === '' ? {} : { serif: fonts.serif }),
      ...(fonts.sansSerif === '' ? {} : { sansSerif: fonts.sansSerif }),
      ...(fonts.fixed === '' ? {} : { monospace: fonts.fixed }),
    },
    defaultFontSize: size,
  };
}
