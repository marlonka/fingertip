import {
  useCallback,
  useMemo,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  maskToDotNumbers,
  type AppLocale,
  type BrailleCell,
  type BrailleLocale,
  type BrailleTextBlock,
} from '@fingertip/shared';
import { localizeClockBearing } from '../engine/orientationAids';

export const ALL_BRAILLE_BLOCK_ID = '__all__';

export interface BrailleReaderBarProps {
  cells: readonly BrailleCell[];
  cursor: number;
  cellsPerFrame: 1 | 2;
  brailleLocale: BrailleLocale;
  uiLocale: AppLocale;
  blocks?: readonly BrailleTextBlock[];
  activeBlockId: string;
  onCursorChange: (nextCursor: number) => void;
  onCellsPerFrameChange: (next: 1 | 2) => void;
  onBrailleLocaleChange: (next: BrailleLocale) => void;
  onSelectBlock?: (blockId: string) => void;
  onSpeakCurrent: (spokenText: string) => void;
}

const READER_COPY = {
  en: {
    barLabel: 'Braille cell reader controls',
    readoutLabel: 'Current Braille window',
    prevWord: '« Word',
    prevWordAria: 'Previous word',
    prevCell: 'Prev',
    prevCellAria: 'Previous Braille cell',
    nextCell: 'Next',
    nextCellAria: 'Next Braille cell',
    nextWord: 'Word »',
    nextWordAria: 'Next word',
    layoutGroupAria: 'Cells per frame',
    oneCell: '1 Cell',
    twoCells: '2 Cells',
    tableGroupAria: 'Braille code table',
    tableDeAria: 'German DIN 32976 Braille table',
    tableEnAria: 'English Braille table',
    speak: 'Speak',
    speakAria: 'Speak current Braille cell and word',
    blocksHeading: 'Detected text blocks',
    fullTextLabel: 'Full text',
    emptyNotice: 'No legible text detected in this frame. Hold steady and capture closer.',
    spaceShort: 'Space',
    capitalShort: 'Capital',
    numberShort: 'Number',
    noDotsVisual: '—',
    blankSpoken: 'no raised dots',
    dotSingular: 'dot',
    dotsPlural: 'dots',
    wordPrefix: 'Word',
    cellOf: 'of',
  },
  de: {
    barLabel: 'Blindenschrift-Lesesteuerung',
    readoutLabel: 'Aktuelles Blindenschrift-Fenster',
    prevWord: '« Wort',
    prevWordAria: 'Vorheriges Wort',
    prevCell: 'Zurück',
    prevCellAria: 'Vorheriges Braille-Feld',
    nextCell: 'Weiter',
    nextCellAria: 'Nächstes Braille-Feld',
    nextWord: 'Wort »',
    nextWordAria: 'Nächstes Wort',
    layoutGroupAria: 'Felder pro Ansicht',
    oneCell: '1 Feld',
    twoCells: '2 Felder',
    tableGroupAria: 'Blindenschrift-Tabelle',
    tableDeAria: 'Deutsche DIN-32976-Blindenschrift',
    tableEnAria: 'Englische Blindenschrift',
    speak: 'Vorlesen',
    speakAria: 'Aktuelles Braille-Zeichen und Wort vorlesen',
    blocksHeading: 'Erkannte Textbereiche',
    fullTextLabel: 'Gesamttext',
    emptyNotice: 'Kein lesbarer Text in dieser Aufnahme erkannt. Ruhig halten und näher erfassen.',
    spaceShort: 'Leer',
    capitalShort: 'Groß',
    numberShort: 'Zahl',
    noDotsVisual: '—',
    blankSpoken: 'keine erhabenen Punkte',
    dotSingular: 'Punkt',
    dotsPlural: 'Punkte',
    wordPrefix: 'Wort',
    cellOf: 'von',
  },
} as const;

function isSpaceCell(cell: BrailleCell | undefined): boolean {
  if (!cell) {
    return true;
  }
  return cell.kind === 'space' || ((cell.mask & 0x3f) === 0 && (!cell.sourceChar || cell.sourceChar === ' '));
}

export function computeWordStarts(cells: readonly BrailleCell[]): number[] {
  const starts: number[] = [];
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    if (!cell || isSpaceCell(cell)) {
      continue;
    }
    const prev = i > 0 ? cells[i - 1] : undefined;
    if (i === 0 || !prev || isSpaceCell(prev) || prev.lineIndex !== cell.lineIndex) {
      starts.push(i);
    }
  }
  return starts;
}

