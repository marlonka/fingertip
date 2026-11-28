import { encode as encodeQr } from 'uqr';
import {
  F13_BRAND_SEED,
  type AppLocale,
  type TactilePlate,
} from '@fingertip/shared';
import { resolveAssetUrl } from '../platform/apiClient';
import type { WonderTracePoint } from '../state/plateStore';

export interface WonderReelResult {
  blob: Blob;
  mimeType: string;
  filename: string;
  kind: 'video' | 'image';
  durationMs: number;
}

export interface WonderReelOptions {
  locale?: AppLocale;
  shareUrl?: string;
}

interface ParsedSvgGeometry {
  path: Path2D;
  regionId: string | null;
  anchors: Array<{ x: number; y: number }>;
  isClosed: boolean;
}

interface NormalizedTraceSample {
  tNorm: number;
  xNorm: number;
  yNorm: number;
  regionId?: string;
}

const REEL_WIDTH = 720;
const REEL_HEIGHT = 1280;
const REEL_DURATION_MS = 11_500;
const REEL_FPS = 30;
const PHASE1_END_MS = 4_800;
const PHASE2_END_MS = 8_800;

const VIDEO_MIME_CANDIDATES: readonly string[] = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

const NON_RENDERED_TAGS = new Set([
  'defs',
  'clippath',
  'mask',
  'pattern',
  'symbol',
  'marker',
  'title',
  'desc',
  'metadata',
]);

const FONT_STACK = '"saans", "Inter", "Helvetica Neue", Helvetica, Arial, sans-serif';

const F13_MARK_UPPER_BAR = 'M15.0645 0V2.88701H0V0H15.0645Z';
const F13_MARK_LOWER_CURVE =
  'M5.91308 3.61928C2.64953 3.61928 0 6.15277 0 9.25862H3.02804C3.02804 8.0045 3.9785 6.50629 5.79533 6.50629H15.0645V3.61928H5.91308Z';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

/** Monotonic F13 expo-out glide approximating cubic-bezier(0.16, 1, 0.3, 1). */
function easeExpoOut(t: number): number {
  const clamped = clamp01(t);
  return clamped >= 1 ? 1 : 1 - Math.pow(2, -10 * clamped);
}

function sanitizeSlug(slug: string): string {
  const cleaned = slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'tactile-plate';
}

