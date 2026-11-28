import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type JSX,
} from 'react';
import type { LensAnalyzeResponse } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import { TactileSessionController } from '../engine/TactileSessionController';
import { announceToAT } from '../platform/a11yAnnouncer';
import {
  ApiProblemError,
  analyzeLens,
  upgradeLens,
} from '../platform/apiClient';
import {
  captureFromCameraOrFile,
  resizeImageFileToDataUrl,
  type CapturedPhoto,
} from '../platform/cameraBridge';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import type { CorePageProps } from './ExplorePage';

type LensModeOption = 'auto' | 'polygons' | 'espresso_ref' | 'espresso_diagram';

type BlindNativeSessionController = TactileSessionController & {
  playShutterEarcon?: () => void;
  startProgressPulse?: () => void;
  stopProgressPulse?: () => void;
};

const FRAME_COACHING = {
  en: {
    good: 'Hold steady. Frame captured cleanly.',
    blurry: 'Frame slightly blurred. Hold steady and capture again.',
    too_close: 'Pull back slightly.',
    too_dark: 'Tilt slightly. Low light or glare on the surface.',
    off_center: 'Shift slightly. Level the camera over the subject.',
  },
  de: {
    good: 'Ruhig gehalten. Aufnahme klar erfasst.',
    blurry: 'Bild leicht unscharf. Ruhig halten und erneut aufnehmen.',
    too_close: 'Etwas weiter weg halten.',
    too_dark: 'Leicht kippen. Wenig Licht oder Reflexion auf der Fläche.',
    off_center: 'Leicht versetzen. Kamera gerade über dem Motiv ausrichten.',
  },
} as const;

const COPY = {
  en: {
    title: 'Capture a static scene.',
    honestyBanner:
      'Static scene explorer. Maps tabletop layouts, hot hazards and printed pages — never for moving obstacles.',
    captureBtn: 'Capture',
    uploadBtn: 'Choose image',
    promptLabel: 'Optional focus note',
    promptPlaceholder: 'Optional note, e.g. map hot objects on this table',
    modeLegend: 'Analysis mode',
    modeAuto: 'Auto',
    modePolygons: '1:1 Polygons',
    modeRef: 'Object drawing',
    modeDiagram: 'Textbook diagram',
    analyzing: 'Mapping geometry...',
    upgrading: 'Drafting Espresso vector...',
    announceAnalyzing: 'Analyzing scene',
    announceUpgrading: 'Drawing vectors',
    announceReady: 'Plate ready',
    upgradeRefBtn: 'Draft drawing',
    upgradeDiagramBtn: 'Draft diagram',
    capturedPlateTitle: 'Captured plate',
    hazardsTitle: 'Hazards',
    objectsTitle: 'Mapped objects',
    noCaptureTitle: 'Camera ready.',
    noCaptureBody:
      'Capture a tabletop, printed diagram or physical object. Geometry maps in seconds.',
    errPhoto: 'Unsupported photo. Use a PNG, JPEG or WebP image up to 5 MB.',
    errGeneral: 'Scene analysis did not complete. Capture again or adjust lighting.',
    errJudgeLocked: 'Live camera analysis requires judge unlock. Enter the passcode to continue.',
    hotTag: 'Hot surface',
    cautionTag: 'Caution',
  },
  de: {
    title: 'Statische Szene erfassen.',
    honestyBanner:
      'Statische Szenenanalyse. Erfasst Tischlayouts, Hitzequellen und gedruckte Seiten — nicht für bewegte Hindernisse.',
    captureBtn: 'Aufnehmen',
    uploadBtn: 'Bild wählen',
    promptLabel: 'Optionaler Hinweis',
    promptPlaceholder: 'Optional, z. B. heiße Objekte auf dem Tisch erfassen',
    modeLegend: 'Analysemodus',
    modeAuto: 'Automatisch',
    modePolygons: '1:1 Polygone',
    modeRef: 'Objektzeichnung',
    modeDiagram: 'Lehrbuch-Diagramm',
    analyzing: 'Geometrie wird erfasst...',
    upgrading: 'Espresso-Vektor wird erstellt...',
    announceAnalyzing: 'Analysiere Szene',
    announceUpgrading: 'Zeichne Vektoren',
    announceReady: 'Tastblatt bereit',
    upgradeRefBtn: 'Zeichnung erstellen',
    upgradeDiagramBtn: 'Diagramm erstellen',
    capturedPlateTitle: 'Erfasstes Tastblatt',
    hazardsTitle: 'Gefahren',
    objectsTitle: 'Erfasste Objekte',
    noCaptureTitle: 'Kamera bereit.',
    noCaptureBody:
      'Fotografiere einen Tisch, eine Buchseite oder ein Objekt. Die Geometrie entsteht in Sekunden.',
    errPhoto: 'Nicht unterstütztes Bild. Nutze PNG, JPEG oder WebP bis 5 MB.',
    errGeneral: 'Analyse nicht abgeschlossen. Bitte erneut aufnehmen.',
    errJudgeLocked: 'Live-Kamera erfordert Freigabe. Passcode eingeben zum Fortfahren.',
    hotTag: 'Heiß',
    cautionTag: 'Vorsicht',
  },
} as const;

