export const THEME_IDS = ['f13-signature'] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export interface ThemePalette {
  readonly id: ThemeId;
  readonly label: string;
  readonly labelDe: string;
  readonly colorScheme: 'light' | 'dark';
  readonly background: string;
  readonly surfaceStage: string;
  readonly surfaceInset: string;
  readonly surfaceEspresso: string;
  readonly foreground: string;
  readonly inkSecondary: string;
  readonly hairline: string;
  readonly hairlineWidthPx: number;
  readonly accent: string;
  readonly accentInk: string;
  readonly accentHover: string;
  readonly alertText: string;
  readonly alertBorder: string;
  readonly successText: string;
  readonly strokeScale: number;
  readonly fontWeightDefault: 400 | 500;
  readonly minBodyFontPx: number;
  readonly gridVisible: boolean;
  readonly screenCurtain: boolean;
}

export const F13_BRAND_SEED = {
  registerA: {
    background: '#FFFFFF',
    foreground: '#000000',
    muted: '#8C8C8C',
    hairline: '#8C8C8C',
    surfaceActive: '#F0F0F0',
    surfaceInset: '#F5F5F5',
    surfaceEspresso: '#222222',
    accent: '#FFCF22',
    accentHover: '#FFDC5E',
    disabled: '#D9D9D9',
    alert: '#FF1F17',
    alertTextAaa: '#B30000',
    success: '#0ABC39',
    successTextAaa: '#05661E',
    successDarkTextAaa: '#2CE65C',
    inkSecondaryAaa: '#595959',
    inkSecondaryOnStage: '#4D4D4D',
    inkSlate: '#020617',
    ruleLight: '#BFBFBF',
    metaOnDark: '#BFBFBF',
    scrim: 'rgba(0, 0, 0, 0.3)',
    gridLine: 'rgba(140, 140, 140, 0.16)',
  },
  registerB: {
    canvas: '#F8F9F7',
    tray: '#EFF0ED',
    paper: '#FBFCFA',
    plate: '#F4F5F2',
    ink: '#20231F',
    muted: '#434843',
    rule: '#D7DAD5',
    ruleToc: '#D4D9D2',
    promptBar: '#222521',
    accent: '#F6C537',
    handle: '#F2C65A',
    handleStroke: '#A6844A',
    celadonFill: '#D3D9D3',
    celadonStroke: '#62706A',
    goldFocal: '#E7B742',
  },
  geometry: {
    borderRadiusPx: 0,
    hairlinePx: 0.5,
    boxShadow: 'none',
    touchTargetMinPx: 48,
    dockHeightPx: 60,
    narrationStripHeightPx: 48,
    fiducialDotPx: {
      mobile: 6,
      desktop: 9,
      specimen: 6,
    },
    gridCellPx: {
      width: 96,
      height: 80,
    },
  },
  typography: {
    weights: [400, 500] as const,
    ascentOverride: '101%',
    descentOverride: '11.5%',
    lineGapOverride: '0%',
    tabularNums: true,
    allowMonospace: false,
    allowUppercase: false,
  },
  motion: {
    easeExpoOut: 'cubic-bezier(0.16, 1, 0.3, 1)',
    easeCubicOut: 'cubic-bezier(0.33, 1, 0.68, 1)',
    easeUi: 'cubic-bezier(0.4, 0, 0.2, 1)',
    easeOut: 'cubic-bezier(0, 0, 0.2, 1)',
    easeIn: 'cubic-bezier(0.4, 0, 1, 1)',
    instantMs: 0,
    fastMs: 150,
    fieldMs: 200,
    baseMs: 300,
    tickerMs: 600,
    accordionMs: 700,
    drawMs: 900,
    chainMs: 1200,
  },
  invariants: {
    focusRingOuter: '#000000',
    focusRingInner: '#FFCF22',
    focusRingWidthPx: 2,
    brailleExportInk: '#000000',
    yellowBudgetMaxPct: 5,
    allowEmojis: false,
    allowExclamationMarks: false,
  },
  themes: {
    'f13-signature': {
      id: 'f13-signature',
      label: 'F13 Signature',
      labelDe: 'F13 Signatur',
      colorScheme: 'light',
      background: '#FFFFFF',
      surfaceStage: '#F0F0F0',
      surfaceInset: '#F5F5F5',
      surfaceEspresso: '#222222',
      foreground: '#000000',
      inkSecondary: '#595959',
      hairline: '#8C8C8C',
      hairlineWidthPx: 0.5,
      accent: '#FFCF22',
      accentInk: '#000000',
      accentHover: '#FFDC5E',
      alertText: '#B30000',
      alertBorder: '#FF1F17',
      successText: '#05661E',
      strokeScale: 1.0,
      fontWeightDefault: 400,
      minBodyFontPx: 12,
      gridVisible: true,
      screenCurtain: false,
    },
  } satisfies Record<ThemeId, ThemePalette>,
} as const;