function resolveShareUrl(plate: TactilePlate, explicitUrl?: string): string {
  if (explicitUrl && explicitUrl.trim().length > 0) {
    return explicitUrl.trim();
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/feel/${plate.slug}`;
  }
  return `https://fingertip.app/feel/${plate.slug}`;
}

function getDisplayHostPath(shareUrl: string, slug: string): string {
  try {
    const parsed = new URL(shareUrl);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return `fingertip.app/feel/${slug}`;
  }
}

function getLocalizedTitle(plate: TactilePlate, locale: AppLocale): string {
  if (locale === 'de' && plate.titleDe && plate.titleDe.trim().length > 0) {
    return plate.titleDe.trim();
  }
  return plate.title.trim();
}

function getRegionLabel(plate: TactilePlate, regionId: string | undefined, locale: AppLocale): string | null {
  if (!regionId) {
    return null;
  }
  const match = plate.livingAid.regions.find((region) => region.id === regionId);
  if (!match) {
    return null;
  }
  if (locale === 'de' && match.labelDe && match.labelDe.trim().length > 0) {
    return match.labelDe.trim();
  }
  return match.label.trim();
}

function isHiddenAncestor(el: Element): boolean {
  let current: Element | null = el;
  while (current) {
    if (NON_RENDERED_TAGS.has(current.localName.toLowerCase())) {
      return true;
    }
    if (current.getAttribute('display') === 'none' || current.getAttribute('visibility') === 'hidden') {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function extractLinearNumbers(raw: string, maxNumbers = 128): number[] {
  const out: number[] = [];
  const len = Math.min(raw.length, 4_096);
  let i = 0;
  while (i < len && out.length < maxNumbers) {
    const ch = raw.charCodeAt(i);
    const isStart =
      (ch >= 48 && ch <= 57) || ch === 45 || ch === 43 || ch === 46;
    if (!isStart) {
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    let seenDot = ch === 46;
    let seenExp = false;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        i += 1;
      } else if (c === 46 && !seenDot && !seenExp) {
        seenDot = true;
        i += 1;
      } else if ((c === 101 || c === 69) && !seenExp) {
        seenExp = true;
        i += 1;
        if (i < len) {
          const next = raw.charCodeAt(i);
          if (next === 43 || next === 45) {
            i += 1;
          }
        }
      } else {
        break;
      }
    }
    const token = raw.slice(start, i);
    const num = Number(token);
    if (Number.isFinite(num)) {
      out.push(num);
    }
  }
  return out;
}

function parseNumberPairs(raw: string): Array<{ x: number; y: number }> {
  const values = extractLinearNumbers(raw);
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    const x = values[i];
    const y = values[i + 1];
    if (x !== undefined && y !== undefined) {
      pts.push({ x, y });
    }
  }
  return pts;
}

function samplePathAnchors(d: string): Array<{ x: number; y: number }> {
  const pts = parseNumberPairs(d);
  if (pts.length <= 6) {
    return pts;
  }
  const step = Math.max(1, Math.floor(pts.length / 6));
  const sampled: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < pts.length && sampled.length < 6; i += step) {
    const pt = pts[i];
    if (pt) {
      sampled.push(pt);
    }
  }
  return sampled;
}

function extractSvgGeometry(plate: TactilePlate): ParsedSvgGeometry[] {
  const result: ParsedSvgGeometry[] = [];
  if (typeof DOMParser === 'undefined' || typeof Path2D === 'undefined') {
    return result;
  }

  try {
    const doc = new DOMParser().parseFromString(plate.svg, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.localName.toLowerCase() !== 'svg') {
      return result;
    }

    const nodes = root.querySelectorAll('path, line, rect, circle, ellipse, polygon, polyline');
    const maxItems = Math.min(nodes.length, 320);

    for (let i = 0; i < maxItems; i += 1) {
      const node = nodes.item(i);
      if (!node || isHiddenAncestor(node)) {
        continue;
      }

      const tag = node.localName.toLowerCase();
      const regionId =
        node.getAttribute('data-region-id') ??
        node.closest('[data-region-id]')?.getAttribute('data-region-id') ??
        node.getAttribute('id');

      if (tag === 'path') {
        const d = node.getAttribute('d');
        if (!d || d.trim().length < 2) {
          continue;
        }
        try {
          const path = new Path2D(d);
          result.push({
            path,
            regionId,
            anchors: samplePathAnchors(d),
            isClosed: /z\s*$/i.test(d.trim()),
          });
        } catch {
          // Ignore malformed path strings
        }
      } else if (tag === 'line') {
        const x1 = Number(node.getAttribute('x1') ?? '0');
        const y1 = Number(node.getAttribute('y1') ?? '0');
        const x2 = Number(node.getAttribute('x2') ?? '0');
        const y2 = Number(node.getAttribute('y2') ?? '0');
        if ([x1, y1, x2, y2].every(Number.isFinite)) {
          const path = new Path2D();
          path.moveTo(x1, y1);
          path.lineTo(x2, y2);
          result.push({
            path,
            regionId,
            anchors: [
              { x: x1, y: y1 },
              { x: x2, y: y2 },
            ],
            isClosed: false,
          });
        }
      } else if (tag === 'rect') {
        const x = Number(node.getAttribute('x') ?? '0');
        const y = Number(node.getAttribute('y') ?? '0');
        const w = Number(node.getAttribute('width') ?? '0');
        const h = Number(node.getAttribute('height') ?? '0');
        if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) {
          const path = new Path2D();
          path.rect(x, y, w, h);
          result.push({
            path,
            regionId,
            anchors: [
              { x, y },
              { x: x + w, y },
              { x: x + w, y: y + h },
              { x, y: y + h },
            ],
            isClosed: true,
          });
        }
      } else if (tag === 'circle') {
        const cx = Number(node.getAttribute('cx') ?? '0');
        const cy = Number(node.getAttribute('cy') ?? '0');
        const r = Number(node.getAttribute('r') ?? '0');
        if ([cx, cy, r].every(Number.isFinite) && r > 0) {
          const path = new Path2D();
          path.arc(cx, cy, r, 0, Math.PI * 2);
          result.push({
            path,
            regionId,
            anchors: [
              { x: cx + r, y: cy },
              { x: cx, y: cy - r },
              { x: cx - r, y: cy },
              { x: cx, y: cy + r },
            ],
            isClosed: true,
          });
        }
      } else if (tag === 'ellipse') {
        const cx = Number(node.getAttribute('cx') ?? '0');
        const cy = Number(node.getAttribute('cy') ?? '0');
        const rx = Number(node.getAttribute('rx') ?? '0');
        const ry = Number(node.getAttribute('ry') ?? '0');
        if ([cx, cy, rx, ry].every(Number.isFinite) && rx > 0 && ry > 0) {
          const path = new Path2D();
          path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          result.push({
            path,
            regionId,
            anchors: [
              { x: cx + rx, y: cy },
              { x: cx, y: cy - ry },
              { x: cx - rx, y: cy },
              { x: cx, y: cy + ry },
            ],
            isClosed: true,
          });
        }
      } else if (tag === 'polygon' || tag === 'polyline') {
        const pts = parseNumberPairs(node.getAttribute('points') ?? '');
        const first = pts[0];
        if (first && pts.length >= 2) {
          const path = new Path2D();
          path.moveTo(first.x, first.y);
          for (let j = 1; j < pts.length; j += 1) {
            const pt = pts[j];
            if (pt) {
              path.lineTo(pt.x, pt.y);
            }
          }
          if (tag === 'polygon') {
            path.closePath();
          }
          result.push({
            path,
            regionId,
            anchors: pts.slice(0, 6),
            isClosed: tag === 'polygon',
          });
        }
      }
    }
  } catch {
    return result;
  }

  return result;
}