function ElapsedStopwatch({
  active,
  runId,
  className,
}: {
  active: boolean;
  runId: number;
  className?: string;
}): JSX.Element {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const start = performance.now();
    const update = () => {
      if (spanRef.current) {
        spanRef.current.textContent = `${((performance.now() - start) / 1000).toFixed(2)} s`;
      }
    };
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [active, runId]);

  return (
    <span ref={spanRef} aria-hidden="true" className={className}>
      0.00 s
    </span>
  );
}

export function LensPage({ onOpenExport, onOpenJudgeUnlock }: CorePageProps): JSX.Element {
  const fileInputId = useId();
  const noteInputId = useId();
  const errorAlertId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<BlindNativeSessionController | null>(null);
  const standbyControllerRef = useRef<BlindNativeSessionController | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const locale = useA11yStore((s) => s.locale);
  const setPlate = usePlateStore((s) => s.setPlate);
  const setLastSpokenText = useVoiceStore((s) => s.setLastSpokenText);

  const [mode, setMode] = useState<LensModeOption>('auto');
  const [note, setNote] = useState<string>('');
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [result, setResult] = useState<LensAnalyzeResponse | null>(null);
  const [busy, setBusy] = useState<'idle' | 'analyzing' | 'upgrading'>('idle');
  const [runId, setRunId] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  const t = COPY[locale];

  const getAudioController = useCallback((): BlindNativeSessionController => {
    if (controllerRef.current) {
      return controllerRef.current;
    }
    if (!standbyControllerRef.current) {
      standbyControllerRef.current = new TactileSessionController();
    }
    return standbyControllerRef.current;
  }, []);

  const stopAllProgressPulses = useCallback(() => {
    controllerRef.current?.stopProgressPulse?.();
    standbyControllerRef.current?.stopProgressPulse?.();
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      controllerRef.current?.stopProgressPulse?.();
      standbyControllerRef.current?.stopProgressPulse?.();
      standbyControllerRef.current?.dispose();
      standbyControllerRef.current = null;
    };
  }, []);

  const runAnalysis = useCallback(
    async (captured: CapturedPhoto) => {
      abortRef.current?.abort();
      stopAllProgressPulses();
      const ac = new AbortController();
      abortRef.current = ac;

      setPhoto(captured);
      setBusy('analyzing');
      setError(null);
      setRunId((n) => n + 1);
      getAudioController().startProgressPulse?.();
      announceToAT(t.announceAnalyzing, 'normal', undefined, { allowDuringGradiumSpeech: true });

      try {
        const res = await analyzeLens(
          {
            imageBase64: captured.imageBase64,
            prompt: note.trim() || undefined,
            language: locale,
            appLocale: locale,
            mode,
          },
          ac.signal
        );
        if (ac.signal.aborted || abortRef.current !== ac) return;
        stopAllProgressPulses();
        setResult(res);
        setPlate(res.plate);

        const coaching = res.coachingTip || FRAME_COACHING[locale][res.frameQuality];
        const formatRegionList = (regions: typeof res.plate.livingAid.regions): string =>
          regions
            .slice(0, 2)
            .map((r) => {
              const label = locale === 'de' && r.labelDe ? r.labelDe : r.label;
              return r.clockBearing ? `${label} ${r.clockBearing}` : label;
            })
            .join(', ');

        const hotHazards = res.plate.livingAid.regions.filter(
          (r) => r.role === 'hazard_hot' || r.hazardLevel === 'hot'
        );
        const cautionHazards = res.plate.livingAid.regions.filter(
          (r) =>
            !(r.role === 'hazard_hot' || r.hazardLevel === 'hot') &&
            (r.role === 'hazard_spill' || r.hazardLevel === 'caution')
        );
        const hazardParts: string[] = [];
        if (hotHazards.length > 0) {
          hazardParts.push(`${t.hotTag}: ${formatRegionList(hotHazards)}.`);
        }
        if (cautionHazards.length > 0) {
          hazardParts.push(`${t.cautionTag}: ${formatRegionList(cautionHazards)}.`);
        }
        const hasHazard = hazardParts.length > 0;
        const hazardPrefix = hazardParts.join(' ');
        const spoken = hasHazard
          ? `${hazardPrefix} ${res.headline}. ${coaching}`
          : `${res.headline}. ${coaching}`;

        setLastSpokenText(spoken);
        if (hasHazard) {
          announceToAT(`${hazardPrefix} ${res.headline}.`, 'high', undefined, {
            allowDuringGradiumSpeech: true,
          });
        } else if (useVoiceStore.getState().muted || !controllerRef.current) {
          announceToAT(spoken, 'normal');
        }
        void controllerRef.current?.speakText(spoken, locale, 'barge_in');
      } catch (err: unknown) {
        if (ac.signal.aborted || abortRef.current !== ac) return;
        let errMessage: string = t.errGeneral;
        if (err instanceof ApiProblemError) {
          if (err.problem.status === 401) {
            errMessage = t.errJudgeLocked;
            onOpenJudgeUnlock?.();
          } else if (err.problem.status === 400 || err.problem.status === 413) {
            errMessage = err.problem.detail || t.errPhoto;
          } else {
            errMessage = err.problem.detail || t.errGeneral;
          }
        }
        setError(errMessage);
        announceToAT(errMessage, 'high', undefined, { allowDuringGradiumSpeech: true });
      } finally {
        if (abortRef.current === ac) {
          stopAllProgressPulses();
          setBusy('idle');
        }
      }
    },
    [
      getAudioController,
      locale,
      mode,
      note,
      onOpenJudgeUnlock,
      setLastSpokenText,
      setPlate,
      stopAllProgressPulses,
      t,
    ]
  );

  const handleCaptureClick = useCallback(async () => {
    setError(null);
    const audioCtrl = getAudioController();
    void audioCtrl.unlockAudio();
    try {
      const captured = await captureFromCameraOrFile();
      audioCtrl.playShutterEarcon?.();
      await runAnalysis(captured);
    } catch {
      fileInputRef.current?.click();
    }
  }, [getAudioController, runAnalysis]);

  // Guided Frame hardware Volume Up / Alt+C triggers hands-free capture
  useEffect(() => {
    return subscribeHardwareActions((action) => {
      if (action !== 'capture' || busy !== 'idle') return;
      void handleCaptureClick();
    });
  }, [busy, handleCaptureClick]);

  const handleFileChange = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (file.type === 'image/svg+xml') {
        setError(t.errPhoto);
        announceToAT(t.errPhoto, 'high', undefined, { allowDuringGradiumSpeech: true });
        return;
      }
      const audioCtrl = getAudioController();
      audioCtrl.playShutterEarcon?.();
      try {
        const captured = await resizeImageFileToDataUrl(file, 1024, 0.82);
        await runAnalysis(captured);
      } catch {
        setError(t.errPhoto);
        announceToAT(t.errPhoto, 'high', undefined, { allowDuringGradiumSpeech: true });
      }
    },
    [getAudioController, runAnalysis, t.errPhoto]
  );

  const handleUpgrade = useCallback(
    async (upgradeMode: 'espresso_ref' | 'espresso_diagram') => {
      if (!result) return;
      const captureId = result.captureId;
      const headline = result.headline;

      abortRef.current?.abort();
      stopAllProgressPulses();
      const ac = new AbortController();
      abortRef.current = ac;

      setBusy('upgrading');
      setError(null);
      setRunId((n) => n + 1);
      getAudioController().startProgressPulse?.();
      announceToAT(t.announceUpgrading, 'normal', undefined, { allowDuringGradiumSpeech: true });

      try {
        const upgraded = await upgradeLens(
          {
            captureId,
            mode: upgradeMode,
            caption: note.trim() || headline,
            language: locale,
            appLocale: locale,
            labels: true,
            photo: true,
          },
          ac.signal
        );
        if (ac.signal.aborted || abortRef.current !== ac) return;
        stopAllProgressPulses();
        setResult((prev) =>
          prev?.captureId === captureId
            ? {
                ...prev,
                plate: upgraded,
                canUpgradeToEspresso: false,
                suggestedUpgradeMode: 'none',
              }
            : prev
        );
        setPlate(upgraded);
        const readyCue =
          locale === 'de'
            ? `${t.announceReady}. Leg deinen Finger auf das Glas.`
            : `${t.announceReady}. Rest your finger on the plate.`;
        setLastSpokenText(readyCue);
        announceToAT(t.announceReady, 'normal');
        void controllerRef.current?.speakText(readyCue, locale, 'barge_in');
      } catch (err: unknown) {
        if (ac.signal.aborted || abortRef.current !== ac) return;
        let errMessage: string = t.errGeneral;
        if (err instanceof ApiProblemError && err.problem.status === 401) {
          errMessage = t.errJudgeLocked;
          onOpenJudgeUnlock?.();
        } else if (err instanceof ApiProblemError) {
          errMessage = err.problem.detail || t.errGeneral;
        } else if (err instanceof Error && err.message) {
          errMessage = err.message;
        }
        setError(errMessage);
        announceToAT(errMessage, 'high', undefined, { allowDuringGradiumSpeech: true });
      } finally {
        if (abortRef.current === ac) {
          stopAllProgressPulses();
          setBusy('idle');
        }
      }
    },
    [
      getAudioController,
      locale,
      note,
      onOpenJudgeUnlock,
      result,
      setLastSpokenText,
      setPlate,
      stopAllProgressPulses,
      t,
    ]
  );

  const hazardRegions =
    result?.plate.livingAid.regions.filter(
      (r) =>
        r.role === 'hazard_hot' ||
        r.role === 'hazard_spill' ||
        r.hazardLevel === 'hot' ||
        r.hazardLevel === 'caution'
    ) ?? [];

  const modeOptions: ReadonlyArray<{ id: LensModeOption; label: string }> = [
    { id: 'auto', label: t.modeAuto },
    { id: 'polygons', label: t.modePolygons },
    { id: 'espresso_ref', label: t.modeRef },
    { id: 'espresso_diagram', label: t.modeDiagram },
  ];

  const hasError = Boolean(error);

  return (
    <AppShell activeTab="lens" onOpenExport={onOpenExport} onOpenJudgeUnlock={onOpenJudgeUnlock}>
      <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col">
        {/* Header & Radical Honesty Static-Scene Notice */}
        <section className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-[12px] py-3 sm:px-5 sm:py-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0">
              <h1 className="break-words text-[1.25rem] font-normal leading-[1.15] tracking-[0.24px] sm:text-[1.5rem]">
                {t.title}
              </h1>
              <p className="mt-1 max-w-[64ch] break-words text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
                {t.honestyBanner}
              </p>
            </div>

            <div className="flex flex-wrap items-stretch">
              <label htmlFor={fileInputId} className="visually-hidden">
                {t.uploadBtn}
              </label>
              <input
                ref={fileInputRef}
                id={fileInputId}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                aria-label={t.uploadBtn}
                onChange={(e) => void handleFileChange(e)}
                className="visually-hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy !== 'idle'}
                className="min-h-[48px] min-w-0 flex-1 border-[length:var(--ft-hairline-width)] border-r-0 border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3.5 text-[length:var(--ft-min-body-size)] leading-[1.35] hover:bg-[var(--ft-surface-inset)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] sm:flex-none"
              >
                {t.uploadBtn}
              </button>
              <button
                type="button"
                onClick={() => void handleCaptureClick()}
                disabled={busy !== 'idle'}
                className="min-h-[48px] min-w-0 flex-1 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-4 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] sm:flex-none"
              >
                {t.captureBtn}
              </button>
            </div>
          </div>

          {/* Mode Segmented Selector & Focus Note */}
          <div className="mt-3 grid grid-cols-1 gap-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-3 md:grid-cols-[auto_1fr]">
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="visually-hidden">{t.modeLegend}</legend>
              <div className="grid w-full grid-cols-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] sm:grid-cols-4">
                {modeOptions.map((opt, idx) => (
                  <label
                    key={opt.id}
                    className={`flex min-h-[48px] min-w-0 cursor-pointer items-center justify-center break-words px-2.5 text-center text-[0.8125rem] leading-[1.35] ${
                      idx % 2 === 1
                        ? 'border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]'
                        : ''
                    } ${
                      idx >= 2
                        ? 'border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] sm:border-t-0'
                        : ''
                    } ${
                      idx > 0
                        ? 'sm:border-l-[length:var(--ft-hairline-width)] sm:border-[var(--ft-hairline)]'
                        : ''
                    } ${
                      mode === opt.id
                        ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                        : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="lens-mode"
                      value={opt.id}
                      checked={mode === opt.id}
                      onChange={() => setMode(opt.id)}
                      className="visually-hidden"
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="min-w-0">
              <label htmlFor={noteInputId} className="visually-hidden">
                {t.promptLabel}
              </label>
              <input
                id={noteInputId}
                type="text"
                value={note}
                aria-invalid={hasError ? 'true' : 'false'}
                aria-describedby={hasError ? errorAlertId : undefined}
                onChange={(e) => {
                  setNote(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t.promptPlaceholder}
                className="min-h-[48px] w-full min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[length:var(--ft-min-body-size)] leading-[1.35]"
              />
            </div>
          </div>

          {busy !== 'idle' ? (
            <div
              role="status"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35]"
            >
              <span>{busy === 'analyzing' ? t.analyzing : t.upgrading}</span>
              <ElapsedStopwatch active runId={runId} className="f13-tnum" />
            </div>
          ) : null}

          {error ? (
            <div
              id={errorAlertId}
              role="alert"
              className="mt-3 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] bg-[var(--ft-bg)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-alert-text)]"
            >
              {error}
            </div>
          ) : null}
        </section>

        {/* Tactile Scene Canvas & Right Telemetry / Upgrade Panel */}
        <div className="f13-workbench-grid grid flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_350px]">
          <div className="f13-drafting-grid flex min-w-0 items-center justify-center p-4 sm:p-6">
            {result ? (
              <div className="w-full max-w-[640px]">
                <h2 className="visually-hidden">{t.capturedPlateTitle}</h2>
                <TactileSvgCanvas
                  plate={result.plate}
                  mode="interactive"
                  showPhotoLayer
                  showRaycast
                  showBezierAnchors
                  onControllerReady={(ctrl) => {
                    standbyControllerRef.current?.stopProgressPulse?.();
                    standbyControllerRef.current?.dispose();
                    standbyControllerRef.current = null;
                    controllerRef.current = ctrl;
                  }}
                />
              </div>
            ) : (
              <div className="max-w-[420px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-6">
                <h2 className="break-words text-[1rem] font-normal leading-[1.25]">{t.noCaptureTitle}</h2>
                <p className="mt-2 break-words text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">{t.noCaptureBody}</p>
              </div>
            )}
          </div>

          <aside className="flex min-w-0 flex-col border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] lg:border-l-[length:var(--ft-hairline-width)] lg:border-t-0">
            {result ? (
              <>
                <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] p-4 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-espresso-ink)]">
                  <p className="break-words font-medium text-[var(--ft-accent)]">{result.headline}</p>
                  <p className="mt-1.5 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-espresso-meta)]">
                    {result.coachingTip || FRAME_COACHING[locale][result.frameQuality]}
                  </p>
                </div>

                {/* Espresso Upgrade Path (Honoring Reference-Image Drawing vs. Text-Compiled Diagram Law) */}
                {result.canUpgradeToEspresso && result.suggestedUpgradeMode !== 'none' ? (
                  <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
                    <button
                      type="button"
                      disabled={busy !== 'idle'}
                      onClick={() => {
                        if (result.suggestedUpgradeMode !== 'none') {
                          void handleUpgrade(result.suggestedUpgradeMode);
                        }
                      }}
                      className="min-h-[48px] w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-fg)] px-4 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-bg)] hover:opacity-85 disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                    >
                      {result.suggestedUpgradeMode === 'espresso_ref'
                        ? t.upgradeRefBtn
                        : t.upgradeDiagramBtn}
                    </button>
                  </div>
                ) : null}

                {/* Hazards & Mapped Objects List */}
                <div className="p-4">
                  <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">
                    {hazardRegions.length > 0 ? t.hazardsTitle : t.objectsTitle}
                  </h2>
                  <ul className="mt-2 m-0 list-none divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-0">
                    {(hazardRegions.length > 0 ? hazardRegions : result.plate.livingAid.regions).map(
                      (reg) => {
                        const label = locale === 'de' && reg.labelDe ? reg.labelDe : reg.label;
                        const isHot = reg.role === 'hazard_hot' || reg.hazardLevel === 'hot';
                        const isCaution =
                          reg.role === 'hazard_spill' || reg.hazardLevel === 'caution';
                        return (
                          <li key={reg.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[length:var(--ft-min-body-size)] leading-[1.35]">
                            <div className="min-w-0 break-words">
                              <span className="font-medium text-[var(--ft-fg)]">{label}</span>
                              {reg.clockBearing ? (
                                <span className="ml-2 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                                  {reg.clockBearing}
                                </span>
                              ) : null}
                            </div>
                            {isHot ? (
                              <span className="shrink-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] px-1.5 py-0.5 text-[0.75rem] leading-[1.35] text-[var(--ft-alert-text)]">
                                {t.hotTag}
                              </span>
                            ) : isCaution ? (
                              <span className="shrink-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-1.5 py-0.5 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                                {t.cautionTag}
                              </span>
                            ) : null}
                          </li>
                        );
                      }
                    )}
                  </ul>
                </div>
              </>
            ) : null}

            {photo ? (
              <div className="border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
                <img
                  src={photo.imageBase64}
                  alt={result?.headline ?? t.title}
                  className="max-h-[180px] w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] object-contain"
                />
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    </AppShell>
  );
}

export default LensPage;
