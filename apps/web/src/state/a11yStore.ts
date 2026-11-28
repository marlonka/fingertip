import { create } from 'zustand';
import {
  F13_BRAND_SEED,
  SUPPORTED_APP_LOCALES,
  TACTILE_CONSTANTS,
  THEME_IDS,
  type AppLocale,
  type ThemeId,
} from '@fingertip/shared';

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
}

const STORAGE_THEME_KEY = 'ft.a11y.theme';
const STORAGE_LOCALE_KEY = 'ft.a11y.locale';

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

function clampRange(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function applyThemeToDocument(theme: ThemeId): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = theme;
  }
}

function resolveInitialTheme(): ThemeId {
  const stored = safeStorageGet(STORAGE_THEME_KEY);
  if (isThemeId(stored) && stored !== 'oled-screen-curtain') {
    return stored;
  }
  return 'f13-signature';
}

function resolveInitialLocale(): AppLocale {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const paramLocale = params.get('lang') ?? params.get('locale');
    if (isAppLocale(paramLocale)) {
      return paramLocale;
    }
  }
  const stored = safeStorageGet(STORAGE_LOCALE_KEY);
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

  setTheme(t: ThemeId) {
    if (t !== 'oled-screen-curtain') {
      lastVisibleTheme = t;
      safeStorageSet(STORAGE_THEME_KEY, t);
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
    safeStorageSet(STORAGE_LOCALE_KEY, l);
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
}));

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onChange = (event: MediaQueryListEvent) => {
    useA11yStore.setState({ reducedMotion: event.matches });
  };
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', onChange);
  }
}
