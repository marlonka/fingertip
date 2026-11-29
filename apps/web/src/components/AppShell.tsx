import {
  useCallback,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { FingertipMark } from './F13Icons';

export type AppPrimaryTab = 'explore' | 'lens' | 'maps' | 'commons';

export interface AppShellProps {
  children: ReactNode;
  activeTab?: AppPrimaryTab;
  hideChrome?: boolean;
  fullViewport?: boolean;
  statusText?: string;
  onOpenExport?: () => void;
  onOpenJudgeUnlock?: () => void;
  onSubmitPrompt?: (prompt: string) => void;
  promptBusy?: boolean;
}

export function AppShell({
  children,
  hideChrome = false,
  fullViewport = false,
  statusText,
}: AppShellProps): JSX.Element {
  const handleSkipToPlate = useCallback((event: ReactMouseEvent<HTMLAnchorElement>) => {
    const target =
      document.querySelector<HTMLElement>('[data-ft-plate-stage="true"]') ??
      document.getElementById('tactile-plate') ??
      document.querySelector<HTMLElement>('main#main-content');
    if (!target) {
      return;
    }
    event.preventDefault();
    target.scrollIntoView({ block: 'nearest' });
    target.focus();
  }, []);

  if (hideChrome) {
    return (
      <div
        lang="en"
        className="f13-safe-top f13-safe-bottom min-h-[100dvh] bg-[var(--ft-bg)] text-[var(--ft-fg)]"
      >
        <a
          href="#main-content"
          className="visually-hidden fixed left-2 top-2 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
        >
          Skip to main content
        </a>
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    );
  }

  return (
    <div
      lang="en"
      className={
        fullViewport
          ? 'flex h-[100dvh] flex-col overflow-hidden bg-[var(--ft-bg)] text-[var(--ft-fg)]'
          : 'flex min-h-[100dvh] flex-col bg-[var(--ft-bg)] text-[var(--ft-fg)]'
      }
    >
      <a
        href="#main-content"
        className="visually-hidden fixed left-2 top-2 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
      >
        Skip to main content
      </a>
      <a
        href="#tactile-plate"
        onClick={handleSkipToPlate}
        className="visually-hidden fixed left-2 top-14 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
      >
        Skip to tactile plate
      </a>

      {/* Whisper-quiet 40px F13 Top Header: [H5 Mark] Fingertip ········ optional status */}
      <header className="f13-safe-top sticky top-0 z-20 shrink-0 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
        <div className="flex h-[40px] w-full items-center justify-between gap-3 px-3">
          <span className="flex shrink-0 items-center gap-2 text-[0.875rem] font-medium leading-none tracking-[0.24px] text-[var(--ft-fg)]">
            <FingertipMark width={18} height={18} />
            <span>Fingertip</span>
          </span>

          {statusText ? (
            <span
              aria-hidden="true"
              className="f13-tnum truncate text-[0.75rem] font-normal leading-none tracking-[0.24px] text-[var(--ft-ink-secondary)]"
            >
              {statusText}
            </span>
          ) : null}
        </div>
      </header>

      {/* Main Workspace */}
      <main
        id="main-content"
        tabIndex={-1}
        className={
          fullViewport
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'f13-safe-bottom flex flex-1 flex-col pb-6'
        }
      >
        {children}
      </main>
    </div>
  );
}

export default AppShell;
