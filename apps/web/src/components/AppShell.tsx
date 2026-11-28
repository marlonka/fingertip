import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { Link } from 'wouter';
import { sortRegionsPerceptually } from '../engine/svgSemanticizer';
import { announceToAT } from '../platform/a11yAnnouncer';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import { FingertipMark } from './F13Icons';

const LazyGesturesHelpModal = lazy(() => import('./GesturesHelpModal'));

export const OPEN_GESTURES_HELP_EVENT = 'fingertip:openGesturesHelp';

export type AppPrimaryTab = 'explore' | 'lens' | 'maps' | 'commons';

export interface AppShellProps {
  children: ReactNode;
  activeTab?: AppPrimaryTab;
  hideChrome?: boolean;
  onOpenExport?: () => void;
  onOpenJudgeUnlock?: () => void;
}

const ROUTE_TITLES = {
  en: {
    explore: 'Explore · Fingertip',
    lens: 'Lens · Fingertip',
    maps: 'Maps · Fingertip',
    commons: 'Commons · Fingertip',
  },
  de: {
    explore: 'Erkunden · Fingertip',
    lens: 'Kamera · Fingertip',
    maps: 'Karten · Fingertip',
    commons: 'Bibliothek · Fingertip',
  },
} as const satisfies Record<'en' | 'de', Record<AppPrimaryTab, string>>;

// Module-level route tracker survives per-page AppShell unmount/remount on SPA tab switches
// while ensuring initial page load never steals focus.
let lastMountedRouteKey: string | null = null;

const NAV_COPY = {
  en: {
    skip: 'Skip to main content',
    skipToPlate: 'Skip to tactile plate',
    primaryNav: 'Primary',
    mobileNav: 'Workspace tabs',
    explore: 'Explore',
    lens: 'Lens',
    maps: 'Maps',
    commons: 'Commons',
    access: 'Display',
    exportBtn: 'Export',
    judgeBtn: 'Unlock',
    judgeActive: 'Live key',
    curtainExit: 'Disable screen curtain',
    curtainOnAnnounce: 'Screen curtain on.',
    curtainOffAnnounce: 'Screen curtain off.',
    regionListOnAnnounce: 'Region list on.',
    regionListOffAnnounce: 'Region list off.',
    muteVoice: 'Mute voice',
    unmuteVoice: 'Unmute voice',
    readyNarration: 'Rest one finger on the plate to trace edges and hear regions.',
    listening: 'Listening',
    speaking: 'Speaking',
    standby: 'Ready',
  },
  de: {
    skip: 'Zum Hauptinhalt springen',
    skipToPlate: 'Direkt zur Tastgrafik',
    primaryNav: 'Hauptnavigation',
    mobileNav: 'Arbeitsbereiche',
    explore: 'Erkunden',
    lens: 'Kamera',
    maps: 'Karten',
    commons: 'Bibliothek',
    access: 'Anzeige',
    exportBtn: 'Export',
    judgeBtn: 'Freigabe',
    judgeActive: 'Aktiv',
    curtainExit: 'Bildschirmvorhang aus',
    curtainOnAnnounce: 'Bildschirmvorhang an.',
    curtainOffAnnounce: 'Bildschirmvorhang aus.',
    regionListOnAnnounce: 'Bereichsliste an.',
    regionListOffAnnounce: 'Bereichsliste aus.',
    muteVoice: 'Stimme stumm',
    unmuteVoice: 'Stimme an',
    readyNarration: 'Leg einen Finger auf das Tastblatt, um Kanten und Bereiche zu erkunden.',
    listening: 'Hört zu',
    speaking: 'Spricht',
    standby: 'Bereit',
  },
} as const;

function normalizeWordToken(raw: string): string {
  return raw.toLowerCase().replace(/^[^a-zäöüß0-9]+|[^a-zäöüß0-9]+$/gi, '');
}

