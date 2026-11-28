import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'wouter';
import {
  type AppLocale,
  type SvgPoint,
  type TactilePlate,
} from '@fingertip/shared';
import { announceToAT } from '../platform/a11yAnnouncer';
import { fetchPlateBySlug, resolveAssetUrl } from '../platform/apiClient';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore, type WonderTracePoint } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import type {
  TactilePointerTelemetry,
  TactileSessionController,
} from '../engine/TactileSessionController';
import { AppShell } from '../components/AppShell';
import { F13FiducialDots, FingertipMark } from '../components/F13Icons';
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
      regionListOn: 'Bereichsliste an.',
      regionListOff: 'Bereichsliste aus.',
      displayBtn: 'Anzeige',
      langToggleLabel: 'Sprache auf Englisch wechseln',
      inviteHeading: 'Schließ 15 Sekunden die Augen.',
      inviteBody: 'Leg einen Finger auf die Fläche und folge der Kante.',
      feelCta: 'Grafik ertasten',
      feelActive: 'Tastgrafik aktiv',
      playDedication: 'Widmung anhören',
      fromPrefix: 'Von',
      modeLabel: 'Ansichtsmodus',
      modeTrace: 'Ertasten',
      modePhoto: 'Vektor und Foto',
      modeRelief: '3D-Relief',
      printA4: 'A4 drucken',
      printReady: 'A4 Braille-Vorlage geladen',
      brailleDotsUnit: 'Braille-Punkte',
      layersUnit: 'Ebenen',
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
    regionListOn: 'Region list on.',
    regionListOff: 'Region list off.',
    displayBtn: 'Display',
    langToggleLabel: 'Switch language to German',
    inviteHeading: 'Close your eyes for 15 seconds.',
    inviteBody: 'Rest one finger on the plate and follow the edge.',
    feelCta: 'Feel plate',
    feelActive: 'Tactile plate active',
    playDedication: 'Play dedication',
    fromPrefix: 'From',
    modeLabel: 'Specimen view mode',
    modeTrace: 'Trace',
    modePhoto: 'Vector and photo',
    modeRelief: '3D relief',
    printA4: 'Print A4',
    printReady: 'A4 Braille plate downloaded',
    brailleDotsUnit: 'Braille dots',
    layersUnit: 'layers',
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

  const pageRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<TactileSessionController | null>(null);
  const pendingDedicationRef = useRef<{ text: string; lang: AppLocale } | null>(null);
  const pendingUnlockAudioRef = useRef<boolean>(false);
  const pendingFocusStageRef = useRef<boolean>(false);
  const traceRef = useRef<WonderTracePoint[]>([]);
  const traceStartRef = useRef<number>(0);
  const latestPointerNormRef = useRef<SvgPoint | null>(null);
  const wasPointerActiveRef = useRef<boolean>(false);

  const plateTitle = locale === 'de' && plate.titleDe ? plate.titleDe : plate.title;
  const overviewSummary =
    locale === 'de'
      ? (plate.livingAid.overviewSummaryDe ?? plate.livingAid.overviewSummary)
      : plate.livingAid.overviewSummary;
  const resolvedPhotoUrl = resolveAssetUrl(plate.photoUrl);

  // Sync dynamic document.title once the postcard plate loads (preserving cleanup and locale)
  useEffect(() => {
    if (typeof document === 'undefined' || loading) {
      return;
    }
    const previousTitle = document.title;
    const nextTitle = `${plateTitle} · Fingertip`;
    document.title = nextTitle;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        document.title = nextTitle;
      }
    });
    return () => {
      cancelled = true;
      document.title = previousTitle;
    };
  }, [loading, plateTitle, locale]);

  // Fetch plate by slug with automatic offline fallback
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setUsingFallback(false);
    setExploring(false);
    setViewMode('trace');
    setPointerNorm(null);
    setPrintStatus('');
    controllerRef.current = null;
    pendingDedicationRef.current = null;
    pendingUnlockAudioRef.current = false;
    pendingFocusStageRef.current = false;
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

  // Move focus cleanly to the tactile stage once mounted after clicking "Feel plate"
  useEffect(() => {
    if (!exploring || viewMode === 'relief' || !pendingFocusStageRef.current) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      const stage = pageRef.current?.querySelector<HTMLElement>('[data-ft-plate-stage="true"]');
      if (stage) {
        pendingFocusStageRef.current = false;
        stage.focus({ preventScroll: true });
      }
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [exploring, viewMode]);

  const speakDedication = useCallback(async (text: string, lang: AppLocale) => {
    const cleaned = text.trim();
    if (cleaned.length === 0) {
      return;
    }
    if (useVoiceStore.getState().muted) {
      announceToAT(cleaned, 'normal', pageRef.current, { allowDuringGradiumSpeech: true });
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
        return;
      } catch {
        // Fall through to assistive-technology announcement
      }
    }
    announceToAT(cleaned, 'normal', pageRef.current, { allowDuringGradiumSpeech: true });
  }, []);

  const handleFeelPlate = useCallback(async () => {
    pendingFocusStageRef.current = true;
    setExploring(true);
    setViewMode('trace');

    const dedicationText = plate.dedication?.text?.trim() ?? '';
    const dedicationLang = plate.dedication?.language ?? locale;
    const isMuted = useVoiceStore.getState().muted;

    if (dedicationText && isMuted) {
      announceToAT(`${copy.feelActive}: ${plateTitle}. ${dedicationText}`, 'normal', pageRef.current, {
        allowDuringGradiumSpeech: true,
      });
    } else {
      announceToAT(`${copy.feelActive}: ${plateTitle}.`, 'normal', pageRef.current, {
        allowDuringGradiumSpeech: true,
      });
    }

    const ctrl = controllerRef.current;
    if (ctrl) {
      pendingUnlockAudioRef.current = false;
      pendingDedicationRef.current = null;
      try {
        await ctrl.unlockAudio();
      } catch {
        // Continue tactile mode even if audio unlock is deferred
      }
      if (dedicationText && !isMuted) {
        await speakDedication(dedicationText, dedicationLang);
      }
    } else {
      // Canvas mounts on the next render: queue audio unlock & dedication for handleControllerReady
      pendingUnlockAudioRef.current = true;
      pendingDedicationRef.current =
        dedicationText && !isMuted ? { text: dedicationText, lang: dedicationLang } : null;
    }
  }, [copy.feelActive, locale, plate.dedication, plateTitle, speakDedication]);

  const handleControllerReady = useCallback(
    (controller: TactileSessionController) => {
      controllerRef.current = controller;
      const shouldUnlock = pendingUnlockAudioRef.current;
      const pendingDedication = pendingDedicationRef.current;
      pendingUnlockAudioRef.current = false;
      pendingDedicationRef.current = null;

      if (!shouldUnlock && !pendingDedication) {
        return;
      }

      void (async () => {
        try {
          await controller.unlockAudio();
        } catch {
          // Continue tactile mode even if browser defers AudioContext unlock
        }
        if (pendingDedication && !useVoiceStore.getState().muted) {
          try {
            await controller.speakText(
              pendingDedication.text,
              pendingDedication.lang,
              'barge_in'
            );
          } catch {
            await speakDedication(pendingDedication.text, pendingDedication.lang);
          }
        }
      })();
    },
    [speakDedication]
  );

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
    const status = `${res.filename} · ${res.brailleDotCount} ${copy.brailleDotsUnit} · ${res.layerCount} ${copy.layersUnit} · DIN 32976`;
    setPrintStatus(status);
    announceToAT(`${copy.printReady}: ${status}`, 'normal', pageRef.current, {
      allowDuringGradiumSpeech: true,
    });
  }, [copy.brailleDotsUnit, copy.layersUnit, copy.printReady, locale, plate]);

  const handleSelectViewMode = useCallback(
    (nextMode: PostcardViewMode) => {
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
      const modeName =
        nextMode === 'trace'
          ? copy.modeTrace
          : nextMode === 'photo'
            ? copy.modePhoto
            : copy.modeRelief;
      announceToAT(`${copy.modeLabel}: ${modeName}.`, 'normal', pageRef.current, {
        allowDuringGradiumSpeech: true,
      });
    },
    [copy.modeLabel, copy.modePhoto, copy.modeRelief, copy.modeTrace]
  );

  const handleOpenRelief = useCallback(() => {
    if (latestPointerNormRef.current) {
      setPointerNorm(latestPointerNormRef.current);
    }
    setExploring(true);
    setViewMode('relief');
    announceToAT(`${copy.modeLabel}: ${copy.modeRelief}.`, 'normal', pageRef.current, {
      allowDuringGradiumSpeech: true,
    });
  }, [copy.modeLabel, copy.modeRelief]);

  const handleToggleRegionList = useCallback(() => {
    const next = !regionListMode;
    setRegionListMode(next);
    if (next) {
      setExploring(true);
      if (viewMode === 'relief') {
        setViewMode('trace');
      }
    }
    announceToAT(next ? copy.regionListOn : copy.regionListOff, 'normal', pageRef.current, {
      allowDuringGradiumSpeech: true,
    });
  }, [copy.regionListOff, copy.regionListOn, regionListMode, setRegionListMode, viewMode]);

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
      <div
        ref={pageRef}
        className="min-h-dvh w-full bg-[var(--ft-deck-canvas)] text-[var(--ft-deck-ink)]"
      >
        {/* Register B Running Deck Header */}
        <header className="mx-auto flex max-w-[1013px] flex-wrap items-center justify-between gap-2 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] px-[12px] py-2 sm:px-6 sm:py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <Link
              href="/"
              aria-label="Fingertip"
              className="inline-flex min-h-[48px] items-center gap-2.5 text-[var(--ft-deck-ink)]"
            >
              <FingertipMark className="h-[22px] w-auto shrink-0 text-[var(--ft-deck-ink)]" />
              <span className="text-[0.875rem] font-normal leading-[1.35] tracking-[0.2px] text-[var(--ft-deck-ink)]">
                Fingertip
              </span>
            </Link>
            <span
              aria-hidden="true"
              className="h-3.5 w-[var(--ft-hairline-width)] bg-[var(--ft-deck-rule)]"
            />
            <span className="f13-tnum min-w-0 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-deck-muted)]">
              {copy.eyebrow}
            </span>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={regionListMode}
              onClick={handleToggleRegionList}
              className={`min-h-[48px] min-w-0 max-w-full break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2 text-[0.8125rem] leading-[1.35] transition-colors duration-150 ${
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
              className="min-h-[48px] min-w-0 max-w-full break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 py-2 text-[0.8125rem] leading-[1.35] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
            >
              {copy.displayBtn}
            </button>
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'de' : 'en')}
              aria-label={copy.langToggleLabel}
              className="min-h-[48px] min-w-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 py-2 text-[0.8125rem] leading-[1.35] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
            >
              {locale === 'en' ? 'De' : 'En'}
            </button>
            <Link
              href="/"
              className="inline-flex min-h-[48px] min-w-0 max-w-full items-center break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 py-2 text-[0.8125rem] leading-[1.35] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
            >
              {copy.navExplore}
            </Link>
          </div>
        </header>

        <div className="mx-auto max-w-[1013px] px-[12px] py-3 sm:px-6 sm:py-6">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] lg:items-start">
            {/* Editorial Title, Dedication & Controls (below tactile tray on mobile so blind users touch immediately) */}
            <section className="order-2 flex min-w-0 flex-col justify-between space-y-5 lg:order-1">
              <div className="min-w-0">
                <h1 className="break-words text-[1.5rem] font-normal leading-[1.08] tracking-[-0.02em] text-[var(--ft-deck-ink)] sm:text-[2.25rem]">
                  {exploring ? plateTitle : copy.inviteHeading}
                </h1>
                <p className="mt-3 break-words text-[length:var(--ft-min-body-size)] leading-[1.45] text-[var(--ft-deck-muted)]">
                  {exploring ? overviewSummary : copy.inviteBody}
                </p>

                {usingFallback && (
                  <p className="mt-3 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-deck-muted)]">
                    {copy.offlineNote}
                  </p>
                )}
              </div>

              {/* Dedication Block (if attached) */}
              {plate.dedication?.text && (
                <div className="min-w-0 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] pt-4">
                  <p className="break-words text-[length:var(--ft-min-body-size)] leading-[1.45] text-[var(--ft-deck-ink)]">
                    {plate.dedication.text}
                  </p>
                  {plate.dedication.senderName && (
                    <p className="mt-1.5 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-deck-muted)]">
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
                    className="mt-3 min-h-[48px] max-w-full break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-4 py-2 text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                  >
                    {copy.playDedication}
                  </button>
                </div>
              )}

              {/* Primary + Secondary Action Controls */}
              <div className="min-w-0 space-y-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] pt-4">
                {exploring && (
                  <div
                    role="radiogroup"
                    aria-label={copy.modeLabel}
                    className="flex min-w-0 flex-wrap border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)]"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={viewMode === 'trace'}
                      onClick={() => handleSelectViewMode('trace')}
                      className={`min-h-[48px] min-w-0 max-w-full flex-1 basis-auto break-words border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2 text-center text-[0.8125rem] leading-[1.35] transition-colors duration-150 ${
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
                      className={`min-h-[48px] min-w-0 max-w-full flex-1 basis-auto break-words border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2 text-center text-[0.8125rem] leading-[1.35] transition-colors duration-150 disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] ${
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
                      className={`min-h-[48px] min-w-0 max-w-full flex-1 basis-auto break-words border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2 text-center text-[0.8125rem] leading-[1.35] transition-colors duration-150 ${
                        viewMode === 'relief'
                          ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                          : 'bg-[var(--ft-deck-paper)] text-[var(--ft-deck-ink)] hover:bg-[var(--ft-deck-tray)]'
                      }`}
                    >
                      {copy.modeRelief}
                    </button>
                  </div>
                )}

                <div className="flex min-w-0 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handlePrintA4}
                    className="min-h-[48px] min-w-0 max-w-full flex-1 basis-auto break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 py-2 text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                  >
                    {copy.printA4}
                  </button>
                  {!exploring && (
                    <button
                      type="button"
                      onClick={handleOpenRelief}
                      className="min-h-[48px] min-w-0 max-w-full flex-1 basis-auto break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-3 py-2 text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                    >
                      {copy.reliefCta}
                    </button>
                  )}
                </div>

                <div className="flex min-w-0 flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setShareOpen(true)}
                    className={`min-h-[48px] w-full min-w-0 break-words rounded-none border-[length:var(--ft-hairline-width)] px-4 py-2 text-[0.8125rem] leading-[1.35] tracking-[0.24px] ${
                      exploring
                        ? 'border-[var(--ft-deck-ink)] bg-[var(--ft-accent)] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]'
                        : 'border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]'
                    }`}
                  >
                    {copy.sendBackCta}
                  </button>

                  <Link
                    href="/"
                    className="inline-flex min-h-[48px] w-full min-w-0 items-center justify-center break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-deck-paper)] px-4 py-2 text-center text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-deck-ink)] transition-colors duration-150 hover:bg-[var(--ft-deck-tray)]"
                  >
                    {copy.createNewCta}
                  </Link>
                </div>

                {printStatus.length > 0 && (
                  <p className="f13-tnum break-words text-[0.75rem] leading-[1.35] text-[var(--ft-success-text)]">
                    {printStatus}
                  </p>
                )}

                {activeRegionLabel && (
                  <p className="break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-paper)] px-3 py-2 text-[0.75rem] leading-[1.35] text-[var(--ft-deck-ink)]">
                    {copy.activeRegionPrefix}: {activeRegionLabel}
                  </p>
                )}
              </div>
            </section>

            {/* Right Column — Register B Borderless Specimen Tray (first on mobile for zero-scroll tactile access) */}
            <section
              aria-label={plateTitle}
              className="order-1 relative min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-tray)] p-[12px] sm:p-8 lg:order-2"
            >
              {/* 4 Inner Registration Fiducial Dots */}
              <F13FiducialDots variant="inner" />

              {/* Top-Right Prompt Bar (shown only once tactile plate is unveiled) */}
              {exploring && plate.prompt.trim().length > 0 && (
                <div className="mb-2.5 flex min-w-0 justify-end">
                  <div className="max-w-full break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-surface-espresso)] px-3.5 py-1.5 text-[0.75rem] leading-[1.35] text-[var(--ft-espresso-ink)]">
                    {plate.prompt}
                  </div>
                </div>
              )}

              {/* Nested Paper Artboard */}
              <div className="min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-paper)] p-[12px] sm:p-5">
                <div
                  className={`relative w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-surface-inset)] ${
                    exploring
                      ? viewMode === 'relief'
                        ? 'aspect-square overflow-hidden'
                        : ''
                      : 'min-h-[300px] sm:aspect-square'
                  }`}
                >
                  {loading ? (
                    <div className="flex min-h-[300px] h-full items-center justify-center p-4 text-center text-[0.8125rem] leading-[1.35] text-[var(--ft-deck-muted)]">
                      {copy.loading}
                    </div>
                  ) : !exploring ? (
                    /* Anti-Spoiler Default Veil: invites eyes-closed tactile exploration without duplicating editorial copy */
                    <div className="flex min-h-[300px] h-full flex-col items-center justify-center bg-[var(--ft-surface-espresso)] p-[20px] text-center text-[var(--ft-espresso-ink)] sm:p-8">
                      <div className="h-[6px] w-[6px] shrink-0 bg-[var(--ft-accent)]" aria-hidden="true" />
                      <p className="f13-tnum mt-4 max-w-[30ch] break-words text-[0.8125rem] leading-[1.35] text-[var(--ft-espresso-meta)]">
                        {plate.livingAid.regions.length} {copy.regionsLabel}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleFeelPlate()}
                        className="mt-5 min-h-[48px] max-w-full break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-accent)] bg-[var(--ft-accent)] px-5 py-2 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
                      >
                        {copy.feelCta}
                      </button>
                    </div>
                  ) : viewMode === 'relief' ? (
                    <Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center p-4 text-center text-[0.8125rem] leading-[1.35] text-[var(--ft-deck-muted)]">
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
                      className="w-full"
                    />
                  )}
                </div>

                {/* Editorial Legend below figure plate */}
                <div className="mt-4 min-w-0 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] pt-3">
                  {exploring && (
                    <p className="mb-1 break-words text-[1rem] font-normal leading-[1.25] text-[var(--ft-deck-ink)]">
                      {plateTitle}
                    </p>
                  )}
                  <p className="f13-tnum break-words text-[0.75rem] leading-[1.4] text-[var(--ft-deck-muted)]">
                    {plate.livingAid.regions.length} {copy.regionsLabel} · A4 · 300 DPI · DIN 32976
                    Marburg Medium · F13 Espresso
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>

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
