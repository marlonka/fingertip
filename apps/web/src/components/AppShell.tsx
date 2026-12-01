import { useCallback, type JSX, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { FingertipMark } from './F13Icons';

export interface AppShellProps {
  children: ReactNode;
  fullViewport?: boolean;
  statusText?: string;
}

const SKIP_CLASS =
  'visually-hidden fixed left-2 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]';

export function AppShell({ children, fullViewport = false, statusText }: AppShellProps): JSX.Element {
  const handleSkipToPlate = useCallback((event: ReactMouseEvent<HTMLAnchorElement>) => {
    const target =
      document.querySelector<HTMLElement>('[data-ft-plate-stage="true"]') ??
      document.getElementById('tactile-plate') ??
      document.querySelector<HTMLElement>('main#main-content');
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ block: 'nearest' });
    target.focus();
  }, []);

  return (
    <div
      lang="en"
      className={`flex flex-col bg-[var(--ft-bg)] text-[var(--ft-fg)] ${fullViewport ? 'h-[100dvh] overflow-hidden' : 'min-h-[100dvh]'}`}
    >
      <a href="#main-content" className={`${SKIP_CLASS} top-2`}>Skip to main content</a>
      <a href="#tactile-plate" onClick={handleSkipToPlate} className={`${SKIP_CLASS} top-14`}>
        Skip to tactile plate
      </a>

      <header className="f13-safe-top sticky top-0 z-20 shrink-0 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
        <div className="flex min-h-[40px] w-full items-center justify-between gap-3 px-3 py-1">
          <span className="flex shrink-0 items-center gap-2 text-[0.875rem] font-medium leading-normal tracking-[0.24px] text-[var(--ft-fg)]">
            <FingertipMark width={18} height={18} />
            <span>Fingertip</span>
          </span>
          {statusText ? (
            <span aria-hidden="true" className="f13-tnum min-w-0 truncate py-0.5 text-[0.75rem] font-normal leading-normal tracking-[0.24px] text-[var(--ft-ink-secondary)]">
              {statusText}
            </span>
          ) : null}
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className={fullViewport ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'f13-safe-bottom flex flex-1 flex-col pb-6'}>
        {children}
      </main>
    </div>
  );
}

export default AppShell;