function buildTraceSamples(
  plate: TactilePlate,
  traceLog: readonly WonderTracePoint[]
): NormalizedTraceSample[] {
  if (traceLog.length >= 2) {
    const first = traceLog[0];
    const last = traceLog[traceLog.length - 1];
    const startMs = first?.tMs ?? 0;
    const spanMs = Math.max(1, (last?.tMs ?? startMs + 1) - startMs);
    return traceLog.map((pt, index) => ({
      tNorm:
        traceLog.length > 1
          ? clamp01((pt.tMs - startMs) / spanMs || index / (traceLog.length - 1))
          : 0,
      xNorm: clamp01(pt.xNorm),
      yNorm: clamp01(pt.yNorm),
      regionId: pt.regionId,
    }));
  }

  const { viewBox } = plate;
  const vbWidth = Math.max(1, viewBox.width);
  const vbHeight = Math.max(1, viewBox.height);
  const regions = plate.livingAid.regions.slice(0, 6);

  if (regions.length >= 2) {
    const dense: NormalizedTraceSample[] = [];
    const totalSegments = regions.length - 1;
    const stepsPerSeg = 14;
    for (let s = 0; s < totalSegments; s += 1) {
      const a = regions[s];
      const b = regions[s + 1];
      if (!a || !b) {
        continue;
      }
      const ax = clamp01((a.centroid.x - viewBox.x) / vbWidth);
      const ay = clamp01((a.centroid.y - viewBox.y) / vbHeight);
      const bx = clamp01((b.centroid.x - viewBox.x) / vbWidth);
      const by = clamp01((b.centroid.y - viewBox.y) / vbHeight);
      for (let k = 0; k < stepsPerSeg; k += 1) {
        const localT = k / stepsPerSeg;
        const smooth = localT * localT * (3 - 2 * localT);
        dense.push({
          tNorm: (s + localT) / totalSegments,
          xNorm: ax + (bx - ax) * smooth,
          yNorm: ay + (by - ay) * smooth,
          regionId: localT < 0.5 ? a.id : b.id,
        });
      }
    }
    const lastRegion = regions[regions.length - 1];
    if (lastRegion) {
      dense.push({
        tNorm: 1,
        xNorm: clamp01((lastRegion.centroid.x - viewBox.x) / vbWidth),
        yNorm: clamp01((lastRegion.centroid.y - viewBox.y) / vbHeight),
        regionId: lastRegion.id,
      });
    }
    return dense;
  }

  const synthetic: NormalizedTraceSample[] = [];
  const count = 48;
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    const angle = t * Math.PI * 1.8 - Math.PI * 0.4;
    synthetic.push({
      tNorm: t,
      xNorm: clamp01(0.5 + 0.28 * Math.cos(angle)),
      yNorm: clamp01(0.52 + 0.26 * Math.sin(angle)),
    });
  }
  return synthetic;
}

function loadPhotoImage(photoUrl: string | null): Promise<HTMLImageElement | null> {
  if (!photoUrl || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const resolved = resolveAssetUrl(photoUrl);
  if (!resolved) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const timer = globalThis.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 1_500);

    img.onload = () => {
      if (!settled) {
        settled = true;
        globalThis.clearTimeout(timer);
        resolve(img);
      }
    };

    img.onerror = () => {
      if (!settled) {
        settled = true;
        globalThis.clearTimeout(timer);
        resolve(null);
      }
    };

    img.src = resolved;
  });
}

function drawF13Mark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  color: string
): void {
  if (typeof Path2D === 'undefined') {
    return;
  }
  const scale = width / 15.0645;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(F13_MARK_UPPER_BAR));
  ctx.fill(new Path2D(F13_MARK_LOWER_CURVE));
  ctx.restore();
}

function drawQrCode(
  ctx: CanvasRenderingContext2D,
  qrMatrix: readonly (readonly boolean[])[],
  x: number,
  y: number,
  sizePx: number,
  darkColor: string,
  lightColor: string
): void {
  const count = qrMatrix.length;
  if (count === 0) {
    return;
  }
  ctx.save();
  ctx.fillStyle = lightColor;
  ctx.fillRect(x, y, sizePx, sizePx);

  const cell = sizePx / count;
  ctx.fillStyle = darkColor;
  for (let rowIdx = 0; rowIdx < count; rowIdx += 1) {
    const row = qrMatrix[rowIdx];
    if (!row) {
      continue;
    }
    for (let colIdx = 0; colIdx < row.length; colIdx += 1) {
      if (row[colIdx]) {
        const px = Math.floor(x + colIdx * cell);
        const py = Math.floor(y + rowIdx * cell);
        const pw = Math.ceil(x + (colIdx + 1) * cell) - px;
        const ph = Math.ceil(y + (rowIdx + 1) * cell) - py;
        ctx.fillRect(px, py, pw, ph);
      }
    }
  }
  ctx.restore();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
): number {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) {
    return y;
  }
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (ctx.measureText(candidate).width <= maxWidth || current.length === 0) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) {
        break;
      }
    }
  }
  if (lines.length < maxLines && current.length > 0) {
    lines.push(current);
  }
  let cursorY = y;
  for (const line of lines) {
    ctx.fillText(line, x, cursorY);
    cursorY += lineHeight;
  }
  return cursorY;
}

