import { Suspense, lazy, useEffect, type JSX } from 'react';
import { Route, Switch } from 'wouter';
import { F13_BRAND_SEED } from '@fingertip/shared';
import { getJudgeStatus } from './platform/apiClient';
import { isNativeCapacitor } from './platform/capacitorEnv';
import { useA11yStore } from './state/a11yStore';

const ExplorePage = lazy(() => import('./pages/ExplorePage'));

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

export function App(): JSX.Element {
  const setJudgeStatus = useA11yStore((s) => s.setJudgeStatus);

  // Lock English locale, pure light F13 signature theme, and document title
  useEffect(() => {
    document.documentElement.lang = 'en';
    document.documentElement.dataset.theme = 'f13-signature';
    document.title = 'Fingertip';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', F13_BRAND_SEED.themes['f13-signature'].background);
    }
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

  // Capacitor 8 Android hardware back-button handler (lazy-loaded only on native)
  useEffect(() => {
    if (!isNativeCapacitor()) return;

    let disposed = false;
    let backListener: { remove: () => Promise<void> } | null = null;

    void import('@capacitor/app')
      .then(({ App: CapApp }) => {
        if (disposed) return;

        void CapApp.addListener('backButton', () => {
          const backEvent = new CustomEvent('fingertip:back', { cancelable: true });
          const notHandled = window.dispatchEvent(backEvent);
          if (!notHandled || backEvent.defaultPrevented) {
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
      if (backListener) void backListener.remove().catch(() => {});
    };
  }, []);

  return (
    <>
      {/* Single root AT live-region pair kept outside overlays */}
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
          <Route path="/">{() => <ExplorePage />}</Route>
          <Route>{() => <ExplorePage />}</Route>
        </Switch>
      </Suspense>
    </>
  );
}

export default App;