export function AppShell({
  children,
  activeTab,
  hideChrome = false,
  onOpenExport,
  onOpenJudgeUnlock,
}: AppShellProps): JSX.Element {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const wordCursorRef = useRef<number>(0);
  const prevNarrationRef = useRef<string>('');

  const locale = useA11yStore((s) => s.locale);
  const theme = useA11yStore((s) => s.theme);
  const judgeRequired = useA11yStore((s) => s.judgeRequired);
  const judgeUnlocked = useA11yStore((s) => s.judgeUnlocked);
  const setLocale = useA11yStore((s) => s.setLocale);
  const setDrawerOpen = useA11yStore((s) => s.setDrawerOpen);
  const toggleScreenCurtain = useA11yStore((s) => s.toggleScreenCurtain);

  const currentPlate = usePlateStore((s) => s.currentPlate);
  const activeRegionId = usePlateStore((s) => s.activeRegionId);

  const listening = useVoiceStore((s) => s.listening);
  const speaking = useVoiceStore((s) => s.speaking);
  const lastSpokenText = useVoiceStore((s) => s.lastSpokenText);
  const activeWord = useVoiceStore((s) => s.activeWord);
  const muted = useVoiceStore((s) => s.muted);
  const setMuted = useVoiceStore((s) => s.setMuted);

  const [activeTokenIndex, setActiveTokenIndex] = useState<number>(-1);
  const [gesturesHelpOpen, setGesturesHelpOpen] = useState<boolean>(false);

  const t = NAV_COPY[locale];

  // Dynamic localized document.title per primary workspace tab (re-applied on microtask after parent effects)
  useEffect(() => {
    if (!activeTab || typeof document === 'undefined') {
      return;
    }
    const nextTitle = ROUTE_TITLES[locale][activeTab];
    document.title = nextTitle;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        document.title = nextTitle;
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, locale]);

  // SPA route-change focus management: move focus to <main> and announce tab label on tab switches
  // after initial mount (never steal focus on initial page load).
  useEffect(() => {
    const routeKey =
      activeTab ?? (typeof window !== 'undefined' ? window.location.pathname : 'unknown');
    if (lastMountedRouteKey === null) {
      lastMountedRouteKey = routeKey;
      return;
    }
    if (lastMountedRouteKey === routeKey) {
      return;
    }
    lastMountedRouteKey = routeKey;
    if (!activeTab || hideChrome) {
      return;
    }
    const currentLocale = useA11yStore.getState().locale;
    const tabLabel = NAV_COPY[currentLocale][activeTab];
    mainRef.current?.focus({ preventScroll: true });
    announceToAT(tabLabel, 'normal', shellRef.current, { allowDuringGradiumSpeech: true });
  }, [activeTab, hideChrome]);

  const handleToggleCurtain = useCallback(() => {
    const state = useA11yStore.getState();
    const wasCurtain = state.theme === 'oled-screen-curtain';
    toggleScreenCurtain();
    const copy = NAV_COPY[state.locale];
    announceToAT(
      wasCurtain ? copy.curtainOffAnnounce : copy.curtainOnAnnounce,
      'high',
      shellRef.current,
      { allowDuringGradiumSpeech: true }
    );
  }, [toggleScreenCurtain]);

  const handleSkipToPlate = useCallback((event: ReactMouseEvent<HTMLAnchorElement>) => {
    const target =
      document.querySelector<HTMLElement>('#tactile-plate [data-ft-plate-stage="true"]') ??
      document.getElementById('tactile-plate');
    if (!target) {
      return;
    }
    event.preventDefault();
    target.scrollIntoView({ block: 'nearest' });
    target.focus();
  }, []);

  // Global hardware / keyboard shortcuts for Screen Curtain, Accessible Region List & Gestures Guide
  useEffect(() => {
    const unsubscribe = subscribeHardwareActions((action) => {
      if (action === 'toggle_curtain') {
        handleToggleCurtain();
      } else if (action === 'toggle_region_list') {
        const state = useA11yStore.getState();
        const next = !state.regionListMode;
        state.setRegionListMode(next);
        const copy = NAV_COPY[state.locale];
        announceToAT(
          next ? copy.regionListOnAnnounce : copy.regionListOffAnnounce,
          'normal',
          shellRef.current,
          { allowDuringGradiumSpeech: true }
        );
      } else if (action === 'show_shortcuts') {
        setGesturesHelpOpen(true);
      }
    });

    const handleOpenGesturesEvent = () => {
      setGesturesHelpOpen(true);
    };
    window.addEventListener(OPEN_GESTURES_HELP_EVENT, handleOpenGesturesEvent);

    return () => {
      unsubscribe();
      window.removeEventListener(OPEN_GESTURES_HELP_EVENT, handleOpenGesturesEvent);
    };
  }, [handleToggleCurtain]);

  const narrationTokens = useMemo(
    () => (lastSpokenText ? lastSpokenText.split(/(\s+)/) : []),
    [lastSpokenText]
  );

  // Track active Gradium word monotonically across tokens inside lastSpokenText
  useEffect(() => {
    if (prevNarrationRef.current !== lastSpokenText) {
      prevNarrationRef.current = lastSpokenText;
      wordCursorRef.current = 0;
    }

    const target = normalizeWordToken(activeWord);
    if (!target || narrationTokens.length === 0) {
      setActiveTokenIndex(-1);
      return;
    }

    const findMatch = (startIdx: number, endIdx: number, allowPrefix: boolean): number => {
      for (let i = startIdx; i < endIdx; i += 1) {
        const token = narrationTokens[i];
        if (!token || /^\s+$/.test(token)) continue;
        const normalized = normalizeWordToken(token);
        if (!normalized) continue;
        if (
          normalized === target ||
          (allowPrefix &&
            target.length >= 3 &&
            normalized.length >= 3 &&
            (normalized.startsWith(target) || target.startsWith(normalized)))
        ) {
          return i;
        }
      }
      return -1;
    };

    const cursor = Math.min(wordCursorRef.current, narrationTokens.length);
    let matched = findMatch(cursor, narrationTokens.length, false);
    if (matched === -1) {
      matched = findMatch(0, cursor, false);
    }
    if (matched === -1) {
      matched = findMatch(cursor, narrationTokens.length, true);
    }
    if (matched === -1) {
      matched = findMatch(0, cursor, true);
    }

    if (matched >= 0) {
      wordCursorRef.current = matched;
    }
    setActiveTokenIndex(matched);
  }, [activeWord, lastSpokenText, narrationTokens]);

  const sortedRegions = useMemo(
    () =>
      currentPlate
        ? sortRegionsPerceptually(currentPlate, currentPlate.livingAid.regions, locale)
        : [],
    [currentPlate, locale]
  );

  const activeRegion = useMemo(
    () => sortedRegions.find((r) => r.id === activeRegionId) ?? null,
    [sortedRegions, activeRegionId]
  );
  const activeRegionLabel = activeRegion
    ? locale === 'de' && activeRegion.labelDe
      ? activeRegion.labelDe
      : activeRegion.label
    : null;

  const regionIndex = activeRegion
    ? sortedRegions.findIndex((r) => r.id === activeRegion.id) + 1
    : 0;
  const regionTotal = sortedRegions.length;

  const tabs: ReadonlyArray<{ id: AppPrimaryTab; href: string; label: string; index: string }> = [
    { id: 'explore', href: '/explore', label: t.explore, index: '(01)' },
    { id: 'lens', href: '/lens', label: t.lens, index: '(02)' },
    { id: 'maps', href: '/maps', label: t.maps, index: '(03)' },
    { id: 'commons', href: '/commons', label: t.commons, index: '(04)' },
  ];

  const isCurtain = theme === 'oled-screen-curtain';

  if (hideChrome) {
    return (
      <div
        ref={shellRef}
        lang={locale}
        className="min-h-[100dvh] bg-[var(--ft-bg)] text-[var(--ft-fg)]"
      >
        <div id="ft-live-polite" aria-live="polite" aria-atomic="true" className="visually-hidden" />
        <div
          id="ft-live-assertive"
          aria-live="assertive"
          aria-atomic="true"
          className="visually-hidden"
        />
        <a
          href="#main-content"
          className="visually-hidden fixed left-2 top-2 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
        >
          {t.skip}
        </a>
        <main ref={mainRef} id="main-content" tabIndex={-1}>
          {children}
        </main>
        {gesturesHelpOpen ? (
          <Suspense fallback={null}>
            <LazyGesturesHelpModal
              open={gesturesHelpOpen}
              onClose={() => setGesturesHelpOpen(false)}
            />
          </Suspense>
        ) : null}
      </div>
    );
  }

  return (
    <div
      ref={shellRef}
      lang={locale}
      className="flex min-h-[100dvh] flex-col bg-[var(--ft-bg)] text-[var(--ft-fg)]"
    >
      {/* Centralized non-inert ARIA live regions outside any <dialog> (ariaNotify progressive fallback) */}
      <div id="ft-live-polite" aria-live="polite" aria-atomic="true" className="visually-hidden" />
      <div
        id="ft-live-assertive"
        aria-live="assertive"
        aria-atomic="true"
        className="visually-hidden"
      />

      <a
        href="#main-content"
        className="visually-hidden fixed left-2 top-2 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
      >
        {t.skip}
      </a>
      <a
        href="#tactile-plate"
        onClick={handleSkipToPlate}
        className="visually-hidden fixed left-2 top-14 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
      >
        {t.skipToPlate}
      </a>

      {/* Screen Curtain screen-reader / keyboard recovery button */}
      {isCurtain ? (
        <button
          type="button"
          onClick={handleToggleCurtain}
          className="visually-hidden fixed right-2 top-2 z-50 min-h-[48px] px-3 py-2 text-[0.875rem] leading-[1.35]"
        >
          {t.curtainExit}
        </button>
      ) : null}

      {/* Top Precision F13 Segmented Header (min-h 48px reflow-safe at 200% zoom) */}
      <header className="sticky top-0 z-20 overflow-hidden border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
        <div className="mx-auto -mt-[var(--ft-hairline-width)] flex min-h-[48px] w-full max-w-[1320px] flex-wrap items-stretch justify-between">
          {/* Co-Brand Lockup: Fingertip | Espresso · F13 */}
          <div className="flex min-w-0 flex-wrap items-stretch border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
            <Link
              href="/explore"
              aria-label="Fingertip home"
              className="flex min-h-[48px] min-w-[48px] items-center justify-center border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[var(--ft-fg)]"
            >
              <FingertipMark width={18} height={22} />
            </Link>
            <div className="flex min-h-[48px] items-center gap-2 border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.875rem] leading-[1.35] tracking-[0.24px]">
              <span className="font-medium text-[var(--ft-fg)]">Fingertip</span>
              <span
                aria-hidden="true"
                className="hidden h-[14px] w-[0.5px] bg-[var(--ft-hairline)] sm:inline-block"
              />
              <span className="hidden text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)] sm:inline">
                Espresso · F13
              </span>
            </div>

            {/* Desktop Primary Nav Cells */}
            <nav aria-label={t.primaryNav} className="hidden items-stretch md:flex">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <Link
                    key={tab.id}
                    href={tab.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex min-h-[48px] min-w-[116px] items-center justify-between gap-2 border-r-[length:var(--ft-hairline-width)] px-2.5 text-[0.8125rem] leading-[1.35] tracking-[0.24px] transition-colors duration-150 ${
                      isActive
                        ? 'border-[var(--ft-border-interactive-tinted)] bg-[var(--ft-surface-stage)] text-[var(--ft-fg)]'
                        : 'border-[var(--ft-hairline)] bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      aria-hidden="true"
                      className="f13-tnum text-[0.6875rem] leading-none text-[var(--ft-ink-secondary)]"
                    >
                      {tab.index}
                    </span>
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Right Utility Controls (clean edge-to-edge top hairline seam when wrapped at 200% zoom) */}
          <div className="flex flex-1 flex-wrap items-stretch justify-end border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
            {regionTotal > 0 ? (
              <div
                aria-hidden="true"
                className="f13-tnum hidden min-h-[48px] items-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)] lg:flex"
              >
                ({String(regionIndex).padStart(2, '0')}) / {String(regionTotal).padStart(2, '0')}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'de' : 'en')}
              aria-label={locale === 'en' ? 'Switch language to German' : 'Sprache auf Englisch wechseln'}
              className="flex min-h-[48px] min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2.5 text-[0.8125rem] leading-[1.35] tracking-[0.24px] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {locale === 'en' ? 'De' : 'En'}
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex min-h-[48px] min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] tracking-[0.24px] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {t.access}
            </button>

            {judgeRequired && onOpenJudgeUnlock ? (
              <button
                type="button"
                onClick={onOpenJudgeUnlock}
                className="hidden min-h-[48px] min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] tracking-[0.24px] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] sm:flex"
              >
                {judgeUnlocked ? t.judgeActive : t.judgeBtn}
              </button>
            ) : null}

            {onOpenExport ? (
              <button
                type="button"
                onClick={onOpenExport}
                disabled={!currentPlate}
                className="flex min-h-[48px] min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:text-[var(--ft-muted)]"
              >
                {t.exportBtn}
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Main Workspace Area (leaves room for sticky Narration Strip + Flush-Edge Mobile Dock) */}
      <main
        ref={mainRef}
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 flex-col pb-[7.5rem] md:pb-[3.75rem]"
      >
        {children}
      </main>

      {/* Fixed Bottom Stack: #222222 Word-Synced Live Narration Strip + Flush-Edge Mobile Dock */}
      <div className="fixed inset-x-0 bottom-0 z-20 flex flex-col">
        {/* Localized Espresso Dark Word-Synced Live Narration Strip (non-live region prevents word-by-word AT flooding) */}
        <div
          className="flex min-h-[48px] flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] px-3 py-1.5 text-[0.8125rem] leading-[1.35] text-[var(--ft-espresso-ink)]"
          role="region"
          aria-label={locale === 'de' ? 'Aktuelle Sprachausgabe' : 'Live narration'}
          data-ft-narration-strip="true"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex shrink-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`size-[6px] shrink-0 ${
                  listening || speaking ? 'bg-[var(--ft-accent)]' : 'bg-[var(--ft-espresso-meta)]'
                }`}
              />
              <span className="text-[0.75rem] leading-[1.35] text-[var(--ft-espresso-meta)]">
                {listening ? t.listening : speaking ? t.speaking : t.standby}
              </span>
            </span>
            {activeRegionLabel ? (
              <span className="shrink-0 font-medium text-[var(--ft-accent)]">
                {activeRegionLabel}
              </span>
            ) : null}
            <span className="line-clamp-2 min-w-[min(100%,10rem)] flex-1 break-words text-[var(--ft-espresso-ink)]">
              {lastSpokenText ? (
                narrationTokens.map((token, idx) =>
                  idx === activeTokenIndex ? (
                    <span
                      key={`${idx}-${token}`}
                      data-active-word="true"
                      className="font-medium text-[var(--ft-accent)]"
                    >
                      {token}
                    </span>
                  ) : (
                    <span key={`${idx}-${token}`}>{token}</span>
                  )
                )
              ) : activeWord ? (
                <span data-active-word="true" className="font-medium text-[var(--ft-accent)]">
                  {activeWord}
                </span>
              ) : (
                t.readyNarration
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setMuted(!muted)}
            aria-pressed={muted}
            className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-end text-[0.75rem] leading-[1.35] text-[var(--ft-espresso-meta)] hover:text-[var(--ft-espresso-ink)]"
          >
            {muted ? t.unmuteVoice : t.muteVoice}
          </button>
        </div>

        {/* Flush-Edge Mobile Bottom Dock (1x4 at 100%, clean 2x2 reflow at 200% zoom with collapsed hairlines) */}
        <nav
          aria-label={t.mobileNav}
          className="f13-dock-nav f13-safe-bottom overflow-hidden border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] md:hidden"
        >
          <div className="-ml-[var(--ft-hairline-width)] -mt-[var(--ft-hairline-width)] flex flex-wrap">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <Link
                  key={tab.id}
                  href={tab.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex min-h-[56px] min-w-[min(50%,5.5rem)] flex-1 basis-[25%] flex-col items-center justify-center gap-0.5 overflow-hidden border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-1.5 py-1.5 text-center text-[0.75rem] leading-[1.25] tracking-[0.24px] ${
                    isActive
                      ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)]'
                  }`}
                >
                  <span aria-hidden="true" className="f13-tnum text-[0.625rem] leading-none opacity-70">
                    {tab.index}
                  </span>
                  <span className="max-w-full truncate">{tab.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>

      {gesturesHelpOpen ? (
        <Suspense fallback={null}>
          <LazyGesturesHelpModal
            open={gesturesHelpOpen}
            onClose={() => setGesturesHelpOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

export default AppShell;
