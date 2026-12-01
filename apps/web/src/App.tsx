import { useEffect, type JSX } from 'react';
import { Route, Switch } from 'wouter';
import { F13_BRAND_SEED } from '@fingertip/shared';
import { ExplorePage } from './pages/ExplorePage';
import { isNativeCapacitor } from './platform/capacitorEnv';

export function App(): JSX.Element {
  useEffect(() => {
    document.documentElement.lang = 'en';
    document.documentElement.dataset.theme = 'f13-signature';
    document.title = 'Fingertip';
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', F13_BRAND_SEED.themes['f13-signature'].background);
  }, []);

  useEffect(() => {
    if (!isNativeCapacitor()) return;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    void import('@capacitor/app')
      .then(({ App: CapApp }) =>
        disposed
          ? null
          : CapApp.addListener('backButton', () => {
              const ev = new CustomEvent('fingertip:back', { cancelable: true });
              if (window.dispatchEvent(ev) && !ev.defaultPrevented) {
                void CapApp.exitApp().catch(() => {});
              }
            })
      )
      .then((h) => {
        if (!h) return;
        if (disposed) void h.remove().catch(() => {});
        else handle = h;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (handle) void handle.remove().catch(() => {});
    };
  }, []);

  return (
    <>
      <div id="ft-live-polite" role="status" aria-live="polite" aria-atomic="true" className="sr-only" />
      <div id="ft-live-assertive" role="alert" aria-live="assertive" aria-atomic="true" className="sr-only" />
      <Switch>
        <Route path="/">{() => <ExplorePage />}</Route>
        <Route>{() => <ExplorePage />}</Route>
      </Switch>
    </>
  );
}

export default App;
