import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { encode as encodeQr } from 'uqr';
import {
  type AppLocale,
  type PublishArtifactResponse,
  type TactilePlate,
} from '@fingertip/shared';
import {
  ApiProblemError,
  publishArtifact,
  unlockJudge,
} from '../platform/apiClient';
import { announceToAT } from '../platform/a11yAnnouncer';
import { useA11yStore } from '../state/a11yStore';
import type { WonderTracePoint } from '../state/plateStore';
import {
  downloadSwellPaperSvg,
  type SwellPaperResult,
} from '../export/swellPaperCompiler';
import { downloadPlateStl } from '../export/stlExporter';
import { downloadWonderReel, exportWonderReel } from '../export/replayExporter';
import { parseAndCloneAllowlistedSvg } from '../engine/svgDomUtils';

export interface ShareFabricateModalProps {
  open: boolean;
  plate: TactilePlate | null;
  traceLog?: readonly WonderTracePoint[];
  onClose: () => void;
}

export interface JudgeUnlockModalProps {
  open: boolean;
  onClose: () => void;
  onUnlocked?: () => void;
}

function SharpQrCode({
  value,
  label,
  sizePx = 152,
}: {
  value: string;
  label: string;
  sizePx?: number;
}) {
  const qr = useMemo(() => encodeQr(value, { ecc: 'M', border: 2 }), [value]);

  const darkCells = useMemo(() => {
    const cells: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < qr.data.length; y += 1) {
      const row = qr.data[y];
      if (!row) {
        continue;
      }
      for (let x = 0; x < row.length; x += 1) {
        if (row[x]) {
          cells.push({ x, y });
        }
      }
    }
    return cells;
  }, [qr]);

  return (
    <svg
      role="img"
      aria-label={label}
      width={sizePx}
      height={sizePx}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
      className="block bg-[#FBFCFA]"
    >
      <rect x={0} y={0} width={qr.size} height={qr.size} fill="#FBFCFA" />
      {darkCells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width={1}
          height={1}
          fill="#20231F"
        />
      ))}
    </svg>
  );
}

function useDialogSync(
  dialogRef: React.RefObject<HTMLDialogElement | null>,
  open: boolean,
  onClose: () => void,
  initialFocusRef?: React.RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
        initialFocusRef?.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [dialogRef, open, initialFocusRef]);

  // Mandatory light-dismiss fallback for browsers without HTMLDialogElement.prototype.closedBy (Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') {
      return;
    }
    if ('closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const isOutside = (event: PointerEvent): boolean => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dialogRef]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, [dialogRef, onClose]);
}