export function findPrevWordIndex(cells: readonly BrailleCell[], cursor: number): number {
  if (cells.length === 0 || cursor <= 0) {
    return 0;
  }
  const starts = computeWordStarts(cells);
  for (let i = starts.length - 1; i >= 0; i -= 1) {
    const startIdx = starts[i];
    if (startIdx !== undefined && startIdx < cursor) {
      return startIdx;
    }
  }
  return 0;
}

export function findNextWordIndex(cells: readonly BrailleCell[], cursor: number): number | null {
  if (cells.length === 0) {
    return null;
  }
  const starts = computeWordStarts(cells);
  for (const startIdx of starts) {
    if (startIdx > cursor) {
      return startIdx;
    }
  }
  return null;
}

export function extractCurrentWord(cells: readonly BrailleCell[], cursor: number): string {
  if (cells.length === 0) {
    return '';
  }
  const clamped = Math.min(Math.max(0, cursor), cells.length - 1);
  const anchor = cells[clamped];
  if (!anchor || isSpaceCell(anchor)) {
    return '';
  }
  const targetLine = anchor.lineIndex;
  let start = clamped;
  while (start > 0) {
    const prev = cells[start - 1];
    if (!prev || isSpaceCell(prev) || prev.lineIndex !== targetLine) {
      break;
    }
    start -= 1;
  }
  let end = clamped;
  while (end + 1 < cells.length) {
    const next = cells[end + 1];
    if (!next || isSpaceCell(next) || next.lineIndex !== targetLine) {
      break;
    }
    end += 1;
  }
  let word = '';
  for (let i = start; i <= end; i += 1) {
    const c = cells[i];
    if (c?.sourceChar && c.kind !== 'capital_sign' && c.kind !== 'number_sign') {
      word += c.sourceChar;
    }
  }
  return word.trim();
}

export interface FormattedBrailleCell {
  readonly visualChar: string;
  readonly unicode: string;
  readonly dotsCompact: string;
  readonly spoken: string;
}

export function formatBrailleCellSummary(
  cell: BrailleCell,
  uiLocale: AppLocale
): FormattedBrailleCell {
  const copy = READER_COPY[uiLocale];
  const dotNums = maskToDotNumbers(cell.mask);
  const dotsCompact = dotNums.length > 0 ? dotNums.join('-') : copy.noDotsVisual;
  const dotsSpoken =
    dotNums.length === 0
      ? copy.blankSpoken
      : dotNums.length === 1
        ? `${copy.dotSingular} ${String(dotNums[0])}`
        : `${copy.dotsPlural} ${dotNums.join(', ')}`;

  let visualChar: string;
  if (cell.kind === 'capital_sign') {
    visualChar = copy.capitalShort;
  } else if (cell.kind === 'number_sign') {
    visualChar = copy.numberShort;
  } else if (isSpaceCell(cell)) {
    visualChar = copy.spaceShort;
  } else {
    visualChar = cell.sourceChar && cell.sourceChar.length > 0 ? cell.sourceChar : cell.unicode;
  }

  return {
    visualChar,
    unicode: cell.unicode,
    dotsCompact,
    spoken: `${visualChar}, ${dotsSpoken}`,
  };
}

