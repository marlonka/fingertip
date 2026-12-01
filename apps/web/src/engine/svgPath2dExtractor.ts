import RBush from 'rbush';
import type { SemanticRegion, SvgBBox, SvgPoint, SvgViewBox } from '@fingertip/shared';
import type { TactileEdgeTier } from './nativeHapticsTypes';
import {
  buildPathIdToRegionMap, isSvgElementNonRendered, resolveElementToRootSvgMatrix, resolveSvgElementRegionId,
} from './svgDomUtils';
import {
  IDENTITY_MATRIX, SVG_GEOMETRY_SELECTOR, applyMatrix, buildGeometrySubpaths, distancePointToSegment,
  getInheritedSvgAttr, isExplicitWhiteColor, isIdentityMatrix, isWhiteOrInvisibleColor, multiplyMatrices,
  parseElementViewBox, parseNumericList, parseSvgPathData, parseTransformAttribute, segmentsIntersect,
  type AffineMatrix,
} from './svgGeom';

export type { TactileEdgeTier } from './nativeHapticsTypes';

export interface TactileEdgeContour {
  readonly id: string; readonly edgeTier: TactileEdgeTier; readonly regionId: string | null;
  readonly points: readonly SvgPoint[]; readonly subpaths: readonly (readonly SvgPoint[])[];
  readonly isClosed: boolean; readonly totalLength: number; readonly strokeWidth: number;
  readonly bbox: SvgBBox; readonly element: Element | null;
}

export interface TactileEdgeHit {
  readonly edgeTier: TactileEdgeTier | null; readonly onOuterEdge: boolean; readonly onInnerEdge: boolean;
  readonly crossedOuter: boolean; readonly crossedInner: boolean; readonly distanceSvg: number;
  readonly outerDistanceSvg: number; readonly innerDistanceSvg: number; readonly contourId: string | null;
  readonly regionId: string | null; readonly contourPoints: readonly SvgPoint[] | null;
  readonly isDetailContour?: boolean;
}

export interface TactileEdgeHitTestOptions { readonly includeDetailContours?: boolean; readonly detailCorridorSvg?: number; }

export interface ExtractedTactileEdges {
  readonly viewBox: SvgViewBox; readonly outerContours: readonly TactileEdgeContour[];
  readonly innerContours: readonly TactileEdgeContour[]; readonly detailContours: readonly TactileEdgeContour[];
  readonly allKeptContours: readonly TactileEdgeContour[]; readonly discardedElements: readonly Element[];
}

interface IndexedEdgeSegment {
  readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number;
  readonly ax: number; readonly ay: number; readonly bx: number; readonly by: number;
  readonly edgeTier: TactileEdgeTier; readonly contourId: string; readonly regionId: string | null;
  readonly contourPoints: readonly SvgPoint[];
}

interface CandidateContour {
  readonly id: string; readonly element: Element; readonly tag: string; readonly regionId: string | null;
  readonly subpaths: SvgPoint[][]; readonly flatPoints: SvgPoint[]; readonly isClosed: boolean;
  readonly isStraightOpenSegment: boolean; readonly totalLength: number; readonly strokeWidth: number;
  readonly hasDarkStroke: boolean; readonly hasVisibleFill: boolean; readonly bbox: SvgBBox;
  readonly bboxArea: number; readonly explicitOuter: boolean; readonly explicitInner: boolean;
  readonly sourceOrder: number;
}

interface TierScan {
  dist: number; best: IndexedEdgeSegment | null;
  crossed: boolean; crossedDist: number; bestCrossed: IndexedEdgeSegment | null;
}

const CLOSED_PATH_END_RE = /[zZ]\s*$/;
const IGNORED_ID_CLASS_RE = /(?:^|[_-\s])(legend|callout|leader|annotation|watermark|canvas[_-]?bg|background|backdrop|grid|tick)(?:$|[_-\s])/i;
const EXPLICIT_OUTER_RE = /(?:outer|silhouette|body[_-]?outline|primary[_-]?contour|frame[_-]?outer)/i;
const EXPLICIT_INNER_RE = /(?:inner|interior|septum|divider|detail|valve|soundhole|bridge)/i;

const MIN_LENGTH_DIAG_FRACTION = 0.04;
const MIN_DETAIL_LENGTH_DIAG_FRACTION = 0.003;
const MAX_OUTER_CONTOURS = 4;
const MAX_EXPLICIT_OUTER_CONTOURS = 20;
const MAX_INNER_CONTOURS = 64;
const MAX_DETAIL_CONTOURS = 256;
const MAX_SCAN_ELEMENTS = 1_000;
const MAX_PATH_COMMANDS = 4_000;
const MAX_SAMPLED_POINTS = 128;

