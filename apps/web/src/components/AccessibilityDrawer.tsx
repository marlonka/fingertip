import { useId, useRef, type JSX, type MutableRefObject } from 'react';
import { announceToAT } from '../platform/a11yAnnouncer';
import { useDialogSync } from '../platform/useDialogSync';
import { useA11yStore, type SpeechVerbosity } from '../state/a11yStore';

export interface AccessibilityDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenGesturesHelp?: () => void;
  previousFocusRef?: MutableRefObject<HTMLElement | null>;
}

const COPY = {
  en: {
    title: 'Voice settings',
    close: 'Close',
    languageLegend: 'Language',
    verbosityLegend: 'Spoken detail',
    verbosityConcise: 'Concise',
    verbosityDetailed: 'Detailed',
    speechRateLabel: 'Speech rate',
    announceVerbosityConcise: 'Spoken detail concise.',
    announceVerbosityDetailed: 'Spoken detail detailed.',
  },
  de: {
    title: 'Stimmeinstellungen',
    close: 'Schließen',
    languageLegend: 'Sprache',
    verbosityLegend: 'Ausführlichkeit',
    verbosityConcise: 'Kompakt',
    verbosityDetailed: 'Ausführlich',
    speechRateLabel: 'Sprechtempo',
    announceVerbosityConcise: 'Sprache kompakt.',
    announceVerbosityDetailed: 'Sprache ausführlich.',
  },
} as const;

export function AccessibilityDrawer({
  open,
  onClose,
  previousFocusRef,
}: AccessibilityDrawerProps): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const localPreviousFocusRef = useRef<HTMLElement | null>(null);
  const effectivePreviousFocusRef = previousFocusRef ?? localPreviousFocusRef;

  const titleId = useId();
  const localeEnId = useId();
  const localeDeId = useId();
  const verbosityConciseId = useId();
  const verbosityDetailedId = useId();
  const speechRateId = useId();

  const locale = useA11yStore((s) => s.locale);
  const speechRate = useA11yStore((s) => s.speechRate);
  const verbosity = useA11yStore((s) => s.verbosity);

  const setLocale = useA11yStore((s) => s.setLocale);
  const setSpeechRate = useA11yStore((s) => s.setSpeechRate);
  const setVerbosity = useA11yStore((s) => s.setVerbosity);

  const t = COPY[locale];

  useDialogSync(dialogRef, open, onClose, {
    initialFocusRef: closeBtnRef,
    hitTargetRef: panelRef,
    restoreFocus: true,
    previousFocusRef: effectivePreviousFocusRef,
  });

  const handleCloseDrawer = () => {
    if (dialogRef.current?.open) {
      dialogRef.current.close();
      return;
    }
    onClose();
  };

  const handleSelectVerbosity = (next: SpeechVerbosity) => {
    setVerbosity(next);
    announceToAT(
      next === 'detailed' ? t.announceVerbosityDetailed : t.announceVerbosityConcise,
      'normal',
      dialogRef.current,
      { allowDuringGradiumSpeech: true }
    );
  };

  return (
    <dialog
      ref={dialogRef}
      lang={locale}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="fixed inset-0 m-0 h-[100dvh] max-h-none w-screen max-w-none bg-transparent p-0 text-[var(--ft-fg)]"
    >
      <div className="flex h-full w-full justify-end">
        <div
          ref={panelRef}
          className="f13-safe-top f13-safe-bottom flex h-full w-[min(360px,90vw)] flex-col overflow-y-auto border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] text-[var(--ft-fg)]"
        >
          <div className="flex min-h-[48px] items-center justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-4">
            <h1 id={titleId} className="text-[1rem] font-normal leading-[1.25] tracking-[0.24px]">
              {t.title}
            </h1>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={handleCloseDrawer}
              className="flex min-h-[48px] min-w-[48px] items-center justify-end text-[0.875rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] hover:text-[var(--ft-ink-secondary)]"
            >
              {t.close}
            </button>
          </div>

          <div className="flex flex-1 flex-col gap-5 p-4">
            {/* Language EN / DE */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1.5 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                {t.languageLegend}
              </legend>
              <div className="grid grid-cols-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                <label
                  htmlFor={localeEnId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center rounded-none border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[0.875rem] leading-[1.35] focus-within:outline-[2px] focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-inner)] ${
                    locale === 'en'
                      ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={localeEnId}
                    type="radio"
                    name="ft-voice-locale"
                    value="en"
                    checked={locale === 'en'}
                    onChange={() => {
                      setLocale('en');
                      announceToAT('Language English.', 'normal', dialogRef.current, {
                        allowDuringGradiumSpeech: true,
                      });
                    }}
                    className="sr-only"
                  />
                  English
                </label>
                <label
                  htmlFor={localeDeId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center rounded-none px-2 text-[0.875rem] leading-[1.35] focus-within:outline-[2px] focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-inner)] ${
                    locale === 'de'
                      ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={localeDeId}
                    type="radio"
                    name="ft-voice-locale"
                    value="de"
                    checked={locale === 'de'}
                    onChange={() => {
                      setLocale('de');
                      announceToAT('Sprache Deutsch.', 'normal', dialogRef.current, {
                        allowDuringGradiumSpeech: true,
                      });
                    }}
                    className="sr-only"
                  />
                  Deutsch
                </label>
              </div>
            </fieldset>

            {/* Speech Verbosity */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1.5 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                {t.verbosityLegend}
              </legend>
              <div className="grid grid-cols-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                <label
                  htmlFor={verbosityConciseId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center rounded-none border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[0.875rem] leading-[1.35] focus-within:outline-[2px] focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-inner)] ${
                    verbosity === 'concise'
                      ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={verbosityConciseId}
                    type="radio"
                    name="ft-voice-verbosity"
                    value="concise"
                    checked={verbosity === 'concise'}
                    onChange={() => handleSelectVerbosity('concise')}
                    className="sr-only"
                  />
                  {t.verbosityConcise}
                </label>
                <label
                  htmlFor={verbosityDetailedId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center rounded-none px-2 text-[0.875rem] leading-[1.35] focus-within:outline-[2px] focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-inner)] ${
                    verbosity === 'detailed'
                      ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={verbosityDetailedId}
                    type="radio"
                    name="ft-voice-verbosity"
                    value="detailed"
                    checked={verbosity === 'detailed'}
                    onChange={() => handleSelectVerbosity('detailed')}
                    className="sr-only"
                  />
                  {t.verbosityDetailed}
                </label>
              </div>
            </fieldset>

            {/* Speech Rate (0.8x - 2.5x) */}
            <div className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2.5">
              <div className="mb-1 flex items-center justify-between gap-2 text-[0.875rem] leading-[1.3]">
                <label htmlFor={speechRateId} className="font-medium">
                  {t.speechRateLabel}
                </label>
                <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                  {speechRate.toFixed(1)}x
                </span>
              </div>
              <input
                id={speechRateId}
                type="range"
                min={0.8}
                max={2.5}
                step={0.1}
                value={speechRate}
                aria-valuetext={`${speechRate.toFixed(1)}x`}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="min-h-[44px] w-full accent-[var(--ft-fg)]"
              />
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}

export default AccessibilityDrawer;
