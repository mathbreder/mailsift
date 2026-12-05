import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const POPUP_DIR = fileURLToPath(new URL('../../../src/ui/popup/', import.meta.url));
const ROOT_DIR = fileURLToPath(new URL('../../../', import.meta.url));

const designSystem = readFileSync(`${POPUP_DIR}design-system.css`, 'utf8');
const popupCss = readFileSync(`${POPUP_DIR}popup.css`, 'utf8');
const viteConfig = readFileSync(`${ROOT_DIR}vite.config.ts`, 'utf8');

const DARK_BLOCK = /:root\s*\{([^}]*)\}/;
const LIGHT_BLOCK = /@media \(prefers-color-scheme: light\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}/;

function declarations(block: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    map.set(match[1], match[2].trim());
  }
  return map;
}

const darkTokens = declarations(DARK_BLOCK.exec(designSystem)?.[1] ?? '');
const lightTokens = declarations(LIGHT_BLOCK.exec(designSystem)?.[1] ?? '');
const allTokens = new Map([...darkTokens, ...lightTokens]);

const COLOR_TOKENS = [
  'bg',
  'surface',
  'surface-hover',
  'border',
  'border-control',
  'text',
  'text-secondary',
  'text-muted',
  'on-primary',
  'primary',
  'danger',
  'success',
  'warning',
  'focus-ring',
] as const;

const SPACE_TOKENS = ['space-1', 'space-2', 'space-3', 'space-4', 'space-5', 'space-6', 'space-7', 'space-8', 'space-9'];
const FONT_SIZE_TOKENS = ['fs-2xs', 'fs-xs', 'fs-sm', 'fs-md', 'fs-base', 'fs-lg', 'fs-xl', 'fs-icon'];
const RADIUS_TOKENS = ['radius-sm', 'radius-md', 'radius', 'radius-pill'];

type Rgba = { r: number; g: number; b: number; a: number };

function parseColor(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(value);
  if (rgba) {
    return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: Number(rgba[4]) };
  }
  throw new Error(`Unsupported color token value: ${value}`);
}

function colorOf(name: string, tokens: Map<string, string>): Rgba {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`Missing token --${name}`);
  return parseColor(value);
}

function composite(top: Rgba, below: Rgba): Rgba {
  const a = top.a;
  return {
    r: a * top.r + (1 - a) * below.r,
    g: a * top.g + (1 - a) * below.g,
    b: a * top.b + (1 - a) * below.b,
    a: 1,
  };
}

function luminance(c: Rgba): number {
  const [r, g, b] = [c.r, c.g, c.b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`Rule not found: ${selector}`);
  return match[1];
}

function pxOf(value: string): number {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
  if (!match) throw new Error(`Expected px value, got ${value}`);
  return Number(match[1]);
}

const THEMES: ReadonlyArray<readonly [string, Map<string, string>]> = [
  ['escuro', darkTokens],
  ['claro', lightTokens],
];