function getEffectiveOpacity(el: Element, root: Element): number {
  let op = 1;
  for (let cur: Element | null = el; cur; cur = cur === root ? null : cur.parentElement) {
    const raw = cur.getAttribute('opacity');
    if (raw !== null) {
      const n = Number.parseFloat(raw);
      if (Number.isFinite(n)) op *= Math.min(1, Math.max(0, n));
    }
  }
  return op;
}

function getElementIdClassChain(el: Element, root: Element): string {
  const parts: string[] = [];
  for (let cur: Element | null = el, hops = 0; cur && hops < 4; hops += 1, cur = cur === root ? null : cur.parentElement) {
    for (const a of ['id', 'class', 'data-role']) { const v = cur.getAttribute(a); if (v) parts.push(v); }
  }
  return parts.join(' ');
}

function resolveRelativeMatrix(el: Element, root: Element): AffineMatrix {
  const rel = resolveElementToRootSvgMatrix(el, root);
  if (rel) {
    const m: AffineMatrix = [rel.a, rel.b, rel.c, rel.d, rel.e, rel.f];
    return isIdentityMatrix(m, 1e-4) ? IDENTITY_MATRIX : m;
  }
  const chain: Element[] = [];
  for (let cur: Element | null = el; cur && cur !== root; cur = cur.parentElement) chain.push(cur);
  let acc: AffineMatrix = IDENTITY_MATRIX;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const tf = chain[i]?.getAttribute('transform');
    if (tf && tf.trim()) acc = multiplyMatrices(acc, parseTransformAttribute(tf));
  }
  return acc;
}

function downsample(pts: readonly SvgPoint[], maxPoints: number): SvgPoint[] {
  if (pts.length <= maxPoints) return [...pts];
  const out: SvgPoint[] = [];
  for (let i = 0, last = pts.length - 1; i < maxPoints; i += 1) out.push(pts[Math.round((i / (maxPoints - 1)) * last)]!);
  return out;
}

const transformSubpaths = (sps: SvgPoint[][], m: AffineMatrix): SvgPoint[][] =>
  isIdentityMatrix(m, 1e-4) ? sps : sps.map((sp) => sp.map((p) => applyMatrix(m, p.x, p.y)));

function sampleElementSubpaths(
  el: Element, root: Element, diag: number
): { subpaths: SvgPoint[][]; isClosed: boolean; isStraightOpenSegment: boolean } | null {
  const tag = el.localName.toLowerCase();
  const relM = resolveRelativeMatrix(el, root);
  const stepSvg = Math.max(2, diag * 0.012);

  if (tag === 'path') {
    const d = el.getAttribute('d');
    if (!d || d.trim().length < 2) return null;
    const trimmed = d.trim();
    const isClosed = CLOSED_PATH_END_RE.test(trimmed);
    const multiMove = (trimmed.match(/[Mm]/g)?.length ?? 0) > 1;
    const isStraight = !isClosed && !multiMove && !/[CcSsQqTtAa]/.test(trimmed) && parseNumericList(trimmed, 8).length <= 4;

    const geomEl = el as Partial<SVGGeometryElement>;
    if (!multiMove && typeof geomEl.getTotalLength === 'function' && typeof geomEl.getPointAtLength === 'function') {
      try {
        const total = geomEl.getTotalLength();
        if (Number.isFinite(total) && total > 0.01) {
          const count = Math.min(MAX_SAMPLED_POINTS, Math.max(16, Math.ceil(total / stepSvg)));
          const sps: SvgPoint[][] = [];
          let cur: SvgPoint[] = [];
          const maxJump = Math.max(stepSvg * 3.8, diag * 0.05);
          for (let i = 0; i <= count; i += 1) {
            const pt = geomEl.getPointAtLength(Math.min(total, (i / count) * total));
            if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
            const prev = cur[cur.length - 1];
            if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) > maxJump) {
              if (cur.length >= 2) sps.push(cur);
              cur = [{ x: pt.x, y: pt.y }];
            } else cur.push({ x: pt.x, y: pt.y });
          }
          if (cur.length >= 2) sps.push(cur);
          if (sps.length > 0) return { subpaths: transformSubpaths(sps, relM), isClosed, isStraightOpenSegment: isStraight };
        }
      } catch { /* Fall through to pure-JS path parser. */ }
    }

    const parsed = parseSvgPathData(trimmed, stepSvg, { maxCommands: MAX_PATH_COMMANDS, maxSubpaths: 128, maxPointsPerSubpath: 2_048, closeEndpoint: true });
    if (parsed.length === 0) return null;
    return {
      subpaths: transformSubpaths(parsed.map((sp) => downsample(sp.points, MAX_SAMPLED_POINTS)), relM),
      isClosed: isClosed || parsed.some((sp) => sp.closed),
      isStraightOpenSegment: isStraight,
    };
  }

  const raw = buildGeometrySubpaths(tag, (n) => el.getAttribute(n), tag === 'polygon' || tag === 'polyline' ? 0 : stepSvg, { maxPointsPerSubpath: 512, closeEndpoint: true });
  if (raw.length === 0) return null;
  const sampled = raw.map((sp) => {
    const ds = downsample(sp.points, MAX_SAMPLED_POINTS);
    if (sp.closed && ds.length >= 2 && Math.hypot(ds[0]!.x - ds[ds.length - 1]!.x, ds[0]!.y - ds[ds.length - 1]!.y) > 1e-3) {
      ds.push({ x: ds[0]!.x, y: ds[0]!.y });
    }
    return ds;
  });
  return {
    subpaths: transformSubpaths(sampled, relM),
    isClosed: raw[0]!.closed,
    isStraightOpenSegment: tag === 'line' || (tag === 'polyline' && raw[0]!.points.length === 2),
  };
}

