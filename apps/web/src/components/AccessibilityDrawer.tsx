import { useEffect, useId, useRef, type JSX } from 'react';
import { F13_BRAND_SEED, THEME_IDS, type ThemeId } from '@fingertip/shared';
import { announceToAT } from '../platform/a11yAnnouncer';
import { useA11yStore, type SpeechVerbosity } from '../state/a11yStore';

export interface AccessibilityDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenGesturesHelp?: () => void;
}

const OPEN_GESTURES_HELP_EVENT = 'fingertip:openGesturesHelp';

const COPY = {
  en: {
    title: 'Accessibility & display',
    close: 'Close',
    languageLegend: 'Language',
    themeLegend: 'Contrast theme',
    verbosityLegend: 'Verbosity',
    verbosityConcise: 'Concise',
    verbosityDetailed: 'Detailed',
    speechRateLabel: 'Speech rate',
    strokeLabel: 'Contour thickness',
    blendLabel: 'Vector to photo blend',
    calibrationLabel: 'Handset short edge (mm)',
    aidsLegend: 'Tactile & low-vision aids',
    regionList: 'Accessible region list',
    loupe: 'Offset tactile loupe',
    threeRelief: '3D plaster relief',
    curtainOn: 'Enable screen curtain',
    curtainOff: 'Disable screen curtain',
    curtainNote: '0-nit display. Triple-tap three fingers to toggle.',
    gesturesGuideBtn: 'Touch & keyboard guide (?)',
    announceThemePrefix: 'Theme',
    announceCurtainOn: 'Screen curtain on.',
    announceCurtainOff: 'Screen curtain off.',
    announceVerbosityConcise: 'Verbosity concise.',
    announceVerbosityDetailed: 'Verbosity detailed.',
    announceRegionListOn: 'Region list on.',
    announceRegionListOff: 'Region list off.',
  },
  de: {
    title: 'Barrierefreiheit & Anzeige',
    close: 'Schließen',
    languageLegend: 'Sprache',
    themeLegend: 'Kontrastthema',
    verbosityLegend: 'Ausführlichkeit',
    verbosityConcise: 'Kompakt',
    verbosityDetailed: 'Ausführlich',
    speechRateLabel: 'Sprechtempo',
    strokeLabel: 'Konturstärke',
    blendLabel: 'Vektor-zu-Foto-Überblendung',
    calibrationLabel: 'Gerätebreite (mm)',
    aidsLegend: 'Tast- & Sehhilfen',
    regionList: 'Barrierefreie Bereichsliste',
    loupe: 'Versetzte Tastlupe',
    threeRelief: '3D-Gipsrelief',
    curtainOn: 'Bildschirmvorhang aktivieren',
    curtainOff: 'Bildschirmvorhang deaktivieren',
    curtainNote: '0-Nit-Display. Dreifachtipp mit drei Fingern zum Umschalten.',
    gesturesGuideBtn: 'Gesten- & Tastaturhilfe (?)',
    announceThemePrefix: 'Thema',
    announceCurtainOn: 'Bildschirmvorhang an.',
    announceCurtainOff: 'Bildschirmvorhang aus.',
    announceVerbosityConcise: 'Sprache kompakt.',
    announceVerbosityDetailed: 'Sprache ausführlich.',
    announceRegionListOn: 'Bereichsliste an.',
    announceRegionListOff: 'Bereichsliste aus.',
  },
} as const;

const THEME_SWATCH_STYLES: Record<ThemeId, { readonly outer: string; readonly inner: string }> = {
  'f13-signature': {
    outer: 'border-[2px] border-[#8c8c8c] bg-[#ffffff]',
    inner: 'size-[6px] bg-[#000000]',
  },
  'f13-high-contrast-aaa': {
    outer: 'border-[2px] border-[#000000] bg-[#ffffff]',
    inner: 'size-[8px] border-[2px] border-[#000000] bg-[#ffcf22]',
  },
  'obsidian-gold-aaa': {
    outer: 'border-[2px] border-[#ffcf22] bg-[#000000]',
    inner: 'size-[6px] bg-[#ffcf22]',
  },
  'amber-night': {
    outer: 'border-[2px] border-[#ffb000] bg-[#0a0804]',
    inner: 'size-[6px] bg-[#ffd670]',
  },
  'oled-screen-curtain': {
    outer: 'border-[2px] border-[#595959] bg-[#000000]',
    inner: 'size-[4px] border border-[#595959] bg-[#000000]',
  },
};

