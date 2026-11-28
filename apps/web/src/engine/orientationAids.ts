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

function isFiniteSvgPoint(point: SvgPoint | null | undefined): point is SvgPoint {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y));
}

function sanitizeCalloutLabel(raw: string): string {
  return raw.replace(/!+/g, '').replace(/\.+$/g, '').trim();
}

function resolveRegionCalloutLabel(region: SemanticRegion, locale: AppLocale): string {
  const localized = locale === 'de' ? (region.labelDe ?? region.label) : region.label;
  return sanitizeCalloutLabel(localized) || sanitizeCalloutLabel(region.label) || region.id;
}

/**
 * VoiceVista / Microsoft Soundscape spatial "Around Me" callout:
 * announces current position plus up to 3 nearest distinct neighbor regions by clock bearing.
 */
export function formatAroundMeCallout(
  regions: readonly SemanticRegion[],
  activeRegion: SemanticRegion | null,
  fromPoint: SvgPoint,
  viewBox: SvgViewBox,
  locale: AppLocale
): string {
  const emptyMessage =
    locale === 'de'
      ? 'Keine benannten Bereiche auf diesem Tastblatt.'
      : 'No named regions mapped on this plate.';

  if (regions.length === 0) {
    return emptyMessage;
  }

  const validRegions = regions.filter(
    (region) => region.role !== 'non_rendered' && isFiniteSvgPoint(region.centroid)
  );
  if (validRegions.length === 0 && !activeRegion) {
    return emptyMessage;
  }

  const safeViewBox: SvgViewBox = {
    x: Number.isFinite(viewBox.x) ? viewBox.x : 0,
    y: Number.isFinite(viewBox.y) ? viewBox.y : 0,
    width: Number.isFinite(viewBox.width) && viewBox.width > 0 ? viewBox.width : 800,
    height: Number.isFinite(viewBox.height) && viewBox.height > 0 ? viewBox.height : 800,
  };
  const origin: SvgPoint = isFiniteSvgPoint(fromPoint)
    ? fromPoint
    : {
        x: safeViewBox.x + safeViewBox.width / 2,
        y: safeViewBox.y + safeViewBox.height / 2,
      };

  const candidates = validRegions
    .filter((region) => region.id !== activeRegion?.id)
    .map((region) => ({
      region,
      distance: Math.hypot(region.centroid.x - origin.x, region.centroid.y - origin.y),
    }))
    .sort((a, b) => {
      if (a.distance !== b.distance) {
        return a.distance - b.distance;
      }
      return a.region.id.localeCompare(b.region.id);
    });

  const nearest: SemanticRegion[] = [];
  const seenIds = new Set<string>();
  for (const item of candidates) {
    if (seenIds.has(item.region.id)) {
      continue;
    }
    seenIds.add(item.region.id);
    nearest.push(item.region);
    if (nearest.length >= 3) {
      break;
    }
  }

  const prefix = activeRegion
    ? locale === 'de'
      ? `Auf ${resolveRegionCalloutLabel(activeRegion, locale)}.`
      : `On ${resolveRegionCalloutLabel(activeRegion, locale)}.`
    : locale === 'de'
      ? 'Freie Fläche.'
      : 'Open canvas.';

  const neighborParts = nearest.map((neighbor) => {
    const bearing = computeClockBearing(origin, neighbor.centroid, safeViewBox);
    const clockLabel = locale === 'de' ? bearing.labelDe : bearing.labelEn;
    const neighborLabel = resolveRegionCalloutLabel(neighbor, locale);
    return `${clockLabel}: ${neighborLabel}.`;
  });

  return neighborParts.length > 0 ? `${prefix} ${neighborParts.join(' ')}` : prefix;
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
