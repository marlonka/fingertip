import {
  useCallback,
  useId,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { Link } from 'wouter';
import { announceToAT } from '../platform/a11yAnnouncer';
import { useDialogSync } from '../platform/useDialogSync';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import { FingertipMark } from './F13Icons';

export const OPEN_GESTURES_HELP_EVENT = 'fingertip:openGesturesHelp';

export type AppPrimaryTab = 'explore' | 'lens' | 'maps' | 'commons';

export interface AppShellProps {
  children: ReactNode;
  activeTab?: AppPrimaryTab;
  hideChrome?: boolean;
  fullViewport?: boolean;
  onOpenExport?: () => void;
  onOpenJudgeUnlock?: () => void;
  onSubmitPrompt?: (prompt: string) => void;
  promptBusy?: boolean;
  alwaysOnMic?: boolean;
  onToggleAlwaysOnMic?: () => void;
}

const SHELL_COPY = {
  en: {
    skip: 'Skip to main content',
    skipToPlate: 'Skip to tactile plate',
    homeLabel: 'Fingertip home',
    menu: 'Menu',
    close: 'Close',
    promptHeading: 'Type what to feel',
    promptPlaceholder: 'Example: butterfly, sailboat, Eiffel Tower',
    drawBtn: 'Draw',
    drawingBtn: 'Drawing…',
    routesHeading: 'Workspaces',
    explore: 'Tactile canvas',
    lens: 'Camera lens',
    maps: 'Pre-walk maps',
    commons: 'Plates library',
    stage: 'Keynote stage',
    postcard: 'Postcard specimen',
    download: 'Android APK',
    languageHeading: 'Language',
    toolsHeading: 'Voice and export',
    voiceSettings: 'Voice settings',
    alwaysOnMicOn: 'Always-on microphone: On',
    alwaysOnMicOff: 'Always-on microphone: Off',
    muteVoice: 'Mute voice',
    unmuteVoice: 'Unmute voice',
    exportBtn: 'Export DIN 32976 / STL',
    judgeBtn: 'Unlock live generation',
    judgeActive: 'Live key active',
  },
  de: {
    skip: 'Zum Hauptinhalt springen',
    skipToPlate: 'Direkt zur Tastgrafik',
    homeLabel: 'Fingertip Startseite',
    menu: 'Menü',
    close: 'Schließen',
    promptHeading: 'Motiv eingeben',
    promptPlaceholder: 'Beispiel: Schmetterling, Segelboot, Eiffelturm',
    drawBtn: 'Zeichnen',
    drawingBtn: 'Zeichnet…',
    routesHeading: 'Bereiche',
    explore: 'Tastfläche',
    lens: 'Kamera',
    maps: 'Karten',
    commons: 'Bibliothek',
    stage: 'Bühnenmodus',
    postcard: 'Postkarte',
    download: 'Android APK',
    languageHeading: 'Sprache',
    toolsHeading: 'Stimme und Export',
    voiceSettings: 'Stimmeinstellungen',
    alwaysOnMicOn: 'Dauer-Mikrofon: Ein',
    alwaysOnMicOff: 'Dauer-Mikrofon: Aus',
    muteVoice: 'Stimme stumm',
    unmuteVoice: 'Stimme aktivieren',
    exportBtn: 'Export DIN 32976 / STL',
    judgeBtn: 'Live-Modus freischalten',
    judgeActive: 'Live-Schlüssel aktiv',
  },
} as const;

export function AppShell({
  children,
  activeTab,
  hideChrome = false,
  fullViewport = false,
  onOpenExport,
  onOpenJudgeUnlock,
  onSubmitPrompt,
  promptBusy = false,
  alwaysOnMic,
  onToggleAlwaysOnMic,
}: AppShellProps): JSX.Element {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const menuDialogRef = useRef<HTMLDialogElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);
  const menuCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuPreviousFocusRef = useRef<HTMLElement | null>(null);

  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [typedPrompt, setTypedPrompt] = useState<string>('');

  const menuTitleId = useId();
  const promptInputId = useId();

  const locale = useA11yStore((s) => s.locale);
  const judgeRequired = useA11yStore((s) => s.judgeRequired);
  const judgeUnlocked = useA11yStore((s) => s.judgeUnlocked);
  const setLocale = useA11yStore((s) => s.setLocale);
  const setDrawerOpen = useA11yStore((s) => s.setDrawerOpen);

  const currentPlate = usePlateStore((s) => s.currentPlate);

  const muted = useVoiceStore((s) => s.muted);
  const setMuted = useVoiceStore((s) => s.setMuted);

  const t = SHELL_COPY[locale];

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);

  useDialogSync(menuDialogRef, menuOpen, closeMenu, {
    initialFocusRef: menuCloseBtnRef,
    hitTargetRef: menuPanelRef,
    restoreFocus: true,
    previousFocusRef: menuPreviousFocusRef,
  });

  const handleCloseMenuClick = useCallback(() => {
    if (menuDialogRef.current?.open) {
      menuDialogRef.current.close();
      return;
    }
    setMenuOpen(false);
  }, []);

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

  const handleMenuPromptSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const cleaned = typedPrompt.trim();
      if (!cleaned || !onSubmitPrompt) {
        return;
      }
      setTypedPrompt('');
      handleCloseMenuClick();
      onSubmitPrompt(cleaned);
    },
    [typedPrompt, onSubmitPrompt, handleCloseMenuClick]
  );

  const handleOpenVoiceSettings = useCallback(() => {
    menuPreviousFocusRef.current = null;
    handleCloseMenuClick();
    setDrawerOpen(true);
  }, [handleCloseMenuClick, setDrawerOpen]);

  const handleExportClick = useCallback(() => {
    if (!onOpenExport || !currentPlate) {
      return;
    }
    menuPreviousFocusRef.current = null;
    handleCloseMenuClick();
    onOpenExport();
  }, [onOpenExport, currentPlate, handleCloseMenuClick]);

  const handleJudgeClick = useCallback(() => {
    if (!onOpenJudgeUnlock) {
      return;
    }
    menuPreviousFocusRef.current = null;
    handleCloseMenuClick();
    onOpenJudgeUnlock();
  }, [onOpenJudgeUnlock, handleCloseMenuClick]);

  const handleSelectLocale = useCallback(
    (next: 'en' | 'de') => {
      setLocale(next);
      announceToAT(
        next === 'de' ? 'Sprache Deutsch.' : 'Language English.',
        'normal',
        menuDialogRef.current,
        { allowDuringGradiumSpeech: true }
      );
    },
    [setLocale]
  );

  if (hideChrome) {
    return (
      <div
        ref={shellRef}
        lang={locale}
        className="f13-safe-top f13-safe-bottom min-h-[100dvh] bg-[var(--ft-bg)] text-[var(--ft-fg)]"
      >
        <a
          href="#main-content"
          className="visually-hidden fixed left-2 top-2 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
        >
          {t.skip}
        </a>
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    );
  }

  const navLinks: ReadonlyArray<{
    href: string;
    label: string;
    isCurrent?: boolean;
  }> = [
    { href: '/', label: t.explore, isCurrent: activeTab === 'explore' },
    { href: '/lens', label: t.lens, isCurrent: activeTab === 'lens' },
    { href: '/maps', label: t.maps, isCurrent: activeTab === 'maps' },
    { href: '/commons', label: t.commons, isCurrent: activeTab === 'commons' },
    { href: '/stage', label: t.stage },
    { href: '/feel/human-heart', label: t.postcard },
    { href: '/download', label: t.download },
  ];

  return (
    <div
      ref={shellRef}
      lang={locale}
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
        {t.skip}
      </a>
      {activeTab !== 'commons' ? (
        <a
          href="#tactile-plate"
          onClick={handleSkipToPlate}
          className="visually-hidden fixed left-2 top-14 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
        >
          {t.skipToPlate}
        </a>
      ) : null}

      {/* Whisper-quiet 44px F13 Top Header: [H5 Mark] Fingertip ········ Menu */}
      <header className="f13-safe-top sticky top-0 z-20 shrink-0 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
        <div className="flex h-[44px] w-full items-stretch justify-between">
          <Link
            href="/"
            aria-label={t.homeLabel}
            className="flex min-h-[44px] items-center gap-2 px-3 text-[0.9375rem] font-medium leading-none tracking-[0.2px] text-[var(--ft-fg)]"
          >
            <FingertipMark width={20} height={20} />
            <span>Fingertip</span>
          </Link>

          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            className="flex min-h-[44px] min-w-[64px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 text-[0.875rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
          >
            {t.menu}
          </button>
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

      {/* Slide-over Menu Drawer for Judges, Helpers & Secondary Routes */}
      <dialog
        ref={menuDialogRef}
        lang={locale}
        aria-labelledby={menuTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="fixed inset-0 m-0 h-[100dvh] max-h-none w-screen max-w-none bg-transparent p-0 text-[var(--ft-fg)]"
      >
        <div className="flex h-full w-full justify-end">
          <div
            ref={menuPanelRef}
            className="f13-safe-top f13-safe-bottom flex h-full w-[min(360px,90vw)] flex-col overflow-y-auto border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] text-[var(--ft-fg)]"
          >
            <div className="flex min-h-[48px] items-center justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-4">
              <h2 id={menuTitleId} className="text-[1rem] font-normal leading-[1.25] tracking-[0.24px]">
                {t.menu}
              </h2>
              <button
                ref={menuCloseBtnRef}
                type="button"
                onClick={handleCloseMenuClick}
                className="flex min-h-[48px] min-w-[48px] items-center justify-end text-[0.875rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] hover:text-[var(--ft-ink-secondary)]"
              >
                {t.close}
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-5 p-4">
              {/* Optional typed prompt fallback for noisy demo halls */}
              {onSubmitPrompt ? (
                <form onSubmit={handleMenuPromptSubmit} className="flex flex-col gap-1.5">
                  <label
                    htmlFor={promptInputId}
                    className="text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]"
                  >
                    {t.promptHeading}
                  </label>
                  <div className="flex items-stretch border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                    <input
                      id={promptInputId}
                      type="text"
                      value={typedPrompt}
                      onChange={(e) => setTypedPrompt(e.target.value)}
                      placeholder={t.promptPlaceholder}
                      className="min-h-[48px] min-w-0 flex-1 bg-[var(--ft-bg)] px-3 text-[0.875rem] leading-[1.35] text-[var(--ft-fg)]"
                    />
                    <button
                      type="submit"
                      disabled={promptBusy || typedPrompt.trim().length === 0}
                      className="min-h-[48px] shrink-0 border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-4 text-[0.875rem] font-medium leading-[1.35] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                    >
                      {promptBusy ? t.drawingBtn : t.drawBtn}
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Language 1-tap EN / DE Switch */}
              <div>
                <p className="mb-1.5 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                  {t.languageHeading}
                </p>
                <div className="grid grid-cols-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                  <button
                    type="button"
                    aria-pressed={locale === 'en'}
                    onClick={() => handleSelectLocale('en')}
                    className={`min-h-[48px] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.875rem] leading-[1.35] transition-colors duration-150 ${
                      locale === 'en'
                        ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                        : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    aria-pressed={locale === 'de'}
                    onClick={() => handleSelectLocale('de')}
                    className={`min-h-[48px] px-3 text-[0.875rem] leading-[1.35] transition-colors duration-150 ${
                      locale === 'de'
                        ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                        : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    Deutsch
                  </button>
                </div>
              </div>

              {/* Navigation Links */}
              <nav aria-label={t.routesHeading}>
                <p className="mb-1.5 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                  {t.routesHeading}
                </p>
                <ul className="m-0 flex list-none flex-col border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-0">
                  {navLinks.map((item, idx) => (
                    <li
                      key={item.href}
                      className={
                        idx > 0
                          ? 'border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]'
                          : ''
                      }
                    >
                      <Link
                        href={item.href}
                        onClick={handleCloseMenuClick}
                        aria-current={item.isCurrent ? 'page' : undefined}
                        className={`flex min-h-[48px] w-full items-center justify-between px-3.5 text-[0.875rem] leading-[1.35] tracking-[0.24px] transition-colors duration-150 ${
                          item.isCurrent
                            ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                            : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                        }`}
                      >
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>

              {/* Voice Settings, Mute, Export, Unlock */}
              <div>
                <p className="mb-1.5 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                  {t.toolsHeading}
                </p>
                <div className="flex flex-col border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                  <button
                    type="button"
                    onClick={handleOpenVoiceSettings}
                    className="flex min-h-[48px] w-full items-center justify-between px-3.5 text-left text-[0.875rem] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                  >
                    <span>{t.voiceSettings}</span>
                  </button>

                  {onToggleAlwaysOnMic ? (
                    <button
                      type="button"
                      aria-pressed={Boolean(alwaysOnMic)}
                      onClick={onToggleAlwaysOnMic}
                      className={`flex min-h-[48px] w-full items-center justify-between border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3.5 text-left text-[0.875rem] leading-[1.35] transition-colors duration-150 ${
                        alwaysOnMic
                          ? 'bg-[var(--ft-accent)] font-medium text-[var(--ft-accent-ink)]'
                          : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                      }`}
                    >
                      <span>{alwaysOnMic ? t.alwaysOnMicOn : t.alwaysOnMicOff}</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    aria-pressed={muted}
                    onClick={() => setMuted(!muted)}
                    className={`flex min-h-[48px] w-full items-center justify-between border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3.5 text-left text-[0.875rem] leading-[1.35] transition-colors duration-150 ${
                      muted
                        ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                        : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    <span>{muted ? t.unmuteVoice : t.muteVoice}</span>
                  </button>

                  {onOpenExport ? (
                    <button
                      type="button"
                      disabled={!currentPlate}
                      onClick={handleExportClick}
                      className="flex min-h-[48px] w-full items-center justify-between border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3.5 text-left text-[0.875rem] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:text-[var(--ft-muted)]"
                    >
                      <span>{t.exportBtn}</span>
                    </button>
                  ) : null}

                  {judgeRequired && onOpenJudgeUnlock ? (
                    <button
                      type="button"
                      onClick={handleJudgeClick}
                      className={`flex min-h-[48px] w-full items-center justify-between border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3.5 text-left text-[0.875rem] leading-[1.35] transition-colors duration-150 ${
                        judgeUnlocked
                          ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                          : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                      }`}
                    >
                      <span>{judgeUnlocked ? t.judgeActive : t.judgeBtn}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </dialog>
    </div>
  );
}

export default AppShell;
