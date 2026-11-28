import { F13_BRAND_SEED } from './brandTokens.js';
import { TACTILE_CONSTANTS } from './constants.js';

/**
 * Standard 6-dot Braille bitmask mapping:
 * Dot 1 = 0x01 (col 0, row 0)   Dot 4 = 0x08 (col 1, row 0)
 * Dot 2 = 0x02 (col 0, row 1)   Dot 5 = 0x10 (col 1, row 1)
 * Dot 3 = 0x04 (col 0, row 2)   Dot 6 = 0x20 (col 1, row 2)
 */
const NUMBER_SIGN_MASK = 0b111100; // dots 3-4-5-6
const CAPITAL_SIGN_MASK = 0b100000; // dot 6

const CHAR_TO_MASK = new Map<string, number>([
  [' ', 0b000000],
  ['a', 0b000001],
  ['b', 0b000011],
  ['c', 0b001001],
  ['d', 0b011001],
  ['e', 0b010001],
  ['f', 0b001011],
  ['g', 0b011011],
  ['h', 0b010011],
  ['i', 0b001010],
  ['j', 0b011010],
  ['k', 0b000101],
  ['l', 0b000111],
  ['m', 0b001101],
  ['n', 0b011101],
  ['o', 0b010101],
  ['p', 0b001111],
  ['q', 0b011111],
  ['r', 0b010111],
  ['s', 0b001110],
  ['t', 0b011110],
  ['u', 0b100101],
  ['v', 0b100111],
  ['w', 0b111010],
  ['x', 0b101101],
  ['y', 0b111101],
  ['z', 0b110101],
  // German Vollschrift / DIN 32976 umlauts & Eszett
  ['ä', 0b011100], // dots 3-4-5
  ['ö', 0b101010], // dots 2-4-6
  ['ü', 0b110011], // dots 1-2-5-6
  ['ß', 0b101110], // dots 2-3-4-6
  // Common punctuation
  ['.', 0b110010], // dots 2-5-6
  [',', 0b000010], // dot 2
  [';', 0b000110], // dots 2-3
  [':', 0b010010], // dots 2-5
  ['?', 0b100110], // dots 2-3-6
  ['!', 0b010110], // dots 2-3-5
  ['-', 0b100100], // dots 3-6
  ['/', 0b001100], // dots 3-4
  ['(', 0b110110], // dots 2-3-5-6
  [')', 0b110110], // dots 2-3-5-6
  ['+', 0b010110], // dots 2-3-5
  ['=', 0b110110], // dots 2-3-5-6
  ['%', 0b101001], // dots 1-4-6
]);

const DIGIT_TO_MASK = new Map<string, number>([
  ['1', 0b000001],
  ['2', 0b000011],
  ['3', 0b001001],
  ['4', 0b011001],
  ['5', 0b010001],
  ['6', 0b001011],
  ['7', 0b011011],
  ['8', 0b010011],
  ['9', 0b001010],
  ['0', 0b011010],
]);

const DOT_OFFSETS: ReadonlyArray<{ readonly bit: number; readonly col: number; readonly row: number }> = [
  { bit: 0x01, col: 0, row: 0 },
  { bit: 0x02, col: 0, row: 1 },
  { bit: 0x04, col: 0, row: 2 },
  { bit: 0x08, col: 1, row: 0 },
  { bit: 0x10, col: 1, row: 1 },
  { bit: 0x20, col: 1, row: 2 },
];

export interface BrailleCell {
  readonly lineIndex: number;
  readonly colIndex: number;
  readonly mask: number;
  readonly unicode: string;
}

export interface BrailleDot {
  readonly cxMm: number;
  readonly cyMm: number;
  readonly rMm: number;
}

export interface BrailleLayoutOptions {
  /** Pre-swell printed dot radius in mm. Defaults to DIN 32976 0.60 mm (1.20 mm dia). */
  readonly dotRadiusMm?: number;
  /** Dot-to-dot pitch inside one cell in mm (Marburg-Medium: 2.5 mm). */
  readonly dotPitchMm?: number;
  /** Cell-to-cell horizontal pitch in mm (Marburg-Medium: 6.0 mm). */
  readonly cellPitchMm?: number;
  /** Line-to-line vertical pitch in mm (Marburg-Medium: 10.0 mm). */
  readonly linePitchMm?: number;
  /** Optional origin offset X in mm. */
  readonly originXMm?: number;
  /** Optional origin offset Y in mm. */
  readonly originYMm?: number;
  /** Optional wrap width in cells per line. */
  readonly maxCellsPerLine?: number;
  /** Emit uppercase prefix dot 6 before capital letters. */
  readonly includeCapitalSign?: boolean;
}

export interface BrailleLayoutResult {
  readonly cells: BrailleCell[];
  readonly dots: BrailleDot[];
  readonly lineCount: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly dotRadiusMm: number;
  readonly dotPitchMm: number;
  readonly cellPitchMm: number;
  readonly linePitchMm: number;
  readonly inkHex: '#000000';
  readonly unicodeText: string;
}

export function maskToUnicodeBraille(mask: number): string {
  return String.fromCodePoint(0x2800 + (mask & 0x3f));
}

