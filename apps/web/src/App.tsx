import { Suspense, lazy, useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import { F13_BRAND_SEED, type AppLocale } from '@fingertip/shared';
import { announceToAT } from './platform/a11yAnnouncer';
import { getJudgeStatus } from './platform/apiClient';
import { subscribeHardwareActions } from './platform/hardwareKeys';
import { useA11yStore } from './state/a11yStore';

export const OPEN_GESTURES_HELP_EVENT = 'fingertip:openGesturesHelp';

const ExplorePage = lazy(() => import('./pages/ExplorePage'));
const LensPage = lazy(() => import('./pages/LensPage'));
const MapsPage = lazy(() => import('./pages/MapsPage'));
const CommonsPage = lazy(() => import('./pages/CommonsPage'));
const FeelPostcardPage = lazy(() => import('./pages/FeelPostcardPage'));
const ExperiencePhonePage = lazy(() => import('./pages/ExperiencePhonePage'));
const ExperienceStagePage = lazy(() => import('./pages/ExperienceStagePage'));
const DownloadApkPage = lazy(() => import('./pages/DownloadApkPage'));
const LazyAccessibilityDrawer = lazy(() => import('./components/AccessibilityDrawer'));
const LazyGesturesHelpModal = lazy(() => import('./components/GesturesHelpModal'));
const LazyExportModalGate = lazy(async () => {
  const [{ ShareFabricateModal }, { usePlateStore }] = await Promise.all([
    import('./components/ShareFabricateModal'),
    import('./state/plateStore'),
  ]);
  return {
    default: function ExportModalGate({
      open,
      onClose,
    }: {
      open: boolean;
      onClose: () => void;
    }): JSX.Element | null {
      const currentPlate = usePlateStore((s) => s.currentPlate);
      const traceLog = usePlateStore((s) => s.traceLog);
      if (!open || !currentPlate) {
        return null;
      }
      return (
        <ShareFabricateModal
          open={open}
          plate={currentPlate}
          traceLog={traceLog}
          onClose={onClose}
        />
      );
    },
  };
});
const LazyJudgeUnlockModal = lazy(() =>
  import('./components/ShareFabricateModal').then((m) => ({ default: m.JudgeUnlockModal }))
);

function isNativeCapacitorRuntime(): boolean {
  try {
    const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform();
  } catch {
    return false;
  }
}

const ALLOWED_DEEP_LINK_PREFIXES = [
  '/explore',
  '/lens',
  '/maps',
  '/commons',
  '/feel/',
  '/experience',
  '/stage',
  '/download',
] as const;

function sanitizeDeepLinkPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname || '/';
    if (path === '/') return '/explore';
    for (const prefix of ALLOWED_DEEP_LINK_PREFIXES) {
      if (path === prefix || path.startsWith(prefix)) {
        return path;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function getDocumentTitle(path: string, locale: AppLocale): string {
  if (path === '/' || path === '/explore' || path.startsWith('/explore/')) {
    return locale === 'de' ? 'Entdecken · Fingertip' : 'Explore · Fingertip';
  }
  if (path === '/lens' || path.startsWith('/lens/')) {
    return locale === 'de' ? 'Linse · Fingertip' : 'Lens · Fingertip';
  }
  if (path === '/maps' || path.startsWith('/maps/')) {
    return locale === 'de' ? 'Karten · Fingertip' : 'Maps · Fingertip';
  }
  if (path === '/commons' || path.startsWith('/commons/')) {
    return locale === 'de' ? 'Bibliothek · Fingertip' : 'Commons · Fingertip';
  }
  if (path.startsWith('/feel/')) {
    return locale === 'de' ? 'Postkarte · Fingertip' : 'Postcard · Fingertip';
  }
  if (path === '/experience' || path.startsWith('/experience/')) {
    return locale === 'de' ? 'Publikum · Fingertip' : 'Audience · Fingertip';
  }
  if (path === '/stage' || path.startsWith('/stage/')) {
    return locale === 'de' ? 'Bühne · Fingertip' : 'Stage · Fingertip';
  }
  if (path === '/download' || path.startsWith('/download/')) {
    return 'Download · Fingertip';
  }
  return locale === 'de' ? 'Seite nicht gefunden · Fingertip' : 'Page not found · Fingertip';
}

function RouteFallback(): JSX.Element {
  return (
    <div
      data-ft-route-fallback="true"
      className="flex min-h-[50dvh] items-center justify-center bg-[var(--ft-bg)] text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]"
    >
      Loading plate...
    </div>
  );
}

function NotFoundRoute(): JSX.Element {
  const locale = useA11yStore((s) => s.locale);
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex min-h-[100dvh] items-center justify-center bg-[var(--ft-bg)] p-6 text-[var(--ft-fg)]"
    >
      <div className="flex w-full max-w-[560px] min-w-0 flex-col items-start gap-3 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-6">
        <h1 className="break-words text-[1.5rem] font-normal leading-[1.2]">
          {locale === 'de' ? 'Seite nicht gefunden.' : 'Page not found.'}
        </h1>
        <p className="break-words text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
          {locale === 'de'
            ? 'Diese Route existiert nicht. Kehre zum Tastbereich zurück.'
            : 'This route does not exist. Return to the tactile workspace.'}
        </p>
        <Link
          href="/explore"
          className="flex min-h-[48px] items-center border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-4 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
        >
          {locale === 'de' ? 'Zurück zu Entdecken' : 'Open Explore'}
        </Link>
      </div>
    </main>
  );
}

export function App(): JSX.Element {
  const [location, navigate] = useLocation();
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [judgeModalOpen, setJudgeModalOpen] = useState<boolean>(false);
  const [gesturesOpen, setGesturesOpen] = useState<boolean>(false);

  const prevPathRef = useRef<string | null>(null);
  const dialogPreviousFocusRef = useRef<HTMLElement | null>(null);
  const gesturesOpenRef = useRef<boolean>(false);
  const exportOpenRef = useRef<boolean>(false);
  const judgeModalOpenRef = useRef<boolean>(false);

  gesturesOpenRef.current = gesturesOpen;
  exportOpenRef.current = exportOpen;
  judgeModalOpenRef.current = judgeModalOpen;

  const theme = useA11yStore((s) => s.theme);
  const locale = useA11yStore((s) => s.locale);
  const drawerOpen = useA11yStore((s) => s.drawerOpen);
  const setDrawerOpen = useA11yStore((s) => s.setDrawerOpen);
  const setJudgeStatus = useA11yStore((s) => s.setJudgeStatus);

  // Sync theme, document lang, and theme-color meta without disturbing route-refined titles
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = locale;
    const themeSpec = F13_BRAND_SEED.themes[theme];
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', themeSpec.background);
    }
  }, [theme, locale]);

  // Dedicated localized route document.title sync across all 8 routes
  useEffect(() => {
    document.title = getDocumentTitle(location, locale);
  }, [location, locale]);

  // Central SPA route focus management & AT announcement (skips initial mount)
  useEffect(() => {
    if (prevPathRef.current === null) {
      prevPathRef.current = location;
      return;
    }
    if (prevPathRef.current === location) {
      return;
    }
    prevPathRef.current = location;

    const currentLocale = useA11yStore.getState().locale;
    const routeTitle = getDocumentTitle(location, currentLocale);
    announceToAT(routeTitle, 'normal', undefined, {
      channel: 'chrome',
      allowDuringGradiumSpeech: true,
    });

    let cancelled = false;
    let rafId = 0;
    let observer: MutationObserver | null = null;
    let stopTimer = 0;

    const focusMainIfReady = (): boolean => {
      if (cancelled) {
        return true;
      }
      // Wait while a lazy route chunk is suspended behind RouteFallback
      if (document.querySelector('[data-ft-route-fallback="true"]')) {
        return false;
      }
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>('main#main-content, main')
      );
      const mainEl = candidates.find(
        (el) =>
          el.isConnected &&
          el.getClientRects().length > 0 &&
          window.getComputedStyle(el).display !== 'none'
      );
      if (!mainEl) {
        return false;
      }
      const activeEl = document.activeElement;
      if (!activeEl || !mainEl.contains(activeEl)) {
        if (!mainEl.hasAttribute('tabindex')) {
          mainEl.setAttribute('tabindex', '-1');
        }
        mainEl.focus({ preventScroll: true });
      }
      return document.activeElement === mainEl || mainEl.contains(document.activeElement);
    };

    rafId = window.requestAnimationFrame(() => {
      if (focusMainIfReady()) {
        return;
      }
      // Wait for lazy Suspense route chunk to mount or reveal its <main>
      const rootEl = document.getElementById('root') ?? document.body;
      if (typeof MutationObserver !== 'undefined' && rootEl) {
        observer = new MutationObserver(() => {
          window.cancelAnimationFrame(rafId);
          rafId = window.requestAnimationFrame(() => {
            if (focusMainIfReady()) {
              observer?.disconnect();
              observer = null;
            }
          });
        });
        observer.observe(rootEl, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style', 'hidden'],
        });
        stopTimer = window.setTimeout(() => {
          observer?.disconnect();
          observer = null;
        }, 4000);
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(stopTimer);
      observer?.disconnect();
    };
  }, [location]);

  // Global ? shortcut & OPEN_GESTURES_HELP_EVENT across all 8 routes
  useEffect(() => {
    const unsubscribe = subscribeHardwareActions((action) => {
      if (action === 'show_shortcuts') {
        setGesturesOpen(true);
      }
    });

    const handleOpenGesturesEvent = () => {
      setGesturesOpen(true);
    };
    window.addEventListener(OPEN_GESTURES_HELP_EVENT, handleOpenGesturesEvent);

    return () => {
      unsubscribe();
      window.removeEventListener(OPEN_GESTURES_HELP_EVENT, handleOpenGesturesEvent);
    };
  }, []);

  // Query judge gate status on startup (silent on offline)
  useEffect(() => {
    let cancelled = false;
    void getJudgeStatus()
      .then((res) => {
        if (!cancelled) {
          setJudgeStatus(res.required, res.unlocked);
        }
      })
      .catch(() => {
        // Offline or local dev without judge gate.
      });
    return () => {
      cancelled = true;
    };
  }, [setJudgeStatus]);

  // Capacitor 8 native deep-link & Android hardware back-button handler (lazy-loaded only on native)
  useEffect(() => {
    if (!isNativeCapacitorRuntime()) return;

    let disposed = false;
    let urlListener: { remove: () => Promise<void> } | null = null;
    let backListener: { remove: () => Promise<void> } | null = null;

    const closeTopDialogIfOpen = (): void => {
      const openDialog = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (openDialog) {
        openDialog.close();
      }
    };

    void import('@capacitor/app')
      .then(({ App: CapApp }) => {
        if (disposed) return;

        void CapApp.addListener('appUrlOpen', (event) => {
          const target = sanitizeDeepLinkPath(event.url);
          if (target) {
            navigate(target);
          }
        })
          .then((handle) => {
            if (disposed) {
              void handle.remove().catch(() => {});
            } else {
              urlListener = handle;
            }
          })
          .catch(() => {});

        void CapApp.addListener('backButton', ({ canGoBack }) => {
          if (gesturesOpenRef.current) {
            closeTopDialogIfOpen();
            setGesturesOpen(false);
            return;
          }
          if (useA11yStore.getState().drawerOpen) {
            closeTopDialogIfOpen();
            useA11yStore.getState().setDrawerOpen(false);
            return;
          }
          if (exportOpenRef.current) {
            closeTopDialogIfOpen();
            setExportOpen(false);
            return;
          }
          if (judgeModalOpenRef.current) {
            closeTopDialogIfOpen();
            setJudgeModalOpen(false);
            return;
          }
          const pageDialog = document.querySelector<HTMLDialogElement>('dialog[open]');
          if (pageDialog) {
            pageDialog.close();
            return;
          }
          if (
            canGoBack &&
            window.location.pathname !== '/' &&
            window.location.pathname !== '/explore'
          ) {
            window.history.back();
            return;
          }
          if (window.location.pathname !== '/explore' && window.location.pathname !== '/') {
            navigate('/explore');
            return;
          }
          void CapApp.exitApp().catch(() => {});
        })
          .then((handle) => {
            if (disposed) {
              void handle.remove().catch(() => {});
            } else {
              backListener = handle;
            }
          })
          .catch(() => {});
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (urlListener) void urlListener.remove().catch(() => {});
      if (backListener) void backListener.remove().catch(() => {});
    };
  }, [navigate]);

  const openExport = useCallback(() => setExportOpen(true), []);
  const closeExport = useCallback(() => setExportOpen(false), []);
  const openJudge = useCallback(() => setJudgeModalOpen(true), []);
  const closeJudge = useCallback(() => setJudgeModalOpen(false), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), [setDrawerOpen]);
  const handleOpenGestures = useCallback(() => setGesturesOpen(true), []);
  const handleCloseGestures = useCallback(() => setGesturesOpen(false), []);

  return (
    <>
      {/* Single root AT live-region pair shared across all 8 routes (outside every <dialog>) */}
      <div
        id="ft-live-polite"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      />
      <div
        id="ft-live-assertive"
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
      />

      <Suspense fallback={<RouteFallback />}>
        <Switch>
          <Route path="/">
            {() => <ExplorePage onOpenExport={openExport} onOpenJudgeUnlock={openJudge} />}
          </Route>
          <Route path="/explore">
            {() => <ExplorePage onOpenExport={openExport} onOpenJudgeUnlock={openJudge} />}
          </Route>
          <Route path="/lens">
            {() => <LensPage onOpenExport={openExport} onOpenJudgeUnlock={openJudge} />}
          </Route>
          <Route path="/maps">
            {() => <MapsPage onOpenExport={openExport} onOpenJudgeUnlock={openJudge} />}
          </Route>
          <Route path="/commons">
            {() => <CommonsPage onOpenExport={openExport} onOpenJudgeUnlock={openJudge} />}
          </Route>
          <Route path="/commons/:slug">
            {(params) => (
              <CommonsPage
                initialSlug={params.slug}
                onOpenExport={openExport}
                onOpenJudgeUnlock={openJudge}
              />
            )}
          </Route>
          <Route path="/feel/:id" component={FeelPostcardPage} />
          <Route path="/experience" component={ExperiencePhonePage} />
          <Route path="/stage" component={ExperienceStagePage} />
          <Route path="/download" component={DownloadApkPage} />
          <Route component={NotFoundRoute} />
        </Switch>
      </Suspense>

      {drawerOpen ? (
        <Suspense fallback={null}>
          <LazyAccessibilityDrawer
            open={drawerOpen}
            onClose={closeDrawer}
            onOpenGesturesHelp={handleOpenGestures}
            previousFocusRef={dialogPreviousFocusRef}
          />
        </Suspense>
      ) : null}

      {gesturesOpen ? (
        <Suspense fallback={null}>
          <LazyGesturesHelpModal
            open={gesturesOpen}
            onClose={handleCloseGestures}
            previousFocusRef={dialogPreviousFocusRef}
          />
        </Suspense>
      ) : null}

      {exportOpen ? (
        <Suspense fallback={null}>
          <LazyExportModalGate open={exportOpen} onClose={closeExport} />
        </Suspense>
      ) : null}

      {judgeModalOpen ? (
        <Suspense fallback={null}>
          <LazyJudgeUnlockModal
            open={judgeModalOpen}
            onClose={closeJudge}
            onUnlocked={closeJudge}
          />
        </Suspense>
      ) : null}
    </>
  );
}

export default App;