function drawCadPhase(
  ctx: CanvasRenderingContext2D,
  plate: TactilePlate,
  geometries: readonly ParsedSvgGeometry[],
  traceSamples: readonly NormalizedTraceSample[],
  locale: AppLocale,
  elapsedMs: number
): void {
  const progress = clamp01(elapsedMs / PHASE1_END_MS);
  const { registerA } = F13_BRAND_SEED;

  ctx.fillStyle = registerA.surfaceEspresso;
  ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);

  // Subtle CAD drafting axes
  ctx.save();
  ctx.strokeStyle = 'rgba(140, 140, 140, 0.24)';
  ctx.lineWidth = 1;
  for (let gx = 96; gx < REEL_WIDTH; gx += 96) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, REEL_HEIGHT);
    ctx.stroke();
  }
  for (let gy = 80; gy < REEL_HEIGHT; gy += 80) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(REEL_WIDTH, gy);
    ctx.stroke();
  }
  ctx.restore();

  // Top telemetry header bar
  ctx.strokeStyle = '#595959';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(40, 112);
  ctx.lineTo(REEL_WIDTH - 40, 112);
  ctx.stroke();

  drawF13Mark(ctx, 44, 62, 34, '#FFFFFF');
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `400 20px ${FONT_STACK}`;
  ctx.fillText('Fingertip', 94, 79);

  ctx.fillStyle = registerA.metaOnDark;
  ctx.font = `400 16px ${FONT_STACK}`;
  ctx.fillText('Espresso · F13', 202, 79);

  const stopwatch = `${(elapsedMs / 1000).toFixed(2)} s`;
  ctx.textAlign = 'right';
  ctx.fillStyle = registerA.accent;
  ctx.font = `400 18px ${FONT_STACK}`;
  ctx.fillText(stopwatch, REEL_WIDTH - 44, 79);
  ctx.textAlign = 'left';

  // Micro CAD datum labels
  ctx.fillStyle = '#8C8C8C';
  ctx.font = `400 12px ${FONT_STACK}`;
  ctx.fillText('x001', 44, 150);
  ctx.fillText('y001', REEL_WIDTH - 76, 150);
  ctx.fillText('++', 44, 922);
  ctx.fillText('++', REEL_WIDTH - 64, 922);

  // Central square tactile stage
  const stageSize = 600;
  const stageX = (REEL_WIDTH - stageSize) / 2;
  const stageY = 230;

  ctx.strokeStyle = '#595959';
  ctx.lineWidth = 1;
  ctx.strokeRect(stageX, stageY, stageSize, stageSize);

  // Outer registration dots on dark CAD frame
  const dotOffsets: ReadonlyArray<readonly [number, number]> = [
    [stageX - 18, stageY - 18],
    [stageX + stageSize + 18, stageY - 18],
    [stageX - 18, stageY + stageSize + 18],
    [stageX + stageSize + 18, stageY + stageSize + 18],
  ];
  ctx.fillStyle = '#FFFFFF';
  for (const [dx, dy] of dotOffsets) {
    ctx.beginPath();
    ctx.arc(dx, dy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Locate current fingertip sample
  const activeCount = Math.max(1, Math.floor(progress * traceSamples.length));
  const activeSample = traceSamples[Math.min(activeCount - 1, traceSamples.length - 1)] ?? {
    tNorm: progress,
    xNorm: 0.5,
    yNorm: 0.5,
  };
  const activeCanvasX = stageX + activeSample.xNorm * stageSize;
  const activeCanvasY = stageY + activeSample.yNorm * stageSize;

  // Map SVG viewBox into stage
  const vb = plate.viewBox;
  const vbW = Math.max(1, vb.width);
  const vbH = Math.max(1, vb.height);
  const pad = 28;
  const scale = Math.min((stageSize - pad * 2) / vbW, (stageSize - pad * 2) / vbH);
  const offsetX = stageX + (stageSize - vbW * scale) / 2 - vb.x * scale;
  const offsetY = stageY + (stageSize - vbH * scale) / 2 - vb.y * scale;

  ctx.save();
  ctx.beginPath();
  ctx.rect(stageX + 1, stageY + 1, stageSize - 2, stageSize - 2);
  ctx.clip();

  // Pass 1: Faint ghosted blueprint vectors
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1.2 / scale;
  for (const geom of geometries) {
    ctx.stroke(geom.path);
  }

  // Fallback geometry if SVG yielded no primitives
  if (geometries.length === 0) {
    for (const region of plate.livingAid.regions) {
      const b = region.bbox;
      ctx.strokeRect(b.minX, b.minY, Math.max(1, b.maxX - b.minX), Math.max(1, b.maxY - b.minY));
    }
  }
  ctx.restore();

  // Pass 2: Signal-yellow contours illuminated near fingertip and active region
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.strokeStyle = registerA.accent;
  ctx.lineWidth = 3 / scale;
  const wakeRadiusSvg = 155 / scale;
  const fingerSvgX = (activeCanvasX - offsetX) / scale;
  const fingerSvgY = (activeCanvasY - offsetY) / scale;

  const illuminatedAnchors: Array<{ x: number; y: number }> = [];
  for (const geom of geometries) {
    const matchesRegion =
      activeSample.regionId !== undefined && geom.regionId === activeSample.regionId;
    const nearFinger = geom.anchors.some(
      (pt) => Math.hypot(pt.x - fingerSvgX, pt.y - fingerSvgY) <= wakeRadiusSvg
    );
    if (matchesRegion || nearFinger) {
      ctx.stroke(geom.path);
      for (const anchor of geom.anchors) {
        if (illuminatedAnchors.length < 36) {
          illuminatedAnchors.push(anchor);
        }
      }
    }
  }
  ctx.restore();

  // Exposed 6x6px sharp hollow Bezier anchor squares
  for (const anchor of illuminatedAnchors) {
    const ax = offsetX + anchor.x * scale;
    const ay = offsetY + anchor.y * scale;
    ctx.fillStyle = registerA.surfaceInset;
    ctx.fillRect(ax - 3, ay - 3, 6, 6);
    ctx.strokeStyle = '#595959';
    ctx.lineWidth = 1;
    ctx.strokeRect(ax - 3, ay - 3, 6, 6);
  }

  // Fingertip trace path
  if (activeCount >= 2) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 207, 34, 0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < activeCount; i += 1) {
      const sample = traceSamples[i];
      if (!sample) {
        continue;
      }
      const px = stageX + sample.xNorm * stageSize;
      const py = stageY + sample.yNorm * stageSize;
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // Active fingertip CAD crosshair + 8x8 square reticle
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(stageX, activeCanvasY);
  ctx.lineTo(stageX + stageSize, activeCanvasY);
  ctx.moveTo(activeCanvasX, stageY);
  ctx.lineTo(activeCanvasX, stageY + stageSize);
  ctx.stroke();

  ctx.fillStyle = registerA.accent;
  ctx.fillRect(activeCanvasX - 5, activeCanvasY - 5, 10, 10);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1;
  ctx.strokeRect(activeCanvasX - 5, activeCanvasY - 5, 10, 10);

  ctx.restore();

  // Telemetry & editorial footer
  const regionName = getRegionLabel(plate, activeSample.regionId, locale);
  const coordReadout = `x ${Math.round(activeSample.xNorm * 1000)} · y ${Math.round(activeSample.yNorm * 1000)}`;

  ctx.fillStyle = registerA.accent;
  ctx.font = `500 22px ${FONT_STACK}`;
  ctx.fillText(regionName ?? getLocalizedTitle(plate, locale), 60, 898);

  ctx.textAlign = 'right';
  ctx.fillStyle = registerA.metaOnDark;
  ctx.font = `400 16px ${FONT_STACK}`;
  ctx.fillText(coordReadout, REEL_WIDTH - 60, 898);
  ctx.textAlign = 'left';

  ctx.strokeStyle = '#595959';
  ctx.beginPath();
  ctx.moveTo(60, 954);
  ctx.lineTo(REEL_WIDTH - 60, 954);
  ctx.stroke();

  const headline =
    locale === 'de' ? 'Jede Linie ist ein echter Vektor.' : 'Every line is a real vector.';
  const subline =
    locale === 'de' ? 'Jede Kante hat ein Gefühl.' : 'Every boundary has a feel.';

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `400 34px ${FONT_STACK}`;
  ctx.fillText(headline, 60, 1020);
  ctx.fillStyle = registerA.metaOnDark;
  ctx.font = `400 28px ${FONT_STACK}`;
  ctx.fillText(subline, 60, 1068);
}

function drawRegisterBSpecimen(
  ctx: CanvasRenderingContext2D,
  plate: TactilePlate,
  geometries: readonly ParsedSvgGeometry[],
  photoImg: HTMLImageElement | null,
  locale: AppLocale,
  revealProgress: number
): void {
  const { registerA, registerB } = F13_BRAND_SEED;
  const glide = easeExpoOut(revealProgress);

  ctx.fillStyle = registerB.canvas;
  ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);

  // Running deck header
  drawF13Mark(ctx, 44, 58, 30, registerB.ink);
  ctx.fillStyle = registerB.ink;
  ctx.font = `400 18px ${FONT_STACK}`;
  ctx.fillText('Fingertip', 88, 74);
  ctx.fillStyle = registerB.muted;
  ctx.fillText('F13 Precision Graphics', 176, 74);

  ctx.textAlign = 'right';
  ctx.fillStyle = registerB.muted;
  ctx.fillText('(01) / 01', REEL_WIDTH - 44, 74);
  ctx.textAlign = 'left';

  ctx.strokeStyle = registerB.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(44, 96);
  ctx.lineTo(REEL_WIDTH - 44, 96);
  ctx.stroke();

  // Register B borderless specimen tray (#EFF0ED) with 4 inner #20231F fiducial dots
  const trayX = 44;
  const trayY = 148;
  const trayW = REEL_WIDTH - 88;
  const trayH = 680;

  ctx.fillStyle = registerB.tray;
  ctx.fillRect(trayX, trayY, trayW, trayH);

  const innerDots: ReadonlyArray<readonly [number, number]> = [
    [trayX + 14, trayY + 14],
    [trayX + trayW - 14, trayY + 14],
    [trayX + 14, trayY + trayH - 14],
    [trayX + trayW - 14, trayY + trayH - 14],
  ];
  ctx.fillStyle = registerB.ink;
  for (const [dx, dy] of innerDots) {
    ctx.beginPath();
    ctx.arc(dx, dy, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Top-right #222521 prompt bar anchored cleanly above paper artboard
  const promptText = getLocalizedTitle(plate, locale);
  ctx.font = `400 16px ${FONT_STACK}`;
  const promptW = Math.min(trayW - 80, Math.max(200, ctx.measureText(promptText).width + 36));
  const promptX = trayX + trayW - 40 - promptW;
  const promptY = trayY + 26;
  ctx.fillStyle = registerB.promptBar;
  ctx.fillRect(promptX, promptY, promptW, 34);
  ctx.fillStyle = '#FAFBF9';
  ctx.fillText(promptText, promptX + 18, promptY + 22, promptW - 36);

  // Nested #FBFCFA paper artboard
  const paperX = trayX + 40;
  const paperY = trayY + 74;
  const paperW = trayW - 80;
  const paperH = 556;
  ctx.fillStyle = registerB.paper;
  ctx.fillRect(paperX, paperY, paperW, paperH);

  // Recessed #F4F5F2 diagram plate
  const plateX = paperX + 20;
  const plateY = paperY + 20;
  const plateW = paperW - 40;
  const plateH = 440;
  ctx.fillStyle = registerB.plate;
  ctx.fillRect(plateX, plateY, plateW, plateH);

  const splitFrac = photoImg ? 0.15 + 0.7 * glide : 0;
  const splitX = plateX + plateW * splitFrac;

  // Draw vector contours on the full plate
  const vb = plate.viewBox;
  const vbW = Math.max(1, vb.width);
  const vbH = Math.max(1, vb.height);
  const scale = Math.min((plateW - 36) / vbW, (plateH - 36) / vbH);
  const offsetX = plateX + (plateW - vbW * scale) / 2 - vb.x * scale;
  const offsetY = plateY + (plateH - vbH * scale) / 2 - vb.y * scale;

  ctx.save();
  ctx.beginPath();
  ctx.rect(plateX, plateY, plateW, plateH);
  ctx.clip();

  if (photoImg && splitFrac > 0.01) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(plateX, plateY, splitX - plateX, plateH);
    ctx.clip();
    const imgScale = Math.min(plateW / photoImg.width, plateH / photoImg.height);
    const drawW = photoImg.width * imgScale;
    const drawH = photoImg.height * imgScale;
    const drawX = plateX + (plateW - drawW) / 2;
    const drawY = plateY + (plateH - drawH) / 2;
    ctx.drawImage(photoImg, drawX, drawY, drawW, drawH);
    ctx.restore();
  }

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  for (let i = 0; i < geometries.length; i += 1) {
    const geom = geometries[i];
    if (!geom) {
      continue;
    }
    const isFocal = i === 0 || i === Math.floor(geometries.length / 3);
    ctx.strokeStyle = isFocal ? registerB.goldFocal : registerB.celadonStroke;
    ctx.lineWidth = (isFocal ? 2.6 : 1.5) / scale;
    ctx.stroke(geom.path);
  }
  ctx.restore();

  // Vector/Photo vertical seam & sharp square #FFCF22 handle
  if (photoImg) {
    ctx.strokeStyle = registerB.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(splitX, plateY);
    ctx.lineTo(splitX, plateY + plateH);
    ctx.stroke();

    const handleY = plateY + plateH / 2;
    ctx.fillStyle = registerA.accent;
    ctx.fillRect(splitX - 7, handleY - 7, 14, 14);
    ctx.strokeStyle = registerB.ink;
    ctx.lineWidth = 1;
    ctx.strokeRect(splitX - 7, handleY - 7, 14, 14);
  }

  ctx.restore();

  // Figure legend inside paper card
  ctx.fillStyle = registerB.ink;
  ctx.font = `400 22px ${FONT_STACK}`;
  ctx.fillText(promptText, paperX + 20, paperY + 494, paperW - 40);

  const regionCountText =
    locale === 'de'
      ? `${plate.livingAid.regions.length} tastbare Bereiche · A4 DIN 32976 · F13 Espresso`
      : `${plate.livingAid.regions.length} tactile regions · A4 DIN 32976 · F13 Espresso`;
  ctx.fillStyle = registerB.muted;
  ctx.font = `400 14px ${FONT_STACK}`;
  ctx.fillText(regionCountText, paperX + 20, paperY + 524, paperW - 40);

  // Editorial thesis below specimen tray
  const line1 =
    locale === 'de' ? 'Jede Linie ist ein echter Vektor.' : 'Every line is a real vector.';
  const line2 =
    locale === 'de' ? 'Jede Kante hat ein Gefühl.' : 'Every boundary has a feel.';

  ctx.fillStyle = registerB.ink;
  ctx.font = `400 38px ${FONT_STACK}`;
  ctx.fillText(line1, 48, 916);
  ctx.fillText(line2, 48, 968);

  ctx.strokeStyle = registerB.rule;
  ctx.beginPath();
  ctx.moveTo(48, 1018);
  ctx.lineTo(REEL_WIDTH - 48, 1018);
  ctx.stroke();

  ctx.fillStyle = registerB.muted;
  ctx.font = `400 18px ${FONT_STACK}`;
  drawWrappedText(
    ctx,
    locale === 'de'
      ? (plate.livingAid.overviewSummaryDe ?? plate.livingAid.overviewSummary)
      : plate.livingAid.overviewSummary,
    48,
    1060,
    REEL_WIDTH - 96,
    26,
    3
  );

  ctx.fillStyle = registerB.ink;
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText('Fingertip', 48, 1216);
}

function drawQrEndCard(
  ctx: CanvasRenderingContext2D,
  plate: TactilePlate,
  geometries: readonly ParsedSvgGeometry[],
  qrMatrix: readonly (readonly boolean[])[],
  shareUrl: string,
  locale: AppLocale,
  phaseProgress: number
): void {
  const { registerA, registerB } = F13_BRAND_SEED;
  const alpha = easeExpoOut(Math.min(1, phaseProgress * 2.4));

  ctx.fillStyle = registerB.canvas;
  ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);

  ctx.save();
  ctx.globalAlpha = 0.25 + 0.75 * alpha;

  // Running header
  drawF13Mark(ctx, 44, 58, 30, registerB.ink);
  ctx.fillStyle = registerB.ink;
  ctx.font = `400 18px ${FONT_STACK}`;
  ctx.fillText('Fingertip', 88, 74);
  ctx.textAlign = 'right';
  ctx.fillStyle = registerB.muted;
  ctx.fillText('Tactile plate · 01 / 01', REEL_WIDTH - 44, 74);
  ctx.textAlign = 'left';

  ctx.strokeStyle = registerB.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(44, 96);
  ctx.lineTo(REEL_WIDTH - 44, 96);
  ctx.stroke();

  // Specimen tray holding miniature plate contour + sharp 0px QR
  const trayX = 44;
  const trayY = 148;
  const trayW = REEL_WIDTH - 88;
  const trayH = 748;
  ctx.fillStyle = registerB.tray;
  ctx.fillRect(trayX, trayY, trayW, trayH);

  const innerDots: ReadonlyArray<readonly [number, number]> = [
    [trayX + 14, trayY + 14],
    [trayX + trayW - 14, trayY + 14],
    [trayX + 14, trayY + trayH - 14],
    [trayX + trayW - 14, trayY + trayH - 14],
  ];
  ctx.fillStyle = registerB.ink;
  for (const [dx, dy] of innerDots) {
    ctx.beginPath();
    ctx.arc(dx, dy, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Paper card inside tray
  const cardX = trayX + 44;
  const cardY = trayY + 44;
  const cardW = trayW - 88;
  const cardH = trayH - 88;
  ctx.fillStyle = registerB.paper;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  // Miniature contour preview strip
  const previewH = 220;
  const vb = plate.viewBox;
  const vbW = Math.max(1, vb.width);
  const vbH = Math.max(1, vb.height);
  const scale = Math.min((cardW - 80) / vbW, (previewH - 28) / vbH);
  const offsetX = cardX + (cardW - vbW * scale) / 2 - vb.x * scale;
  const offsetY = cardY + 24 + (previewH - vbH * scale) / 2 - vb.y * scale;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  for (let i = 0; i < geometries.length; i += 1) {
    const geom = geometries[i];
    if (!geom) {
      continue;
    }
    ctx.strokeStyle = i === 0 ? registerA.accent : registerB.ink;
    ctx.lineWidth = (i === 0 ? 3 : 1.3) / scale;
    ctx.stroke(geom.path);
  }
  ctx.restore();

  // Hairline separator between contour preview and QR block
  ctx.strokeStyle = registerB.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cardX + 32, cardY + 264);
  ctx.lineTo(cardX + cardW - 32, cardY + 264);
  ctx.stroke();

  // Sharp 0px uqr QR code
  const qrSize = 276;
  const qrX = Math.round(cardX + (cardW - qrSize) / 2);
  const qrY = cardY + 300;
  drawQrCode(ctx, qrMatrix, qrX, qrY, qrSize, registerB.ink, registerB.paper);

  ctx.strokeStyle = '#8C8C8C';
  ctx.lineWidth = 1;
  ctx.strokeRect(qrX - 10, qrY - 10, qrSize + 20, qrSize + 20);

  // Clean URL readout below QR
  ctx.textAlign = 'center';
  ctx.fillStyle = registerB.muted;
  ctx.font = `400 15px ${FONT_STACK}`;
  ctx.fillText(getDisplayHostPath(shareUrl, plate.slug), REEL_WIDTH / 2, qrY + qrSize + 44);
  ctx.textAlign = 'left';

  // Closing invitation typography
  const invite1 =
    locale === 'de' ? 'Schließ 15 Sekunden die Augen.' : 'Close your eyes for 15 seconds.';
  const invite2 =
    locale === 'de' ? 'Folge der Kante mit einem Finger.' : 'Every boundary has a feel.';

  ctx.fillStyle = registerB.ink;
  ctx.font = `400 34px ${FONT_STACK}`;
  ctx.fillText(invite1, 48, 976);
  ctx.fillStyle = registerB.muted;
  ctx.font = `400 26px ${FONT_STACK}`;
  ctx.fillText(invite2, 48, 1024);

  // Signal yellow monolith strip anchor at bottom-left
  ctx.fillStyle = registerA.accent;
  ctx.fillRect(48, 1084, 154, 48);
  ctx.fillStyle = '#000000';
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText('Fingertip', 78, 1115);

  ctx.fillStyle = registerB.muted;
  ctx.font = `400 16px ${FONT_STACK}`;
  ctx.fillText(getLocalizedTitle(plate, locale), 224, 1114, REEL_WIDTH - 272);

  ctx.restore();
}

function drawStaticFallbackCard(
  ctx: CanvasRenderingContext2D,
  plate: TactilePlate,
  geometries: readonly ParsedSvgGeometry[],
  photoImg: HTMLImageElement | null,
  qrMatrix: readonly (readonly boolean[])[],
  shareUrl: string,
  locale: AppLocale
): void {
  drawRegisterBSpecimen(ctx, plate, geometries, photoImg, locale, 0.52);

  // Overlay compact crisp 0px QR block bottom-right so the PNG card is immediately scannable
  const { registerB } = F13_BRAND_SEED;
  const qrSize = 156;
  const boxX = REEL_WIDTH - 48 - qrSize - 20;
  const boxY = REEL_HEIGHT - 48 - qrSize - 38;

  ctx.fillStyle = registerB.paper;
  ctx.fillRect(boxX, boxY, qrSize + 20, qrSize + 38);
  ctx.strokeStyle = '#8C8C8C';
  ctx.lineWidth = 1;
  ctx.strokeRect(boxX, boxY, qrSize + 20, qrSize + 38);

  drawQrCode(ctx, qrMatrix, boxX + 10, boxY + 10, qrSize, registerB.ink, registerB.paper);
  ctx.fillStyle = registerB.muted;
  ctx.font = `400 12px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    getDisplayHostPath(shareUrl, plate.slug),
    boxX + (qrSize + 20) / 2,
    boxY + qrSize + 28,
    qrSize + 12
  );
  ctx.textAlign = 'left';
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob && blob.size > 0) {
        resolve(blob);
      } else {
        reject(new Error('PNG export produced an empty blob.'));
      }
    }, 'image/png');
  });
}

function pickSupportedVideoMime(): string | null {
  if (typeof MediaRecorder === 'undefined') {
    return null;
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const candidate of VIDEO_MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return null;
}

function extensionForMime(mimeType: string): string {
  if (mimeType.includes('mp4')) {
    return 'mp4';
  }
  if (mimeType.includes('webm')) {
    return 'webm';
  }
  return 'png';
}

export async function exportWonderReel(
  plate: TactilePlate,
  traceLog: readonly WonderTracePoint[],
  options?: WonderReelOptions
): Promise<WonderReelResult> {
  const locale: AppLocale = options?.locale ?? 'en';
  const shareUrl = resolveShareUrl(plate, options?.shareUrl);
  const slug = sanitizeSlug(plate.slug);

  if (typeof document === 'undefined') {
    throw new Error('Wonder Reel export requires a browser document context.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = REEL_WIDTH;
  canvas.height = REEL_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  const geometries = extractSvgGeometry(plate);
  const traceSamples = buildTraceSamples(plate, traceLog);
  const qrResult = encodeQr(shareUrl, { ecc: 'M', border: 2 });
  const photoImg = await loadPhotoImage(plate.photoUrl);

  const renderAtMs = (elapsedMs: number): void => {
    if (elapsedMs < PHASE1_END_MS) {
      drawCadPhase(ctx, plate, geometries, traceSamples, locale, elapsedMs);
    } else if (elapsedMs < PHASE2_END_MS) {
      const p2 = (elapsedMs - PHASE1_END_MS) / (PHASE2_END_MS - PHASE1_END_MS);
      drawRegisterBSpecimen(ctx, plate, geometries, photoImg, locale, p2);
    } else {
      const p3 = (elapsedMs - PHASE2_END_MS) / (REEL_DURATION_MS - PHASE2_END_MS);
      drawQrEndCard(ctx, plate, geometries, qrResult.data, shareUrl, locale, p3);
    }
  };

  const supportedMime = pickSupportedVideoMime();
  const canCapture =
    supportedMime !== null &&
    typeof canvas.captureStream === 'function' &&
    typeof MediaRecorder !== 'undefined';

  if (canCapture) {
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    let rafId: number | null = null;
    try {
      stream = canvas.captureStream(REEL_FPS);
      const recorderOptions: MediaRecorderOptions =
        supportedMime.length > 0
          ? { mimeType: supportedMime, videoBitsPerSecond: 3_200_000 }
          : { videoBitsPerSecond: 3_200_000 };

      const activeRecorder = new MediaRecorder(stream, recorderOptions);
      recorder = activeRecorder;
      const chunks: BlobPart[] = [];
      activeRecorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      const videoBlob = await new Promise<Blob>((resolve, reject) => {
        let settled = false;

        const cancelLoop = () => {
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
        };

        const fail = (err: Error) => {
          if (settled) {
            return;
          }
          settled = true;
          cancelLoop();
          reject(err);
        };

        const succeed = (blob: Blob) => {
          if (settled) {
            return;
          }
          settled = true;
          cancelLoop();
          resolve(blob);
        };

        activeRecorder.onerror = () => {
          fail(new Error('MediaRecorder encountered an encoding error.'));
        };

        activeRecorder.onstop = () => {
          const finalMime = activeRecorder.mimeType || supportedMime || 'video/mp4';
          const blob = new Blob(chunks, { type: finalMime });
          if (blob.size > 0) {
            succeed(blob);
          } else {
            fail(new Error('Recorded video buffer was empty.'));
          }
        };

        // Render opening frame before starting recorder; omit timeslice so MP4 moov atom is valid.
        renderAtMs(0);
        activeRecorder.start();

        const startedAt = performance.now();
        const tick = (now: number) => {
          if (settled) {
            return;
          }
          try {
            const elapsed = now - startedAt;
            if (elapsed >= REEL_DURATION_MS) {
              rafId = null;
              renderAtMs(REEL_DURATION_MS);
              if (activeRecorder.state !== 'inactive') {
                activeRecorder.stop();
              } else {
                fail(new Error('MediaRecorder stopped before completion.'));
              }
              return;
            }
            renderAtMs(elapsed);
            rafId = requestAnimationFrame(tick);
          } catch (err) {
            fail(err instanceof Error ? err : new Error('Wonder Reel frame capture failed.'));
          }
        };
        rafId = requestAnimationFrame(tick);
      });

      const resolvedMime = videoBlob.type || supportedMime || 'video/mp4';
      return {
        blob: videoBlob,
        mimeType: resolvedMime,
        filename: `fingertip-${slug}-reel.${extensionForMime(resolvedMime)}`,
        kind: 'video',
        durationMs: REEL_DURATION_MS,
      };
    } catch {
      // Fall through cleanly to <120ms PNG specimen card fallback
    } finally {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Ignore recorder stop errors during cleanup
          }
        }
      }
      if (stream) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
      }
    }
  }

  drawStaticFallbackCard(ctx, plate, geometries, photoImg, qrResult.data, shareUrl, locale);
  const pngBlob = await canvasToPngBlob(canvas);
  return {
    blob: pngBlob,
    mimeType: 'image/png',
    filename: `fingertip-${slug}-plate.png`,
    kind: 'image',
    durationMs: 0,
  };
}

export function downloadWonderReel(result: WonderReelResult): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const objectUrl = URL.createObjectURL(result.blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = result.filename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  globalThis.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 5_000);
}
