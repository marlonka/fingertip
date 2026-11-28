import type { JSX, ReactNode } from 'react';
import { Link } from 'wouter';
import { F13Mark } from './F13Icons';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';

export type AppPrimaryTab = 'explore' | 'lens' | 'maps' | 'commons';

export interface AppShellProps {
  children: ReactNode;
  activeTab?: AppPrimaryTab;
  hideChrome?: boolean;
  onOpenExport?: () => void;
  onOpenJudgeUnlock?: () => void;
}

const NAV_COPY = {
  en: {
    skip: 'Skip to main content',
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
    muteVoice: 'Mute voice',
    unmuteVoice: 'Unmute voice',
    readyNarration: 'Rest one finger on the plate to trace edges and hear regions.',
    listening: 'Listening',
    speaking: 'Speaking',
    standby: 'Ready',
  },
  de: {
    skip: 'Zum Hauptinhalt springen',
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
    muteVoice: 'Stimme stumm',
    unmuteVoice: 'Stimme an',
    readyNarration: 'Leg einen Finger auf das Tastblatt, um Kanten und Bereiche zu erkunden.',
    listening: 'Hört zu',
    speaking: 'Spricht',
    standby: 'Bereit',
  },
} as const;

export function AppShell({
  children,
  activeTab,
  hideChrome = false,
  onOpenExport,
  onOpenJudgeUnlock,
}: AppShellProps): JSX.Element {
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

  const t = NAV_COPY[locale];

  const activeRegion = currentPlate?.livingAid.regions.find((r) => r.id === activeRegionId) ?? null;
  const activeRegionLabel = activeRegion
    ? locale === 'de' && activeRegion.labelDe
      ? activeRegion.labelDe
      : activeRegion.label
    : null;

  const regionIndex = activeRegion && currentPlate
    ? currentPlate.livingAid.regions.findIndex((r) => r.id === activeRegion.id) + 1
    : 0;
  const regionTotal = currentPlate?.livingAid.regions.length ?? 0;

  const tabs: ReadonlyArray<{ id: AppPrimaryTab; href: string; label: string; index: string }> = [
    { id: 'explore', href: '/explore', label: t.explore, index: '(01)' },
    { id: 'lens', href: '/lens', label: t.lens, index: '(02)' },
    { id: 'maps', href: '/maps', label: t.maps, index: '(03)' },
    { id: 'commons', href: '/commons', label: t.commons, index: '(04)' },
  ];

  const isCurtain = theme === 'oled-screen-curtain';

  if (hideChrome) {
    return (
      <div className="min-h-[100dvh] bg-[var(--ft-bg)] text-[var(--ft-fg)]">
        <a
          href="#main-content"
          className="visually-hidden fixed left-2 top-2 z-50 border-[0.5px] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[12px] text-[var(--ft-accent-ink)]"
        >
          {t.skip}
        </a>
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[var(--ft-bg)] text-[var(--ft-fg)]">
      <a
        href="#main-content"
        className="visually-hidden fixed left-2 top-2 z-50 border-[0.5px] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[12px] text-[var(--ft-accent-ink)]"
      >
        {t.skip}
      </a>

      {/* Screen Curtain screen-reader / keyboard recovery button */}
      {isCurtain ? (
        <button
          type="button"
          onClick={toggleScreenCurtain}
          className="visually-hidden fixed right-2 top-2 z-50 px-3 py-2 text-[12px]"
        >
          {t.curtainExit}
        </button>
      ) : null}

      {/* Top Precision F13 Segmented Header (44px mobile / 40px desktop) */}
      <header className="sticky top-0 z-20 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
        <div className="mx-auto flex h-[44px] w-full max-w-[1320px] items-stretch justify-between sm:h-[40px]">
          {/* Co-Brand Lockup: Fingertip | Espresso · F13 */}
          <div className="flex items-stretch">
            <Link
              href="/explore"
              aria-label="Fingertip home"
              className="flex min-w-[48px] items-center justify-center border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[var(--ft-fg)]"
            >
              <F13Mark width={22} height={13.52} />
            </Link>
            <div className="flex items-center gap-2 border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[12px] tracking-[0.24px]">
              <span className="font-medium text-[var(--ft-fg)]">Fingertip</span>
              <span
                aria-hidden="true"
                className="hidden h-[14px] w-[0.5px] bg-[var(--ft-hairline)] sm:inline-block"
              />
              <span className="hidden text-[11px] text-[var(--ft-ink-secondary)] sm:inline">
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
                    className={`flex w-[116px] items-center justify-between border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2.5 text-[12px] tracking-[0.24px] transition-colors duration-150 ${
                      isActive
                        ? 'bg-[var(--ft-surface-stage)] text-[var(--ft-fg)]'
                        : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      aria-hidden="true"
                      className="f13-tnum text-[9px] leading-none text-[var(--ft-ink-secondary)]"
                    >
                      {tab.index}
                    </span>
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Right Utility Controls */}
          <div className="flex items-stretch">
            {regionTotal > 0 ? (
              <div className="f13-tnum hidden items-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[11px] text-[var(--ft-ink-secondary)] lg:flex">
                ({String(regionIndex).padStart(2, '0')}) / {String(regionTotal).padStart(2, '0')}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'de' : 'en')}
              aria-label={locale === 'en' ? 'Switch language to German' : 'Sprache auf Englisch wechseln'}
              className="flex min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2.5 text-[12px] tracking-[0.24px] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {locale === 'en' ? 'De' : 'En'}
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[12px] tracking-[0.24px] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {t.access}
            </button>

            {judgeRequired && onOpenJudgeUnlock ? (
              <button
                type="button"
                onClick={onOpenJudgeUnlock}
                className="hidden min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[12px] tracking-[0.24px] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] sm:flex"
              >
                {judgeUnlocked ? t.judgeActive : t.judgeBtn}
              </button>
            ) : null}

            {onOpenExport ? (
              <button
                type="button"
                onClick={onOpenExport}
                disabled={!currentPlate}
                className="flex min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[12px] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:text-[var(--ft-muted)]"
              >
                {t.exportBtn}
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Main Workspace Area (leaves room for sticky 48px Narration Strip + 60px Mobile Dock) */}
      <main id="main-content" tabIndex={-1} className="flex flex-1 flex-col pb-[112px] md:pb-[52px]">
        {children}
      </main>

      {/* Fixed Bottom Stack: 48px #222222 Live Narration Strip + 60px Flush-Edge Mobile Dock */}
      <div className="fixed inset-x-0 bottom-0 z-20 flex flex-col">
        {/* 48px Localized Espresso Dark Live Narration Strip */}
        <div
          className="flex h-[48px] items-center justify-between border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] px-3 text-[12px] text-[var(--ft-espresso-ink)]"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
            <span
              aria-hidden="true"
              className={`size-[6px] shrink-0 ${
                listening || speaking ? 'bg-[var(--ft-accent)]' : 'bg-[var(--ft-espresso-meta)]'
              }`}
            />
            <span className="shrink-0 text-[11px] text-[var(--ft-espresso-meta)]">
              {listening ? t.listening : speaking ? t.speaking : t.standby}
            </span>
            {activeRegionLabel ? (
              <span className="shrink-0 font-medium text-[var(--ft-accent)]">
                {activeRegionLabel}
              </span>
            ) : null}
            <span className="truncate text-[var(--ft-espresso-ink)]">
              {lastSpokenText || t.readyNarration}
            </span>
            {activeWord ? (
              <span className="hidden shrink-0 border-[0.5px] border-[var(--ft-accent)] px-1.5 py-0.5 text-[11px] text-[var(--ft-accent)] sm:inline">
                {activeWord}
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setMuted(!muted)}
            aria-pressed={muted}
            className="ml-2 flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-end text-[11px] text-[var(--ft-espresso-meta)] hover:text-[var(--ft-espresso-ink)]"
          >
            {muted ? t.unmuteVoice : t.muteVoice}
          </button>
        </div>

        {/* Flush-Edge 60px Mobile Bottom Dock (Capacitor 8 edge-to-edge safe-area-inset-bottom) */}
        <nav
          aria-label={t.mobileNav}
          className="f13-safe-bottom grid grid-cols-4 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] md:hidden"
        >
          {tabs.map((tab, idx) => {
            const isActive = activeTab === tab.id;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-[58px] flex-col items-center justify-center gap-0.5 text-[12px] tracking-[0.24px] ${
                  idx > 0 ? 'border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]' : ''
                } ${
                  isActive
                    ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                    : 'bg-[var(--ft-bg)] text-[var(--ft-fg)]'
                }`}
              >
                <span className="f13-tnum text-[9px] opacity-70">{tab.index}</span>
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

export default AppShell;
