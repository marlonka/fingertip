import {
  TACTILE_CONSTANTS,
  type AppLocale,
  type SemanticRegion,
  type SvgPoint,
  type SvgViewBox,
} from '@fingertip/shared';

export interface ClockBearing {
  readonly hour: number;
  readonly labelEn: string;
  readonly labelDe: string;
  readonly distanceSvg: number;
  readonly distanceNorm: number;
}

export interface SonoiceSignal {
  readonly rateHz: number;
  readonly proximity: number;
  readonly pan: number;
}

export type FrameEdge = 'left' | 'right' | 'top' | 'bottom';

export function computeClockBearing(
  from: SvgPoint,
  to: SvgPoint,
  viewBox: SvgViewBox
): ClockBearing {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distanceSvg = Math.hypot(dx, dy);
  const diag = Math.max(1, Math.hypot(viewBox.width, viewBox.height));
  const distanceNorm = Math.min(1, distanceSvg / diag);

  // SVG Y grows downward: straight up (dx=0, dy<0) is 0 deg => 12 o'clock.
  const angleRad = Math.atan2(dx, -dy);
  const angleDeg = ((angleRad * 180) / Math.PI + 360) % 360;
  const rawHour = Math.round(angleDeg / 30) % 12;
  const hour = rawHour === 0 ? 12 : rawHour;

  return {
    hour,
    labelEn: `${String(hour)} o'clock`,
    labelDe: `${String(hour)} Uhr`,
    distanceSvg,
    distanceNorm,
  };
}

export function formatCompassHint(
  target: SemanticRegion,
  from: SvgPoint,
  viewBox: SvgViewBox,
  locale: AppLocale
): string {
  const label = locale === 'de' ? (target.labelDe ?? target.label) : target.label;
  const bearing = computeClockBearing(from, target.centroid, viewBox);

  if (bearing.distanceNorm < 0.06) {
    return locale === 'de'
      ? `${label}. Direkt unter deinem Finger.`
      : `${label}. Directly under your finger.`;
  }

  if (locale === 'de') {
    const distanceWord =
      bearing.distanceNorm < 0.22
        ? 'nah'
        : bearing.distanceNorm < 0.5
          ? 'mittlere Distanz'
          : 'weiter außen';
    return `${label}. ${bearing.labelDe}, ${distanceWord}.`;
  }

  const distanceWord =
    bearing.distanceNorm < 0.22
      ? 'close'
      : bearing.distanceNorm < 0.5
        ? 'mid-distance'
        : 'farther out';
  return `${label}. ${bearing.labelEn}, ${distanceWord}.`;
}

/**
 * Sonoice parking-sensor sonar rate: 1.5 Hz when distant up to 12 Hz on target lock.
 */
export function computeSonoiceSignal(
  from: SvgPoint,
  target: SvgPoint,
  viewBox: SvgViewBox
): SonoiceSignal {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const diag = Math.max(1, Math.hypot(viewBox.width, viewBox.height));
  const distNorm = Math.min(1, Math.hypot(dx, dy) / diag);
  const proximity = Math.max(0, 1 - distNorm);
  // Exponential feel so approaching the last 20% tightens rapidly.
  const shaped = Math.pow(proximity, 1.8);
  const rateHz = 1.5 + shaped * (12.0 - 1.5);
  const pan = Math.min(0.85, Math.max(-0.85, dx / Math.max(1, viewBox.width * 0.45)));

  return {
    rateHz,
    proximity,
    pan,
  };
}

/**
 * Detects whether a pointer lies inside the bezel dead-zone gutter (36px X / 18px Y),
 * preventing Android/iOS OS swipe-back gestures and triggering a 90Hz frame knock.
 */
export function detectBezelEdge(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>
): FrameEdge | null {
  const gutterX = Math.min(TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_X_PX, rect.width * 0.14);
  const gutterY = Math.min(TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_Y_PX, rect.height * 0.1);

  if (clientX <= rect.left + gutterX) {
    return 'left';
  }
  if (clientX >= rect.right - gutterX) {
    return 'right';
  }
  if (clientY <= rect.top + gutterY) {
    return 'top';
  }
  if (clientY >= rect.bottom - gutterY) {
    return 'bottom';
  }
  return null;
}

export function computePxPerMm(deviceShortEdgeMm: number): number {
  const safeMm = Number.isFinite(deviceShortEdgeMm)
    ? Math.min(260, Math.max(40, deviceShortEdgeMm))
    : TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
  if (typeof window === 'undefined') {
    return 390 / safeMm;
  }
  const shortPx = Math.max(240, Math.min(window.innerWidth, window.innerHeight));
  return shortPx / safeMm;
}

/**
 * Zoom-compensated magnetic edge rail half-width in SVG units
 * (keeps the physical 2.0 mm corridor invariant under 1x–8x viewBox zoom).
 */
export function computeEdgeRailHalfWidthSvg(
  svgRectWidth: number,
  activeViewBoxWidth: number,
  deviceShortEdgeMm: number
): number {
  const pxPerMm = computePxPerMm(deviceShortEdgeMm);
  const safeRectW = Math.max(1, svgRectWidth);
  const safeVbW = Math.max(1, activeViewBoxWidth);
  return TACTILE_CONSTANTS.EDGE_RAIL_HALF_WIDTH_MM * pxPerMm * (safeVbW / safeRectW);
}

/**
 * Zoom-compensated active line-tracing width (Palani, Fink & Giudice 4.0 mm) in SVG units.
 */
export function computeOpenStrokeTraceWidthSvg(
  svgRectWidth: number,
  activeViewBoxWidth: number,
  deviceShortEdgeMm: number
): number {
  const pxPerMm = computePxPerMm(deviceShortEdgeMm);
  const safeRectW = Math.max(1, svgRectWidth);
  const safeVbW = Math.max(1, activeViewBoxWidth);
  return TACTILE_CONSTANTS.OPEN_STROKE_TRACE_WIDTH_MM * pxPerMm * (safeVbW / safeRectW);
}
