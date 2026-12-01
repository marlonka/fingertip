export const THEME_IDS = ['f13-signature'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export interface ThemePalette {
  readonly id: ThemeId;
  readonly label: string;
  readonly colorScheme: 'light' | 'dark';
  readonly background: string;
  readonly foreground: string;
  readonly accent: string;
}

export const F13_BRAND_SEED = {
  registerA: {
    background: '#FFFFFF',
    foreground: '#000000',
    hairline: '#8C8C8C',
    accent: '#FFCF22',
  },
  themes: {
    'f13-signature': {
      id: 'f13-signature',
      label: 'F13 Signature',
      colorScheme: 'light',
      background: '#FFFFFF',
      foreground: '#000000',
      accent: '#FFCF22',
    },
  } satisfies Record<ThemeId, ThemePalette>,
} as const;