function measureSubpaths(sps: readonly (readonly SvgPoint[])[]): { totalLength: number; bbox: SvgBBox; flatPoints: SvgPoint[] } {
  let totalLength = 0;
  let minX = Number.POSITIVE_INFINITY; let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY; let maxY = Number.NEGATIVE_INFINITY;
  const flatPoints: SvgPoint[] = [];
  for (const sp of sps) {
    for (let i = 0; i < sp.length; i += 1) {
      const pt = sp[i];
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
      flatPoints.push(pt);
      if (i > 0 && sp[i - 1]) totalLength += Math.hypot(pt.x - sp[i - 1]!.x, pt.y - sp[i - 1]!.y);
    }
  }
  return Number.isFinite(minX)
    ? { totalLength, bbox: { minX, minY, maxX, maxY }, flatPoints }
    : { totalLength: 0, bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, flatPoints: [] };
}

const bboxInterArea = (a: SvgBBox, b: SvgBBox): number =>
  Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));

const median = (vals: readonly number[]): number => {
  if (vals.length === 0) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

const isNearAny = (pt: SvgPoint, targets: readonly SvgPoint[], maxDist: number): boolean =>
  targets.some((t) => Math.hypot(pt.x - t.x, pt.y - t.y) <= maxDist);

function collectAnnotations(root: Element, diag: number): { textAnchors: SvgPoint[]; calloutDots: SvgPoint[] } {
  const textAnchors: SvgPoint[] = [];
  const calloutDots: SvgPoint[] = [];
  for (const el of Array.from(root.querySelectorAll('text'))) {
    if (isSvgElementNonRendered(el, root)) continue;
    let added = false;
    try {
      const box = (el as Partial<SVGGraphicsElement>).getBBox?.();
      if (box && Number.isFinite(box.x) && Number.isFinite(box.y)) {
        textAnchors.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        added = true;
      }
    } catch { /* Fall back to x/y attributes. */ }
    if (!added) {
      const x = Number.parseFloat(el.getAttribute('x') ?? '');
      const y = Number.parseFloat(el.getAttribute('y') ?? '');
      if (Number.isFinite(x) && Number.isFinite(y)) textAnchors.push({ x, y });
    }
  }
  for (const el of Array.from(root.querySelectorAll('circle'))) {
    if (isSvgElementNonRendered(el, root)) continue;
    const [r, cx, cy] = [Number.parseFloat(el.getAttribute('r') ?? '0'), Number.parseFloat(el.getAttribute('cx') ?? ''), Number.parseFloat(el.getAttribute('cy') ?? '')];
    if (Number.isFinite(r) && r > 0 && r <= diag * 0.015 && Number.isFinite(cx) && Number.isFinite(cy)) calloutDots.push({ x: cx, y: cy });
  }
  return { textAnchors, calloutDots };
}

function isCalloutDot(c: CandidateContour, texts: readonly SvgPoint[], leaders: readonly SvgPoint[], diag: number): boolean {
  if (c.tag !== 'circle') return false;
  const r = Math.max(c.bbox.maxX - c.bbox.minX, c.bbox.maxY - c.bbox.minY) / 2;
  if (r > diag * 0.015) return false;
  const ctr: SvgPoint = { x: (c.bbox.minX + c.bbox.maxX) / 2, y: (c.bbox.minY + c.bbox.maxY) / 2 };
  return (leaders.length > 0 && isNearAny(ctr, leaders, diag * 0.02)) ||
    (texts.length > 0 && (isNearAny(ctr, texts, diag * 0.12) || (!c.hasDarkStroke && r <= diag * 0.008)));
}

function areFillStrokeTwins(a: CandidateContour, b: CandidateContour, diag: number): boolean {
  const bTol = Math.max(1.5, diag * 0.003);
  if (
    Math.abs(a.bbox.minX - b.bbox.minX) > bTol || Math.abs(a.bbox.minY - b.bbox.minY) > bTol ||
    Math.abs(a.bbox.maxX - b.bbox.maxX) > bTol || Math.abs(a.bbox.maxY - b.bbox.maxY) > bTol ||
    Math.abs(a.totalLength - b.totalLength) > Math.max(2, Math.max(a.totalLength, b.totalLength) * 0.08)
  ) return false;
  if (a.isClosed && b.isClosed && ((a.hasDarkStroke && !b.hasDarkStroke && b.hasVisibleFill) || (b.hasDarkStroke && !a.hasDarkStroke && a.hasVisibleFill))) {
    return true;
  }
  const [aS, aE, aM] = [a.flatPoints[0], a.flatPoints[a.flatPoints.length - 1], a.flatPoints[Math.floor(a.flatPoints.length / 2)]];
  const [bS, bE, bM] = [b.flatPoints[0], b.flatPoints[b.flatPoints.length - 1], b.flatPoints[Math.floor(b.flatPoints.length / 2)]];
  if (!aS || !aE || !aM || !bS || !bE || !bM) return false;
  const tol = Math.max(2.5, bTol * 2.5);
  const same = Math.hypot(aS.x - bS.x, aS.y - bS.y) <= tol && Math.hypot(aE.x - bE.x, aE.y - bE.y) <= tol;
  const rev = Math.hypot(aS.x - bE.x, aS.y - bE.y) <= tol && Math.hypot(aE.x - bS.x, aE.y - bS.y) <= tol;
  return (same || rev) && Math.hypot(aM.x - bM.x, aM.y - bM.y) <= tol * 1.5;
}

function deduplicateTwins(pool: readonly CandidateContour[], diag: number, discarded: Element[], primaryRef?: readonly CandidateContour[]): CandidateContour[] {
  const kept: CandidateContour[] = [];
  const better = (a: CandidateContour, b: CandidateContour): boolean =>
    a.strokeWidth > b.strokeWidth || (a.strokeWidth === b.strokeWidth && ((a.hasDarkStroke && !b.hasDarkStroke) || (a.explicitOuter && !b.explicitOuter)));
  for (const cand of pool) {
    if (primaryRef?.some((p) => areFillStrokeTwins(cand, p, diag))) { discarded.push(cand.element); continue; }
    const idx = kept.findIndex((e) => areFillStrokeTwins(cand, e, diag));
    if (idx === -1) kept.push(cand);
    else if (better(cand, kept[idx]!)) { discarded.push(kept[idx]!.element); kept[idx] = cand; }
    else discarded.push(cand.element);
  }
  return kept;
}

const toContour = (c: CandidateContour, edgeTier: TactileEdgeTier): TactileEdgeContour => ({
  id: c.id, edgeTier, regionId: c.regionId, points: c.flatPoints, subpaths: c.subpaths,
  isClosed: c.isClosed, totalLength: c.totalLength, strokeWidth: c.strokeWidth, bbox: c.bbox, element: c.element,
});

function rankAndCapDetails(pool: readonly CandidateContour[], maxLen: number, maxSw: number, discarded: Element[]): TactileEdgeContour[] {
  if (pool.length === 0) return [];
  const [sLen, sSw] = [Math.max(1, maxLen), Math.max(1, maxSw)];
  const sc = (c: CandidateContour): number => (c.totalLength / sLen) * 2 + (c.hasDarkStroke ? 0.4 : 0) + (c.strokeWidth > 0 ? Math.min(1, c.strokeWidth / sSw) * 0.5 : 0);
  const ranked = [...pool].sort((a, b) => sc(b) - sc(a) || b.totalLength - a.totalLength || a.sourceOrder - b.sourceOrder);
  for (const dropped of ranked.slice(MAX_DETAIL_CONTOURS)) discarded.push(dropped.element);
  return ranked.slice(0, MAX_DETAIL_CONTOURS).map((c) => toContour(c, 'inner'));
}

function classifyContoursFromRoot(root: Element, fallbackViewBox?: SvgViewBox, regions?: readonly SemanticRegion[]): ExtractedTactileEdges {
  const viewBox = parseElementViewBox(root, fallbackViewBox);
  const diag = Math.max(1, Math.hypot(viewBox.width, viewBox.height));
  const pathMap = buildPathIdToRegionMap(regions);
  const { textAnchors, calloutDots } = collectAnnotations(root, diag);

  const discarded: Element[] = [];
  const leaderEnds: SvgPoint[] = [];
  const rawPrimary: CandidateContour[] = [];
  const rawShort: CandidateContour[] = [];

  const nodes = root.querySelectorAll(SVG_GEOMETRY_SELECTOR);
  for (let i = 0, limit = Math.min(nodes.length, MAX_SCAN_ELEMENTS); i < limit; i += 1) {
    const node = nodes.item(i);
    if (!node || isSvgElementNonRendered(node, root)) continue;
    const idCls = getElementIdClassChain(node, root);
    if (getEffectiveOpacity(node, root) <= 0.05 || IGNORED_ID_CLASS_RE.test(idCls)) { discarded.push(node); continue; }

    const strokeAttr = getInheritedSvgAttr(node, 'stroke', root);
    const fillAttr = getInheritedSvgAttr(node, 'fill', root);
    const swRaw = Number.parseFloat(getInheritedSvgAttr(node, 'stroke-width', root) ?? '0');
    const sOp = Number.parseFloat(getInheritedSvgAttr(node, 'stroke-opacity', root) ?? '1');
    const fOp = Number.parseFloat(getInheritedSvgAttr(node, 'fill-opacity', root) ?? '1');
    const hasDarkStroke = !isWhiteOrInvisibleColor(strokeAttr) && (Number.isFinite(sOp) ? sOp : 1) > 0.08 && (!Number.isFinite(swRaw) || swRaw >= 0);
    const strokeWidth = hasDarkStroke ? (Number.isFinite(swRaw) && swRaw > 0 ? swRaw : 1.5) : 0;
    const hasVisibleFill = !isWhiteOrInvisibleColor(fillAttr) && (Number.isFinite(fOp) ? fOp : 1) > 0.1;
    const tag = node.localName.toLowerCase();

    if ((isExplicitWhiteColor(strokeAttr) && !hasVisibleFill) || (!hasDarkStroke && !hasVisibleFill) || (tag === 'rect' && !hasDarkStroke && (Number.isFinite(fOp) ? fOp : 1) < 0.65)) {
      discarded.push(node);
      continue;
    }

    const sampled = sampleElementSubpaths(node, root, diag);
    if (!sampled || sampled.subpaths.length === 0) { discarded.push(node); continue; }
    const { totalLength, bbox, flatPoints } = measureSubpaths(sampled.subpaths);
    const bboxW = bbox.maxX - bbox.minX;
    const bboxH = bbox.maxY - bbox.minY;
    const fullBox = (tag === 'rect' || (sampled.isClosed && flatPoints.length <= 5)) && bboxW >= viewBox.width * 0.9 && bboxH >= viewBox.height * 0.9;
    if ((fullBox && (!hasDarkStroke || strokeWidth < diag * 0.004)) || totalLength < diag * MIN_DETAIL_LENGTH_DIAG_FRACTION) {
      discarded.push(node);
      continue;
    }

    if (sampled.isStraightOpenSegment) {
      const [sPt, ePt] = [flatPoints[0], flatPoints[flatPoints.length - 1]];
      const shortLeader = textAnchors.length > 0 && totalLength < diag * 0.36;
      const isLeader = Boolean(node.getAttribute('marker-end') || node.getAttribute('marker-start')) ||
        (shortLeader && Boolean((sPt && isNearAny(sPt, textAnchors, diag * 0.11)) || (ePt && isNearAny(ePt, textAnchors, diag * 0.11)))) ||
        (shortLeader && calloutDots.length > 0 && Boolean((sPt && isNearAny(sPt, calloutDots, diag * 0.02)) || (ePt && isNearAny(ePt, calloutDots, diag * 0.02))));
      if (isLeader) { if (sPt) leaderEnds.push(sPt); if (ePt) leaderEnds.push(ePt); discarded.push(node); continue; }
    }

    if (tag === 'rect' && textAnchors.length > 0 && bboxW < viewBox.width * 0.24 && bboxH < viewBox.height * 0.16 &&
        isNearAny({ x: (bbox.minX + bbox.maxX) / 2, y: (bbox.minY + bbox.maxY) / 2 }, textAnchors, diag * 0.12)) {
      discarded.push(node);
      continue;
    }

    const explicitInner = EXPLICIT_INNER_RE.test(idCls);
    const cand: CandidateContour = {
      id: node.getAttribute('id')?.trim() || `edge-${String(i)}`, element: node, tag,
      regionId: resolveSvgElementRegionId(node, pathMap, root), subpaths: sampled.subpaths, flatPoints,
      isClosed: sampled.isClosed, isStraightOpenSegment: sampled.isStraightOpenSegment, totalLength, strokeWidth,
      hasDarkStroke, hasVisibleFill, bbox, bboxArea: Math.max(0, bboxW * bboxH),
      explicitOuter: !explicitInner && EXPLICIT_OUTER_RE.test(idCls), explicitInner, sourceOrder: i,
    };
    (totalLength < diag * MIN_LENGTH_DIAG_FRACTION ? rawShort : rawPrimary).push(cand);
  }

  const dropDots = (list: CandidateContour[]): CandidateContour[] =>
    list.filter((c) => (isCalloutDot(c, textAnchors, leaderEnds, diag) ? (discarded.push(c.element), false) : true));
  const candidates = deduplicateTwins(dropDots(rawPrimary), diag, discarded);
  const shortDetails = deduplicateTwins(dropDots(rawShort), diag, discarded, candidates);

  if (candidates.length === 0) {
    return {
      viewBox, outerContours: [], innerContours: [], allKeptContours: [], discardedElements: discarded,
      detailContours: rankAndCapDetails(shortDetails, Math.max(1, ...shortDetails.map((c) => c.totalLength)), Math.max(1, ...shortDetails.map((c) => c.strokeWidth)), discarded),
    };
  }

  let uMinX = Number.POSITIVE_INFINITY; let uMinY = Number.POSITIVE_INFINITY;
  let uMaxX = Number.NEGATIVE_INFINITY; let uMaxY = Number.NEGATIVE_INFINITY;
  let maxLen = 1;
  const posSw: number[] = [];
  for (const c of candidates) {
    if (c.bbox.minX < uMinX) uMinX = c.bbox.minX;
    if (c.bbox.minY < uMinY) uMinY = c.bbox.minY;
    if (c.bbox.maxX > uMaxX) uMaxX = c.bbox.maxX;
    if (c.bbox.maxY > uMaxY) uMaxY = c.bbox.maxY;
    if (c.totalLength > maxLen) maxLen = c.totalLength;
    if (c.strokeWidth > 0) posSw.push(c.strokeWidth);
  }
  const [uW, uH] = [Math.max(1, uMaxX - uMinX), Math.max(1, uMaxY - uMinY)];
  const unionArea = Math.max(1, uW * uH);
  const [medSw, minSw, maxSw] = [median(posSw), posSw.length ? Math.min(...posSw) : 0, posSw.length ? Math.max(...posSw) : 0];
  const [hx, hy] = [uW * 0.065, uH * 0.065];

  const scored = candidates.map((c) => {
    const hull = { left: c.bbox.minX <= uMinX + hx, right: c.bbox.maxX >= uMaxX - hx, top: c.bbox.minY <= uMinY + hy, bottom: c.bbox.maxY >= uMaxY - hy };
    const hullCount = Number(hull.left) + Number(hull.right) + Number(hull.top) + Number(hull.bottom);
    let enclosed = 0;
    if (c.isClosed && candidates.length > 1) {
      for (const o of candidates) {
        if (o === c) continue;
        const cx = (o.bbox.minX + o.bbox.maxX) / 2;
        const cy = (o.bbox.minY + o.bbox.maxY) / 2;
        if (cx >= c.bbox.minX && cx <= c.bbox.maxX && cy >= c.bbox.minY && cy <= c.bbox.maxY) enclosed += 1;
      }
    }
    const heavyStroke = c.strokeWidth > 0 && c.totalLength >= diag * 0.14 &&
      ((posSw.length >= 3 && medSw > 0 && c.strokeWidth >= medSw * 2) ||
        (posSw.length === 2 && minSw > 0 && c.strokeWidth === maxSw && c.strokeWidth >= minSw * 1.8));
    const bboxAreaRatio = c.bboxArea / unionArea;
    const outerScore = (c.explicitOuter ? 4.2 : 0) + (heavyStroke ? 2.8 : 0) + bboxAreaRatio * 2.5 +
      (c.totalLength / maxLen) * 1.45 + (hullCount / 4) * 1.65 + (candidates.length > 1 ? enclosed / (candidates.length - 1) : 0) * 1.25 +
      (c.isClosed ? 0.35 : 0) - (c.explicitInner ? 2.5 : 0);
    return { cand: c, outerScore, heavyStroke, bboxAreaRatio, hull, hullCount };
  }).sort((a, b) => b.outerScore - a.outerScore || b.cand.totalLength - a.cand.totalLength);

  const outerPicked: typeof scored = [];
  const outerIds = new Set<string>();
  const primary = scored[0];
  if (primary) { outerPicked.push(primary); outerIds.add(primary.cand.id); }
  const primaryWhole = Boolean(primary) && (primary!.bboxAreaRatio >= 0.72 || (primary!.hullCount >= 4 && primary!.cand.isClosed && primary!.bboxAreaRatio >= 0.52));

  for (let i = 1; i < scored.length; i += 1) {
    const e = scored[i]!;
    if (outerIds.has(e.cand.id)) continue;
    if ((e.cand.explicitOuter || e.heavyStroke) && outerPicked.length < MAX_EXPLICIT_OUTER_CONTOURS) {
      outerPicked.push(e); outerIds.add(e.cand.id);
    } else if (outerPicked.length < MAX_OUTER_CONTOURS && primary && !e.cand.explicitInner && !primaryWhole) {
      const coversNew = (e.hull.left && !primary.hull.left) || (e.hull.right && !primary.hull.right) || (e.hull.top && !primary.hull.top) || (e.hull.bottom && !primary.hull.bottom);
      if (coversNew && bboxInterArea(e.cand.bbox, primary.cand.bbox) / Math.max(1, e.cand.bboxArea) < 0.5 && e.cand.totalLength >= primary.cand.totalLength * 0.28) {
        outerPicked.push(e); outerIds.add(e.cand.id);
      }
    }
  }

  const scoredInner = scored
    .filter((e) => !outerIds.has(e.cand.id))
    .map(({ cand: c }) => ({
      cand: c,
      score: (c.totalLength / maxLen) * 2.5 + (Math.hypot(c.bbox.maxX - c.bbox.minX, c.bbox.maxY - c.bbox.minY) / diag) * 1.1 +
        (maxSw > 0 ? c.strokeWidth / maxSw : 0.4) * 0.75 + (c.regionId !== null ? 0.35 : 0) + (c.explicitInner ? 0.65 : 0),
    }))
    .sort((a, b) => b.score - a.score || b.cand.totalLength - a.cand.totalLength);

  const outerContours = outerPicked.map((e) => toContour(e.cand, 'outer'));
  const innerContours = scoredInner.slice(0, MAX_INNER_CONTOURS).map((x) => toContour(x.cand, 'inner'));
  const detailContours = rankAndCapDetails([...scoredInner.slice(MAX_INNER_CONTOURS).map((x) => x.cand), ...shortDetails], maxLen, maxSw, discarded);
  return { viewBox, outerContours, innerContours, detailContours, allKeptContours: [...outerContours, ...innerContours], discardedElements: discarded };
}

export function extractTactileEdgeContours(
  svgSource: SVGSVGElement | string, fallbackViewBox?: SvgViewBox, regions?: readonly SemanticRegion[]
): ExtractedTactileEdges {
  const empty = (): ExtractedTactileEdges => ({
    viewBox: fallbackViewBox ?? { x: 0, y: 0, width: 800, height: 800 },
    outerContours: [], innerContours: [], detailContours: [], allKeptContours: [], discardedElements: [],
  });
  if (typeof svgSource !== 'string') return classifyContoursFromRoot(svgSource, fallbackViewBox, regions);
  if (typeof DOMParser === 'undefined' || !svgSource.trim()) return empty();
  try {
    const doc = new DOMParser().parseFromString(svgSource, 'image/svg+xml');
    const root = doc.documentElement;
    return doc.querySelector('parsererror') || !root || root.localName.toLowerCase() !== 'svg'
      ? empty()
      : classifyContoursFromRoot(root, fallbackViewBox, regions);
  } catch { return empty(); }
}

function buildIndexedSegments(contours: readonly TactileEdgeContour[], tierOverride?: TactileEdgeTier): IndexedEdgeSegment[] {
  const segs: IndexedEdgeSegment[] = [];
  for (const c of contours) {
    const edgeTier = tierOverride ?? c.edgeTier;
    for (const sp of c.subpaths) {
      for (let i = 1; i < sp.length; i += 1) {
        const [a, b] = [sp[i - 1]!, sp[i]!];
        if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-4) continue;
        segs.push({
          minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y),
          ax: a.x, ay: a.y, bx: b.x, by: b.y, edgeTier, contourId: c.id, regionId: c.regionId, contourPoints: c.points,
        });
      }
    }
  }
  return segs;
}