function encodeLineToMasks(line: string, includeCapitalSign: boolean): number[] {
  const masks: number[] = [];
  let inNumberMode = false;

  for (const ch of line) {
    const digitMask = DIGIT_TO_MASK.get(ch);
    if (digitMask !== undefined) {
      if (!inNumberMode) {
        masks.push(NUMBER_SIGN_MASK);
        inNumberMode = true;
      }
      masks.push(digitMask);
      continue;
    }

    if (ch === ' ') {
      inNumberMode = false;
      masks.push(0);
      continue;
    }

    inNumberMode = false;
    const lower = ch.toLocaleLowerCase('de-DE');
    const isUpper = ch !== lower && ch !== 'ß';
    const mapped = CHAR_TO_MASK.get(lower);
    if (mapped === undefined) {
      continue;
    }
    if (includeCapitalSign && isUpper) {
      masks.push(CAPITAL_SIGN_MASK);
    }
    masks.push(mapped);
  }

  return masks;
}

export function compileBrailleCells(
  text: string,
  options: BrailleLayoutOptions = {}
): BrailleLayoutResult {
  const dotRadiusMm = options.dotRadiusMm ?? TACTILE_CONSTANTS.BRAILLE_DOT_PRE_SWELL_RADIUS_MM;
  const dotPitchMm = options.dotPitchMm ?? TACTILE_CONSTANTS.BRAILLE_DOT_PITCH_MM;
  const cellPitchMm = options.cellPitchMm ?? TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM;
  const linePitchMm = options.linePitchMm ?? TACTILE_CONSTANTS.BRAILLE_LINE_PITCH_MM;
  const originXMm = options.originXMm ?? 0;
  const originYMm = options.originYMm ?? 0;
  const maxCellsPerLine =
    options.maxCellsPerLine !== undefined && options.maxCellsPerLine > 0
      ? Math.floor(options.maxCellsPerLine)
      : Number.POSITIVE_INFINITY;
  const includeCapitalSign = options.includeCapitalSign ?? false;

  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const wrappedLines: number[][] = [];

  for (const rawLine of rawLines) {
    const masks = encodeLineToMasks(rawLine, includeCapitalSign);
    if (masks.length === 0) {
      wrappedLines.push([]);
      continue;
    }
    if (masks.length <= maxCellsPerLine) {
      wrappedLines.push(masks);
      continue;
    }
    for (let start = 0; start < masks.length; start += maxCellsPerLine) {
      wrappedLines.push(masks.slice(start, start + maxCellsPerLine));
    }
  }

  const cells: BrailleCell[] = [];
  const dots: BrailleDot[] = [];
  let maxCols = 0;
  const unicodeLines: string[] = [];

  for (let lineIndex = 0; lineIndex < wrappedLines.length; lineIndex += 1) {
    const lineMasks = wrappedLines.at(lineIndex) ?? [];
    if (lineMasks.length > maxCols) {
      maxCols = lineMasks.length;
    }
    let unicodeLine = '';

    for (let colIndex = 0; colIndex < lineMasks.length; colIndex += 1) {
      const mask = lineMasks.at(colIndex) ?? 0;
      const unicode = maskToUnicodeBraille(mask);
      unicodeLine += unicode;
      cells.push({ lineIndex, colIndex, mask, unicode });

      const cellBaseX = originXMm + colIndex * cellPitchMm + dotRadiusMm;
      const cellBaseY = originYMm + lineIndex * linePitchMm + dotRadiusMm;

      for (const offset of DOT_OFFSETS) {
        if ((mask & offset.bit) !== 0) {
          dots.push({
            cxMm: Number((cellBaseX + offset.col * dotPitchMm).toFixed(3)),
            cyMm: Number((cellBaseY + offset.row * dotPitchMm).toFixed(3)),
            rMm: Number(dotRadiusMm.toFixed(3)),
          });
        }
      }
    }
    unicodeLines.push(unicodeLine);
  }

  const lineCount = wrappedLines.length;
  const widthMm =
    maxCols === 0
      ? 0
      : Number(((maxCols - 1) * cellPitchMm + dotPitchMm + 2 * dotRadiusMm).toFixed(3));
  const heightMm =
    lineCount === 0
      ? 0
      : Number(((lineCount - 1) * linePitchMm + 2 * dotPitchMm + 2 * dotRadiusMm).toFixed(3));

  return {
    cells,
    dots,
    lineCount,
    widthMm,
    heightMm,
    dotRadiusMm,
    dotPitchMm,
    cellPitchMm,
    linePitchMm,
    inkHex: F13_BRAND_SEED.invariants.brailleExportInk,
    unicodeText: unicodeLines.join('\n'),
  };
}

export interface BrailleSvgOptions extends BrailleLayoutOptions {
  readonly id?: string;
  readonly ariaLabel?: string;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Emits a pure-SVG `<g>` containing carbon-black (`#000000`) `<circle>` Braille dots
 * calibrated in millimeters for DIN 32976 / PIAF / ZyFuse swell-paper output.
 */
export function renderBrailleSvgGroup(text: string, options: BrailleSvgOptions = {}): string {
  const layout = compileBrailleCells(text, options);
  const idAttr = options.id ? ` id="${escapeXmlAttr(options.id)}"` : '';
  const labelAttr = options.ariaLabel ? ` aria-label="${escapeXmlAttr(options.ariaLabel)}"` : '';
  const circles = layout.dots
    .map(
      (dot) =>
        `<circle cx="${dot.cxMm}mm" cy="${dot.cyMm}mm" r="${dot.rMm}mm" fill="${layout.inkHex}" />`
    )
    .join('');

  return `<g data-role="braille"${idAttr}${labelAttr}>${circles}</g>`;
}
