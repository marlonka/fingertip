import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'wouter';
import {
  type AppLocale,
  type SvgPoint,
  type TactilePlate,
} from '@fingertip/shared';
import { fetchPlateBySlug, resolveAssetUrl } from '../platform/apiClient';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore, type WonderTracePoint } from '../state/plateStore';
import type {
  TactilePointerTelemetry,
  TactileSessionController,
} from '../engine/TactileSessionController';
import { AppShell } from '../components/AppShell';
import { F13FiducialDots, F13Mark } from '../components/F13Icons';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import { ShareFabricateModal } from '../components/ShareFabricateModal';
import { downloadSwellPaperSvg } from '../export/swellPaperCompiler';

const ThreeReliefCanvas = lazy(() => import('../engine/ThreeReliefCanvas'));

type PostcardViewMode = 'trace' | 'photo' | 'relief';

function getPostcardCopy(locale: AppLocale) {
  if (locale === 'de') {
    return {
      eyebrow: 'Tastgrafik · 01 / 01',
      navExplore: 'Erkunden',
      regionListBtn: 'Bereichsliste',
      displayBtn: 'Anzeige',
      inviteHeading: 'Schließ 15 Sekunden die Augen.',
      inviteBody: 'Leg einen Finger auf die Fläche und folge der Kante.',
      feelCta: 'Grafik ertasten',
      playDedication: 'Widmung anhören',
      fromPrefix: 'Von',
      modeLabel: 'Ansichtsmodus',
      modeTrace: 'Ertasten',
      modePhoto: 'Vektor und Foto',
      modeRelief: '3D-Relief',
      printA4: 'A4 drucken',
      reliefCta: '3D-Relief',
      sendBackCta: 'Eine zurücksenden',
      createNewCta: 'Eigene erstellen',
      offlineNote: 'Offline-Tastgrafik auf dem Gerät aktiv.',
      loading: 'Tastgrafik wird geladen.',
      reliefFallback: '3D-Relief wird vorbereitet.',
      regionsLabel: 'tastbare Bereiche',
      activeRegionPrefix: 'Aktiver Bereich',
    };
  }
  return {
    eyebrow: 'Tactile plate · 01 / 01',
    navExplore: 'Explore',
    regionListBtn: 'Region list',
    displayBtn: 'Display',
    inviteHeading: 'Close your eyes for 15 seconds.',
    inviteBody: 'Rest one finger on the plate and follow the edge.',
    feelCta: 'Feel plate',
    playDedication: 'Play dedication',
    fromPrefix: 'From',
    modeLabel: 'Specimen view mode',
    modeTrace: 'Trace',
    modePhoto: 'Vector and photo',
    modeRelief: '3D relief',
    printA4: 'Print A4',
    reliefCta: '3D relief',
    sendBackCta: 'Send one back',
    createNewCta: 'Create your own',
    offlineNote: 'Offline plate active on device.',
    loading: 'Loading tactile plate.',
    reliefFallback: 'Preparing 3D sculptural relief.',
    regionsLabel: 'tactile regions',
    activeRegionPrefix: 'Active region',
  };
}