const emptyScan = (): TierScan => ({ dist: Number.POSITIVE_INFINITY, best: null, crossed: false, crossedDist: Number.POSITIVE_INFINITY, bestCrossed: null });
const updateScan = (s: TierScan, seg: IndexedEdgeSegment, dist: number, crossed: boolean): void => {
  if (dist < s.dist) { s.dist = dist; s.best = seg; }
  if (crossed) { s.crossed = true; if (dist < s.crossedDist) { s.crossedDist = dist; s.bestCrossed = seg; } }
};
const searchBox = (pt: SvgPoint, prev: SvgPoint | null | undefined, moved: boolean, pad: number): SvgBBox =>
  moved && prev
    ? { minX: Math.min(pt.x, prev.x) - pad, minY: Math.min(pt.y, prev.y) - pad, maxX: Math.max(pt.x, prev.x) + pad, maxY: Math.max(pt.y, prev.y) + pad }
    : { minX: pt.x - pad, minY: pt.y - pad, maxX: pt.x + pad, maxY: pt.y + pad };

/** Sub-0.2ms RBush spatial index over classified `'outer'`, `'inner'`, and `'detail'` contour segments. */
export class TactileEdgeIndex {
  private readonly tree = new RBush<IndexedEdgeSegment>();
  private readonly detailTree = new RBush<IndexedEdgeSegment>();
  private outerContours: readonly TactileEdgeContour[] = [];
  private innerContours: readonly TactileEdgeContour[] = [];
  private detailContours: readonly TactileEdgeContour[] = [];