function getModalCopy(locale: AppLocale) {
  if (locale === 'de') {
    return {
      title: 'Exportieren und teilen',
      close: 'Schließen',
      paperFormat: 'Papierformat',
      specA4: 'DIN 32976 · BANA · 210×297 mm A4 · Marburg Medium 2,5/6,0 mm · r=0,60 mm Vorschwellmaß',
      specLetter:
        'DIN 32976 · BANA · 215,9×279,4 mm Letter · Marburg Medium 2,5/6,0 mm · r=0,60 mm Vorschwellmaß',
      printSwell: 'Schwellpapier drucken',
      downloadBraille: 'Braille-SVG laden',
      exportStl: '3D-Plakette (.stl)',
      exportReel: '9:16 Wonder Reel',
      recordingReel: 'Aufnahme',
      exportingStl: 'Erstelle STL',
      printPreviewTitle: 'DIN 32976 Druckvorschau',
      openPrintDialog: 'Druckdialog öffnen',
      postcardSection: 'Tastkarte veröffentlichen',
      dedicationLabel: 'Widmung (optional)',
      dedicationPlaceholder: 'Schließ 15 Sekunden die Augen und folge der Kante.',
      senderLabel: 'Absender (optional)',
      senderPlaceholder: 'Lina',
      publishCta: 'Tastkarte erstellen',
      publishing: 'Veröffentliche',
      publishReadyPrefix: 'Tastkarte veröffentlicht',
      copyLink: 'Link kopieren',
      copied: 'Kopiert',
      copiedAnnouncement: 'Tastkarten-Link kopiert.',
      copyFailed: 'Kopieren fehlgeschlagen',
      copyFailedAnnouncement: 'Tastkarten-Link konnte nicht kopiert werden.',
      openPostcard: 'Tastkarte öffnen',
      noPlate: 'Keine aktive Tastgrafik geladen. Öffne zuerst eine Grafik.',
      publishError: 'Veröffentlichung fehlgeschlagen. Verbindung prüfen und erneut versuchen.',
      stlError: 'STL-Export nicht abgeschlossen. Erneut versuchen.',
      reelError: 'Video-Export nicht abgeschlossen. Erneut versuchen.',
      reelReadyVideo: '9:16 Wonder Reel geladen.',
      reelReadyImage: 'PNG-Tastkarte geladen.',
    };
  }
  return {
    title: 'Export and share',
    close: 'Close',
    paperFormat: 'Paper format',
    specA4: 'DIN 32976 · BANA · 210×297 mm A4 · Marburg Medium 2.5/6.0 mm · r=0.60 mm pre-swell',
    specLetter:
      'DIN 32976 · BANA · 215.9×279.4 mm Letter · Marburg Medium 2.5/6.0 mm · r=0.60 mm pre-swell',
    printSwell: 'Print swell paper',
    downloadBraille: 'Download Braille SVG',
    exportStl: 'Export 3D plaque (.stl)',
    exportReel: 'Export 9:16 Wonder Reel',
    recordingReel: 'Recording',
    exportingStl: 'Compiling STL',
    printPreviewTitle: 'DIN 32976 print preview',
    openPrintDialog: 'Open print dialog',
    postcardSection: 'Publish tactile postcard',
    dedicationLabel: 'Dedication (optional)',
    dedicationPlaceholder: 'Close your eyes for 15 seconds and follow the edge.',
    senderLabel: 'From (optional)',
    senderPlaceholder: 'Lina',
    publishCta: 'Publish postcard',
    publishing: 'Publishing',
    publishReadyPrefix: 'Tactile postcard published',
    copyLink: 'Copy link',
    copied: 'Copied',
    copiedAnnouncement: 'Postcard link copied.',
    copyFailed: 'Copy failed',
    copyFailedAnnouncement: 'Copy link failed.',
    openPostcard: 'Open postcard',
    noPlate: 'No active tactile plate loaded. Open a diagram first.',
    publishError: 'Publishing did not complete. Check your connection and retry.',
    stlError: 'STL export did not complete. Retry once.',
    reelError: 'Wonder Reel export did not complete. Retry once.',
    reelReadyVideo: '9:16 Wonder Reel downloaded.',
    reelReadyImage: 'PNG specimen fallback card downloaded.',
  };
}

