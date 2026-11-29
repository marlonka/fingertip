import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type JSX,
} from 'react';
import {
  buildBraillePlateRegions,
  compileBrailleCells,
  renderMacroBraillePlateSvg,
  type AppLocale,
  type BrailleCell,
  type BrailleDocument,
  type BrailleLocale,
  type LensAnalyzeRequest,
  type LensAnalyzeResponse,
  type TactilePlate,
} from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { ALL_BRAILLE_BLOCK_ID, BrailleReaderBar } from '../components/BrailleReaderBar';
import { ElapsedStopwatch } from '../components/ElapsedStopwatch';
import { F13FiducialDots } from '../components/F13Icons';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import { localizeClockBearing, type FrameEdge } from '../engine/orientationAids';
import type { TactileSessionController } from '../engine/TactileSessionController';
import { announceToAT } from '../platform/a11yAnnouncer';
import {
  ApiProblemError,
  analyzeLens,
  upgradeLens,
} from '../platform/apiClient';
import {
  captureFrameFromVideo,
  captureFromCameraOrFile,
  isNativeCapacitor,
  openLiveCameraStream,
  resizeImageFileToDataUrl,
  stopMediaStream,
  type CameraFacingMode,
  type CapturedPhoto,
} from '../platform/cameraBridge';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import type { CorePageProps } from './ExplorePage';

type LensModeOption = NonNullable<LensAnalyzeRequest['mode']>;

interface PendingSpeech {
  readonly text: string;
  readonly locale: AppLocale;
}

interface PendingBrailleNavCue {
  readonly targetCursor: number;
  readonly prevLineIndex: number | undefined;
  readonly source: 'bar' | 'bezel';
  readonly dir: -1 | 1;
}

const BRAILLE_FLOW_BUMP_COOLDOWN_MS = 550;
const EMPTY_BRAILLE_CELLS: readonly BrailleCell[] = [];
const VIEWFINDER_ACTION_GRID_COLS: Readonly<Record<1 | 2 | 3, string>> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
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
    title: 'Capture a photo.',
    honestyBanner:
      'Static scene, portrait and Braille explorer. Drafts Espresso raised-line drawings, reads printed text in Braille and maps tabletops — never for moving obstacles.',
    captureBtn: 'Capture',
    uploadBtn: 'Choose photo',
    cameraBtn: 'Camera',
    closeCameraBtn: 'Back to plate',
    flipCameraBtn: 'Flip camera',
    switchToFrontAria: 'Switch to front camera',
    switchToRearAria: 'Switch to rear camera',
    viewfinderLabel: 'Live camera viewfinder',
    startingCamera: 'Starting camera...',
    cameraUnavailableTitle: 'Camera ready.',
    cameraUnavailableBody:
      'Capture a photo or choose an image from your gallery to draft a tactile drawing.',
    promptLabel: 'Optional focus note',
    promptPlaceholder: 'Optional note, e.g. portrait with glasses, read dosage label or hot mug',
    modeLegend: 'Analysis mode',
    modeAuto: 'Auto',
    modeBraille: 'Braille',
    modePolygons: '1:1 Polygons',
    modeRef: 'Photo drawing',
    modeDiagram: 'Textbook diagram',
    analyzing: 'Mapping geometry...',
    analyzingBraille: 'Reading text into Braille...',
    upgradingEspresso: 'Drafting Espresso drawing...',
    upgradingBraille: 'Compiling Braille...',
    announceAnalyzing: 'Analyzing scene',
    announceUpgrading: 'Drawing vectors',
    announceUpgradingBraille: 'Preparing Braille',
    announceReady: 'Plate ready',
    upgradeBrailleBtn: 'Feel in Braille',
    upgradeBrailleHint: 'Text detected in frame',
    upgradeRefBtn: 'Draft drawing',
    upgradeDiagramBtn: 'Draft diagram',
    capturedPlateTitle: 'Captured plate',
    brailleDocumentTitle: 'Extracted Braille text',
    brailleTouchHint:
      'Rest your finger on the dots, double-tap to hear a letter. In Flow depth, touch the right edge for the next cell.',
    brailleExportBtn: 'Export DIN 32976 / STL',
    brailleNoText: 'No legible text found in this frame. Hold steady and capture again.',
    hazardsTitle: 'Hazards',
    objectsTitle: 'Mapped objects',
    errPhoto: 'Unsupported photo. Use a PNG, JPEG or WebP image up to 5 MB.',
    errGeneral: 'Scene analysis did not complete. Capture again or adjust lighting.',
    errJudgeLocked: 'Live camera analysis requires judge unlock. Enter the passcode to continue.',
    hotTag: 'Hot surface',
    cautionTag: 'Caution',
  },
  de: {
    title: 'Foto erfassen.',
    honestyBanner:
      'Statische Szenen-, Porträt- und Blindenschrift-Erfassung. Erstellt Espresso-Tastzeichnungen, liest Text in Blindenschrift und erfasst Tischlayouts — nicht für bewegte Hindernisse.',
    captureBtn: 'Aufnehmen',
    uploadBtn: 'Foto wählen',
    cameraBtn: 'Kamera',
    closeCameraBtn: 'Zum Tastblatt',
    flipCameraBtn: 'Kamera wechseln',
    switchToFrontAria: 'Zur Frontkamera wechseln',
    switchToRearAria: 'Zur Rückkamera wechseln',
    viewfinderLabel: 'Live-Kamerasucher',
    startingCamera: 'Kamera startet...',
    cameraUnavailableTitle: 'Kamera bereit.',
    cameraUnavailableBody:
      'Foto aufnehmen oder ein Bild aus der Galerie wählen, um eine Tastzeichnung zu erstellen.',
    promptLabel: 'Optionaler Hinweis',
    promptPlaceholder: 'Optional, z. B. Porträt mit Brille, Dosierung lesen oder heiße Tasse',
    modeLegend: 'Analysemodus',
    modeAuto: 'Automatisch',
    modeBraille: 'Blindenschrift',
    modePolygons: '1:1 Polygone',
    modeRef: 'Fotozeichnung',
    modeDiagram: 'Lehrbuch-Diagramm',
    analyzing: 'Geometrie wird erfasst...',
    analyzingBraille: 'Text wird in Blindenschrift gelesen...',
    upgradingEspresso: 'Espresso-Zeichnung wird erstellt...',
    upgradingBraille: 'Blindenschrift wird erstellt...',
    announceAnalyzing: 'Analysiere Szene',
    announceUpgrading: 'Zeichne Vektoren',
    announceUpgradingBraille: 'Bereite Blindenschrift vor',
    announceReady: 'Tastblatt bereit',
    upgradeBrailleBtn: 'In Blindenschrift ertasten',
    upgradeBrailleHint: 'Text in Aufnahme erkannt',
    upgradeRefBtn: 'Zeichnung erstellen',
    upgradeDiagramBtn: 'Diagramm erstellen',
    capturedPlateTitle: 'Erfasstes Tastblatt',
    brailleDocumentTitle: 'Erkannter Blindenschrift-Text',
    brailleTouchHint:
      'Leg deinen Finger auf die Punkte, Doppeltipp nennt das Zeichen. In Tiefe Fluss springt der rechte Rand zum nächsten Feld.',
    brailleExportBtn: 'Export DIN 32976 / STL',
    brailleNoText: 'Kein lesbarer Text in dieser Aufnahme erkannt. Ruhig halten und erneut aufnehmen.',
    hazardsTitle: 'Gefahren',
    objectsTitle: 'Erfasste Objekte',
    errPhoto: 'Nicht unterstütztes Bild. Nutze PNG, JPEG oder WebP bis 5 MB.',
    errGeneral: 'Analyse nicht abgeschlossen. Bitte erneut aufnehmen.',
    errJudgeLocked: 'Live-Kamera erfordert Freigabe. Passcode eingeben zum Fortfahren.',
    hotTag: 'Heiß',
    cautionTag: 'Vorsicht',
  },
} as const;

