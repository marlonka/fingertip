import { create } from 'zustand';
import {
  TACTILE_CONSTANTS,
  type AppLocale,
  type ThemeId,
} from '@fingertip/shared';

export type SpeechVerbosity = 'concise' | 'detailed';
export type TactileDepthLayer = 'frame' | 'regions' | 'flow';

export interface A11yState {
  theme: ThemeId;
  locale: AppLocale;
  regionListMode: boolean;
  vectorPhotoBlend: number;
  reducedMotion: boolean;
  drawerOpen: boolean;
  judgeUnlocked: boolean;
  judgeRequired: boolean;
  deviceShortEdgeMm: number;
  speechRate: number;
  verbosity: SpeechVerbosity;
  tactileDepth: TactileDepthLayer;
  setLocale(l: AppLocale): void;
  setRegionListMode(v: boolean): void;
  setVectorPhotoBlend(v: number): void;
  setDrawerOpen(v: boolean): void;
  setJudgeStatus(required: boolean, unlocked: boolean): void;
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

const SPEECH_VERBOSITY_VALUES: readonly SpeechVerbosity[] = ['concise', 'detailed'];
const TACTILE_DEPTH_VALUES: readonly TactileDepthLayer[] = ['frame', 'regions', 'flow'];

const MIN_SPEECH_RATE = 0.8;
const MAX_SPEECH_RATE = 2.5;
const DEFAULT_SPEECH_RATE = 1.0;

function safeStorageGet(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore private-mode / sandboxed storage errors.
  }
}

function isSpeechVerbosity(value: string | null): value is SpeechVerbosity {
  return value !== null && (SPEECH_VERBOSITY_VALUES as readonly string[]).includes(value);
}

function isTactileDepthLayer(value: string | null): value is TactileDepthLayer {
  return value !== null && (TACTILE_DEPTH_VALUES as readonly string[]).includes(value);
}

function clampRange(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function normalizeSpeechRate(rate: number): number {
  const clamped = clampRange(rate, MIN_SPEECH_RATE, MAX_SPEECH_RATE, DEFAULT_SPEECH_RATE);
  return Math.round(clamped * 100) / 100;
}

function applyF13SignatureThemeToDocument(): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = LOCKED_THEME;
    document.documentElement.lang = LOCKED_LOCALE;
    document
      .querySelector('meta[name="color-scheme"]')
      ?.setAttribute('content', 'light');
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', '#FFFFFF');
  }
}

function resolveInitialSpeechRate(): number {
  const stored = safeStorageGet(A11Y_STORAGE.speechRate);
  if (stored === null || stored.trim().length === 0) {
    return DEFAULT_SPEECH_RATE;
  }
  return normalizeSpeechRate(Number(stored));
}

function resolveInitialVerbosity(): SpeechVerbosity {
  const stored = safeStorageGet(A11Y_STORAGE.verbosity);
  return isSpeechVerbosity(stored) ? stored : 'concise';
}

function resolveInitialTactileDepth(): TactileDepthLayer {
  const stored = safeStorageGet(A11Y_STORAGE.tactileDepth);
  return isTactileDepthLayer(stored) ? stored : 'regions';
}

function resolveInitialDeviceShortEdgeMm(): number {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const mmRaw = params.get('mm');
    if (mmRaw !== null && mmRaw.trim().length > 0) {
      const parsed = Number(mmRaw);
      if (Number.isFinite(parsed) && parsed >= 40 && parsed <= 260) {
        return parsed;
      }
    }
    const shortPx = Math.min(window.innerWidth, window.innerHeight);
    if (shortPx >= 720) {
      return TACTILE_CONSTANTS.DEFAULT_TABLET_SHORT_EDGE_MM;
    }
  }
  return TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
}

function resolveInitialReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Always enforce F13 Signature Contrast light paper and English locale.
safeStorageSet(A11Y_STORAGE.theme, LOCKED_THEME);
safeStorageSet(A11Y_STORAGE.locale, LOCKED_LOCALE);
applyF13SignatureThemeToDocument();

export const useA11yStore = create<A11yState>((set) => ({
  theme: LOCKED_THEME,
  locale: LOCKED_LOCALE,
  regionListMode: false,
  vectorPhotoBlend: 0,
  reducedMotion: resolveInitialReducedMotion(),
  drawerOpen: false,
  judgeUnlocked: false,
  judgeRequired: false,
  deviceShortEdgeMm: resolveInitialDeviceShortEdgeMm(),
  speechRate: resolveInitialSpeechRate(),
  verbosity: resolveInitialVerbosity(),
  tactileDepth: resolveInitialTactileDepth(),

  setLocale(_l: AppLocale) {
    safeStorageSet(A11Y_STORAGE.locale, LOCKED_LOCALE);
    set({ locale: LOCKED_LOCALE });
  },

  setRegionListMode(v: boolean) {
    set({ regionListMode: Boolean(v) });
  },

  setVectorPhotoBlend(v: number) {
    set({ vectorPhotoBlend: clampRange(Math.round(v), 0, 100, 0) });
  },

  setDrawerOpen(_v: boolean) {
    set({ drawerOpen: false });
  },

  setJudgeStatus(required: boolean, unlocked: boolean) {
    set({
      judgeRequired: Boolean(required),
      judgeUnlocked: Boolean(unlocked),
    });
  },

  setSpeechRate(rate: number) {
    const next = normalizeSpeechRate(rate);
    safeStorageSet(A11Y_STORAGE.speechRate, String(next));
    set({ speechRate: next });
  },

  setVerbosity(v: SpeechVerbosity) {
    const next: SpeechVerbosity = isSpeechVerbosity(v) ? v : 'concise';
    safeStorageSet(A11Y_STORAGE.verbosity, next);
    set({ verbosity: next });
  },

  setTactileDepth(depth: TactileDepthLayer) {
    const next: TactileDepthLayer = isTactileDepthLayer(depth) ? depth : 'regions';
    safeStorageSet(A11Y_STORAGE.tactileDepth, next);
    set({ tactileDepth: next });
  },
}));

function subscribeReducedMotionPreference(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return;
  }

  const reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onReducedMotionChange = (event: MediaQueryListEvent) => {
    useA11yStore.setState({ reducedMotion: event.matches });
  };
  if (typeof reducedMotionMql.addEventListener === 'function') {
    reducedMotionMql.addEventListener('change', onReducedMotionChange);
  }
}

subscribeReducedMotionPreference();