export function FeelPostcardPage() {
  const params = useParams<{ id?: string }>();
  const slug = params.id && params.id.trim().length > 0 ? params.id.trim() : 'human-heart';

  const locale = useA11yStore((state) => state.locale);
  const setLocale = useA11yStore((state) => state.setLocale);
  const regionListMode = useA11yStore((state) => state.regionListMode);
  const setRegionListMode = useA11yStore((state) => state.setRegionListMode);
  const setDrawerOpen = useA11yStore((state) => state.setDrawerOpen);
  const activeRegionId = usePlateStore((state) => state.activeRegionId);
  const copy = useMemo(() => getPostcardCopy(locale), [locale]);

  const [plate, setPlate] = useState<TactilePlate>(() =>
    usePlateStore.getState().getFallbackPlate(slug)
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [usingFallback, setUsingFallback] = useState<boolean>(false);
  const [exploring, setExploring] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<PostcardViewMode>('trace');
  const [pointerNorm, setPointerNorm] = useState<SvgPoint | null>(null);
  const [printStatus, setPrintStatus] = useState<string>('');
  const [shareOpen, setShareOpen] = useState<boolean>(false);

  const controllerRef = useRef<TactileSessionController | null>(null);
  const traceRef = useRef<WonderTracePoint[]>([]);
  const traceStartRef = useRef<number>(0);
  const latestPointerNormRef = useRef<SvgPoint | null>(null);
  const wasPointerActiveRef = useRef<boolean>(false);

  // Fetch plate by slug with automatic offline fallback
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setUsingFallback(false);
    setExploring(false);
    setViewMode('trace');
    setPointerNorm(null);
    setPrintStatus('');
    traceRef.current = [];
    traceStartRef.current = 0;
    latestPointerNormRef.current = null;
    wasPointerActiveRef.current = false;

    const load = async () => {
      try {
        const loaded = await fetchPlateBySlug(slug);
        if (!cancelled) {
          setPlate(loaded);
          usePlateStore.getState().setPlate(loaded);
          setUsingFallback(false);
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          const fallback = usePlateStore.getState().getFallbackPlate(slug);
          setPlate(fallback);
          usePlateStore.getState().setPlate(fallback);
          setUsingFallback(true);
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [slug]);

  const speakDedication = useCallback(
    async (text: string, lang: AppLocale) => {
      const cleaned = text.trim();
      if (cleaned.length === 0) {
        return;
      }
      if (controllerRef.current) {
        try {
          await controllerRef.current.unlockAudio();
          await controllerRef.current.speakText(cleaned, lang, 'barge_in');
          return;
        } catch {
          // Fall through to Web Speech API fallback
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(cleaned);
          utterance.lang = lang === 'de' ? 'de-DE' : 'en-US';
          window.speechSynthesis.speak(utterance);
        } catch {
          // Speech unavailable in current environment
        }
      }
    },
    []
  );

  const handleFeelPlate = useCallback(async () => {
    setExploring(true);
    setViewMode('trace');
    try {
      await controllerRef.current?.unlockAudio();
    } catch {
      // Continue tactile mode even if audio unlock is deferred
    }
    if (plate.dedication?.text) {
      await speakDedication(plate.dedication.text, plate.dedication.language ?? locale);
    }
  }, [plate.dedication, locale, speakDedication]);

  const handleControllerReady = useCallback((controller: TactileSessionController) => {
    controllerRef.current = controller;
  }, []);

  const handlePointerTelemetry = useCallback((telemetry: TactilePointerTelemetry) => {
    if (telemetry.active) {
      wasPointerActiveRef.current = true;
      latestPointerNormRef.current = { x: telemetry.xNorm, y: telemetry.yNorm };
      const now = performance.now();
      if (traceStartRef.current === 0) {
        traceStartRef.current = now;
      }
      if (traceRef.current.length < 400) {
        traceRef.current.push({
          tMs: Math.round(now - traceStartRef.current),
          xNorm: telemetry.xNorm,
          yNorm: telemetry.yNorm,
          regionId: telemetry.regionId,
          hapticKind: telemetry.hapticKind,
        });
      }
      return;
    }

    if (wasPointerActiveRef.current) {
      wasPointerActiveRef.current = false;
      const snapshot = latestPointerNormRef.current ?? { x: telemetry.xNorm, y: telemetry.yNorm };
      latestPointerNormRef.current = snapshot;
      setPointerNorm(snapshot);
    }
  }, []);

  const handlePrintA4 = useCallback(() => {
    const res = downloadSwellPaperSvg(plate, {
      locale,
      paperFormat: 'A4',
      includeBrailleLegend: true,
    });
    setPrintStatus(`${res.filename} · ${res.brailleDotCount} Braille dots · DIN 32976`);
  }, [plate, locale]);

  const handleSelectViewMode = useCallback((nextMode: PostcardViewMode) => {
    if (nextMode === 'relief' && latestPointerNormRef.current) {
      setPointerNorm(latestPointerNormRef.current);
    }
    if (nextMode === 'photo') {
      const a11y = useA11yStore.getState();
      if (a11y.vectorPhotoBlend === 0) {
        a11y.setVectorPhotoBlend(50);
      }
    }
    setViewMode(nextMode);
  }, []);

  const handleOpenRelief = useCallback(() => {
    if (latestPointerNormRef.current) {
      setPointerNorm(latestPointerNormRef.current);
    }
    setExploring(true);
    setViewMode('relief');
  }, []);

  const handleToggleRegionList = useCallback(() => {
    const next = !regionListMode;
    setRegionListMode(next);
    if (next) {
      setExploring(true);
      if (viewMode === 'relief') {
        setViewMode('trace');
      }
    }
  }, [regionListMode, setRegionListMode, viewMode]);

  const plateTitle = locale === 'de' && plate.titleDe ? plate.titleDe : plate.title;
  const overviewSummary =
    locale === 'de'
      ? (plate.livingAid.overviewSummaryDe ?? plate.livingAid.overviewSummary)
      : plate.livingAid.overviewSummary;
  const resolvedPhotoUrl = resolveAssetUrl(plate.photoUrl);

  const activeRegionLabel = useMemo(() => {
    if (!activeRegionId) {
      return null;
    }
    const found = plate.livingAid.regions.find((region) => region.id === activeRegionId);
    if (!found) {
      return null;
    }
    return locale === 'de' && found.labelDe ? found.labelDe : found.label;
  }, [activeRegionId, plate.livingAid.regions, locale]);

  return (
    <AppShell hideChrome>
      <div className="min-h-dvh w-full bg-[var(--ft-deck-canvas)] text-[var(--ft-deck-ink)]">
        {/* Register B Running Deck Header */}
        <header className="mx-auto flex max-w-[1013px] flex-wrap items-center justify-between gap-2 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Link href="/" aria-label="Fingertip" className="inline-flex items-center gap-2.5">
              <F13Mark className="h-auto w-[18px] text-[var(--ft-deck-ink)]" />
              <span className="text-[13px] font-normal tracking-[0.2px] text-[var(--ft-deck-ink)]">
                Fingertip
              </span>
            </Link>
            <span aria-hidden="true" className="h-3.5 w-[0.5px] bg-[var(--ft-deck-rule)]" />
            <span className="text-[12px] tabular-nums text-[var(--ft-deck-muted)]">
              {copy.eyebrow}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={regionListMode}
              onClick={handleToggleRegionList}
              className={`min-h-[44px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[12px] transition-colors duration-150 ${
                regionListMode
                  ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                  : 'bg-[var(--ft-deck-paper)] text-[var(--ft-deck-ink)] hover:bg-[var(--ft-deck-tray)]'
              }`}
            >
              {copy.regionListBtn}
            </button>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="min-h-[44px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 text-[12px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
            >
              {copy.displayBtn}
            </button>
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'de' : 'en')}
              className="min-h-[44px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 text-[12px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
            >
              {locale === 'en' ? 'DE' : 'EN'}
            </button>
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 text-[12px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
            >
              {copy.navExplore}
            </Link>
          </div>
        </header>

        <main className="mx-auto max-w-[1013px] px-4 py-6 sm:px-6 sm:py-8">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[320px_1fr] lg:items-start">
            {/* Left Column — Editorial Title, Dedication & Controls */}
            <section className="flex flex-col justify-between space-y-6">
              <div>
                <h1 className="text-[28px] font-normal leading-[1.06] tracking-[-0.03em] text-[var(--ft-deck-ink)] sm:text-[36px]">
                  {exploring ? plateTitle : copy.inviteHeading}
                </h1>
                <p className="mt-3 text-[14px] leading-[1.45] text-[var(--ft-deck-muted)]">
                  {exploring ? overviewSummary : copy.inviteBody}
                </p>

                {usingFallback && (
                  <p className="mt-3 text-[12px] text-[var(--ft-deck-muted)]">{copy.offlineNote}</p>
                )}
              </div>

              {/* Dedication Block (if attached) */}
              {plate.dedication?.text && (
                <div className="border-t-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] pt-4">
                  <p className="text-[14px] leading-[1.45] text-[var(--ft-deck-ink)]">
                    {plate.dedication.text}
                  </p>
                  {plate.dedication.senderName && (
                    <p className="mt-1.5 text-[12px] text-[var(--ft-deck-muted)]">
                      {copy.fromPrefix} {plate.dedication.senderName}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void speakDedication(
                        plate.dedication?.text ?? '',
                        plate.dedication?.language ?? locale
                      )
                    }
                    className="mt-3 min-h-[44px] rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-4 text-[12px] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                  >
                    {copy.playDedication}
                  </button>
                </div>
              )}

              {/* Primary + Secondary Action Controls */}
              <div className="space-y-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] pt-4">
                {exploring && (
                  <div
                    role="radiogroup"
                    aria-label={copy.modeLabel}
                    className="grid grid-cols-3 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)]"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={viewMode === 'trace'}
                      onClick={() => handleSelectViewMode('trace')}
                      className={`min-h-[44px] px-2 text-[12px] transition-colors duration-150 ${
                        viewMode === 'trace'
                          ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                          : 'bg-[var(--ft-deck-paper)] text-[var(--ft-deck-ink)] hover:bg-[var(--ft-deck-tray)]'
                      }`}
                    >
                      {copy.modeTrace}
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={viewMode === 'photo'}
                      disabled={!resolvedPhotoUrl}
                      onClick={() => handleSelectViewMode('photo')}
                      className={`min-h-[44px] border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[12px] transition-colors duration-150 disabled:text-[var(--ft-muted)] ${
                        viewMode === 'photo'
                          ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                          : 'bg-[var(--ft-deck-paper)] text-[var(--ft-deck-ink)] hover:bg-[var(--ft-deck-tray)]'
                      }`}
                    >
                      {copy.modePhoto}
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={viewMode === 'relief'}
                      onClick={() => handleSelectViewMode('relief')}
                      className={`min-h-[44px] border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[12px] transition-colors duration-150 ${
                        viewMode === 'relief'
                          ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                          : 'bg-[var(--ft-deck-paper)] text-[var(--ft-deck-ink)] hover:bg-[var(--ft-deck-tray)]'
                      }`}
                    >
                      {copy.modeRelief}
                    </button>
                  </div>
                )}

                <div className={`grid gap-2 ${exploring ? 'grid-cols-1' : 'grid-cols-2'}`}>
                  <button
                    type="button"
                    onClick={handlePrintA4}
                    className="min-h-[48px] rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 text-[12px] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                  >
                    {copy.printA4}
                  </button>
                  {!exploring && (
                    <button
                      type="button"
                      onClick={handleOpenRelief}
                      className="min-h-[48px] rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 text-[12px] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                    >
                      {copy.reliefCta}
                    </button>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setShareOpen(true)}
                    className={`min-h-[48px] w-full rounded-none border-[length:var(--ft-hairline-width)] px-4 text-[12px] tracking-[0.24px] ${
                      exploring
                        ? 'border-[var(--ft-deck-ink)] bg-[var(--ft-accent)] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]'
                        : 'border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]'
                    }`}
                  >
                    {copy.sendBackCta}
                  </button>

                  <Link
                    href="/"
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-4 text-[12px] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                  >
                    {copy.createNewCta}
                  </Link>
                </div>

                {printStatus.length > 0 && (
                  <p role="status" className="text-[12px] tabular-nums text-[var(--ft-success-text)]">
                    {printStatus}
                  </p>
                )}

                {activeRegionLabel && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-paper)] px-3 py-2 text-[12px] text-[var(--ft-deck-ink)]"
                  >
                    {copy.activeRegionPrefix}: {activeRegionLabel}
                  </p>
                )}
              </div>
            </section>

            {/* Right Column — Register B Borderless Specimen Tray */}
            <section
              aria-label={plateTitle}
              className="relative bg-[var(--ft-deck-tray)] p-5 sm:p-8"
            >
              {/* 4 Inner Registration Fiducial Dots */}
              <F13FiducialDots variant="inner" />

              {/* Top-Right Prompt Bar */}
              <div className="mb-2.5 flex justify-end">
                <div className="max-w-full truncate bg-[var(--ft-surface-espresso)] px-3.5 py-1.5 text-[12px] text-[var(--ft-espresso-ink)]">
                  {exploring ? plate.prompt : copy.eyebrow}
                </div>
              </div>

              {/* Nested Paper Artboard */}
              <div className="bg-[var(--ft-deck-paper)] p-4 sm:p-5">
                <div className="relative aspect-square w-full overflow-hidden bg-[var(--ft-surface-inset)]">
                  {loading ? (
                    <div className="flex h-full items-center justify-center text-[13px] text-[var(--ft-deck-muted)]">
                      {copy.loading}
                    </div>
                  ) : !exploring ? (
                    /* Anti-Spoiler Default Veil: invites eyes-closed tactile exploration first */
                    <div className="flex h-full flex-col items-center justify-center bg-[var(--ft-surface-espresso)] p-8 text-center text-[var(--ft-espresso-ink)]">
                      <div className="h-[6px] w-[6px] bg-[var(--ft-accent)]" aria-hidden="true" />
                      <p className="mt-5 max-w-[30ch] text-[18px] font-normal leading-[1.3]">
                        {copy.inviteHeading}
                      </p>
                      <p className="mt-2 max-w-[34ch] text-[13px] leading-[1.45] text-[var(--ft-espresso-meta)]">
                        {copy.inviteBody}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleFeelPlate()}
                        className="mt-6 min-h-[48px] rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-accent)] bg-[var(--ft-accent)] px-6 text-[13px] font-normal tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
                      >
                        {copy.feelCta}
                      </button>
                    </div>
                  ) : viewMode === 'relief' ? (
                    <Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center text-[13px] text-[var(--ft-deck-muted)]">
                          {copy.reliefFallback}
                        </div>
                      }
                    >
                      <ThreeReliefCanvas
                        svgMarkup={plate.svg}
                        photoUrl={resolvedPhotoUrl}
                        regions={plate.livingAid.regions}
                        activeRegionId={activeRegionId}
                        pointerNorm={pointerNorm}
                        variant="register-b"
                        className="h-full w-full"
                      />
                    </Suspense>
                  ) : (
                    <TactileSvgCanvas
                      plate={plate}
                      mode="specimen"
                      hapticsOnly={false}
                      showPhotoLayer={viewMode === 'photo'}
                      showRaycast={true}
                      showBezierAnchors={true}
                      onControllerReady={handleControllerReady}
                      onPointerTelemetry={handlePointerTelemetry}
                      className="h-full w-full"
                    />
                  )}
                </div>

                {/* Editorial Legend Pair below figure plate */}
                <div className="mt-4 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] pt-3">
                  <p className="text-[16px] font-normal leading-[1.25] text-[var(--ft-deck-ink)]">
                    {exploring ? plateTitle : copy.eyebrow}
                  </p>
                  <p className="mt-1 text-[12px] leading-[1.4] tabular-nums text-[var(--ft-deck-muted)]">
                    {plate.livingAid.regions.length} {copy.regionsLabel} · A4 · 300 DPI · DIN 32976
                    Marburg Medium · F13 Espresso
                  </p>
                </div>
              </div>
            </section>
          </div>
        </main>

        <ShareFabricateModal
          open={shareOpen}
          plate={plate}
          traceLog={traceRef.current}
          onClose={() => setShareOpen(false)}
        />
      </div>
    </AppShell>
  );
}

export default FeelPostcardPage;