export function ShareFabricateModal({
  open,
  plate,
  traceLog,
  onClose,
}: ShareFabricateModalProps) {
  const locale = useA11yStore((state) => state.locale);
  const copy = useMemo(() => getModalCopy(locale), [locale]);
  const titleId = useId();
  const dedicationId = useId();
  const senderId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [paperFormat, setPaperFormat] = useState<'A4' | 'Letter'>('A4');
  const [swellPreview, setSwellPreview] = useState<SwellPaperResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'stl' | 'reel' | 'publish' | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [dedicationText, setDedicationText] = useState<string>('');
  const [senderName, setSenderName] = useState<string>('');
  const [published, setPublished] = useState<PublishArtifactResponse | null>(null);
  const [copyStatus, setCopyStatus] = useState<string>('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useDialogSync(dialogRef, open, onClose);

  // Reset transient feedback when switching plate
  useEffect(() => {
    setSwellPreview(null);
    setStatusMessage('');
    setErrorMessage(null);
    setPublished(null);
  }, [plate?.id]);

  // Live stopwatch while STL or Wonder Reel runs
  useEffect(() => {
    if (busyAction !== 'stl' && busyAction !== 'reel') {
      setElapsedSec(0);
      return;
    }
    const start = performance.now();
    const timer = window.setInterval(() => {
      setElapsedSec((performance.now() - start) / 1000);
    }, 100);
    return () => {
      window.clearInterval(timer);
    };
  }, [busyAction]);

  // Safely mount sanitized Swell-Paper SVG preview via DOMParser allowlist cloning
  useEffect(() => {
    const container = previewContainerRef.current;
    if (!container) {
      return;
    }
    container.replaceChildren();
    if (!swellPreview) {
      return;
    }
    const safeNode = parseAndCloneAllowlistedSvg(swellPreview.svg, { targetDocument: document });
    if (safeNode) {
      safeNode.setAttribute('class', 'block h-auto w-full bg-white');
      container.appendChild(safeNode);
    }
  }, [swellPreview]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handlePrintSwellPaper = useCallback(() => {
    if (!plate) {
      return;
    }
    setErrorMessage(null);
    const compiled = downloadSwellPaperSvg(plate, {
      locale,
      paperFormat,
      includeBrailleLegend: true,
    });
    const summary = `${compiled.filename} · ${compiled.brailleDotCount} Braille dots · ${compiled.layerCount} layers`;
    setSwellPreview(compiled);
    setStatusMessage(summary);
    announceToAT(summary, 'normal', dialogRef.current, { allowDuringGradiumSpeech: true });
    requestAnimationFrame(() => {
      try {
        window.print();
      } catch {
        // Print dialog unavailable in headless/embedded context; preview remains visible
      }
    });
  }, [plate, locale, paperFormat]);

  const handleDownloadBrailleSvg = useCallback(() => {
    if (!plate) {
      return;
    }
    setErrorMessage(null);
    const result = downloadSwellPaperSvg(plate, {
      locale,
      paperFormat,
      includeBrailleLegend: true,
    });
    const summary = `${result.filename} · ${result.brailleDotCount} Braille dots · ${result.specLine}`;
    setSwellPreview(result);
    setStatusMessage(summary);
    announceToAT(summary, 'normal', dialogRef.current, { allowDuringGradiumSpeech: true });
  }, [plate, locale, paperFormat]);

  const handleExportStl = useCallback(async () => {
    if (!plate || busyAction !== null) {
      return;
    }
    setErrorMessage(null);
    setBusyAction('stl');
    try {
      const result = await downloadPlateStl(plate, {
        plaqueWidthMm: 120,
        baseHeightMm: 2.0,
        reliefHeightMm: 1.4,
      });
      const sizeKb = (result.byteLength / 1024).toFixed(1);
      const summary = `${result.filename} · ${result.triangleCount} triangles · ${sizeKb} KB`;
      setStatusMessage(summary);
      announceToAT(summary, 'normal', dialogRef.current, { allowDuringGradiumSpeech: true });
    } catch {
      setErrorMessage(copy.stlError);
      announceToAT(copy.stlError, 'high', dialogRef.current, { allowDuringGradiumSpeech: true });
    } finally {
      setBusyAction(null);
    }
  }, [plate, busyAction, copy.stlError]);

  const handleExportWonderReel = useCallback(async () => {
    if (!plate || busyAction !== null) {
      return;
    }
    setErrorMessage(null);
    setBusyAction('reel');
    try {
      const shareUrl = published
        ? `${window.location.origin}/feel/${published.slug}`
        : `${window.location.origin}/feel/${plate.slug}`;
      const result = await exportWonderReel(plate, traceLog ?? [], {
        locale,
        shareUrl,
      });
      downloadWonderReel(result);
      const summary =
        result.kind === 'video'
          ? `${copy.reelReadyVideo} ${result.filename}`
          : `${copy.reelReadyImage} ${result.filename}`;
      setStatusMessage(summary);
      announceToAT(summary, 'normal', dialogRef.current, { allowDuringGradiumSpeech: true });
    } catch {
      setErrorMessage(copy.reelError);
      announceToAT(copy.reelError, 'high', dialogRef.current, { allowDuringGradiumSpeech: true });
    } finally {
      setBusyAction(null);
    }
  }, [plate, busyAction, published, traceLog, locale, copy.reelReadyVideo, copy.reelReadyImage, copy.reelError]);

  const handlePublishPostcard = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!plate || busyAction !== null) {
        return;
      }
      setErrorMessage(null);
      setBusyAction('publish');
      try {
        const trimmedDedication = dedicationText.trim();
        const trimmedSender = senderName.trim();
        const res = await publishArtifact({
          plateId: plate.id,
          title: locale === 'de' && plate.titleDe ? plate.titleDe : plate.title,
          dedicationText: trimmedDedication.length > 0 ? trimmedDedication : undefined,
          senderName: trimmedSender.length > 0 ? trimmedSender : undefined,
          language: locale,
          isPublic: true,
        });
        setPublished(res);
        setStatusMessage(`/feel/${res.slug}`);
        announceToAT(`${copy.publishReadyPrefix}: /feel/${res.slug}.`, 'normal', dialogRef.current, {
          allowDuringGradiumSpeech: true,
        });
      } catch (err: unknown) {
        const detail = err instanceof ApiProblemError ? err.problem.detail : copy.publishError;
        setErrorMessage(detail);
        announceToAT(detail, 'high', dialogRef.current, { allowDuringGradiumSpeech: true });
      } finally {
        setBusyAction(null);
      }
    },
    [plate, busyAction, dedicationText, senderName, locale, copy.publishError, copy.publishReadyPrefix]
  );

  const publishedAbsoluteUrl = useMemo(() => {
    if (!published) {
      return '';
    }
    if (published.shareUrl.startsWith('https://') || published.shareUrl.startsWith('http://')) {
      return published.shareUrl;
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://fingertip.app';
    return `${origin}/feel/${published.slug}`;
  }, [published]);

  const handleCopyPublishedUrl = useCallback(async () => {
    if (!publishedAbsoluteUrl) {
      return;
    }
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(publishedAbsoluteUrl);
      ok = true;
    } catch {
      ok = false;
    }

    setCopyState(ok ? 'copied' : 'failed');
    setCopyStatus(ok ? copy.copied : copy.copyFailed);
    announceToAT(
      ok ? copy.copiedAnnouncement : copy.copyFailedAnnouncement,
      ok ? 'normal' : 'high',
      dialogRef.current,
      { allowDuringGradiumSpeech: true }
    );
    copyTimerRef.current = window.setTimeout(() => {
      setCopyState('idle');
      setCopyStatus('');
    }, 2_200);
  }, [
    publishedAbsoluteUrl,
    copy.copied,
    copy.copyFailed,
    copy.copiedAnnouncement,
    copy.copyFailedAnnouncement,
  ]);

  const plateTitle = plate
    ? locale === 'de' && plate.titleDe
      ? plate.titleDe
      : plate.title
    : '';

  const dialogExtraAttrs = { closedby: 'any' } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      lang={locale}
      {...dialogExtraAttrs}
      aria-labelledby={titleId}
      className="m-auto w-[min(640px,calc(100vw-1.5rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-0 text-[var(--ft-fg)] shadow-none backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[var(--ft-scrim)]"
    >
      <div className="flex min-w-0 flex-col">
        {/* Header Bar */}
        <div className="flex items-stretch justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
          <div className="flex min-w-0 flex-1 flex-col justify-center px-4 py-3">
            <h1
              id={titleId}
              className="break-words text-[1rem] font-normal leading-[1.2] tracking-[0.32px] text-[var(--ft-fg)]"
            >
              {copy.title}
            </h1>
            {plateTitle.length > 0 && (
              <p className="mt-1 break-words text-[0.8125rem] leading-[1.3] tracking-[0.24px] text-[var(--ft-ink-secondary)]">
                {plateTitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label={copy.close}
            className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] text-[1.125rem] font-normal text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
          >
            ×
          </button>
        </div>

        {!plate ? (
          <div className="p-4 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
            {copy.noPlate}
          </div>
        ) : (
          <div className="divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)]">
            {/* Physical Fabrication & Wonder Reel Section */}
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[length:var(--ft-min-body-size)] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                  {copy.paperFormat}
                </span>
                <div
                  role="radiogroup"
                  aria-label={copy.paperFormat}
                  className="inline-flex max-w-full flex-wrap border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]"
                >
                  {(['A4', 'Letter'] as const).map((fmt, idx) => {
                    const active = paperFormat === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setPaperFormat(fmt)}
                        className={`min-h-[48px] min-w-[48px] px-3.5 py-2 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] transition-colors duration-150 ${
                          idx > 0 ? 'border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]' : ''
                        } ${
                          active
                            ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                            : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="f13-tnum break-words text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                {paperFormat === 'A4' ? copy.specA4 : copy.specLetter}
              </p>

              {/* Primary CTA + Secondary Fabrication Actions */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={handlePrintSwellPaper}
                  className="min-h-[48px] min-w-0 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-fg)] bg-[var(--ft-accent)] px-4 py-2.5 text-left text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
                >
                  {copy.printSwell}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadBrailleSvg}
                  className="min-h-[48px] min-w-0 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2.5 text-left text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                >
                  {copy.downloadBraille}
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleExportStl()}
                  className="flex min-h-[48px] min-w-0 flex-wrap items-center justify-between gap-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2.5 text-left text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                >
                  <span className="break-words">{busyAction === 'stl' ? copy.exportingStl : copy.exportStl}</span>
                  {busyAction === 'stl' && (
                    <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                      {elapsedSec.toFixed(1)} s
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleExportWonderReel()}
                  className="flex min-h-[48px] min-w-0 flex-wrap items-center justify-between gap-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2.5 text-left text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                >
                  <span className="break-words">{busyAction === 'reel' ? copy.recordingReel : copy.exportReel}</span>
                  {busyAction === 'reel' && (
                    <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                      {elapsedSec.toFixed(1)} s
                    </span>
                  )}
                </button>
              </div>

              {statusMessage.length > 0 && (
                <p
                  role="status"
                  className="f13-tnum break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] tracking-[0.24px] text-[var(--ft-success-text)]"
                >
                  {statusMessage}
                </p>
              )}

              {errorMessage && (
                <p
                  role="alert"
                  className="break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] bg-[var(--ft-bg)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] tracking-[0.24px] text-[var(--ft-alert-text)]"
                >
                  {errorMessage}
                </p>
              )}

              {/* DIN 32976 Swell-Paper Print Preview Tray */}
              {swellPreview && (
                <div className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-stage)] p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[length:var(--ft-min-body-size)] font-medium leading-[1.3] text-[var(--ft-fg)]">
                      {copy.printPreviewTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          window.print();
                        } catch {
                          // No-op when print unavailable
                        }
                      }}
                      className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3.5 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                    >
                      {copy.openPrintDialog}
                    </button>
                  </div>
                  <div
                    ref={previewContainerRef}
                    className="max-h-[220px] overflow-hidden border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[#FFFFFF] p-2 text-[#000000]"
                  />
                  <p className="f13-tnum mt-2 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-ink-on-stage)]">
                    {swellPreview.specLine}
                  </p>
                </div>
              )}
            </div>

            {/* Publish Tactile Postcard (/feel/:id) Form */}
            <div className="p-4">
              <h2 className="text-[length:var(--ft-min-body-size)] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]">
                {copy.postcardSection}
              </h2>

              <form onSubmit={(e) => void handlePublishPostcard(e)} className="mt-3 space-y-3">
                <div>
                  <label
                    htmlFor={dedicationId}
                    className="block text-[0.8125rem] leading-[1.35] tracking-[0.2px] text-[var(--ft-ink-secondary)]"
                  >
                    {copy.dedicationLabel}
                  </label>
                  <textarea
                    id={dedicationId}
                    rows={2}
                    maxLength={280}
                    value={dedicationText}
                    onChange={(e) => setDedicationText(e.target.value)}
                    placeholder={copy.dedicationPlaceholder}
                    className="mt-1 min-h-[48px] w-full min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2.5 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)] focus:border-[var(--ft-fg)]"
                  />
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={senderId}
                      className="block text-[0.8125rem] leading-[1.35] tracking-[0.2px] text-[var(--ft-ink-secondary)]"
                    >
                      {copy.senderLabel}
                    </label>
                    <input
                      id={senderId}
                      type="text"
                      maxLength={64}
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder={copy.senderPlaceholder}
                      className="mt-1 min-h-[48px] w-full min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2.5 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)] focus:border-[var(--ft-fg)]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="min-h-[48px] shrink-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-fg)] bg-[var(--ft-fg)] px-4 py-2.5 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-bg)] transition-opacity duration-150 hover:opacity-85 disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                  >
                    {busyAction === 'publish' ? copy.publishing : copy.publishCta}
                  </button>
                </div>
              </form>

              {published && (
                <div className="mt-4 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] p-4">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <div className="shrink-0 self-start border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-2">
                      <SharpQrCode
                        value={publishedAbsoluteUrl}
                        label={`QR code for ${publishedAbsoluteUrl}`}
                        sizePx={128}
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="break-all border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2.5 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)]">
                        {publishedAbsoluteUrl}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-copied={copyState === 'copied' ? '' : undefined}
                          data-failed={copyState === 'failed' ? '' : undefined}
                          onClick={() => void handleCopyPublishedUrl()}
                          className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3.5 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-stage)]"
                        >
                          {copy.copyLink}
                        </button>
                        <a
                          href={`/feel/${published.slug}`}
                          className="inline-flex min-h-[48px] items-center border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3.5 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-stage)]"
                        >
                          {copy.openPostcard}
                        </a>
                        <span
                          aria-hidden="true"
                          className={`text-[length:var(--ft-min-body-size)] leading-[1.35] transition-opacity duration-150 ${
                            copyStatus.length > 0 ? 'opacity-100' : 'opacity-0'
                          } ${copyState === 'failed' ? 'text-[var(--ft-alert-text)]' : 'text-[var(--ft-success-text)]'}`}
                        >
                          {copyStatus}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}

export function JudgeUnlockModal({
  open,
  onClose,
  onUnlocked,
}: JudgeUnlockModalProps) {
  const locale = useA11yStore((state) => state.locale);
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [passcode, setPasscode] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useDialogSync(dialogRef, open, onClose, inputRef);

  const copy = useMemo(() => {
    if (locale === 'de') {
      return {
        title: 'Jury-Zugang',
        close: 'Schließen',
        body: 'Gib den Veranstaltungscode ein, um Live-Vektorgenerierung und Sprachdienste freizuschalten.',
        label: 'Zugangscode',
        placeholder: 'Code eingeben',
        submit: 'Freischalten',
        checking: 'Prüfe',
        unlockedAnnouncement: 'Jury-Zugang freigeschaltet.',
        err401: 'Zugangscode nicht erkannt. Prüfe die Karte und versuche es erneut.',
        errOther: 'Prüfung nicht abgeschlossen. Verbindung prüfen und erneut versuchen.',
      };
    }
    return {
      title: 'Judge access',
      close: 'Close',
      body: 'Enter the event passcode to unlock live vector generation and voice endpoints.',
      label: 'Passcode',
      placeholder: 'Enter passcode',
      submit: 'Unlock',
      checking: 'Checking',
      unlockedAnnouncement: 'Judge access unlocked.',
      err401: 'Passcode not recognized. Check the card and try again.',
      errOther: 'Verification did not complete. Check your connection and retry.',
    };
  }, [locale]);

  const handleSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = passcode.trim();
      if (trimmed.length === 0 || submitting) {
        return;
      }
      setSubmitting(true);
      setErrorText(null);
      try {
        const res = await unlockJudge({ passcode: trimmed });
        useA11yStore.getState().setJudgeStatus(res.required, res.unlocked);
        if (res.unlocked) {
          setPasscode('');
          announceToAT(copy.unlockedAnnouncement, 'normal', undefined, {
            allowDuringGradiumSpeech: true,
          });
          onUnlocked?.();
          dialogRef.current?.close();
        } else {
          setErrorText(copy.err401);
          announceToAT(copy.err401, 'high', dialogRef.current, { allowDuringGradiumSpeech: true });
        }
      } catch (err: unknown) {
        const errMessage =
          err instanceof ApiProblemError && err.problem.status === 401
            ? copy.err401
            : copy.errOther;
        setErrorText(errMessage);
        announceToAT(errMessage, 'high', dialogRef.current, { allowDuringGradiumSpeech: true });
      } finally {
        setSubmitting(false);
      }
    },
    [passcode, submitting, onUnlocked, copy.unlockedAnnouncement, copy.err401, copy.errOther]
  );

  const dialogExtraAttrs = { closedby: 'any' } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      lang={locale}
      {...dialogExtraAttrs}
      aria-labelledby={titleId}
      className="m-auto w-[min(420px,calc(100vw-1.5rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-0 text-[var(--ft-fg)] shadow-none backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[var(--ft-scrim)]"
    >
      <div className="flex items-stretch justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
        <h1
          id={titleId}
          className="flex min-w-0 flex-1 items-center break-words px-4 py-3 text-[1rem] font-normal leading-[1.2] tracking-[0.32px] text-[var(--ft-fg)]"
        >
          {copy.title}
        </h1>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label={copy.close}
          className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] text-[1.125rem] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
        >
          ×
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-4">
        <p className="break-words text-[length:var(--ft-min-body-size)] leading-[1.35] tracking-[0.24px] text-[var(--ft-ink-secondary)]">
          {copy.body}
        </p>

        <div>
          <label
            htmlFor={inputId}
            className="block text-[0.8125rem] leading-[1.35] tracking-[0.2px] text-[var(--ft-ink-secondary)]"
          >
            {copy.label}
          </label>
          <div className="mt-1 flex flex-col items-stretch gap-2 sm:flex-row sm:gap-0">
            <input
              ref={inputRef}
              id={inputId}
              type="password"
              autoComplete="one-time-code"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={copy.placeholder}
              aria-invalid={errorText ? 'true' : 'false'}
              aria-describedby={errorText ? errorId : undefined}
              className="min-h-[48px] min-w-0 flex-1 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)] focus:border-[var(--ft-fg)] sm:border-r-0"
            />
            <button
              type="submit"
              disabled={submitting || passcode.trim().length === 0}
              className="min-h-[48px] min-w-[96px] shrink-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-fg)] bg-[var(--ft-accent)] px-4 py-2.5 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
            >
              {submitting ? copy.checking : copy.submit}
            </button>
          </div>
        </div>

        {errorText && (
          <p
            id={errorId}
            role="alert"
            className="break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] bg-[var(--ft-bg)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-alert-text)]"
          >
            {errorText}
          </p>
        )}
      </form>
    </dialog>
  );
}
