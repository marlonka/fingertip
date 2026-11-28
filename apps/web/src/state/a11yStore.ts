import { create } from 'zustand';
import {
  F13_BRAND_SEED,
  SUPPORTED_APP_LOCALES,
  TACTILE_CONSTANTS,
  THEME_IDS,
  type AppLocale,
  type ThemeId,
} from '@fingertip/shared';

export type SpeechVerbosity = 'concise' | 'detailed';
export type TactileDepthLayer = 'frame' | 'regions' | 'flow';

export interface A11yState {
  theme: ThemeId;
  locale: AppLocale;
  strokeScale: number;
  loupeEnabled: boolean;
  regionListMode: boolean;
  vectorPhotoBlend: number;
  threeReliefOpen: boolean;
  reducedMotion: boolean;
  drawerOpen: boolean;
  judgeUnlocked: boolean;
  judgeRequired: boolean;
  deviceShortEdgeMm: number;
  speechRate: number;
  verbosity: SpeechVerbosity;
  tactileDepth: TactileDepthLayer;
  setTheme(t: ThemeId): void;
  toggleScreenCurtain(): void;
  setLocale(l: AppLocale): void;
  setStrokeScale(s: number): void;
  setLoupeEnabled(v: boolean): void;
  setRegionListMode(v: boolean): void;
  setVectorPhotoBlend(v: number): void;
  setThreeReliefOpen(v: boolean): void;
  setDrawerOpen(v: boolean): void;
  setJudgeStatus(required: boolean, unlocked: boolean): void;
  setDeviceShortEdgeMm(mm: number): void;
  setSpeechRate(rate: number): void;
  setVerbosity(v: SpeechVerbosity): void;
  setTactileDepth(depth: TactileDepthLayer): void;
}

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

function isThemeId(value: string | null): value is ThemeId {
  return value !== null && (THEME_IDS as readonly string[]).includes(value);
}

function isAppLocale(value: string | null): value is AppLocale {
  return value !== null && (SUPPORTED_APP_LOCALES as readonly string[]).includes(value);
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

function safeMatchMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(query).matches;
}

function isCapacitorNativeRuntime(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform();
  } catch {
    return false;
  }
}

function isMobileOrNativeViewport(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return (
    isCapacitorNativeRuntime() ||
    safeMatchMedia('(pointer: coarse)') ||
    window.innerWidth < 768
  );
}

function hasStoredThemeOverride(): boolean {
  const stored = safeStorageGet(A11Y_STORAGE.theme);
  return isThemeId(stored) && stored !== 'oled-screen-curtain';
}

function resolveOsPreferredTheme(): ThemeId {
  const prefersMoreContrast = safeMatchMedia('(prefers-contrast: more)');
  const prefersDark = safeMatchMedia('(prefers-color-scheme: dark)');

  if (prefersMoreContrast && prefersDark) {
    return 'obsidian-gold-aaa';
  }
  if (prefersMoreContrast) {
    return 'f13-high-contrast-aaa';
  }
  if (prefersDark && isMobileOrNativeViewport()) {
    return 'obsidian-gold-aaa';
  }
  return 'f13-signature';
}

function applyThemeToDocument(theme: ThemeId): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = theme;
    const colorScheme = F13_BRAND_SEED.themes[theme].colorScheme;
    document
      .querySelector('meta[name="color-scheme"]')
      ?.setAttribute('content', colorScheme);
  }
}

