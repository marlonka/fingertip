import { create } from 'zustand';
import { TACTILE_CONSTANTS, type AppLocale, type ThemeId } from '@fingertip/shared';

export type SpeechVerbosity = 'concise' | 'detailed';
export type TactileDepthLayer = 'frame' | 'regions' | 'flow';

export interface A11yState {
  theme: ThemeId;
  locale: AppLocale;
  deviceShortEdgeMm: number;
  speechRate: number;
  verbosity: SpeechVerbosity;
  tactileDepth: TactileDepthLayer;
  setSpeechRate(rate: number): void;
  setVerbosity(v: SpeechVerbosity): void;
  setTactileDepth(depth: TactileDepthLayer): void;
}

const LOCKED_THEME: ThemeId = 'f13-signature';
const LOCKED_LOCALE: AppLocale = 'en';

const A11Y_STORAGE = {
  theme: 'ft.a11y.theme',
  locale: 'ft.a11y.locale',
  speechRate: 'ft.a11y.speechRate',
  verbosity: 'ft.a11y.verbosity',
  tactileDepth: 'ft.a11y.tactileDepth',
} as const;

const VERBOSITIES: readonly SpeechVerbosity[] = ['concise', 'detailed'];
const DEPTHS: readonly TactileDepthLayer[] = ['frame', 'regions', 'flow'];

const readStorage = (key: string): string | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage?.getItem(key) ?? null : null;
  } catch {
    return null;
  }
};

const writeStorage = (key: string, value: string): void => {
  try {
    if (typeof window !== 'undefined') window.localStorage?.setItem(key, value);
  } catch {
    // Ignore sandboxed/private storage errors.
  }
};

const normalizeSpeechRate = (rate: number): number => {
  const clamped = Number.isFinite(rate) ? Math.min(2.5, Math.max(0.8, rate)) : 1.0;
  return Math.round(clamped * 100) / 100;
};

const resolveDeviceShortEdgeMm = (): number => {
  if (typeof window !== 'undefined') {
    const parsed = Number(new URLSearchParams(window.location.search).get('mm') ?? '');
    if (Number.isFinite(parsed) && parsed >= 40 && parsed <= 260) return parsed;
    if (Math.min(window.innerWidth, window.innerHeight) >= 720) {
      return TACTILE_CONSTANTS.DEFAULT_TABLET_SHORT_EDGE_MM;
    }
  }
  return TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
};

// Always enforce F13 Signature light paper and English locale.
writeStorage(A11Y_STORAGE.theme, LOCKED_THEME);
writeStorage(A11Y_STORAGE.locale, LOCKED_LOCALE);
if (typeof document !== 'undefined' && document.documentElement) {
  document.documentElement.dataset.theme = LOCKED_THEME;
  document.documentElement.lang = LOCKED_LOCALE;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', 'light');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#FFFFFF');
}

const storedRate = readStorage(A11Y_STORAGE.speechRate);
const storedVerbosity = readStorage(A11Y_STORAGE.verbosity);
const storedDepth = readStorage(A11Y_STORAGE.tactileDepth);

export const useA11yStore = create<A11yState>((set) => ({
  theme: LOCKED_THEME,
  locale: LOCKED_LOCALE,
  deviceShortEdgeMm: resolveDeviceShortEdgeMm(),
  speechRate: storedRate?.trim() ? normalizeSpeechRate(Number(storedRate)) : 1.0,
  verbosity: VERBOSITIES.includes(storedVerbosity as SpeechVerbosity)
    ? (storedVerbosity as SpeechVerbosity)
    : 'concise',
  tactileDepth: DEPTHS.includes(storedDepth as TactileDepthLayer)
    ? (storedDepth as TactileDepthLayer)
    : 'regions',

  setSpeechRate(rate) {
    const speechRate = normalizeSpeechRate(rate);
    writeStorage(A11Y_STORAGE.speechRate, String(speechRate));
    set({ speechRate });
  },
  setVerbosity(v) {
    const verbosity: SpeechVerbosity = VERBOSITIES.includes(v) ? v : 'concise';
    writeStorage(A11Y_STORAGE.verbosity, verbosity);
    set({ verbosity });
  },
  setTactileDepth(depth) {
    const tactileDepth: TactileDepthLayer = DEPTHS.includes(depth) ? depth : 'regions';
    writeStorage(A11Y_STORAGE.tactileDepth, tactileDepth);
    set({ tactileDepth });
  },
}));
