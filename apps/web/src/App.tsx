import { useEffect, type JSX } from 'react';
import { Route, Switch } from 'wouter';
import { F13_BRAND_SEED } from '@fingertip/shared';
import { ExplorePage } from './pages/ExplorePage';
import { isNativeCapacitor } from './platform/capacitorEnv';

export function App(): JSX.Element {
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

      <Switch>
        <Route path="/">{() => <ExplorePage />}</Route>
        <Route>{() => <ExplorePage />}</Route>
      </Switch>
    </>
  );
}

export default App;
