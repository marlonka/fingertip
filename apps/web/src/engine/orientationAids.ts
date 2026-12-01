import {
  TACTILE_CONSTANTS,
  type AppLocale, type SemanticRegion, type SvgPoint, type SvgViewBox, type TactilePlate,
} from '@fingertip/shared';
import { isFiniteSvgPoint, normalizeViewBox } from './svgGeom';

export interface ClockBearing {
  readonly hour: number;
  readonly labelEn: string;
  readonly labelDe: string;
  readonly distanceSvg: number;
  readonly distanceNorm: number;
}
export type FrameEdge = 'left' | 'right' | 'top' | 'bottom';

const CLOCK_EXACT_RE = /^(1[0-2]|[1-9])\s*(?:o['\u2019\-\s]?clock|uhr)$/i;
const CLOCK_CENTER_RE = /^(?:center|centre|mitte)$/i;
const CLOCK_INLINE_RE = /\b(1[0-2]|[1-9])\s*o['\u2019\-\s]clock\b/gi;
const LEADING_DELIMITERS = new Set(['.', ':', ',', '-', '\u2013', '\u2014']);
const CARDIAC_ORDER: ReadonlyArray<readonly string[]> = [
  ['vena cava'], ['right atrium'], ['right ventricle'], ['pulmonary'],
  ['left atrium'], ['left ventricle'], ['aortic valve', 'valve'], ['aorta'], ['septum'],
];

const clockwiseDeg = (dx: number, dy: number): number => ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
const sanitizeLabel = (raw: string): string => raw.replace(/!+/g, '').replace(/\.+$/g, '').trim();
const ensureSentence = (s: string): string => {
  const t = s.trim();
  return !t ? '' : t.endsWith('.') || t.endsWith('?') ? t : `${t}.`;
};

export function computeClockBearing(from: SvgPoint, to: SvgPoint, viewBox: SvgViewBox): ClockBearing {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distanceSvg = Math.hypot(dx, dy);
  const rawHour = Math.round(clockwiseDeg(dx, dy) / 30) % 12;
  const hour = rawHour === 0 ? 12 : rawHour;
  const labelEn = `${String(hour)} o'clock`;
  return {
    hour, labelEn, labelDe: labelEn, distanceSvg,
    distanceNorm: Math.min(1, distanceSvg / Math.max(1, Math.hypot(viewBox.width, viewBox.height))),
  };
}

export function formatAroundMeCallout(
  regions: readonly SemanticRegion[], activeRegion: SemanticRegion | null,
  fromPoint: SvgPoint, viewBox: SvgViewBox, _locale: AppLocale = 'en'
): string {
  const empty = 'No named regions mapped on this plate.';
  if (regions.length === 0) return empty;
  const valid = regions.filter((r) => r.role !== 'non_rendered' && isFiniteSvgPoint(r.centroid));
  if (valid.length === 0 && !activeRegion) return empty;

  const vb = normalizeViewBox(viewBox);
  const origin: SvgPoint = isFiniteSvgPoint(fromPoint) ? fromPoint : { x: vb.x + vb.width / 2, y: vb.y + vb.height / 2 };
  const seen = new Set<string>();
  const nearest = valid
    .filter((r) => r.id !== activeRegion?.id)
    .map((region) => ({ region, dist: Math.hypot(region.centroid.x - origin.x, region.centroid.y - origin.y) }))
    .sort((a, b) => a.dist - b.dist || a.region.id.localeCompare(b.region.id))
    .filter(({ region }) => (seen.has(region.id) ? false : (seen.add(region.id), true)))
    .slice(0, 3);

  const labelOf = (r: SemanticRegion): string => sanitizeLabel(r.label) || r.id;
  const prefix = activeRegion ? `On ${labelOf(activeRegion)}.` : 'Open canvas.';
  const parts = nearest.map(({ region }) => `${computeClockBearing(origin, region.centroid, vb).labelEn}: ${labelOf(region)}.`);
  return parts.length > 0 ? `${prefix} ${parts.join(' ')}` : prefix;
}

export function detectBezelEdge(
  clientX: number, clientY: number, rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>
): FrameEdge | null {
  const gx = Math.min(TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_X_PX, rect.width * 0.14);
  const gy = Math.min(TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_Y_PX, rect.height * 0.1);
  if (clientX <= rect.left + gx) return 'left';
  if (clientX >= rect.right - gx) return 'right';
  if (clientY <= rect.top + gy) return 'top';
  if (clientY >= rect.bottom - gy) return 'bottom';
  return null;
}

export function computePxPerMm(deviceShortEdgeMm: number): number {
  const safeMm = Number.isFinite(deviceShortEdgeMm)
    ? Math.min(260, Math.max(40, deviceShortEdgeMm))
    : TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
  return (typeof window === 'undefined' ? 390 : Math.max(240, Math.min(window.innerWidth, window.innerHeight))) / safeMm;
}

export function localizeClockBearing(bearing: string | undefined, _locale: AppLocale = 'en'): string | undefined {
  const trimmed = bearing?.trim();
  if (!trimmed) return undefined;
  if (CLOCK_CENTER_RE.test(trimmed)) return 'center';
  const match = CLOCK_EXACT_RE.exec(trimmed);
  return match?.[1] ? `${match[1]} o'clock` : trimmed.replace(CLOCK_INLINE_RE, (_f, h: string) => `${h} o'clock`);
}

export function formatRegionSpokenText(label: string, desc: string, _locale: AppLocale = 'en', bearingCue?: string): string {
  const cleanLabel = sanitizeLabel(label);
  let cleanDesc = desc.replace(/!+/g, '.').trim();
  if (cleanLabel && cleanDesc.toLowerCase().startsWith(cleanLabel.toLowerCase())) {
    const rest = cleanDesc.slice(cleanLabel.length);
    if (!rest) cleanDesc = '';
    else if (LEADING_DELIMITERS.has(rest[0]!) || /\s/.test(rest[0]!)) {
      const tr = rest.trimStart();
      cleanDesc = tr && LEADING_DELIMITERS.has(tr[0]!) ? tr.slice(1).trimStart() : tr;
    }
  }
  return [cleanLabel, localizeClockBearing(bearingCue, 'en') ?? '', cleanDesc].filter(Boolean).map(ensureSentence).join(' ');
}

export const isHazardRegion = (r: SemanticRegion): boolean =>
  r.role === 'hazard_hot' || r.role === 'hazard_spill' || r.hazardLevel === 'hot' || r.hazardLevel === 'caution';

const compareInvalid = (a: SemanticRegion, b: SemanticRegion): number | null => {
  const av = isFiniteSvgPoint(a.centroid);
  const bv = isFiniteSvgPoint(b.centroid);
  return !av && !bv ? a.id.localeCompare(b.id) : !av ? 1 : !bv ? -1 : null;
};

const compareAxis = (a: SemanticRegion, b: SemanticRegion, p: 'x' | 'y'): number => {
  const inv = compareInvalid(a, b);
  if (inv !== null) return inv;
  const s = p === 'x' ? 'y' : 'x';
  return a.centroid[p] - b.centroid[p] || a.centroid[s] - b.centroid[s] || a.id.localeCompare(b.id);
};

const compareSweep = (a: SemanticRegion, b: SemanticRegion, vb: SvgViewBox): number => {
  const inv = compareInvalid(a, b);
  if (inv !== null) return inv;
  const band = Math.max(16, vb.height / 6);
  return Math.floor((a.centroid.y - vb.y) / band) - Math.floor((b.centroid.y - vb.y) / band)
    || a.centroid.x - b.centroid.x || a.centroid.y - b.centroid.y || a.id.localeCompare(b.id);
};

const compareClockwise = (a: SemanticRegion, b: SemanticRegion, c: SvgPoint): number => {
  const inv = compareInvalid(a, b);
  if (inv !== null) return inv;
  const ad = clockwiseDeg(a.centroid.x - c.x, a.centroid.y - c.y) - clockwiseDeg(b.centroid.x - c.x, b.centroid.y - c.y);
  if (Math.abs(ad) > 0.5) return ad;
  const dd = Math.hypot(a.centroid.x - c.x, a.centroid.y - c.y) - Math.hypot(b.centroid.x - c.x, b.centroid.y - c.y);
  return Math.abs(dd) > 0.5 ? dd : a.id.localeCompare(b.id);
};

const cardiacRank = (r: SemanticRegion): number => {
  const hay = `${r.id} ${r.label}`.toLowerCase();
  const idx = CARDIAC_ORDER.findIndex((needles) => needles.some((n) => hay.includes(n)));
  return idx >= 0 ? idx : 99;
};

export function sortRegionsPerceptually(
  plate: TactilePlate, regions?: readonly SemanticRegion[], _locale?: AppLocale
): SemanticRegion[] {
  const input = (regions ?? plate.livingAid.regions).filter((r) => r.role !== 'non_rendered');
  if (input.length === 0) return [];
  const vb = normalizeViewBox(plate.viewBox);
  const vbCenter: SvgPoint = { x: vb.x + vb.width / 2, y: vb.y + vb.height / 2 };
  const pts = input.map((r) => r.centroid).filter(isFiniteSvgPoint);
  const plateCenter: SvgPoint = pts.length > 0
    ? { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length }
    : vbCenter;

  const isLinearVertical = pts.length >= 2 &&
    Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)) < Math.max(24, vb.width * 0.16) &&
    Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y)) >= Math.max(24, vb.height * 0.2);

  const mode = plate.livingAid.mode;
  const sorted = [...input].sort((a, b) => {
    switch (mode) {
      case 'cardiac': return cardiacRank(a) - cardiacRank(b) || compareSweep(a, b, vb);
      case 'braille': case 'chart': return compareAxis(a, b, 'x');
      case 'strings': return compareAxis(a, b, 'y');
      case 'hazard_scene': return (isHazardRegion(a) ? 0 : 1) - (isHazardRegion(b) ? 0 : 1) || compareClockwise(a, b, vbCenter);
      default: return isLinearVertical ? compareAxis(a, b, 'y') : compareClockwise(a, b, plateCenter);
    }
  });

  return sorted.map((region) => {
    if (!isFiniteSvgPoint(region.centroid)) return region;
    const origHint = region.neighborHint?.trim() ?? '';
    const origBearing = region.clockBearing?.trim() ?? '';
    let nextBearing = origBearing;
    let nextHint = origHint;
    if (!nextBearing) {
      const cb = computeClockBearing(vbCenter, region.centroid, vb);
      nextBearing = cb.distanceNorm < 0.06 ? 'center' : cb.labelEn;
    }
    if (!nextHint && sorted.length >= 2) {
      let anchor: SemanticRegion | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (const c of sorted) {
        if (c.id === region.id || !isFiniteSvgPoint(c.centroid)) continue;
        const d = Math.hypot(region.centroid.x - c.centroid.x, region.centroid.y - c.centroid.y);
        if (d > 1 && d < bestDist) { bestDist = d; anchor = c; }
      }
      if (anchor) nextHint = `${computeClockBearing(anchor.centroid, region.centroid, vb).labelEn} of ${anchor.label}`;
    }
    return nextHint === origHint && nextBearing === origBearing
      ? region
      : { ...region, ...(nextHint ? { neighborHint: nextHint } : {}), ...(nextBearing ? { clockBearing: nextBearing } : {}) };
  });
}
