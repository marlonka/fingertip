import { useEffect, useId, useRef, type JSX } from 'react';
import { F13_BRAND_SEED, THEME_IDS, type ThemeId } from '@fingertip/shared';
import { useA11yStore } from '../state/a11yStore';

export interface AccessibilityDrawerProps {
  open: boolean;
  onClose: () => void;
}

const COPY = {
  en: {
    title: 'Accessibility & display',
    close: 'Close',
    languageLegend: 'Language',
    themeLegend: 'Contrast theme',
    strokeLabel: 'Contour thickness',
    blendLabel: 'Vector to photo blend',
    calibrationLabel: 'Handset short edge (mm)',
    calibrationHint: 'Physical width in millimeters for accurate edge rail sizing.',
    aidsLegend: 'Tactile & low-vision aids',
    regionList: 'Accessible region list',
    regionListHint: 'Swipeable ARIA list with clock bearings for VoiceOver and TalkBack.',
    loupe: 'Offset tactile loupe',
    loupeHint: 'Floating coordinate and label readout 48 px above the fingertip.',
    threeRelief: '3D plaster relief',
    threeReliefHint: 'Extruded mineral relief paired with the active contour.',
    curtainOn: 'Enable screen curtain',
    curtainOff: 'Disable screen curtain',
    curtainNote:
      'Screen curtain sets display pixels to zero-nit black while touch, haptics and voice stay active. Triple-tap with three fingers anywhere on the canvas to toggle.',
  },
  de: {
    title: 'Barrierefreiheit & Anzeige',
    close: 'Schließen',
    languageLegend: 'Sprache',
    themeLegend: 'Kontrastthema',
    strokeLabel: 'Konturstärke',
    blendLabel: 'Vektor-zu-Foto-Überblendung',
    calibrationLabel: 'Gerätebreite (mm)',
    calibrationHint: 'Physische Breite in Millimetern für präzise Kantenkorridore.',
    aidsLegend: 'Tast- & Sehhilfen',
    regionList: 'Barrierefreie Bereichsliste',
    regionListHint: 'Wischbare ARIA-Liste mit Uhrzeitangaben für VoiceOver und TalkBack.',
    loupe: 'Versetzte Tastlupe',
    loupeHint: 'Schwebende Anzeige von Koordinaten und Namen 48 px über dem Finger.',
    threeRelief: '3D-Gipsrelief',
    threeReliefHint: 'Extrudiertes Mineralrelief mit aktiver Konturmarkierung.',
    curtainOn: 'Bildschirmvorhang aktivieren',
    curtainOff: 'Bildschirmvorhang deaktivieren',
    curtainNote:
      'Der Bildschirmvorhang schaltet alle Pixel schwarz, während Berührung, Haptik und Stimme aktiv bleiben. Dreifachtippen mit drei Fingern schaltet ihn um.',
  },
} as const;

const THEME_SWATCH_CLASS: Record<ThemeId, string> = {
  'f13-signature': 'bg-[#ffffff]',
  'f13-high-contrast-aaa': 'bg-[#ffffff] border-[2px] border-[#000000]',
  'obsidian-gold-aaa': 'bg-[#000000] border-[#ffcf22]',
  'amber-night': 'bg-[#0a0804] border-[#ffb000]',
  'oled-screen-curtain': 'bg-[#000000]',
};