function resolveInitialTheme(): ThemeId {
  const stored = safeStorageGet(A11Y_STORAGE.theme);
  if (isThemeId(stored) && stored !== 'oled-screen-curtain') {
    return stored;
  }
  return resolveOsPreferredTheme();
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

function resolveInitialLocale(): AppLocale {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const paramLocale = params.get('lang') ?? params.get('locale');
    if (isAppLocale(paramLocale)) {
      return paramLocale;
    }
  }
  const stored = safeStorageGet(A11Y_STORAGE.locale);
  if (isAppLocale(stored)) {
    return stored;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    if (navigator.language.toLowerCase().startsWith('de')) {
      return 'de';
    }
  }
  return 'en';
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

const initialTheme = resolveInitialTheme();
const initialLocale = resolveInitialLocale();
const initialStrokeScale = F13_BRAND_SEED.themes[initialTheme].strokeScale;
let lastVisibleTheme: ThemeId = initialTheme === 'oled-screen-curtain' ? 'f13-signature' : initialTheme;

applyThemeToDocument(initialTheme);

export const useA11yStore = create<A11yState>((set, get) => ({
  theme: initialTheme,
  locale: initialLocale,
  strokeScale: initialStrokeScale,
  loupeEnabled: false,
  regionListMode: false,
  vectorPhotoBlend: 0,
  threeReliefOpen: false,
  reducedMotion: resolveInitialReducedMotion(),
  drawerOpen: false,
  judgeUnlocked: false,
  judgeRequired: false,
  deviceShortEdgeMm: resolveInitialDeviceShortEdgeMm(),
  speechRate: resolveInitialSpeechRate(),
  verbosity: resolveInitialVerbosity(),
  tactileDepth: resolveInitialTactileDepth(),

  setTheme(t: ThemeId) {
    if (t !== 'oled-screen-curtain') {
      lastVisibleTheme = t;
      safeStorageSet(A11Y_STORAGE.theme, t);
    }
    applyThemeToDocument(t);
    const palette = F13_BRAND_SEED.themes[t];
    set({
      theme: t,
      strokeScale: palette.strokeScale,
    });
  },

  toggleScreenCurtain() {
    const current = get().theme;
    const next: ThemeId = current === 'oled-screen-curtain' ? lastVisibleTheme : 'oled-screen-curtain';
    applyThemeToDocument(next);
    set({ theme: next });
  },

  setLocale(l: AppLocale) {
    safeStorageSet(A11Y_STORAGE.locale, l);
    set({ locale: l });
  },

  setStrokeScale(s: number) {
    set({ strokeScale: clampRange(s, 1, 3.5, 1) });
  },

  setLoupeEnabled(v: boolean) {
    set({ loupeEnabled: Boolean(v) });
  },

  setRegionListMode(v: boolean) {
    set({ regionListMode: Boolean(v) });
  },

  setVectorPhotoBlend(v: number) {
    set({ vectorPhotoBlend: clampRange(Math.round(v), 0, 100, 0) });
  },

  setThreeReliefOpen(v: boolean) {
    set({ threeReliefOpen: Boolean(v) });
  },

  setDrawerOpen(v: boolean) {
    set({ drawerOpen: Boolean(v) });
  },

  setJudgeStatus(required: boolean, unlocked: boolean) {
    set({
      judgeRequired: Boolean(required),
      judgeUnlocked: Boolean(unlocked),
    });
  },

  setDeviceShortEdgeMm(mm: number) {
    set({
      deviceShortEdgeMm: clampRange(mm, 40, 260, TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM),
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

function subscribeOsMediaPreferences(): void {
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

  const onOsThemePreferenceChange = () => {
    if (hasStoredThemeOverride()) {
      return;
    }
    const nextTheme = resolveOsPreferredTheme();
    lastVisibleTheme = nextTheme;
    if (useA11yStore.getState().theme === 'oled-screen-curtain') {
      return;
    }
    applyThemeToDocument(nextTheme);
    useA11yStore.setState({
      theme: nextTheme,
      strokeScale: F13_BRAND_SEED.themes[nextTheme].strokeScale,
    });
  };

  const contrastMql = window.matchMedia('(prefers-contrast: more)');
  if (typeof contrastMql.addEventListener === 'function') {
    contrastMql.addEventListener('change', onOsThemePreferenceChange);
  }

  const darkSchemeMql = window.matchMedia('(prefers-color-scheme: dark)');
  if (typeof darkSchemeMql.addEventListener === 'function') {
    darkSchemeMql.addEventListener('change', onOsThemePreferenceChange);
  }
}

subscribeOsMediaPreferences();