  build(svgSource: SVGSVGElement | string, fallbackViewBox?: SvgViewBox, regions?: readonly SemanticRegion[]): ExtractedTactileEdges {
    this.clear();
    const extracted = extractTactileEdgeContours(svgSource, fallbackViewBox, regions);
    this.outerContours = extracted.outerContours;
    this.innerContours = extracted.innerContours;
    this.detailContours = extracted.detailContours;
    const segs = buildIndexedSegments(extracted.allKeptContours);
    if (segs.length > 0) this.tree.load(segs);
    const detSegs = buildIndexedSegments(extracted.detailContours, 'inner');
    if (detSegs.length > 0) this.detailTree.load(detSegs);
    return extracted;
  }

  hasContours(): boolean { return this.outerContours.length > 0 || this.innerContours.length > 0; }

  hitTest(
    point: SvgPoint, outerCorridorSvg: number, innerCorridorSvg: number,
    previousPoint?: SvgPoint | null, options?: TactileEdgeHitTestOptions
  ): TactileEdgeHit {
    const includeDetail = Boolean(options?.includeDetailContours) && this.detailContours.length > 0;
    if (!this.hasContours() && !includeDetail) {
      return {
        edgeTier: null, onOuterEdge: false, onInnerEdge: false, crossedOuter: false, crossedInner: false,
        distanceSvg: Number.POSITIVE_INFINITY, outerDistanceSvg: Number.POSITIVE_INFINITY, innerDistanceSvg: Number.POSITIVE_INFINITY,
        contourId: null, regionId: null, contourPoints: null,
      };
    }

    const moved = Boolean(previousPoint && Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y) > 0.25);
    const testCross = (seg: IndexedEdgeSegment): boolean =>
      moved && segmentsIntersect(previousPoint!.x, previousPoint!.y, point.x, point.y, seg.ax, seg.ay, seg.bx, seg.by, true);

