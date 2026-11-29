import {
  TACTILE_CONSTANTS,
  type AppLocale,
  type SemanticRegion,
  type SvgPoint,
  type SvgViewBox,
  type TactilePlate,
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

const CLOCK_BEARING_EXACT_REGEX = /^(1[0-2]|[1-9])\s*(?:o['\u2019\-\s]?clock|uhr)$/i;
const CLOCK_BEARING_CENTER_REGEX = /^(?:center|centre|mitte)$/i;
const CLOCK_BEARING_INLINE_REGEX = /\b(1[0-2]|[1-9])\s*o['\u2019\-\s]clock\b/gi;
const LEADING_LABEL_DELIMITERS = new Set(['.', ':', ',', '-', '\u2013', '\u2014']);

function ensureSpokenSentenceEnding(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const last = trimmed.at(-1);
  if (last === '.' || last === '?') {
    return trimmed;
  }
  return `${trimmed}.`;
}

/**
 * Normalizes and localizes clock-face bearing cues (`"11 o clock"`, `"11 o'clock"`,
 * `"11 o-clock"`, `"11 Uhr"`, `"center"`, `"Mitte"`) for clean EN/DE speech.
 */
export function localizeClockBearing(
  bearing: string | undefined,
  locale: AppLocale
): string | undefined {
  const trimmed = bearing?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (CLOCK_BEARING_CENTER_REGEX.test(trimmed)) {
    return locale === 'de' ? 'Mitte' : 'center';
  }
  const exactMatch = CLOCK_BEARING_EXACT_REGEX.exec(trimmed);
  if (exactMatch?.[1]) {
    return locale === 'de' ? `${exactMatch[1]} Uhr` : `${exactMatch[1]} o'clock`;
  }
  return trimmed.replace(CLOCK_BEARING_INLINE_REGEX, (_full, hour: string) =>
    locale === 'de' ? `${hour} Uhr` : `${hour} o'clock`
  );
}

/**
 * Formats crisp non-stuttering region speech by stripping any duplicate leading `label`
 * (case-insensitive, followed by optional `[.:,–—-]` + whitespace) from `desc` and
 * localizing any optional `bearingCue`.
 */
export function formatRegionSpokenText(
  label: string,
  desc: string,
  locale: AppLocale,
  bearingCue?: string
): string {
  const cleanLabel = sanitizeCalloutLabel(label);
  let cleanDesc = desc.replace(/!+/g, '.').trim();

  if (cleanLabel.length > 0 && cleanDesc.toLowerCase().startsWith(cleanLabel.toLowerCase())) {
    const remainder = cleanDesc.slice(cleanLabel.length);
    if (remainder.length === 0) {
      cleanDesc = '';
    } else {
      const firstChar = remainder.charAt(0);
      if (LEADING_LABEL_DELIMITERS.has(firstChar)) {
        cleanDesc = remainder.slice(1).trimStart();
      } else if (/\s/.test(firstChar)) {
        const afterSpace = remainder.trimStart();
        if (afterSpace.length > 0 && LEADING_LABEL_DELIMITERS.has(afterSpace.charAt(0))) {
          cleanDesc = afterSpace.slice(1).trimStart();
        } else {
          cleanDesc = afterSpace;
        }
      }
    }
  }

  const localizedBearing = localizeClockBearing(bearingCue, locale);
  const parts: string[] = [];
  if (cleanLabel.length > 0) {
    parts.push(ensureSpokenSentenceEnding(cleanLabel));
  }
  if (localizedBearing) {
    parts.push(ensureSpokenSentenceEnding(localizedBearing));
  }
  if (cleanDesc.length > 0) {
    parts.push(ensureSpokenSentenceEnding(cleanDesc));
  }
  return parts.join(' ');
}

const CARDIAC_FLOW_RULES: ReadonlyArray<readonly [number, readonly string[]]> = [
  [0, ['vena cava', 'hohlvene']],
  [1, ['right atrium', 'rechter vorhof']],
  [2, ['right ventricle', 'rechte herzkammer', 'rechte kammer']],
  [3, ['pulmonary', 'lungenarterie', 'lungen']],
  [4, ['left atrium', 'linker vorhof']],
  [5, ['left ventricle', 'linke herzkammer', 'linke kammer']],
  [6, ['aortic valve', 'aortenklappe', 'valve', 'klappe']],
  [7, ['aorta']],
  [8, ['septum', 'herzscheidewand', 'scheidewand']],
];

export function isHazardRegion(region: SemanticRegion): boolean {
  return (
    region.role === 'hazard_hot' ||
    region.role === 'hazard_spill' ||
    region.hazardLevel === 'hot' ||
    region.hazardLevel === 'caution'
  );
}

function getCardiacFlowRank(region: SemanticRegion): number {
  const haystack = `${region.id} ${region.label} ${region.labelDe ?? ''}`.toLowerCase();
  for (const [rank, needles] of CARDIAC_FLOW_RULES) {
    for (const needle of needles) {
      if (haystack.includes(needle)) {
        return rank;
      }
    }
  }
  return 99;
}

function clockwiseAngleFrom12(point: SvgPoint, center: SvgPoint): number {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  // SVG Y grows downward: 12 o'clock (dx=0, dy<0) maps to 0 deg, increasing clockwise.
  return ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
}

function compareInvalidCentroids(a: SemanticRegion, b: SemanticRegion): number | null {
  const aValid = isFiniteSvgPoint(a.centroid);
  const bValid = isFiniteSvgPoint(b.centroid);
  if (!aValid && !bValid) {
    return a.id.localeCompare(b.id);
  }
  if (!aValid) {
    return 1;
  }
  if (!bValid) {
    return -1;
  }
  return null;
}

function compareReadingSweep(a: SemanticRegion, b: SemanticRegion, viewBox: SvgViewBox): number {
  const invalidCmp = compareInvalidCentroids(a, b);
  if (invalidCmp !== null) {
    return invalidCmp;
  }
  const vbHeight = Number.isFinite(viewBox.height) && viewBox.height > 0 ? viewBox.height : 800;
  const vbY = Number.isFinite(viewBox.y) ? viewBox.y : 0;
  const rowBand = Math.max(16, vbHeight / 6);
  const rowA = Math.floor((a.centroid.y - vbY) / rowBand);
  const rowB = Math.floor((b.centroid.y - vbY) / rowBand);
  if (rowA !== rowB) {
    return rowA - rowB;
  }
  if (a.centroid.x !== b.centroid.x) {
    return a.centroid.x - b.centroid.x;
  }
  if (a.centroid.y !== b.centroid.y) {
    return a.centroid.y - b.centroid.y;
  }
  return a.id.localeCompare(b.id);
}

function compareClockwiseFrom12(a: SemanticRegion, b: SemanticRegion, center: SvgPoint): number {
  const invalidCmp = compareInvalidCentroids(a, b);
  if (invalidCmp !== null) {
    return invalidCmp;
  }
  const angleA = clockwiseAngleFrom12(a.centroid, center);
  const angleB = clockwiseAngleFrom12(b.centroid, center);
  if (Math.abs(angleA - angleB) > 0.5) {
    return angleA - angleB;
  }
  const distA = Math.hypot(a.centroid.x - center.x, a.centroid.y - center.y);
  const distB = Math.hypot(b.centroid.x - center.x, b.centroid.y - center.y);
  if (Math.abs(distA - distB) > 0.5) {
    return distA - distB;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Perceptually congruent semantic tree ordering (Benthic, ACM ASSETS '25).
 * Orders regions by domain/perceptual structure rather than raw SVG paint order
 * and enriches missing neighborHint / clockBearing cues from valid centroids.
 */
export function sortRegionsPerceptually(
  plate: TactilePlate,
  regions?: readonly SemanticRegion[],
  locale?: AppLocale
): SemanticRegion[] {
  const input = (regions ?? plate.livingAid.regions).filter((r) => r.role !== 'non_rendered');
  if (input.length === 0) {
    return [];
  }

  const vb: SvgViewBox = {
    x: Number.isFinite(plate.viewBox.x) ? plate.viewBox.x : 0,
    y: Number.isFinite(plate.viewBox.y) ? plate.viewBox.y : 0,
    width: Number.isFinite(plate.viewBox.width) && plate.viewBox.width > 0 ? plate.viewBox.width : 800,
    height: Number.isFinite(plate.viewBox.height) && plate.viewBox.height > 0 ? plate.viewBox.height : 800,
  };
  const viewBoxCenter: SvgPoint = {
    x: vb.x + vb.width / 2,
    y: vb.y + vb.height / 2,
  };

  const validCentroids = input.map((r) => r.centroid).filter(isFiniteSvgPoint);
  const plateCentroid: SvgPoint =
    validCentroids.length > 0
      ? {
          x: validCentroids.reduce((sum, pt) => sum + pt.x, 0) / validCentroids.length,
          y: validCentroids.reduce((sum, pt) => sum + pt.y, 0) / validCentroids.length,
        }
      : viewBoxCenter;

  let isLinearVertical = false;
  if (validCentroids.length >= 2) {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const pt of validCentroids) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    isLinearVertical =
      spanX < Math.max(24, vb.width * 0.16) && spanY >= Math.max(24, vb.height * 0.2);
  }

  const mode = plate.livingAid.mode;
  const sorted = [...input].sort((a, b) => {
    switch (mode) {
      case 'cardiac': {
        const rankA = getCardiacFlowRank(a);
        const rankB = getCardiacFlowRank(b);
        if (rankA !== rankB) {
          return rankA - rankB;
        }
        return compareReadingSweep(a, b, vb);
      }
      case 'braille':
      case 'chart': {
        const invalidCmp = compareInvalidCentroids(a, b);
        if (invalidCmp !== null) {
          return invalidCmp;
        }
        if (a.centroid.x !== b.centroid.x) {
          return a.centroid.x - b.centroid.x;
        }
        if (a.centroid.y !== b.centroid.y) {
          return a.centroid.y - b.centroid.y;
        }
        return a.id.localeCompare(b.id);
      }
      case 'strings': {
        const invalidCmp = compareInvalidCentroids(a, b);
        if (invalidCmp !== null) {
          return invalidCmp;
        }
        if (a.centroid.y !== b.centroid.y) {
          return a.centroid.y - b.centroid.y;
        }
        if (a.centroid.x !== b.centroid.x) {
          return a.centroid.x - b.centroid.x;
        }
        return a.id.localeCompare(b.id);
      }
      case 'hazard_scene': {
        const hazA = isHazardRegion(a) ? 0 : 1;
        const hazB = isHazardRegion(b) ? 0 : 1;
        if (hazA !== hazB) {
          return hazA - hazB;
        }
        return compareClockwiseFrom12(a, b, viewBoxCenter);
      }
      case 'map':
      case 'static':
      default: {
        if (isLinearVertical) {
          const invalidCmp = compareInvalidCentroids(a, b);
          if (invalidCmp !== null) {
            return invalidCmp;
          }
          if (a.centroid.y !== b.centroid.y) {
            return a.centroid.y - b.centroid.y;
          }
          if (a.centroid.x !== b.centroid.x) {
            return a.centroid.x - b.centroid.x;
          }
          return a.id.localeCompare(b.id);
        }
        return compareClockwiseFrom12(a, b, plateCentroid);
      }
    }
  });

  const isGerman = (locale ?? (plate.language === 'de' ? 'de' : 'en')) === 'de';

  return sorted.map((region) => {
    if (!isFiniteSvgPoint(region.centroid)) {
      return region;
    }

    const existingHint = region.neighborHint?.trim() ?? '';
    const existingBearing = region.clockBearing?.trim() ?? '';
    let nextHint = existingHint;
    let nextBearing = existingBearing;

    if (nextBearing.length === 0) {
      const centerBearing = computeClockBearing(viewBoxCenter, region.centroid, vb);
      nextBearing =
        centerBearing.distanceNorm < 0.06
          ? isGerman
            ? 'Mitte'
            : 'center'
          : isGerman
            ? centerBearing.labelDe
            : centerBearing.labelEn;
    }

    if (nextHint.length === 0 && sorted.length >= 2) {
      let nearestAnchor: SemanticRegion | null = null;
      let nearestDist = Number.POSITIVE_INFINITY;
      for (const candidate of sorted) {
        if (candidate.id === region.id || !isFiniteSvgPoint(candidate.centroid)) {
          continue;
        }
        const dist = Math.hypot(
          region.centroid.x - candidate.centroid.x,
          region.centroid.y - candidate.centroid.y
        );
        if (dist > 1 && dist < nearestDist) {
          nearestDist = dist;
          nearestAnchor = candidate;
        }
      }

      if (nearestAnchor) {
        const anchorLabel = isGerman
          ? (nearestAnchor.labelDe ?? nearestAnchor.label)
          : nearestAnchor.label;
        const rel = computeClockBearing(nearestAnchor.centroid, region.centroid, vb);
        nextHint = isGerman
          ? `${rel.labelDe} von ${anchorLabel}`
          : `${rel.labelEn} of ${anchorLabel}`;
      }
    }

    if (nextHint === existingHint && nextBearing === existingBearing) {
      return region;
    }

    return {
      ...region,
      ...(nextHint.length > 0 ? { neighborHint: nextHint } : {}),
      ...(nextBearing.length > 0 ? { clockBearing: nextBearing } : {}),
    };
  });
}