function buildBrailleReadySpeech(
  doc: BrailleDocument,
  uiLocale: AppLocale
): string {
  const fullText = doc.fullText.trim();
  if (fullText.length === 0) {
    return COPY[uiLocale].brailleNoText;
  }
  const cellCount = compileBrailleCells(fullText, {
    locale: doc.language,
    includeCapitalSign: true,
  }).cells.length;
  if (cellCount === 0) {
    return COPY[uiLocale].brailleNoText;
  }
  if (uiLocale === 'de') {
    return `Blindenschrift bereit. ${cellCount} Zeichen. Leg deinen Finger auf die Punkte, Doppeltipp nennt das Zeichen.`;
  }
  const unit = cellCount === 1 ? 'cell' : 'cells';
  return `Braille ready. ${cellCount} ${unit}. Rest your finger on the dots, double-tap to hear a letter.`;
}

export function LensPage({ onOpenExport, onOpenJudgeUnlock }: CorePageProps): JSX.Element {
  const noteInputId = useId();
  const errorAlertId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveStreamEpochRef = useRef<number>(0);
  const controllerRef = useRef<TactileSessionController | null>(null);
  const standbyControllerRef = useRef<TactileSessionController | null>(null);
  const standbyLoadPromiseRef = useRef<Promise<TactileSessionController | null> | null>(null);
  const pendingSpeechRef = useRef<PendingSpeech | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastFrameBumpMsRef = useRef<number>(0);
  const pendingBrailleCueRef = useRef<PendingBrailleNavCue | null>(null);
  const mountedRef = useRef<boolean>(true);
  const capturingRef = useRef<boolean>(false);

  const locale = useA11yStore((s) => s.locale);
  const setPlate = usePlateStore((s) => s.setPlate);

  const [mode, setMode] = useState<LensModeOption>('espresso_ref');
  const [note, setNote] = useState<string>('');
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [result, setResult] = useState<LensAnalyzeResponse | null>(null);
  const [busy, setBusy] = useState<'idle' | 'analyzing' | 'upgrading'>('idle');
  const [upgradingTarget, setUpgradingTarget] = useState<'braille' | 'espresso' | null>(null);
  const [runId, setRunId] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [viewfinderOpen, setViewfinderOpen] = useState<boolean>(true);
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('environment');
  const [cameraState, setCameraState] = useState<'starting' | 'live' | 'unavailable'>('starting');

  // Client-side Braille reader state (< 1 ms deterministic re-synthesis, zero extra server calls)
  const [brailleLocale, setBrailleLocale] = useState<BrailleLocale>(locale);
  const [cellsPerFrame, setCellsPerFrame] = useState<1 | 2>(1);
  const [brailleCursor, setBrailleCursor] = useState<number>(0);
  const [activeBlockId, setActiveBlockId] = useState<string>(ALL_BRAILLE_BLOCK_ID);

  const t = COPY[locale];
  const showViewfinder = (!result || viewfinderOpen) && busy === 'idle';
  const showViewfinderRef = useRef<boolean>(showViewfinder);
  showViewfinderRef.current = showViewfinder;
  const facingModeRef = useRef<CameraFacingMode>(facingMode);
  facingModeRef.current = facingMode;

  const stopLiveCamera = useCallback(() => {
    liveStreamEpochRef.current += 1;
    stopMediaStream(liveStreamRef.current);
    liveStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startLiveCamera = useCallback(
    async (targetFacing: CameraFacingMode) => {
      stopLiveCamera();
      const epoch = liveStreamEpochRef.current;
      if (
        !mountedRef.current ||
        (typeof document !== 'undefined' && document.visibilityState === 'hidden')
      ) {
        return;
      }

      setCameraState('starting');
      try {
        const stream = await openLiveCameraStream(targetFacing);
        if (
          !mountedRef.current ||
          liveStreamEpochRef.current !== epoch ||
          (typeof document !== 'undefined' && document.visibilityState === 'hidden')
        ) {
          stopMediaStream(stream);
          return;
        }
        liveStreamRef.current = stream;
        const videoEl = videoRef.current;
        if (!videoEl) {
          stopMediaStream(stream);
          liveStreamRef.current = null;
          setCameraState('unavailable');
          return;
        }
        videoEl.srcObject = stream;
        await videoEl.play().catch(() => undefined);
        if (!mountedRef.current || liveStreamEpochRef.current !== epoch) {
          stopMediaStream(stream);
          if (liveStreamRef.current === stream) {
            liveStreamRef.current = null;
          }
          return;
        }
        setCameraState('live');
      } catch {
        if (mountedRef.current && liveStreamEpochRef.current === epoch) {
          setCameraState('unavailable');
        }
      }
    },
    [stopLiveCamera]
  );

  const isBraillePlateActive = Boolean(
    result && (result.plate.kind === 'braille' || result.plate.livingAid.mode === 'braille')
  );
  const activeBrailleDoc: BrailleDocument | null = isBraillePlateActive
    ? (result?.plate.brailleDocument ?? result?.brailleDocument ?? null)
    : null;

  const activeBlockText = useMemo(() => {
    if (!activeBrailleDoc) {
      return '';
    }
    if (activeBlockId !== ALL_BRAILLE_BLOCK_ID) {
      const selected = activeBrailleDoc.blocks.find((b) => b.id === activeBlockId);
      if (selected) {
        return selected.text;
      }
    }
    if (activeBrailleDoc.fullText.trim().length > 0) {
      return activeBrailleDoc.fullText;
    }
    return activeBrailleDoc.blocks.map((b) => b.text).join('\n');
  }, [activeBrailleDoc, activeBlockId]);

  const compiledBraille = useMemo(() => {
    if (!activeBrailleDoc) {
      return null;
    }
    return compileBrailleCells(activeBlockText, {
      locale: brailleLocale,
      includeCapitalSign: true,
    });
  }, [activeBrailleDoc, activeBlockText, brailleLocale]);

  const brailleCells = useMemo(
    () => compiledBraille?.cells ?? EMPTY_BRAILLE_CELLS,
    [compiledBraille]
  );
  const safeBrailleCursor =
    brailleCells.length > 0
      ? Math.min(Math.max(0, brailleCursor), brailleCells.length - 1)
      : 0;

  const activePlate = useMemo<TactilePlate | null>(() => {
    if (!result) {
      return null;
    }
    if (!isBraillePlateActive || !activeBrailleDoc || !compiledBraille) {
      return result.plate;
    }
    const visibleCells = compiledBraille.cells.slice(
      safeBrailleCursor,
      safeBrailleCursor + cellsPerFrame
    );
    const svg = renderMacroBraillePlateSvg(visibleCells, {
      cellsPerFrame,
      showEmptySockets: true,
      frameLabel: result.plate.title,
    });
    const regions = buildBraillePlateRegions(visibleCells, {
      cellsPerFrame,
      locale: brailleLocale,
    });
    return {
      ...result.plate,
      kind: 'braille',
      viewBox: { x: 0, y: 0, width: 1000, height: 1000 },
      svg,
      brailleDocument: {
        ...activeBrailleDoc,
        language: brailleLocale,
      },
      livingAid: {
        ...result.plate.livingAid,
        mode: 'braille',
        regions,
      },
    };
  }, [
    result,
    isBraillePlateActive,
    activeBrailleDoc,
    compiledBraille,
    safeBrailleCursor,
    cellsPerFrame,
    brailleLocale,
  ]);

  // Keep plateStore synced so Export DIN 32976 / STL always compiles the live plate & chosen DE/EN table
  useEffect(() => {
    if (activePlate) {
      setPlate(activePlate);
    }
  }, [activePlate, setPlate]);

  // Fire distinct post-commit Braille navigation cues AFTER TactileSvgCanvas finishes detach()/attach()
  useEffect(() => {
    const pending = pendingBrailleCueRef.current;
    if (!pending) {
      return;
    }
    pendingBrailleCueRef.current = null;
    if (!isBraillePlateActive || pending.targetCursor !== safeBrailleCursor) {
      return;
    }
    const ctrl = controllerRef.current;
    const nextCell = brailleCells[safeBrailleCursor];
    if (!ctrl || !nextCell) {
      return;
    }
    const isNewline =
      pending.prevLineIndex !== undefined && nextCell.lineIndex !== pending.prevLineIndex;
    const isSpace =
      nextCell.kind === 'space' ||
      ((nextCell.mask & 0x3f) === 0 && (!nextCell.sourceChar || nextCell.sourceChar === ' '));
    const pan = pending.dir > 0 ? 0.5 : -0.5;
    if (isNewline) {
      ctrl.playBrailleCue('newline', 0);
    } else if (isSpace) {
      ctrl.playBrailleCue('space', pan * 0.5);
    } else if (pending.source === 'bar') {
      ctrl.playBrailleCue('next', pan);
    }
  }, [isBraillePlateActive, safeBrailleCursor, brailleCells, activePlate]);

  const initializeBrailleReader = useCallback((doc: BrailleDocument) => {
    pendingBrailleCueRef.current = null;
    setBrailleLocale(doc.language);
    setCellsPerFrame(1);
    setBrailleCursor(0);
    setActiveBlockId(ALL_BRAILLE_BLOCK_ID);
  }, []);

  const getAudioController = useCallback(async (): Promise<TactileSessionController | null> => {
    if (controllerRef.current) {
      return controllerRef.current;
    }
    if (standbyControllerRef.current) {
      return standbyControllerRef.current;
    }
    if (standbyLoadPromiseRef.current) {
      return standbyLoadPromiseRef.current;
    }
    const promise = import('../engine/TactileSessionController')
      .then(({ TactileSessionController }) => {
        if (!mountedRef.current) {
          return null;
        }
        if (controllerRef.current) {
          return controllerRef.current;
        }
        if (!standbyControllerRef.current) {
          standbyControllerRef.current = new TactileSessionController();
        }
        return standbyControllerRef.current;
      })
      .catch(() => null)
      .finally(() => {
        standbyLoadPromiseRef.current = null;
      });
    standbyLoadPromiseRef.current = promise;
    return promise;
  }, []);

  const stopAllProgressPulses = useCallback(() => {
    controllerRef.current?.stopProgressPulse();
    standbyControllerRef.current?.stopProgressPulse();
  }, []);

  const speakOrQueue = useCallback(
    (text: string, speechLocale: AppLocale, priority: 'normal' | 'high' = 'normal') => {
      const muted = useVoiceStore.getState().muted;
      const activeCtrl = controllerRef.current;
      if (priority === 'high') {
        announceToAT(text, 'high', undefined, { allowDuringGradiumSpeech: true });
      } else if (muted || !activeCtrl) {
        announceToAT(text, 'normal');
      }
      if (activeCtrl) {
        pendingSpeechRef.current = null;
        if (!muted) {
          void activeCtrl.speakText(text, speechLocale, 'barge_in');
        }
      } else if (!muted) {
        pendingSpeechRef.current = { text, locale: speechLocale };
      }
    },
    []
  );

  const handleControllerReady = useCallback((ctrl: TactileSessionController) => {
    const prevStandby = standbyControllerRef.current;
    standbyControllerRef.current = null;
    if (prevStandby && prevStandby !== ctrl) {
      prevStandby.stopProgressPulse();
      prevStandby.dispose();
    }

    const prevCtrl = controllerRef.current;
    if (prevCtrl && prevCtrl !== ctrl) {
      prevCtrl.stopProgressPulse();
    }

    controllerRef.current = ctrl;

    const pending = pendingSpeechRef.current;
    if (pending) {
      pendingSpeechRef.current = null;
      if (!useVoiceStore.getState().muted) {
        void ctrl.speakText(pending.text, pending.locale, 'barge_in');
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopLiveCamera();
      abortRef.current?.abort();
      abortRef.current = null;
      pendingSpeechRef.current = null;
      pendingBrailleCueRef.current = null;
      controllerRef.current?.stopProgressPulse();
      controllerRef.current = null;
      standbyControllerRef.current?.stopProgressPulse();
      standbyControllerRef.current?.dispose();
      standbyControllerRef.current = null;
    };
  }, [stopLiveCamera]);

  useEffect(() => {
    if (!showViewfinder) {
      stopLiveCamera();
      return;
    }
    controllerRef.current?.stopProgressPulse();
    controllerRef.current = null;
    void startLiveCamera(facingMode);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLiveCamera();
      } else {
        void startLiveCamera(facingMode);
      }
    };
    const handlePageHide = () => {
      stopLiveCamera();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      stopLiveCamera();
    };
  }, [showViewfinder, facingMode, startLiveCamera, stopLiveCamera]);

  const handleSelectBrailleBlock = useCallback((blockId: string) => {
    pendingBrailleCueRef.current = null;
    setActiveBlockId(blockId);
    setBrailleCursor(0);
  }, []);

  const handleBrailleBarCursorChange = useCallback(
    (nextCursor: number) => {
      if (brailleCells.length === 0) {
        return;
      }
      const clampedNext = Math.min(Math.max(0, nextCursor), brailleCells.length - 1);
      if (clampedNext === safeBrailleCursor) {
        return;
      }
      pendingBrailleCueRef.current = {
        targetCursor: clampedNext,
        prevLineIndex: brailleCells[safeBrailleCursor]?.lineIndex,
        source: 'bar',
        dir: clampedNext > safeBrailleCursor ? 1 : -1,
      };
      setBrailleCursor(clampedNext);
    },
    [brailleCells, safeBrailleCursor]
  );

  const handleSpeakCurrentBraille = useCallback(
    (spokenText: string) => {
      speakOrQueue(spokenText, locale, 'normal');
    },
    [speakOrQueue, locale]
  );

  const handleCanvasFrameBump = useCallback(
    (edge: FrameEdge) => {
      if (!isBraillePlateActive || brailleCells.length === 0) {
        return;
      }
      if (useA11yStore.getState().tactileDepth !== 'flow') {
        return;
      }
      if (edge !== 'left' && edge !== 'right') {
        return;
      }
      const now = performance.now();
      if (now - lastFrameBumpMsRef.current < BRAILLE_FLOW_BUMP_COOLDOWN_MS) {
        return;
      }
      const nextCursor =
        edge === 'right'
          ? safeBrailleCursor + cellsPerFrame >= brailleCells.length
            ? safeBrailleCursor
            : Math.min(brailleCells.length - 1, safeBrailleCursor + cellsPerFrame)
          : Math.max(0, safeBrailleCursor - cellsPerFrame);
      if (nextCursor === safeBrailleCursor) {
        return;
      }
      lastFrameBumpMsRef.current = now;
      pendingBrailleCueRef.current = {
        targetCursor: nextCursor,
        prevLineIndex: brailleCells[safeBrailleCursor]?.lineIndex,
        source: 'bezel',
        dir: edge === 'right' ? 1 : -1,
      };
      setBrailleCursor(nextCursor);
    },
    [isBraillePlateActive, brailleCells, safeBrailleCursor, cellsPerFrame]
  );

  const runAnalysis = useCallback(
    async (captured: CapturedPhoto) => {
      abortRef.current?.abort();
      stopAllProgressPulses();
      pendingSpeechRef.current = null;
      const ac = new AbortController();
      abortRef.current = ac;

      setPhoto(captured);
      setBusy('analyzing');
      setUpgradingTarget(null);
      setError(null);
      setRunId((n) => n + 1);
      void getAudioController().then((ctrl) => {
        if (!ac.signal.aborted && abortRef.current === ac) {
          ctrl?.startProgressPulse({ speakStart: true, locale });
        }
      });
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

        const returnedBrailleDoc = res.plate.brailleDocument ?? res.brailleDocument;
        const returnedIsBraille =
          res.plate.kind === 'braille' || res.plate.livingAid.mode === 'braille';

        if (returnedIsBraille && returnedBrailleDoc) {
          initializeBrailleReader(returnedBrailleDoc);
          const brailleReadySpeech = buildBrailleReadySpeech(returnedBrailleDoc, locale);
          speakOrQueue(brailleReadySpeech, locale, 'normal');
          return;
        }

        const coaching = res.coachingTip || FRAME_COACHING[locale][res.frameQuality];
        const formatRegionList = (regions: typeof res.plate.livingAid.regions): string =>
          regions
            .slice(0, 2)
            .map((r) => {
              const label = locale === 'de' && r.labelDe ? r.labelDe : r.label;
              const bearing = localizeClockBearing(r.clockBearing, locale);
              return bearing ? `${label} ${bearing}` : label;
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

        speakOrQueue(spoken, locale, hasHazard ? 'high' : 'normal');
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
      initializeBrailleReader,
      locale,
      mode,
      note,
      onOpenJudgeUnlock,
      speakOrQueue,
      stopAllProgressPulses,
      t,
    ]
  );

  const handleCaptureClick = useCallback(async () => {
    if (capturingRef.current || busy !== 'idle') {
      return;
    }

    setError(null);
    const audioCtrlPromise = getAudioController();
    void audioCtrlPromise.then((ctrl) => ctrl?.unlockAudio());

    const liveVideo = videoRef.current;
    if (
      showViewfinder &&
      cameraState === 'live' &&
      liveVideo &&
      liveVideo.readyState >= 2 &&
      liveVideo.videoWidth > 0
    ) {
      capturingRef.current = true;
      try {
        const captured = captureFrameFromVideo(liveVideo, 1024, 0.82);
        stopLiveCamera();
        setViewfinderOpen(false);
        void audioCtrlPromise.then((ctrl) => ctrl?.playShutterEarcon());
        await runAnalysis(captured);
        return;
      } catch {
        // Fall through to native/file capture if live frame read fails.
      } finally {
        capturingRef.current = false;
      }
    }

    if (!isNativeCapacitor() && cameraState === 'unavailable') {
      cameraFallbackInputRef.current?.click();
      return;
    }

    capturingRef.current = true;
    stopLiveCamera();
    try {
      let captured: CapturedPhoto | null = null;
      try {
        captured = await captureFromCameraOrFile();
      } catch {
        captured = null;
      }

      if (!mountedRef.current) {
        return;
      }

      if (captured) {
        setViewfinderOpen(false);
        void audioCtrlPromise.then((ctrl) => ctrl?.playShutterEarcon());
        await runAnalysis(captured);
        return;
      }

      capturingRef.current = false;
      cameraFallbackInputRef.current?.click();
      if (showViewfinderRef.current && mountedRef.current) {
        void startLiveCamera(facingModeRef.current);
      }
    } finally {
      capturingRef.current = false;
    }
  }, [
    busy,
    cameraState,
    getAudioController,
    runAnalysis,
    showViewfinder,
    startLiveCamera,
    stopLiveCamera,
  ]);

  const handleFlipCamera = useCallback(() => {
    if (capturingRef.current || busy !== 'idle') {
      return;
    }
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  }, [busy]);

  const handleOpenViewfinder = useCallback(() => {
    setError(null);
    controllerRef.current?.stopProgressPulse();
    controllerRef.current = null;
    setViewfinderOpen(true);
  }, []);

  const handleCloseViewfinder = useCallback(() => {
    stopLiveCamera();
    setViewfinderOpen(false);
  }, [stopLiveCamera]);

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
      if (!file || capturingRef.current || busy !== 'idle') return;
      if (file.type === 'image/svg+xml') {
        setError(t.errPhoto);
        announceToAT(t.errPhoto, 'high', undefined, { allowDuringGradiumSpeech: true });
        return;
      }
      capturingRef.current = true;
      const shouldRestoreLiveCamera =
        liveStreamRef.current !== null || cameraState === 'starting';
      stopLiveCamera();
      const audioCtrlPromise = getAudioController();
      void audioCtrlPromise.then((ctrl) => ctrl?.unlockAudio());
      try {
        const captured = await resizeImageFileToDataUrl(file, 1024, 0.82);
        if (!mountedRef.current) {
          return;
        }
        setViewfinderOpen(false);
        void audioCtrlPromise.then((ctrl) => ctrl?.playShutterEarcon());
        await runAnalysis(captured);
      } catch {
        if (!mountedRef.current) {
          return;
        }
        setError(t.errPhoto);
        announceToAT(t.errPhoto, 'high', undefined, { allowDuringGradiumSpeech: true });
        if (showViewfinderRef.current && shouldRestoreLiveCamera) {
          void startLiveCamera(facingModeRef.current);
        }
      } finally {
        capturingRef.current = false;
      }
    },
    [busy, cameraState, getAudioController, runAnalysis, startLiveCamera, stopLiveCamera, t.errPhoto]
  );

  const handleUpgrade = useCallback(
    async (upgradeMode: 'espresso_ref' | 'espresso_diagram' | 'braille') => {
      if (!result) return;
      const captureId = result.captureId;
      const headline = result.headline;
      const isBrailleUpgrade = upgradeMode === 'braille';

      abortRef.current?.abort();
      stopAllProgressPulses();
      pendingSpeechRef.current = null;
      const ac = new AbortController();
      abortRef.current = ac;

      setBusy('upgrading');
      setUpgradingTarget(isBrailleUpgrade ? 'braille' : 'espresso');
      setError(null);
      setRunId((n) => n + 1);
      void getAudioController().then((ctrl) => {
        if (!ac.signal.aborted && abortRef.current === ac) {
          ctrl?.startProgressPulse({ speakStart: true, locale });
        }
      });
      announceToAT(
        isBrailleUpgrade ? t.announceUpgradingBraille : t.announceUpgrading,
        'normal',
        undefined,
        { allowDuringGradiumSpeech: true }
      );

      try {
        const upgraded = await upgradeLens(
          {
            captureId,
            mode: upgradeMode,
            caption: note.trim() || headline,
            language: locale,
            appLocale: locale,
            labels: !isBrailleUpgrade && upgradeMode === 'espresso_diagram',
            photo: !isBrailleUpgrade,
          },
          ac.signal
        );
        if (ac.signal.aborted || abortRef.current !== ac) return;
        stopAllProgressPulses();

        if (isBrailleUpgrade) {
          const doc: BrailleDocument = upgraded.brailleDocument ?? {
            fullText: '',
            language: locale,
            blocks: [],
          };
          const normalizedUpgraded: TactilePlate = {
            ...upgraded,
            brailleDocument: doc,
          };
          initializeBrailleReader(doc);
          setResult((prev) =>
            prev?.captureId === captureId
              ? {
                  ...prev,
                  plate: normalizedUpgraded,
                  brailleDocument: doc,
                  hasReadableText: doc.fullText.trim().length > 0,
                }
              : prev
          );
          const readySpeech = buildBrailleReadySpeech(doc, locale);
          speakOrQueue(readySpeech, locale, 'normal');
          return;
        }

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
        const readyCue =
          locale === 'de'
            ? `${t.announceReady}. Leg deinen Finger auf das Glas.`
            : `${t.announceReady}. Rest your finger on the plate.`;
        speakOrQueue(readyCue, locale, 'normal');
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
          setUpgradingTarget(null);
        }
      }
    },
    [
      getAudioController,
      initializeBrailleReader,
      locale,
      note,
      onOpenJudgeUnlock,
      result,
      speakOrQueue,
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
    { id: 'espresso_ref', label: t.modeRef },
    { id: 'auto', label: t.modeAuto },
    { id: 'braille', label: t.modeBraille },
    { id: 'polygons', label: t.modePolygons },
    { id: 'espresso_diagram', label: t.modeDiagram },
  ];

  const hasError = Boolean(error);
  const canShowEspressoUpgrade = Boolean(
    result && result.canUpgradeToEspresso && result.suggestedUpgradeMode !== 'none'
  );
  const canShowBrailleUpgrade = Boolean(result && !isBraillePlateActive);

  const busyStatusLabel =
    busy === 'analyzing'
      ? mode === 'braille'
        ? t.analyzingBraille
        : mode === 'espresso_ref'
          ? t.upgradingEspresso
          : t.analyzing
      : upgradingTarget === 'braille'
        ? t.upgradingBraille
        : t.upgradingEspresso;
  const showFlipCameraAction = cameraState !== 'unavailable';
  const showCloseViewfinderAction = Boolean(result);
  const viewfinderActionCount = (1 +
    (showFlipCameraAction ? 1 : 0) +
    (showCloseViewfinderAction ? 1 : 0)) as 1 | 2 | 3;
  const viewfinderGridCols = VIEWFINDER_ACTION_GRID_COLS[viewfinderActionCount];

  const renderStageContent = (): JSX.Element => {
    if (showViewfinder) {
      return (
        <div className="relative w-full max-w-[560px] xl:max-w-[600px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
          <F13FiducialDots variant="inner" className="z-[6]" />
          <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--ft-surface-inset)]">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              aria-label={t.viewfinderLabel}
              className={`block h-full w-full object-cover ${
                facingMode === 'user' ? 'scale-x-[-1]' : ''
              } ${cameraState === 'live' ? 'opacity-100' : 'opacity-0'}`}
            />
            {cameraState === 'starting' ? (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
                {t.startingCamera}
              </div>
            ) : null}
            {cameraState === 'unavailable' ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                <h2 className="break-words text-[1rem] font-normal leading-[1.25] text-[var(--ft-fg)]">
                  {t.cameraUnavailableTitle}
                </h2>
                <p className="mt-2 max-w-[36ch] break-words text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
                  {t.cameraUnavailableBody}
                </p>
              </div>
            ) : null}
          </div>

          <div className="border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
            <button
              type="button"
              onClick={() => void handleCaptureClick()}
              disabled={busy !== 'idle'}
              className="flex min-h-[52px] w-full items-center justify-center rounded-none bg-[var(--ft-accent)] px-4 text-[length:var(--ft-min-body-size)] font-medium leading-[1.35] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
            >
              {t.captureBtn}
            </button>
            <div
              className={`grid border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] divide-x-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)] ${viewfinderGridCols}`}
            >
              {showFlipCameraAction ? (
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  disabled={busy !== 'idle'}
                  aria-label={
                    facingMode === 'environment'
                      ? t.switchToFrontAria
                      : t.switchToRearAria
                  }
                  className="min-h-[48px] min-w-0 rounded-none bg-[var(--ft-bg)] px-3 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                >
                  {t.flipCameraBtn}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy !== 'idle'}
                className="min-h-[48px] min-w-0 rounded-none bg-[var(--ft-bg)] px-3 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
              >
                {t.uploadBtn}
              </button>
              {showCloseViewfinderAction ? (
                <button
                  type="button"
                  onClick={handleCloseViewfinder}
                  className="min-h-[48px] min-w-0 rounded-none bg-[var(--ft-bg)] px-3 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                >
                  {t.closeCameraBtn}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      );
    }

    if (result && activePlate) {
      return (
        <div className="w-full max-w-[560px] xl:max-w-[600px]">
          <h2 className="visually-hidden">{t.capturedPlateTitle}</h2>
          <TactileSvgCanvas
            plate={activePlate}
            mode="interactive"
            showPhotoLayer={!isBraillePlateActive}
            showRaycast={!isBraillePlateActive}
            showBezierAnchors={!isBraillePlateActive}
            onControllerReady={handleControllerReady}
            onFrameBump={isBraillePlateActive ? handleCanvasFrameBump : undefined}
          />
          {isBraillePlateActive && activeBrailleDoc ? (
            <BrailleReaderBar
              cells={brailleCells}
              cursor={safeBrailleCursor}
              cellsPerFrame={cellsPerFrame}
              brailleLocale={brailleLocale}
              uiLocale={locale}
              blocks={activeBrailleDoc.blocks}
              activeBlockId={activeBlockId}
              onCursorChange={handleBrailleBarCursorChange}
              onCellsPerFrameChange={setCellsPerFrame}
              onBrailleLocaleChange={setBrailleLocale}
              onSelectBlock={handleSelectBrailleBlock}
              onSpeakCurrent={handleSpeakCurrentBraille}
            />
          ) : null}
        </div>
      );
    }

    return (
      <div className="relative w-full max-w-[560px] xl:max-w-[600px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-6">
        <F13FiducialDots variant="inner" className="z-[6]" />
        {photo ? (
          <img
            src={photo.imageBase64}
            alt={t.title}
            className="max-h-[420px] w-full object-contain"
          />
        ) : null}
        <div className="mt-4 flex items-center justify-between gap-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
          <span>{busyStatusLabel}</span>
          <ElapsedStopwatch active={busy !== 'idle'} runId={runId} className="f13-tnum" />
        </div>
      </div>
    );
  };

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
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => void handleFileChange(e)}
                className="sr-only"
              />
              <input
                ref={cameraFallbackInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => void handleFileChange(e)}
                className="sr-only"
              />
              {!showViewfinder ? (
                <>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy !== 'idle'}
                    className="min-h-[48px] min-w-0 flex-1 rounded-none border-[length:var(--ft-hairline-width)] border-r-0 border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3.5 text-[length:var(--ft-min-body-size)] leading-[1.35] hover:bg-[var(--ft-surface-inset)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] sm:flex-none"
                  >
                    {t.uploadBtn}
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenViewfinder}
                    disabled={busy !== 'idle'}
                    className="min-h-[48px] min-w-0 flex-1 rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-4 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] sm:flex-none"
                  >
                    {t.cameraBtn}
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {/* Mode Segmented Selector & Focus Note */}
          <div className="mt-3 grid grid-cols-1 gap-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-3 md:grid-cols-[auto_1fr]">
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="visually-hidden">{t.modeLegend}</legend>
              <div className="grid w-full grid-cols-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] sm:grid-cols-5">
                {modeOptions.map((opt, idx) => (
                  <label
                    key={opt.id}
                    className={`flex min-h-[48px] min-w-0 cursor-pointer items-center justify-center break-words px-2.5 text-center text-[0.8125rem] leading-[1.35] focus-within:outline focus-within:outline-[2px] focus-within:outline-offset-[-2px] focus-within:outline-[var(--ft-focus-inner)] ${
                      idx === 4 ? 'col-span-2 sm:col-span-1' : ''
                    } ${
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
                      className="sr-only"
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
              <span>{busyStatusLabel}</span>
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

        {/* Tactile Scene Canvas, Live Camera Viewfinder & Right Telemetry / Upgrade Panel */}
        <div className="f13-workbench-grid grid flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_350px]">
          <div className="f13-drafting-grid flex min-w-0 items-center justify-center p-4 sm:p-6">
            {renderStageContent()}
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

                {/* Hybrid Upgrade Paths: 1-Tap Braille + Sole F13 Espresso Visual Vector Upgrade */}
                {canShowBrailleUpgrade || canShowEspressoUpgrade ? (
                  <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
                    {canShowBrailleUpgrade && result.hasReadableText ? (
                      <p className="mb-2 text-[0.75rem] font-normal leading-[1.3] text-[var(--ft-ink-secondary)]">
                        {t.upgradeBrailleHint}
                      </p>
                    ) : null}
                    <div className="flex flex-col border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                      {canShowBrailleUpgrade ? (
                        <button
                          type="button"
                          disabled={busy !== 'idle'}
                          onClick={() => void handleUpgrade('braille')}
                          className={`min-h-[48px] w-full rounded-none px-4 text-[length:var(--ft-min-body-size)] leading-[1.35] transition-colors duration-150 disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] ${
                            result.hasReadableText || !canShowEspressoUpgrade
                              ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)] hover:opacity-85'
                              : 'bg-[var(--ft-bg)] font-normal text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                          }`}
                        >
                          {t.upgradeBrailleBtn}
                        </button>
                      ) : null}

                      {canShowEspressoUpgrade ? (
                        <button
                          type="button"
                          disabled={busy !== 'idle'}
                          onClick={() => {
                            if (result.suggestedUpgradeMode !== 'none') {
                              void handleUpgrade(result.suggestedUpgradeMode);
                            }
                          }}
                          className={`min-h-[48px] w-full rounded-none px-4 text-[length:var(--ft-min-body-size)] leading-[1.35] transition-colors duration-150 disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] ${
                            canShowBrailleUpgrade
                              ? 'border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]'
                              : ''
                          } ${
                            !canShowBrailleUpgrade || !result.hasReadableText
                              ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)] hover:opacity-85'
                              : 'bg-[var(--ft-bg)] font-normal text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                          }`}
                        >
                          {result.suggestedUpgradeMode === 'espresso_ref'
                            ? t.upgradeRefBtn
                            : t.upgradeDiagramBtn}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {/* Braille Extracted Text & Swell-Paper Export OR Hazards & Mapped Objects List */}
                {isBraillePlateActive && activeBrailleDoc ? (
                  <div className="p-4">
                    <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">
                      {t.brailleDocumentTitle}
                    </h2>
                    <p className="mt-1.5 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                      {t.brailleTouchHint}
                    </p>
                    <div className="mt-3 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] p-3 text-[0.8125rem] leading-[1.4] text-[var(--ft-fg)]">
                      {activeBlockText.trim().length > 0 ? (
                        <p className="m-0 whitespace-pre-wrap break-words">{activeBlockText}</p>
                      ) : (
                        <p className="m-0 text-[var(--ft-ink-secondary)]">{t.brailleNoText}</p>
                      )}
                    </div>
                    {onOpenExport ? (
                      <button
                        type="button"
                        onClick={onOpenExport}
                        className="mt-3 min-h-[48px] w-full rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 text-[length:var(--ft-min-body-size)] font-medium leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                      >
                        {t.brailleExportBtn}
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div className="p-4">
                    <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">
                      {hazardRegions.length > 0 ? t.hazardsTitle : t.objectsTitle}
                    </h2>
                    <ul className="m-0 mt-2 list-none divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-0">
                      {(hazardRegions.length > 0 ? hazardRegions : result.plate.livingAid.regions).map(
                        (reg) => {
                          const label = locale === 'de' && reg.labelDe ? reg.labelDe : reg.label;
                          const isHot = reg.role === 'hazard_hot' || reg.hazardLevel === 'hot';
                          const isCaution =
                            reg.role === 'hazard_spill' || reg.hazardLevel === 'caution';
                          const localizedBearing = localizeClockBearing(reg.clockBearing, locale);
                          return (
                            <li
                              key={reg.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[length:var(--ft-min-body-size)] leading-[1.35]"
                            >
                              <div className="min-w-0 break-words">
                                <span className="font-medium text-[var(--ft-fg)]">{label}</span>
                                {localizedBearing ? (
                                  <span className="ml-2 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                                    {localizedBearing}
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
                )}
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