describe('design-system.css tokens', () => {
  it('defines the color, spacing, typography, radius and target tokens in the dark theme', () => {
    for (const name of COLOR_TOKENS) expect(darkTokens.has(name), `--${name}`).toBe(true);
    for (const name of [...SPACE_TOKENS, ...FONT_SIZE_TOKENS, ...RADIUS_TOKENS, 'font', 'font-mono', 'target-min']) {
      expect(darkTokens.has(name), `--${name}`).toBe(true);
    }
  });

  it('redefines every color token in the light theme, so both themes stay in parity', () => {
    expect(lightTokens.size).toBeGreaterThan(0);
    for (const name of COLOR_TOKENS) expect(lightTokens.has(name), `--${name} (claro)`).toBe(true);
  });

  it('keeps the interactive target minimum at 32px or more', () => {
    expect(pxOf(darkTokens.get('target-min') ?? '')).toBeGreaterThanOrEqual(32);
  });

  it('declares a light theme that follows the operating system preference', () => {
    expect(designSystem).toMatch(/@media \(prefers-color-scheme: light\)/);
    expect(designSystem).toMatch(/color-scheme:\s*dark;/);
    expect(designSystem).toMatch(/color-scheme:\s*light;/);
  });

  it('respects reduced motion by disabling transitions', () => {
    expect(designSystem).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });

  it('defines every var() used by popup.css and design-system.css', () => {
    const used = new Set<string>();
    for (const css of [designSystem, popupCss]) {
      for (const match of css.matchAll(/var\(--([\w-]+)\)/g)) used.add(match[1]);
    }
    const missing = [...used].filter((name) => !allTokens.has(name));
    expect(missing).toEqual([]);
  });

  it('uses only tokens for font sizes in popup.css', () => {
    const literalFontSizes = [...popupCss.matchAll(/font-size:\s*([^;]+);/g)]
      .map((m) => m[1].trim())
      .filter((value) => !value.startsWith('var(--'));
    expect(literalFontSizes).toEqual([]);
  });

  it('keeps colors out of popup.css, which must consume tokens only', () => {
    expect(popupCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(popupCss).not.toMatch(/rgba?\(/);
  });
});

describe('focus and keyboard visibility', () => {
  it('draws a visible focus ring with the focus token on keyboard focus', () => {
    expect(designSystem).toMatch(
      /button:focus-visible[\s\S]*?outline:\s*var\(--focus-ring-width\)\s*solid\s*var\(--focus-ring\)/
    );
  });

  it('never removes the outline, in either stylesheet', () => {
    expect(designSystem).not.toMatch(/outline:\s*(none|0)\b/);
    expect(popupCss).not.toMatch(/outline:\s*(none|0)\b/);
  });
});

describe('base components', () => {
  it.each([
    ['.btn'],
    ['.field__input,\n.field__select'],
    ['.field__toggle'],
  ])('gives %s a minimum target size of var(--target-min)', (selector) => {
    expect(ruleBody(designSystem, selector)).toMatch(/min-height:\s*var\(--target-min\)/);
  });

  it('defines the card and state components used by the popup markup', () => {
    expect(designSystem).toMatch(/\n\.card \{/);
    expect(designSystem).toMatch(/\n\.state \{/);
    expect(designSystem).toMatch(/\n\.state__desc \{/);
  });

  it('keeps the tab buttons and email chip removal above the target minimum', () => {
    expect(ruleBody(popupCss, '.tab-btn')).toMatch(/min-height:\s*var\(--target-min\)/);
    expect(ruleBody(popupCss, '.settings__email-remove')).toMatch(/min-width:\s*var\(--target-min\)/);
  });
});

describe('responsive rules for the narrow popup and the full window', () => {
  it('adds a narrow-popup breakpoint and a full-window breakpoint to popup.css', () => {
    expect(popupCss).toMatch(/@media \(max-width: 480px\)/);
    expect(popupCss).toMatch(/@media \(min-width: 720px\)/);
  });

  it('caps the content width on wide windows', () => {
    expect(allTokens.get('content-max-width')).toBe('960px');
    expect(popupCss).toMatch(/#app \{[^}]*max-width:\s*var\(--content-max-width\)/);
  });
});

describe('contrast of the design tokens (WCAG 2.x)', () => {
  const TEXT_AA = 4.5;
  const NON_TEXT_AA = 3;

  it.each(THEMES)('meets 4.5:1 for text on the %s theme surfaces', (_theme, tokens) => {
    const surfaces: Array<[string, Rgba]> = [
      ['bg', colorOf('bg', tokens)],
      ['surface', colorOf('surface', tokens)],
      ['surface-hover', colorOf('surface-hover', tokens)],
    ];
    const foregrounds = ['text', 'text-secondary', 'text-muted', 'primary', 'danger', 'success', 'warning'] as const;
    for (const fg of foregrounds) {
      for (const [surfaceName, surfaceColor] of surfaces) {
        const ratio = contrast(colorOf(fg, tokens), surfaceColor);
        expect(ratio, `--${fg} on ${surfaceName}`).toBeGreaterThanOrEqual(TEXT_AA);
      }
    }
  });

  it.each(THEMES)('meets 4.5:1 for text on tinted badges and buttons (%s theme)', (_theme, tokens) => {
    const surface = colorOf('surface', tokens);
    const tinted: ReadonlyArray<readonly [string, string]> = [
      ['primary', 'tint-primary'],
      ['text-secondary', 'tint-primary'],
      ['danger', 'tint-danger'],
      ['danger', 'tint-danger-strong'],
      ['danger', 'tint-danger-hover'],
      ['danger', 'tint-danger-soft'],
      ['warning', 'tint-warning'],
      ['success', 'tint-success'],
      ['success', 'tint-success-hover'],
      ['text-secondary', 'tint-neutral'],
    ];
    for (const [fgName, tintName] of tinted) {
      const background = composite(colorOf(tintName, tokens), surface);
      const ratio = contrast(colorOf(fgName, tokens), background);
      expect(ratio, `--${fgName} on --${tintName} over surface`).toBeGreaterThanOrEqual(TEXT_AA);
    }
  });

  it.each(THEMES)('meets 4.5:1 for the primary button label (%s theme)', (_theme, tokens) => {
    expect(contrast(colorOf('on-primary', tokens), colorOf('primary', tokens))).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it.each(THEMES)('meets 3:1 for control borders and focus rings (%s theme)', (_theme, tokens) => {
    const bg = colorOf('bg', tokens);
    const surface = colorOf('surface', tokens);
    for (const surfaceColor of [bg, surface]) {
      expect(contrast(colorOf('border-control', tokens), surfaceColor)).toBeGreaterThanOrEqual(NON_TEXT_AA);
      expect(contrast(colorOf('focus-ring', tokens), surfaceColor)).toBeGreaterThanOrEqual(NON_TEXT_AA);
    }
  });
});

describe('build wiring', () => {
  it('copies design-system.css into dist/ alongside popup.css', () => {
    expect(viteConfig).toMatch(/design-system\.css/);
    expect(viteConfig).toMatch(/copyFileSync\(resolve\(srcDir, 'ui', 'popup', 'design-system\.css'\)/);
  });
});