export function AccessibilityDrawer({
  open,
  onClose,
  onOpenGesturesHelp,
}: AccessibilityDrawerProps): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const localeEnId = useId();
  const localeDeId = useId();
  const verbosityConciseId = useId();
  const verbosityDetailedId = useId();
  const speechRateId = useId();
  const regionListId = useId();
  const loupeId = useId();
  const threeReliefId = useId();
  const strokeId = useId();
  const blendId = useId();
  const mmId = useId();

  const theme = useA11yStore((s) => s.theme);
  const locale = useA11yStore((s) => s.locale);
  const speechRate = useA11yStore((s) => s.speechRate);
  const verbosity = useA11yStore((s) => s.verbosity);
  const strokeScale = useA11yStore((s) => s.strokeScale);
  const loupeEnabled = useA11yStore((s) => s.loupeEnabled);
  const regionListMode = useA11yStore((s) => s.regionListMode);
  const vectorPhotoBlend = useA11yStore((s) => s.vectorPhotoBlend);
  const threeReliefOpen = useA11yStore((s) => s.threeReliefOpen);
  const deviceShortEdgeMm = useA11yStore((s) => s.deviceShortEdgeMm);

  const setTheme = useA11yStore((s) => s.setTheme);
  const toggleScreenCurtain = useA11yStore((s) => s.toggleScreenCurtain);
  const setLocale = useA11yStore((s) => s.setLocale);
  const setSpeechRate = useA11yStore((s) => s.setSpeechRate);
  const setVerbosity = useA11yStore((s) => s.setVerbosity);
  const setStrokeScale = useA11yStore((s) => s.setStrokeScale);
  const setLoupeEnabled = useA11yStore((s) => s.setLoupeEnabled);
  const setRegionListMode = useA11yStore((s) => s.setRegionListMode);
  const setVectorPhotoBlend = useA11yStore((s) => s.setVectorPhotoBlend);
  const setThreeReliefOpen = useA11yStore((s) => s.setThreeReliefOpen);
  const setDeviceShortEdgeMm = useA11yStore((s) => s.setDeviceShortEdgeMm);

  const t = COPY[locale];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      closeBtnRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Light-dismiss pointerdown/pointerup outside sheet (progressive enhancement alongside closedby="any")
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      if (open) {
        onClose();
      }
    };

    let pressedOutside = false;
    const isOutsideSheet = (e: PointerEvent): boolean => {
      const sheet = sheetRef.current;
      if (!sheet) return false;
      const r = sheet.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutsideSheet(e);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutsideSheet(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [open, onClose]);

  const isCurtain = theme === 'oled-screen-curtain';

  const handleSelectTheme = (themeId: ThemeId) => {
    setTheme(themeId);
    const spec = F13_BRAND_SEED.themes[themeId];
    const labelText = locale === 'de' ? spec.labelDe : spec.label;
    announceToAT(`${t.announceThemePrefix}: ${labelText}.`, 'normal', dialogRef.current, {
      allowDuringGradiumSpeech: true,
    });
  };

  const handleToggleCurtain = () => {
    const willEnable = !isCurtain;
    toggleScreenCurtain();
    announceToAT(
      willEnable ? t.announceCurtainOn : t.announceCurtainOff,
      'high',
      dialogRef.current,
      { allowDuringGradiumSpeech: true }
    );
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

  const handleToggleRegionList = (checked: boolean) => {
    setRegionListMode(checked);
    announceToAT(
      checked ? t.announceRegionListOn : t.announceRegionListOff,
      'normal',
      dialogRef.current,
      { allowDuringGradiumSpeech: true }
    );
  };

  const handleOpenGesturesGuide = () => {
    onClose();
    if (onOpenGesturesHelp) {
      onOpenGesturesHelp();
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(OPEN_GESTURES_HELP_EVENT));
    }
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
          ref={sheetRef}
          className="flex h-full w-[min(380px,92vw)] flex-col overflow-y-auto border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] text-[var(--ft-fg)]"
        >
          <div className="flex min-h-[48px] items-center justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-4 py-1">
            <h1 id={titleId} className="text-[1rem] font-normal leading-[1.25] tracking-[0.24px]">
              {t.title}
            </h1>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              className="flex min-h-[48px] min-w-[48px] items-center justify-end text-[0.875rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] hover:text-[var(--ft-ink-secondary)]"
            >
              {t.close}
            </button>
          </div>

          <div className="flex flex-1 flex-col gap-3 p-3">
            {/* Language Selection */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                {t.languageLegend}
              </legend>
              <div className="grid grid-cols-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                <label
                  htmlFor={localeEnId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[0.875rem] leading-[1.35] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-outer)] ${
                    locale === 'en'
                      ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={localeEnId}
                    type="radio"
                    name="ft-locale"
                    value="en"
                    checked={locale === 'en'}
                    onChange={() => {
                      setLocale('en');
                      announceToAT('Language English.', 'normal', dialogRef.current, {
                        allowDuringGradiumSpeech: true,
                      });
                    }}
                    className="visually-hidden"
                  />
                  English
                </label>
                <label
                  htmlFor={localeDeId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center px-2 text-[0.875rem] leading-[1.35] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-outer)] ${
                    locale === 'de'
                      ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={localeDeId}
                    type="radio"
                    name="ft-locale"
                    value="de"
                    checked={locale === 'de'}
                    onChange={() => {
                      setLocale('de');
                      announceToAT('Sprache Deutsch.', 'normal', dialogRef.current, {
                        allowDuringGradiumSpeech: true,
                      });
                    }}
                    className="visually-hidden"
                  />
                  Deutsch
                </label>
              </div>
            </fieldset>

            {/* 5-Theme Selector synced 1:1 to F13_BRAND_SEED.themes */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                {t.themeLegend}
              </legend>
              <div className="flex flex-col border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                {THEME_IDS.map((themeId: ThemeId, idx: number) => {
                  const spec = F13_BRAND_SEED.themes[themeId];
                  const selected = theme === themeId;
                  const labelText = locale === 'de' ? spec.labelDe : spec.label;
                  const indexStr = String(idx + 1).padStart(2, '0');
                  const radioId = `ft-theme-${themeId}`;
                  const swatch = THEME_SWATCH_STYLES[themeId];
                  return (
                    <div
                      key={themeId}
                      className={`flex min-h-[48px] items-center justify-between px-3 text-[0.875rem] leading-[1.3] ${
                        idx > 0
                          ? `border-t-[length:var(--ft-hairline-width)] ${
                              selected
                                ? 'border-[var(--ft-border-interactive-tinted)]'
                                : 'border-[var(--ft-hairline)]'
                            }`
                          : ''
                      } ${
                        selected
                          ? 'bg-[var(--ft-surface-stage)] font-medium'
                          : 'bg-[var(--ft-bg)] hover:bg-[var(--ft-surface-inset)]'
                      }`}
                    >
                      <div className="flex flex-1 items-center gap-2">
                        <input
                          id={radioId}
                          type="radio"
                          name="ft-theme"
                          value={themeId}
                          checked={selected}
                          onChange={() => handleSelectTheme(themeId)}
                          className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
                        />
                        <label
                          htmlFor={radioId}
                          className="flex flex-1 cursor-pointer items-center gap-2 py-1.5"
                        >
                          <span aria-hidden="true" className="f13-tnum text-[var(--ft-ink-secondary)]">
                            {indexStr}
                          </span>
                          <span>{labelText}</span>
                        </label>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`inline-flex size-[18px] shrink-0 items-center justify-center ${swatch.outer}`}
                      >
                        <span className={`block ${swatch.inner}`} />
                      </span>
                    </div>
                  );
                })}
              </div>
            </fieldset>

            {/* Speech Verbosity 2-Cell Segmented Radio Group */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                {t.verbosityLegend}
              </legend>
              <div className="grid grid-cols-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                <label
                  htmlFor={verbosityConciseId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[0.875rem] leading-[1.35] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-outer)] ${
                    verbosity === 'concise'
                      ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={verbosityConciseId}
                    type="radio"
                    name="ft-verbosity"
                    value="concise"
                    checked={verbosity === 'concise'}
                    onChange={() => handleSelectVerbosity('concise')}
                    className="visually-hidden"
                  />
                  {t.verbosityConcise}
                </label>
                <label
                  htmlFor={verbosityDetailedId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center px-2 text-[0.875rem] leading-[1.35] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-outer)] ${
                    verbosity === 'detailed'
                      ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <input
                    id={verbosityDetailedId}
                    type="radio"
                    name="ft-verbosity"
                    value="detailed"
                    checked={verbosity === 'detailed'}
                    onChange={() => handleSelectVerbosity('detailed')}
                    className="visually-hidden"
                  />
                  {t.verbosityDetailed}
                </label>
              </div>
            </fieldset>

            {/* Primary Speech Rate Control (0.8x-2.5x — positioned directly beneath Verbosity above fold) */}
            <div className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2">
              <div className="mb-0.5 flex items-center justify-between gap-2 text-[0.875rem] leading-[1.3]">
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

            {/* Quick Screen Curtain Toggle */}
            <div className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-2.5">
              <button
                type="button"
                onClick={handleToggleCurtain}
                className="flex min-h-[48px] w-full items-center justify-center bg-[var(--ft-accent)] px-4 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
              >
                {isCurtain ? t.curtainOff : t.curtainOn}
              </button>
              <p className="mt-1.5 text-[0.8125rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                {t.curtainNote}
              </p>
            </div>

            {/* Lazy Touch & Keyboard Guide Trigger */}
            <button
              type="button"
              onClick={handleOpenGesturesGuide}
              className="flex min-h-[48px] w-full items-center justify-between border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-2 text-left text-[0.875rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              <span>{t.gesturesGuideBtn}</span>
            </button>

            {/* Tactile & Low-Vision Checkboxes */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1 text-[0.875rem] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                {t.aidsLegend}
              </legend>
              <div className="flex flex-col border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                <div className="flex min-h-[48px] items-center gap-3 px-3 hover:bg-[var(--ft-surface-inset)]">
                  <input
                    id={regionListId}
                    type="checkbox"
                    checked={regionListMode}
                    onChange={(e) => handleToggleRegionList(e.target.checked)}
                    className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
                  />
                  <label
                    htmlFor={regionListId}
                    className="flex-1 cursor-pointer py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-fg)]"
                  >
                    {t.regionList}
                  </label>
                </div>

                <div className="flex min-h-[48px] items-center gap-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 hover:bg-[var(--ft-surface-inset)]">
                  <input
                    id={loupeId}
                    type="checkbox"
                    checked={loupeEnabled}
                    onChange={(e) => setLoupeEnabled(e.target.checked)}
                    className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
                  />
                  <label
                    htmlFor={loupeId}
                    className="flex-1 cursor-pointer py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-fg)]"
                  >
                    {t.loupe}
                  </label>
                </div>

                <div className="flex min-h-[48px] items-center gap-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 hover:bg-[var(--ft-surface-inset)]">
                  <input
                    id={threeReliefId}
                    type="checkbox"
                    checked={threeReliefOpen}
                    onChange={(e) => setThreeReliefOpen(e.target.checked)}
                    className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
                  />
                  <label
                    htmlFor={threeReliefId}
                    className="flex-1 cursor-pointer py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-fg)]"
                  >
                    {t.threeRelief}
                  </label>
                </div>
              </div>
            </fieldset>

            {/* Secondary Calibration Sliders: Contour Thickness, Vector-Photo Blend & Handset Width */}
            <div className="flex flex-col gap-3 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-3">
              <div>
                <div className="mb-0.5 flex items-center justify-between gap-2 text-[0.875rem] leading-[1.3]">
                  <label htmlFor={strokeId}>{t.strokeLabel}</label>
                  <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                    {strokeScale.toFixed(1)}x
                  </span>
                </div>
                <input
                  id={strokeId}
                  type="range"
                  min={1}
                  max={3.5}
                  step={0.25}
                  value={strokeScale}
                  aria-valuetext={`${strokeScale.toFixed(1)}x`}
                  onChange={(e) => setStrokeScale(Number(e.target.value))}
                  className="min-h-[44px] w-full accent-[var(--ft-fg)]"
                />
              </div>

              <div className="border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-2.5">
                <div className="mb-0.5 flex items-center justify-between gap-2 text-[0.875rem] leading-[1.3]">
                  <label htmlFor={blendId}>{t.blendLabel}</label>
                  <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                    {Math.round(vectorPhotoBlend)} %
                  </span>
                </div>
                <input
                  id={blendId}
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={vectorPhotoBlend}
                  aria-valuetext={`${Math.round(vectorPhotoBlend)}%`}
                  onChange={(e) => setVectorPhotoBlend(Number(e.target.value))}
                  className="min-h-[44px] w-full accent-[var(--ft-fg)]"
                />
              </div>

              <div className="border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-2.5">
                <div className="mb-0.5 flex items-center justify-between gap-2 text-[0.875rem] leading-[1.3]">
                  <label htmlFor={mmId}>{t.calibrationLabel}</label>
                  <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                    {Math.round(deviceShortEdgeMm)} mm
                  </span>
                </div>
                <input
                  id={mmId}
                  type="range"
                  min={50}
                  max={180}
                  step={2}
                  value={deviceShortEdgeMm}
                  aria-valuetext={`${Math.round(deviceShortEdgeMm)} mm`}
                  onChange={(e) => setDeviceShortEdgeMm(Number(e.target.value))}
                  className="min-h-[44px] w-full accent-[var(--ft-fg)]"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}

export default AccessibilityDrawer;