export function AccessibilityDrawer({ open, onClose }: AccessibilityDrawerProps): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const localeEnId = useId();
  const localeDeId = useId();
  const regionListId = useId();
  const loupeId = useId();
  const threeReliefId = useId();
  const strokeId = useId();
  const blendId = useId();
  const mmId = useId();
  const mmHintId = useId();

  const theme = useA11yStore((s) => s.theme);
  const locale = useA11yStore((s) => s.locale);
  const strokeScale = useA11yStore((s) => s.strokeScale);
  const loupeEnabled = useA11yStore((s) => s.loupeEnabled);
  const regionListMode = useA11yStore((s) => s.regionListMode);
  const vectorPhotoBlend = useA11yStore((s) => s.vectorPhotoBlend);
  const threeReliefOpen = useA11yStore((s) => s.threeReliefOpen);
  const deviceShortEdgeMm = useA11yStore((s) => s.deviceShortEdgeMm);

  const setTheme = useA11yStore((s) => s.setTheme);
  const toggleScreenCurtain = useA11yStore((s) => s.toggleScreenCurtain);
  const setLocale = useA11yStore((s) => s.setLocale);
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

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="fixed inset-0 m-0 h-[100dvh] max-h-none w-screen max-w-none bg-transparent p-0 text-[var(--ft-fg)]"
    >
      <div className="flex h-full w-full justify-end">
        <div
          ref={sheetRef}
          className="flex h-full w-[min(380px,92vw)] flex-col overflow-y-auto border-l-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] text-[var(--ft-fg)]"
        >
          <div className="flex min-h-[48px] items-center justify-between border-b-[var(--ft-hairline-width)] border-[var(--ft-hairline)] px-4">
            <h1 id={titleId} className="text-[16px] font-normal leading-[1.2] tracking-[0.24px]">
              {t.title}
            </h1>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              className="flex min-h-[48px] min-w-[48px] items-center justify-end text-[12px] tracking-[0.24px] text-[var(--ft-fg)] hover:text-[var(--ft-ink-secondary)]"
            >
              {t.close}
            </button>
          </div>

          <div className="flex flex-1 flex-col gap-5 p-4">
            {/* Language Selection */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 text-[12px] font-medium tracking-[0.24px] text-[var(--ft-fg)]">
                {t.languageLegend}
              </legend>
              <div className="grid grid-cols-2 border-[var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                <label
                  htmlFor={localeEnId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center border-r-[var(--ft-hairline-width)] border-[var(--ft-hairline)] text-[12px] ${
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
                    onChange={() => setLocale('en')}
                    className="visually-hidden"
                  />
                  English
                </label>
                <label
                  htmlFor={localeDeId}
                  className={`flex min-h-[48px] cursor-pointer items-center justify-center text-[12px] ${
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
                    onChange={() => setLocale('de')}
                    className="visually-hidden"
                  />
                  Deutsch
                </label>
              </div>
            </fieldset>

            {/* 5-Theme Selector synced 1:1 to F13_BRAND_SEED.themes */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 text-[12px] font-medium tracking-[0.24px] text-[var(--ft-fg)]">
                {t.themeLegend}
              </legend>
              <div className="flex flex-col border-[var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                {THEME_IDS.map((themeId: ThemeId, idx: number) => {
                  const spec = F13_BRAND_SEED.themes[themeId];
                  const selected = theme === themeId;
                  const labelText = locale === 'de' ? spec.labelDe : spec.label;
                  const indexStr = String(idx + 1).padStart(2, '0');
                  const radioId = `ft-theme-${themeId}`;
                  return (
                    <div
                      key={themeId}
                      className={`flex min-h-[48px] items-center justify-between px-3 text-[12px] ${
                        idx > 0
                          ? 'border-t-[var(--ft-hairline-width)] border-[var(--ft-hairline)]'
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
                          onChange={() => setTheme(themeId)}
                          className="size-[14px] accent-[var(--ft-fg)]"
                        />
                        <label
                          htmlFor={radioId}
                          className="flex flex-1 cursor-pointer items-center gap-2 py-2"
                        >
                          <span className="f13-tnum text-[var(--ft-ink-secondary)]">{indexStr}</span>
                          <span>{labelText}</span>
                        </label>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`inline-block size-[14px] border-[0.5px] border-[var(--ft-hairline)] ${THEME_SWATCH_CLASS[themeId]}`}
                      />
                    </div>
                  );
                })}
              </div>
            </fieldset>

            {/* Quick Screen Curtain Toggle */}
            <div className="border-[var(--ft-hairline-width)] border-[var(--ft-hairline)] p-3">
              <button
                type="button"
                onClick={toggleScreenCurtain}
                className="flex min-h-[48px] w-full items-center justify-center bg-[var(--ft-accent)] px-4 text-[12px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
              >
                {isCurtain ? t.curtainOff : t.curtainOn}
              </button>
              <p className="mt-2 text-[12px] leading-[1.35] text-[var(--ft-ink-secondary)]">
                {t.curtainNote}
              </p>
            </div>

            {/* Tactile & Low-Vision Checkboxes */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 text-[12px] font-medium tracking-[0.24px] text-[var(--ft-fg)]">
                {t.aidsLegend}
              </legend>
              <div className="flex flex-col border-[var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                <div className="flex min-h-[48px] items-start gap-3 p-3 hover:bg-[var(--ft-surface-inset)]">
                  <input
                    id={regionListId}
                    type="checkbox"
                    checked={regionListMode}
                    onChange={(e) => setRegionListMode(e.target.checked)}
                    className="mt-0.5 size-[16px] shrink-0 accent-[var(--ft-fg)]"
                  />
                  <label htmlFor={regionListId} className="flex-1 cursor-pointer">
                    <span className="block text-[12px] text-[var(--ft-fg)]">{t.regionList}</span>
                    <span className="block text-[11px] text-[var(--ft-ink-secondary)]">
                      {t.regionListHint}
                    </span>
                  </label>
                </div>

                <div className="flex min-h-[48px] items-start gap-3 border-t-[var(--ft-hairline-width)] border-[var(--ft-hairline)] p-3 hover:bg-[var(--ft-surface-inset)]">
                  <input
                    id={loupeId}
                    type="checkbox"
                    checked={loupeEnabled}
                    onChange={(e) => setLoupeEnabled(e.target.checked)}
                    className="mt-0.5 size-[16px] shrink-0 accent-[var(--ft-fg)]"
                  />
                  <label htmlFor={loupeId} className="flex-1 cursor-pointer">
                    <span className="block text-[12px] text-[var(--ft-fg)]">{t.loupe}</span>
                    <span className="block text-[11px] text-[var(--ft-ink-secondary)]">
                      {t.loupeHint}
                    </span>
                  </label>
                </div>

                <div className="flex min-h-[48px] items-start gap-3 border-t-[var(--ft-hairline-width)] border-[var(--ft-hairline)] p-3 hover:bg-[var(--ft-surface-inset)]">
                  <input
                    id={threeReliefId}
                    type="checkbox"
                    checked={threeReliefOpen}
                    onChange={(e) => setThreeReliefOpen(e.target.checked)}
                    className="mt-0.5 size-[16px] shrink-0 accent-[var(--ft-fg)]"
                  />
                  <label htmlFor={threeReliefId} className="flex-1 cursor-pointer">
                    <span className="block text-[12px] text-[var(--ft-fg)]">{t.threeRelief}</span>
                    <span className="block text-[11px] text-[var(--ft-ink-secondary)]">
                      {t.threeReliefHint}
                    </span>
                  </label>
                </div>
              </div>
            </fieldset>

            {/* Sliders: Contour Thickness & Vector-Photo Blend */}
            <div className="flex flex-col gap-4 border-[var(--ft-hairline-width)] border-[var(--ft-hairline)] p-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-[12px]">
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
                  onChange={(e) => setStrokeScale(Number(e.target.value))}
                  className="h-[32px] w-full accent-[var(--ft-fg)]"
                />
              </div>

              <div className="border-t-[var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-3">
                <div className="mb-1 flex items-center justify-between text-[12px]">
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
                  onChange={(e) => setVectorPhotoBlend(Number(e.target.value))}
                  className="h-[32px] w-full accent-[var(--ft-fg)]"
                />
              </div>

              <div className="border-t-[var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-3">
                <div className="mb-1 flex items-center justify-between text-[12px]">
                  <label htmlFor={mmId}>{t.calibrationLabel}</label>
                  <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                    {Math.round(deviceShortEdgeMm)} mm
                  </span>
                </div>
                <p id={mmHintId} className="mb-1 text-[11px] text-[var(--ft-ink-secondary)]">
                  {t.calibrationHint}
                </p>
                <input
                  id={mmId}
                  type="range"
                  min={50}
                  max={180}
                  step={2}
                  value={deviceShortEdgeMm}
                  aria-describedby={mmHintId}
                  onChange={(e) => setDeviceShortEdgeMm(Number(e.target.value))}
                  className="h-[32px] w-full accent-[var(--ft-fg)]"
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