    const [outer, regInner, detail] = [emptyScan(), emptyScan(), emptyScan()];
    if (this.hasContours()) {
      for (const seg of this.tree.search(searchBox(point, previousPoint, moved, Math.max(1, outerCorridorSvg, innerCorridorSvg)))) {
        updateScan(seg.edgeTier === 'outer' ? outer : regInner, seg, distancePointToSegment(point.x, point.y, seg.ax, seg.ay, seg.bx, seg.by), testCross(seg));
      }
    }
    const detailCorridor = options?.detailCorridorSvg ?? innerCorridorSvg;
    if (includeDetail) {
      for (const seg of this.detailTree.search(searchBox(point, previousPoint, moved, Math.max(1, detailCorridor)))) {
        updateScan(detail, seg, distancePointToSegment(point.x, point.y, seg.ax, seg.ay, seg.bx, seg.by), testCross(seg));
      }
    }

    const onOuterEdge = outer.dist <= outerCorridorSvg;
    const onReg = !onOuterEdge && regInner.dist <= innerCorridorSvg;
    const onDet = !onOuterEdge && includeDetail && detail.dist <= detailCorridor;
    const onInnerEdge = onReg || onDet;
    const crossedInner = regInner.crossed || detail.crossed;

    const innerPick =
      onReg && onDet ? (detail.dist < regInner.dist ? { seg: detail.best, dist: detail.dist, det: true } : { seg: regInner.best, dist: regInner.dist, det: false })
      : onDet ? { seg: detail.best, dist: detail.dist, det: true }
      : onReg ? { seg: regInner.best, dist: regInner.dist, det: false }
      : detail.crossed && (!regInner.crossed || detail.crossedDist < regInner.crossedDist) ? { seg: detail.bestCrossed, dist: detail.crossedDist, det: true }
      : regInner.crossed ? { seg: regInner.bestCrossed, dist: regInner.crossedDist, det: false }
      : { seg: null, dist: Math.min(regInner.dist, detail.dist), det: false };

    const outerHit = onOuterEdge ? { seg: outer.best, dist: outer.dist } : outer.crossed ? { seg: outer.bestCrossed, dist: outer.crossedDist } : null;
    const edgeTier: TactileEdgeTier | null = outerHit ? 'outer' : onInnerEdge || crossedInner ? 'inner' : null;
    const winner = outerHit ? outerHit.seg : edgeTier === 'inner' ? innerPick.seg : null;
    const outerDist = outerHit ? outerHit.dist : outer.dist;
    const isDetailContour = !outerHit && innerPick.det;

    return {
      edgeTier, onOuterEdge, onInnerEdge, crossedOuter: outer.crossed, crossedInner,
      distanceSvg: Math.min(outerDist, innerPick.dist), outerDistanceSvg: outerDist, innerDistanceSvg: innerPick.dist,
      contourId: winner?.contourId ?? null, regionId: winner?.regionId ?? null, contourPoints: winner?.contourPoints ?? null,
      ...(isDetailContour ? { isDetailContour: true } : {}),
    };
  }

  clear(): void {
    this.tree.clear();
    this.detailTree.clear();
    this.outerContours = [];
    this.innerContours = [];
    this.detailContours = [];
  }
}
