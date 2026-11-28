import { Suspense, lazy, useCallback, useEffect, useState, type JSX } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import { F13_BRAND_SEED } from '@fingertip/shared';
import { getJudgeStatus } from './platform/apiClient';
import { useA11yStore } from './state/a11yStore';

const ExplorePage = lazy(() => import('./pages/ExplorePage'));
const LensPage = lazy(() => import('./pages/LensPage'));
const MapsPage = lazy(() => import('./pages/MapsPage'));
const CommonsPage = lazy(() => import('./pages/CommonsPage'));
const FeelPostcardPage = lazy(() => import('./pages/FeelPostcardPage'));
const ExperiencePhonePage = lazy(() => import('./pages/ExperiencePhonePage'));
const ExperienceStagePage = lazy(() => import('./pages/ExperienceStagePage'));
const DownloadApkPage = lazy(() => import('./pages/DownloadApkPage'));
const LazyAccessibilityDrawer = lazy(() => import('./components/AccessibilityDrawer'));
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

function getDocumentTitle(path: string, locale: 'en' | 'de'): string {
  if (path.startsWith('/lens')) {
    return locale === 'de' ? 'Kamera | Fingertip' : 'Lens | Fingertip';
  }
  if (path.startsWith('/maps')) {
    return locale === 'de' ? 'Karten | Fingertip' : 'Maps | Fingertip';
  }
  if (path.startsWith('/commons')) {
    return locale === 'de' ? 'Bibliothek | Fingertip' : 'Commons | Fingertip';
  }
  if (path.startsWith('/feel/')) {
    return locale === 'de' ? 'Tastpostkarte | Fingertip' : 'Tactile Postcard | Fingertip';
  }
  if (path.startsWith('/experience')) {
    return 'Experience | Fingertip';
  }
  if (path.startsWith('/stage')) {
    return 'Stage | Fingertip';
  }
  if (path.startsWith('/download')) {
    return locale === 'de' ? 'App laden | Fingertip' : 'Download | Fingertip';
  }
  return locale === 'de'
    ? 'Fingertip — Jede Grafik ertasten.'
    : 'Fingertip — Feel any diagram.';
}

function RouteFallback(): JSX.Element {
  return (
    <div className="flex min-h-[50dvh] items-center justify-center bg-[var(--ft-bg)] text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
      Loading plate...
    </div>
  );
}

function NotFoundRoute(): JSX.Element {
  const locale = useA11yStore((s) => s.locale);
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-[var(--ft-bg)] p-6 text-[var(--ft-fg)]">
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
          {locale === 'de' ? 'Zurück zu Erkunden' : 'Open Explore'}
        </Link>
      </div>
    </main>
  );
}

export function App(): JSX.Element {
  const [location, navigate] = useLocation();
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [judgeModalOpen, setJudgeModalOpen] = useState<boolean>(false);

  const theme = useA11yStore((s) => s.theme);
  const locale = useA11yStore((s) => s.locale);
  const drawerOpen = useA11yStore((s) => s.drawerOpen);
  const setDrawerOpen = useA11yStore((s) => s.setDrawerOpen);
  const setJudgeStatus = useA11yStore((s) => s.setJudgeStatus);

  // Sync theme, lang, theme-color meta, and route document title
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = locale;
    document.title = getDocumentTitle(location, locale);
    const themeSpec = F13_BRAND_SEED.themes[theme];
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', themeSpec.background);
    }
  }, [theme, locale, location]);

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
          if (useA11yStore.getState().drawerOpen) {
            useA11yStore.getState().setDrawerOpen(false);
            return;
          }
          if (exportOpen) {
            setExportOpen(false);
            return;
          }
          if (judgeModalOpen) {
            setJudgeModalOpen(false);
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
  }, [navigate, exportOpen, judgeModalOpen]);

  const openExport = useCallback(() => setExportOpen(true), []);
  const openJudge = useCallback(() => setJudgeModalOpen(true), []);

  return (
    <>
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
          <LazyAccessibilityDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        </Suspense>
      ) : null}

      {exportOpen ? (
        <Suspense fallback={null}>
          <LazyExportModalGate open={exportOpen} onClose={() => setExportOpen(false)} />
        </Suspense>
      ) : null}

      {judgeModalOpen ? (
        <Suspense fallback={null}>
          <LazyJudgeUnlockModal
            open={judgeModalOpen}
            onClose={() => setJudgeModalOpen(false)}
            onUnlocked={() => setJudgeModalOpen(false)}
          />
        </Suspense>
      ) : null}
    </>
  );
}

export default App;