function padCounter(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

export function BrailleReaderBar({
  cells,
  cursor,
  cellsPerFrame,
  brailleLocale,
  uiLocale,
  blocks = [],
  activeBlockId,
  onCursorChange,
  onCellsPerFrameChange,
  onBrailleLocaleChange,
  onSelectBlock,
  onSpeakCurrent,
}: BrailleReaderBarProps): JSX.Element {
  const t = READER_COPY[uiLocale];
  const totalCells = cells.length;
  const safeCursor = totalCells > 0 ? Math.min(Math.max(0, cursor), totalCells - 1) : 0;

  const visibleCells = useMemo(
    () => (totalCells > 0 ? cells.slice(safeCursor, safeCursor + cellsPerFrame) : []),
    [cells, safeCursor, cellsPerFrame, totalCells]
  );

  const formattedCells = useMemo(
    () => visibleCells.map((cell) => formatBrailleCellSummary(cell, uiLocale)),
    [visibleCells, uiLocale]
  );

  const nextWordTarget = useMemo(
    () => findNextWordIndex(cells, safeCursor),
    [cells, safeCursor]
  );

  const canStepPrev = safeCursor > 0;
  const canStepNext = totalCells > 0 && safeCursor + cellsPerFrame < totalCells;
  const canPrevWord = safeCursor > 0;
  const canNextWord = nextWordTarget !== null;

  const counterWidth = Math.max(2, String(totalCells).length);
  const startHuman = totalCells > 0 ? safeCursor + 1 : 0;
  const endHuman = totalCells > 0 ? Math.min(totalCells, safeCursor + visibleCells.length) : 0;
  const positionText =
    totalCells === 0
      ? '00 / 00'
      : endHuman > startHuman
        ? `${padCounter(startHuman, counterWidth)}–${padCounter(endHuman, counterWidth)} / ${padCounter(totalCells, counterWidth)}`
        : `${padCounter(startHuman, counterWidth)} / ${padCounter(totalCells, counterWidth)}`;

  const handleStepPrev = useCallback(() => {
    if (!canStepPrev) return;
    onCursorChange(Math.max(0, safeCursor - cellsPerFrame));
  }, [canStepPrev, onCursorChange, safeCursor, cellsPerFrame]);

  const handleStepNext = useCallback(() => {
    if (!canStepNext) return;
    onCursorChange(Math.min(totalCells - 1, safeCursor + cellsPerFrame));
  }, [canStepNext, onCursorChange, safeCursor, cellsPerFrame, totalCells]);

  const handlePrevWord = useCallback(() => {
    if (!canPrevWord) return;
    onCursorChange(findPrevWordIndex(cells, safeCursor));
  }, [canPrevWord, onCursorChange, cells, safeCursor]);

  const handleNextWord = useCallback(() => {
    if (nextWordTarget === null) return;
    onCursorChange(nextWordTarget);
  }, [nextWordTarget, onCursorChange]);

  const handleSpeak = useCallback(() => {
    if (formattedCells.length === 0) {
      onSpeakCurrent(t.emptyNotice);
      return;
    }
    const cellSpoken = formattedCells.map((fc) => fc.spoken).join('. ');
    const currentWord =
      extractCurrentWord(cells, safeCursor) ||
      (cellsPerFrame === 2 && safeCursor + 1 < totalCells
        ? extractCurrentWord(cells, safeCursor + 1)
        : '');
    const text =
      currentWord.length > 1
        ? `${cellSpoken}. ${t.wordPrefix}: ${currentWord}.`
        : `${cellSpoken}.`;
    onSpeakCurrent(text);
  }, [formattedCells, cells, safeCursor, cellsPerFrame, totalCells, onSpeakCurrent, t]);

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.altKey || e.ctrlKey || e.metaKey) {
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepPrev();
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        handleNextWord();
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        handlePrevWord();
      } else if (e.key === 'Home') {
        e.preventDefault();
        if (totalCells > 0) {
          onCursorChange(0);
        }
      } else if (e.key === 'End') {
        e.preventDefault();
        if (totalCells > 0) {
          const lastWindowStart = Math.max(
            0,
            totalCells - (cellsPerFrame === 2 && totalCells > 1 ? 2 : 1)
          );
          onCursorChange(lastWindowStart);
        }
      }
    },
    [
      handleStepNext,
      handleStepPrev,
      handleNextWord,
      handlePrevWord,
      totalCells,
      cellsPerFrame,
      onCursorChange,
    ]
  );

  const unicodePair = formattedCells.map((fc) => fc.unicode).join('');
  const liveAriaText =
    formattedCells.length === 0
      ? t.emptyNotice
      : `${unicodePair} ${formattedCells.map((fc) => fc.spoken).join('; ')} (${startHuman} ${t.cellOf} ${totalCells})`;

  const showBlocks = blocks.length > 1 && Boolean(onSelectBlock);

  return (
    <section
      aria-label={t.barLabel}
      className="mt-2 w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]"
    >
      <div role="toolbar" aria-label={t.barLabel} onKeyDown={handleKeyDown}>
        {/* Band 1: Localized F13 Dark Telemetry Readout (Unicode Braille + Dot Indices + Position) */}
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex min-h-[48px] flex-wrap items-center justify-between gap-2 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] px-3 py-2 text-[var(--ft-espresso-ink)]"
        >
          <span className="visually-hidden">{liveAriaText}</span>
          {formattedCells.length === 0 ? (
            <p
              aria-hidden="true"
              className="m-0 text-[0.8125rem] leading-[1.35] text-[var(--ft-espresso-meta)]"
            >
              {t.emptyNotice}
            </p>
          ) : (
            <div aria-hidden="true" className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {formattedCells.map((fc, idx) => (
                <span
                  key={`${safeCursor + idx}-${fc.unicode}`}
                  className={`inline-flex items-baseline gap-2 text-[0.875rem] leading-[1.3] ${
                    idx > 0
                      ? 'border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pl-3'
                      : ''
                  }`}
                >
                  <span className="font-medium text-[var(--ft-espresso-ink)]">{fc.visualChar}</span>
                  <span className="text-[var(--ft-espresso-meta)]">·</span>
                  <span className="text-[1.25rem] leading-none text-[var(--ft-accent)]">
                    {fc.unicode}
                  </span>
                  <span className="text-[var(--ft-espresso-meta)]">·</span>
                  <span className="f13-tnum text-[0.8125rem] text-[var(--ft-espresso-meta)]">
                    {fc.dotsCompact}
                  </span>
                </span>
              ))}
            </div>
          )}

          <span
            aria-hidden="true"
            className="f13-tnum shrink-0 text-[0.8125rem] font-normal leading-[1.3] text-[var(--ft-espresso-ink)]"
          >
            {positionText}
          </span>
        </div>

        {/* Band 2: Character & Word Stepping Controls (Flush 0.5px F13 Hairlines) */}
        <div className="grid grid-cols-4 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
          <button
            type="button"
            onClick={handlePrevWord}
            disabled={!canPrevWord}
            aria-label={t.prevWordAria}
            className="min-h-[48px] min-w-0 rounded-none bg-[var(--ft-bg)] px-2 text-[0.8125rem] font-normal leading-[1.25] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
          >
            {t.prevWord}
          </button>
          <button
            type="button"
            onClick={handleStepPrev}
            disabled={!canStepPrev}
            aria-label={t.prevCellAria}
            className="min-h-[48px] min-w-0 rounded-none border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2 text-[0.8125rem] font-normal leading-[1.25] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
          >
            {t.prevCell}
          </button>
          <button
            type="button"
            onClick={handleStepNext}
            disabled={!canStepNext}
            aria-label={t.nextCellAria}
            className="min-h-[48px] min-w-0 rounded-none border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2 text-[0.8125rem] font-medium leading-[1.25] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
          >
            {t.nextCell}
          </button>
          <button
            type="button"
            onClick={handleNextWord}
            disabled={!canNextWord}
            aria-label={t.nextWordAria}
            className="min-h-[48px] min-w-0 rounded-none border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2 text-[0.8125rem] font-normal leading-[1.25] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
          >
            {t.nextWord}
          </button>
        </div>

        {/* Band 3: Cell Layout (1 Cell | 2 Cells), Braille Table (DE | EN), & On-Demand Speak */}
        <div className="grid grid-cols-4 sm:grid-cols-[1fr_1fr_56px_56px_1fr]">
          <div role="group" aria-label={t.layoutGroupAria} className="contents">
            <button
              type="button"
              aria-pressed={cellsPerFrame === 1}
              onClick={() => onCellsPerFrameChange(1)}
              className={`min-h-[48px] min-w-0 rounded-none px-2 text-[0.8125rem] leading-[1.25] transition-colors duration-150 ${
                cellsPerFrame === 1
                  ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                  : 'bg-[var(--ft-bg)] font-normal text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
              }`}
            >
              {t.oneCell}
            </button>
            <button
              type="button"
              aria-pressed={cellsPerFrame === 2}
              onClick={() => onCellsPerFrameChange(2)}
              className={`min-h-[48px] min-w-0 rounded-none border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[0.8125rem] leading-[1.25] transition-colors duration-150 ${
                cellsPerFrame === 2
                  ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                  : 'bg-[var(--ft-bg)] font-normal text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
              }`}
            >
              {t.twoCells}
            </button>
          </div>

          <div role="group" aria-label={t.tableGroupAria} className="contents">
            <button
              type="button"
              aria-pressed={brailleLocale === 'de'}
              aria-label={t.tableDeAria}
              onClick={() => onBrailleLocaleChange('de')}
              className={`min-h-[48px] min-w-0 rounded-none border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[0.8125rem] leading-[1.25] transition-colors duration-150 ${
                brailleLocale === 'de'
                  ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                  : 'bg-[var(--ft-bg)] font-normal text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
              }`}
            >
              DE
            </button>
            <button
              type="button"
              aria-pressed={brailleLocale === 'en'}
              aria-label={t.tableEnAria}
              onClick={() => onBrailleLocaleChange('en')}
              className={`min-h-[48px] min-w-0 rounded-none border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 text-[0.8125rem] leading-[1.25] transition-colors duration-150 ${
                brailleLocale === 'en'
                  ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                  : 'bg-[var(--ft-bg)] font-normal text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
              }`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={handleSpeak}
            aria-label={t.speakAria}
            className="col-span-4 min-h-[48px] min-w-0 rounded-none border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.8125rem] font-medium leading-[1.25] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] sm:col-span-1 sm:border-l-[length:var(--ft-hairline-width)] sm:border-t-0"
          >
            {t.speak}
          </button>
        </div>
      </div>

      {/* Band 4: Multi-Block Selector for Hybrid Pages & Packaging */}
      {showBlocks && onSelectBlock ? (
        <div className="border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
          <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-3 py-1.5 text-[0.75rem] font-normal leading-[1.3] text-[var(--ft-ink-secondary)]">
            {t.blocksHeading}
          </div>
          <div className="divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)]">
            <button
              type="button"
              aria-pressed={activeBlockId === ALL_BRAILLE_BLOCK_ID}
              onClick={() => onSelectBlock(ALL_BRAILLE_BLOCK_ID)}
              className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-none px-3 py-2 text-left text-[0.8125rem] leading-[1.3] transition-colors duration-150 ${
                activeBlockId === ALL_BRAILLE_BLOCK_ID
                  ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                  : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
              }`}
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`f13-tnum text-[0.75rem] ${
                    activeBlockId === ALL_BRAILLE_BLOCK_ID
                      ? 'text-[var(--ft-espresso-meta)]'
                      : 'text-[var(--ft-ink-secondary)]'
                  }`}
                >
                  00
                </span>
                <span className="font-medium">{t.fullTextLabel}</span>
              </span>
              <span
                className={`f13-tnum shrink-0 text-[0.75rem] ${
                  activeBlockId === ALL_BRAILLE_BLOCK_ID
                    ? 'text-[var(--ft-espresso-meta)]'
                    : 'text-[var(--ft-ink-secondary)]'
                }`}
              >
                {blocks.length}
              </span>
            </button>

            {blocks.map((block, idx) => {
              const isSelected = activeBlockId === block.id;
              const label =
                uiLocale === 'de' && block.labelDe && block.labelDe.trim().length > 0
                  ? block.labelDe.trim()
                  : block.label;
              const localizedBearing = localizeClockBearing(block.clockBearing, uiLocale);
              const preview = block.text.replace(/\s+/g, ' ').trim();
              return (
                <button
                  key={block.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectBlock(block.id)}
                  className={`flex min-h-[48px] w-full flex-col items-start justify-center rounded-none px-3 py-2 text-left text-[0.8125rem] leading-[1.3] transition-colors duration-150 ${
                    isSelected
                      ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <span className="flex w-full flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span
                      aria-hidden="true"
                      className={`f13-tnum text-[0.75rem] ${
                        isSelected
                          ? 'text-[var(--ft-espresso-meta)]'
                          : 'text-[var(--ft-ink-secondary)]'
                      }`}
                    >
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="font-medium">{label}</span>
                    {localizedBearing ? (
                      <span
                        className={`text-[0.75rem] ${
                          isSelected
                            ? 'text-[var(--ft-espresso-meta)]'
                            : 'text-[var(--ft-ink-secondary)]'
                        }`}
                      >
                        · {localizedBearing}
                      </span>
                    ) : null}
                  </span>
                  {preview.length > 0 ? (
                    <span
                      className={`mt-0.5 block w-full truncate text-[0.75rem] ${
                        isSelected
                          ? 'text-[var(--ft-espresso-meta)]'
                          : 'text-[var(--ft-ink-secondary)]'
                      }`}
                    >
                      {preview}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default BrailleReaderBar;
