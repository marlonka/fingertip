import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import {
  F13_BRAND_SEED,
  type SemanticRegion,
  type SvgPoint,
} from '@fingertip/shared';
import { useA11yStore } from '../state/a11yStore';
import {
  buildPathIdToRegionMap,
  collectSvgElementCandidateIds,
  isSvgElementNonRendered,
  serializeAllowlistedSvg,
  stripSanitizedSvgIdPrefix,
} from './svgDomUtils';

export interface ThreeReliefCanvasProps {
  svgMarkup: string;
  regions?: readonly SemanticRegion[];
  photoUrl?: string | null;
  activeRegionId?: string | null;
  pointerNorm?: SvgPoint | null;
  variant?: 'register-b' | 'stage-dark';
  className?: string;
}

interface ReliefMeshEntry {
  readonly mesh: THREE.Mesh;
  readonly candidateIds: readonly string[];
  readonly isContour: boolean;
  readonly baseZ: number;
}

interface ReliefPalette {
  readonly background: string;
  readonly plinth: string;
  readonly plate: string;
  readonly fiducial: string;
  readonly fill: string;
  readonly contour: string;
  readonly active: string;
  readonly activeFill: string;
  readonly keyLight: number;
  readonly fillLight: number;
}

interface ReliefRuntime {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly reliefRoot: THREE.Group;
  readonly artworkGroup: THREE.Group;
  readonly basePlateMaterial: THREE.MeshStandardMaterial;
  readonly fillMaterial: THREE.MeshStandardMaterial;
  readonly contourMaterial: THREE.MeshStandardMaterial;
  readonly activeContourMaterial: THREE.MeshStandardMaterial;
  readonly activeFillMaterial: THREE.MeshStandardMaterial;
  readonly pointerMarker: THREE.Mesh;
  readonly keyLight: THREE.DirectionalLight;
  readonly entries: ReliefMeshEntry[];
  readonly disposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
    texture: THREE.Texture | null;
  };
  readonly requestRender: () => void;
  plateWidth: number;
  plateHeight: number;
}

const MAX_RIB_SEGMENTS = 1_400;
const PLATE_BASE_Z = 2.6;
const ORBIT_CONVERGENCE_EPSILON = 0.0005;

function getVariantPalette(variant: 'register-b' | 'stage-dark'): ReliefPalette {
  if (variant === 'stage-dark') {
    return {
      background: F13_BRAND_SEED.registerA.surfaceEspresso,
      plinth: F13_BRAND_SEED.registerA.surfaceEspresso,
      plate: '#2B2D2A',
      fiducial: '#FFFFFF',
      fill: '#3A3D39',
      contour: '#FFFFFF',
      active: F13_BRAND_SEED.registerA.accent,
      activeFill: F13_BRAND_SEED.registerB.goldFocal,
      keyLight: 1.55,
      fillLight: 0.65,
    };
  }
  return {
    background: F13_BRAND_SEED.registerB.tray,
    plinth: F13_BRAND_SEED.registerB.tray,
    plate: F13_BRAND_SEED.registerB.celadonFill,
    fiducial: F13_BRAND_SEED.registerB.ink,
    fill: '#E1E5E0',
    contour: F13_BRAND_SEED.registerB.ink,
    active: F13_BRAND_SEED.registerA.accent,
    activeFill: F13_BRAND_SEED.registerB.goldFocal,
    keyLight: 1.65,
    fillLight: 0.72,
  };
}

function readXmlViewBox(xml: SVGSVGElement | undefined): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const attr = xml?.getAttribute('viewBox');
  if (attr) {
    const parts = attr
      .trim()
      .split(/[\s,]+/)
      .map((item) => Number.parseFloat(item));
    if (
      parts.length === 4 &&
      parts.every((value) => Number.isFinite(value)) &&
      (parts[2] ?? 0) > 0 &&
      (parts[3] ?? 0) > 0
    ) {
      return {
        x: parts[0] ?? 0,
        y: parts[1] ?? 0,
        width: parts[2] ?? 1000,
        height: parts[3] ?? 1000,
      };
    }
  }
  const w = Number.parseFloat(xml?.getAttribute('width') ?? '');
  const h = Number.parseFloat(xml?.getAttribute('height') ?? '');
  return {
    x: 0,
    y: 0,
    width: Number.isFinite(w) && w > 0 ? w : 1000,
    height: Number.isFinite(h) && h > 0 ? h : 1000,
  };
}

function buildExtrudedRibGeometry(
  points: readonly THREE.Vector2[],
  halfWidth: number,
  height: number
): THREE.BufferGeometry | null {
  if (points.length < 2) {
    return null;
  }

  const positions: number[] = [];
  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  for (let i = 0; i + 1 < points.length; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    if (!p0 || !p1) {
      continue;
    }
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) {
      continue;
    }
    const nx = (-dy / len) * halfWidth;
    const ny = (dx / len) * halfWidth;

    const x0L = p0.x + nx;
    const y0L = p0.y + ny;
    const x0R = p0.x - nx;
    const y0R = p0.y - ny;
    const x1L = p1.x + nx;
    const y1L = p1.y + ny;
    const x1R = p1.x - nx;
    const y1R = p1.y - ny;

    const z0 = 0;
    const z1 = height;

    // Top face
    pushTri(x0R, y0R, z1, x1R, y1R, z1, x1L, y1L, z1);
    pushTri(x0R, y0R, z1, x1L, y1L, z1, x0L, y0L, z1);

    // Left wall
    pushTri(x0L, y0L, z0, x0L, y0L, z1, x1L, y1L, z1);
    pushTri(x0L, y0L, z0, x1L, y1L, z1, x1L, y1L, z0);

    // Right wall
    pushTri(x0R, y0R, z0, x1R, y1R, z1, x0R, y0R, z1);
    pushTri(x0R, y0R, z0, x1R, y1R, z0, x1R, y1R, z1);

    // End caps
    pushTri(x0L, y0L, z0, x0R, y0R, z0, x0R, y0R, z1);
    pushTri(x0L, y0L, z0, x0R, y0R, z1, x0L, y0L, z1);

    pushTri(x1R, y1R, z0, x1L, y1L, z0, x1L, y1L, z1);
    pushTri(x1R, y1R, z0, x1L, y1L, z1, x1R, y1R, z1);
  }

  if (positions.length === 0) {
    return null;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function disposeArtwork(runtime: ReliefRuntime): void {
  while (runtime.artworkGroup.children.length > 0) {
    const child = runtime.artworkGroup.children[0];
    if (child) {
      runtime.artworkGroup.remove(child);
    }
  }
  for (const entry of runtime.entries) {
    entry.mesh.geometry.dispose();
  }
  runtime.entries.length = 0;
}

function buildSvgReliefMeshes(runtime: ReliefRuntime, svgMarkup: string): void {
  disposeArtwork(runtime);

  const safeMarkup = serializeAllowlistedSvg(svgMarkup);
  if (!safeMarkup) {
    return;
  }

  let parsed;
  try {
    const loader = new SVGLoader();
    parsed = loader.parse(safeMarkup);
  } catch {
    return;
  }

  const vb = readXmlViewBox(parsed.xml);
  const artWidth = runtime.plateWidth - 10;
  const artHeight = runtime.plateHeight - 10;
  const scale = Math.min(artWidth / vb.width, artHeight / vb.height);
  const centerX = vb.x + vb.width * 0.5;
  const centerY = vb.y + vb.height * 0.5;
  const vbArea = Math.max(1, vb.width * vb.height);

  let totalRibSegments = 0;

  for (const shapePath of parsed.paths) {
    const userData = shapePath.userData as
      | { node?: Element; style?: { fill?: string; stroke?: string } }
      | undefined;
    const node = userData?.node;
    if (isSvgElementNonRendered(node)) {
      continue;
    }

    const candidateIds = collectSvgElementCandidateIds(node);
    const fillAttr = userData?.style?.fill;
    const hasFill =
      fillAttr !== undefined &&
      fillAttr !== 'none' &&
      fillAttr !== 'transparent' &&
      fillAttr.toLowerCase() !== '#ffffff' &&
      fillAttr.toLowerCase() !== '#fff' &&
      fillAttr.toLowerCase() !== 'white';

    // 1. Extrude subtle architectural plaster plateaus for interior filled shapes.
    if (hasFill) {
      let shapes: THREE.Shape[] = [];
      try {
        shapes = shapePath.toShapes();
      } catch {
        shapes = [];
      }

      for (const shape of shapes) {
        const pts = shape.getPoints(6);
        if (pts.length < 3) {
          continue;
        }
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const p of pts) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        const shapeArea = (maxX - minX) * (maxY - minY);
        if (shapeArea / vbArea > 0.88 || shapeArea < 0.5) {
          continue;
        }

        const transformedShape = new THREE.Shape(
          pts.map((p) => new THREE.Vector2((p.x - centerX) * scale, -(p.y - centerY) * scale))
        );
        const fillGeo = new THREE.ExtrudeGeometry(transformedShape, {
          depth: 0.75,
          bevelEnabled: true,
          bevelThickness: 0.1,
          bevelSize: 0.08,
          bevelSegments: 1,
          curveSegments: 6,
        });
        const fillMesh = new THREE.Mesh(fillGeo, runtime.fillMaterial);
        fillMesh.position.z = PLATE_BASE_Z;
        runtime.artworkGroup.add(fillMesh);
        runtime.entries.push({
          mesh: fillMesh,
          candidateIds,
          isContour: false,
          baseZ: PLATE_BASE_Z,
        });
      }
    }

    // 2. Extrude crisp architectural contour ribs along every subpath.
    if (totalRibSegments >= MAX_RIB_SEGMENTS) {
      continue;
    }

    for (const subPath of shapePath.subPaths) {
      const rawPoints = subPath.getPoints(8);
      if (rawPoints.length < 2) {
        continue;
      }

      // Skip full-bleed background frame rectangles.
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const p of rawPoints) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (((maxX - minX) * (maxY - minY)) / vbArea > 0.92 && rawPoints.length <= 5) {
        continue;
      }

      const scaledPoints = rawPoints.map(
        (p) => new THREE.Vector2((p.x - centerX) * scale, -(p.y - centerY) * scale)
      );
      totalRibSegments += scaledPoints.length;

      const ribGeo = buildExtrudedRibGeometry(scaledPoints, 0.42, 1.85);
      if (!ribGeo) {
        continue;
      }
      const ribMesh = new THREE.Mesh(ribGeo, runtime.contourMaterial);
      ribMesh.position.z = PLATE_BASE_Z;
      runtime.artworkGroup.add(ribMesh);
      runtime.entries.push({
        mesh: ribMesh,
        candidateIds,
        isContour: true,
        baseZ: PLATE_BASE_Z,
      });

      if (totalRibSegments >= MAX_RIB_SEGMENTS) {
        break;
      }
    }
  }
}

function matchesActiveRegion(
  candidateIds: readonly string[],
  normalizedActive: string,
  normalizedActiveStripped: string,
  pathIdToRegionMap: ReadonlyMap<string, string>
): boolean {
  if (candidateIds.length === 0) {
    return false;
  }
  if (pathIdToRegionMap.size > 0) {
    for (const cid of candidateIds) {
      const mapped =
        pathIdToRegionMap.get(cid) ?? pathIdToRegionMap.get(stripSanitizedSvgIdPrefix(cid));
      if (mapped !== undefined) {
        return mapped === normalizedActive;
      }
    }
  }
  return candidateIds.some(
    (cid) =>
      cid === normalizedActive ||
      stripSanitizedSvgIdPrefix(cid) === normalizedActive ||
      stripSanitizedSvgIdPrefix(cid) === normalizedActiveStripped
  );
}

function applyActiveRegionHighlight(
  runtime: ReliefRuntime,
  activeRegionId: string | null | undefined,
  pathIdToRegionMap: ReadonlyMap<string, string>
): void {
  const normalizedActive = activeRegionId?.trim() || null;
  const normalizedActiveStripped = normalizedActive
    ? stripSanitizedSvgIdPrefix(normalizedActive)
    : null;
  for (const entry of runtime.entries) {
    const isMatch =
      normalizedActive !== null &&
      normalizedActiveStripped !== null &&
      matchesActiveRegion(
        entry.candidateIds,
        normalizedActive,
        normalizedActiveStripped,
        pathIdToRegionMap
      );
    if (entry.isContour) {
      entry.mesh.material = isMatch ? runtime.activeContourMaterial : runtime.contourMaterial;
      entry.mesh.position.z = isMatch ? entry.baseZ + 0.45 : entry.baseZ;
    } else {
      entry.mesh.material = isMatch ? runtime.activeFillMaterial : runtime.fillMaterial;
      entry.mesh.position.z = isMatch ? entry.baseZ + 0.25 : entry.baseZ;
    }
  }
}

export function ThreeReliefCanvas(props: ThreeReliefCanvasProps): React.JSX.Element {
  const {
    svgMarkup,
    regions,
    photoUrl = null,
    activeRegionId = null,
    pointerNorm = null,
    variant = 'register-b',
    className = '',
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runtimeRef = useRef<ReliefRuntime | null>(null);

  const pathIdToRegionMap = useMemo(() => buildPathIdToRegionMap(regions), [regions]);
  const pathIdToRegionMapRef = useRef<ReadonlyMap<string, string>>(pathIdToRegionMap);
  pathIdToRegionMapRef.current = pathIdToRegionMap;

  const activeRegionRef = useRef<string | null | undefined>(activeRegionId);
  const pointerNormRef = useRef<SvgPoint | null | undefined>(pointerNorm);
  const orbitRef = useRef({
    azimuth: 0.24,
    elevation: 0.56,
    targetAzimuth: 0.24,
    targetElevation: 0.56,
    distance: 132,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const [webglUnavailable, setWebglUnavailable] = useState(false);

  activeRegionRef.current = activeRegionId;
  pointerNormRef.current = pointerNorm;

  // Initialize Three.js WebGL scene, plinth, lights, and disposal lifecycle.
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) {
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    setWebglUnavailable(false);
    const palette = getVariantPalette(variant);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(palette.background);

    const camera = new THREE.PerspectiveCamera(34, 1, 1, 800);

    // Calibrated Swiss museum raking light rig.
    const hemiLight = new THREE.HemisphereLight('#FFFFFF', '#9EA49D', 0.92);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFFFFF', palette.keyLight);
    keyLight.position.set(-55, 65, 95);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#E8ECE8', palette.fillLight);
    fillLight.position.set(70, -45, 55);
    scene.add(fillLight);

    const reliefRoot = new THREE.Group();
    scene.add(reliefRoot);

    const plateWidth = 88;
    const plateHeight = 88;
    const trayWidth = 100;
    const trayHeight = 100;

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    // Outer architectural specimen plinth (0px sharp corners).
    const plinthGeo = new THREE.BoxGeometry(trayWidth, trayHeight, 2.2);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: palette.plinth,
      roughness: 0.92,
      metalness: 0.02,
    });
    const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
    plinthMesh.position.z = 1.1;
    reliefRoot.add(plinthMesh);
    geometries.push(plinthGeo);
    materials.push(plinthMat);

    // Recessed mineral/celadon base plate (hosts optional aligned photo texture).
    const plateGeo = new THREE.BoxGeometry(plateWidth, plateHeight, 0.5);
    const basePlateMaterial = new THREE.MeshStandardMaterial({
      color: palette.plate,
      roughness: 0.88,
      metalness: 0.02,
    });
    const plateMesh = new THREE.Mesh(plateGeo, basePlateMaterial);
    plateMesh.position.z = 2.35;
    reliefRoot.add(plateMesh);
    geometries.push(plateGeo);
    materials.push(basePlateMaterial);

    // 4 inner Register B registration fiducial dots.
    const fiducialGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.35, 16);
    fiducialGeo.rotateX(Math.PI * 0.5);
    const fiducialMat = new THREE.MeshStandardMaterial({
      color: palette.fiducial,
      roughness: 0.65,
      metalness: 0.05,
    });
    geometries.push(fiducialGeo);
    materials.push(fiducialMat);

    const fiducialOffsets: ReadonlyArray<readonly [number, number]> = [
      [-trayWidth * 0.5 + 3.5, trayHeight * 0.5 - 3.5],
      [trayWidth * 0.5 - 3.5, trayHeight * 0.5 - 3.5],
      [-trayWidth * 0.5 + 3.5, -trayHeight * 0.5 + 3.5],
      [trayWidth * 0.5 - 3.5, -trayHeight * 0.5 + 3.5],
    ];
    for (const [fx, fy] of fiducialOffsets) {
      const dotMesh = new THREE.Mesh(fiducialGeo, fiducialMat);
      dotMesh.position.set(fx, fy, 2.35);
      reliefRoot.add(dotMesh);
    }

    // Shared sculptural relief materials.
    const fillMaterial = new THREE.MeshStandardMaterial({
      color: palette.fill,
      roughness: 0.85,
      metalness: 0.02,
    });
    const contourMaterial = new THREE.MeshStandardMaterial({
      color: palette.contour,
      roughness: 0.68,
      metalness: 0.05,
    });
    const activeContourMaterial = new THREE.MeshStandardMaterial({
      color: palette.active,
      roughness: 0.48,
      metalness: 0.06,
    });
    const activeFillMaterial = new THREE.MeshStandardMaterial({
      color: palette.activeFill,
      roughness: 0.62,
      metalness: 0.04,
    });
    materials.push(fillMaterial, contourMaterial, activeContourMaterial, activeFillMaterial);

    // Sharp 0px Signal Yellow fingertip beacon on the 3D surface.
    const markerGeo = new THREE.BoxGeometry(2.4, 2.4, 2.4);
    const markerMat = new THREE.MeshStandardMaterial({
      color: F13_BRAND_SEED.registerA.accent,
      roughness: 0.42,
      metalness: 0.05,
    });
    const pointerMarker = new THREE.Mesh(markerGeo, markerMat);
    pointerMarker.visible = false;
    reliefRoot.add(pointerMarker);
    geometries.push(markerGeo);
    materials.push(markerMat);

    const artworkGroup = new THREE.Group();
    reliefRoot.add(artworkGroup);

    const reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let rafId = 0;
    let disposed = false;

    const renderFrame = (): void => {
      rafId = 0;
      if (disposed) {
        return;
      }
      const orbit = orbitRef.current;
      const reducedMotion = reducedMotionQuery?.matches ?? false;

      if (reducedMotion) {
        orbit.azimuth = orbit.targetAzimuth;
        orbit.elevation = orbit.targetElevation;
      } else {
        orbit.azimuth += (orbit.targetAzimuth - orbit.azimuth) * 0.14;
        orbit.elevation += (orbit.targetElevation - orbit.elevation) * 0.14;
      }

      const settled =
        reducedMotion ||
        (!orbit.dragging &&
          Math.abs(orbit.targetAzimuth - orbit.azimuth) < ORBIT_CONVERGENCE_EPSILON &&
          Math.abs(orbit.targetElevation - orbit.elevation) < ORBIT_CONVERGENCE_EPSILON);

      if (settled) {
        orbit.azimuth = orbit.targetAzimuth;
        orbit.elevation = orbit.targetElevation;
      }

      const r = orbit.distance;
      const cosElev = Math.cos(orbit.elevation);
      camera.position.set(
        r * Math.sin(orbit.azimuth) * cosElev,
        -r * Math.sin(orbit.elevation),
        r * Math.cos(orbit.azimuth) * cosElev
      );
      camera.up.set(0, 0, 1);
      camera.lookAt(0, 0, 2);

      const pt = pointerNormRef.current;
      if (pt) {
        const px = (Math.min(1, Math.max(0, pt.x)) - 0.5) * (plateWidth - 10);
        const py = -(Math.min(1, Math.max(0, pt.y)) - 0.5) * (plateHeight - 10);
        pointerMarker.visible = true;
        pointerMarker.position.set(px, py, PLATE_BASE_Z + 2.1);
        keyLight.position.set(px * 0.9 - 30, py * 0.9 + 45, 92);
      } else {
        pointerMarker.visible = false;
        keyLight.position.set(-55, 65, 95);
      }

      renderer.render(scene, camera);

      // Stop spinning continuous rAF under prefers-reduced-motion or once idle orbit converges.
      if (!settled) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const requestRender = (): void => {
      if (disposed || rafId !== 0) {
        return;
      }
      rafId = window.requestAnimationFrame(renderFrame);
    };

    const runtime: ReliefRuntime = {
      renderer,
      scene,
      camera,
      reliefRoot,
      artworkGroup,
      basePlateMaterial,
      fillMaterial,
      contourMaterial,
      activeContourMaterial,
      activeFillMaterial,
      pointerMarker,
      keyLight,
      entries: [],
      disposables: {
        geometries,
        materials,
        texture: null,
      },
      requestRender,
      plateWidth,
      plateHeight,
    };
    runtimeRef.current = runtime;

    // Resize sync without injecting inline style attributes (strict CSP style-src 'self').
    let lastWidth = 0;
    let lastHeight = 0;
    let lastDpr = 0;
    const syncSize = (): boolean => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (width === lastWidth && height === lastHeight && dpr === lastDpr) {
        return false;
      }
      lastWidth = width;
      lastHeight = height;
      lastDpr = dpr;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      return true;
    };
    syncSize();
    requestRender();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (syncSize()) {
          requestRender();
        }
      });
      resizeObserver.observe(container);
    }

    const handleMotionPreferenceChange = (): void => {
      requestRender();
    };
    if (typeof reducedMotionQuery?.addEventListener === 'function') {
      reducedMotionQuery.addEventListener('change', handleMotionPreferenceChange);
    }

    return () => {
      disposed = true;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (typeof reducedMotionQuery?.removeEventListener === 'function') {
        reducedMotionQuery.removeEventListener('change', handleMotionPreferenceChange);
      }
      resizeObserver?.disconnect();
      disposeArtwork(runtime);
      if (runtime.disposables.texture) {
        runtime.disposables.texture.dispose();
        runtime.disposables.texture = null;
      }
      for (const geo of runtime.disposables.geometries) {
        geo.dispose();
      }
      for (const mat of runtime.disposables.materials) {
        mat.dispose();
      }
      renderer.dispose();
      runtimeRef.current = null;
    };
  }, [variant]);

  // Rebuild extruded relief geometry when svgMarkup or variant runtime updates.
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) {
      return;
    }
    buildSvgReliefMeshes(runtime, svgMarkup);
    applyActiveRegionHighlight(runtime, activeRegionRef.current, pathIdToRegionMapRef.current);
    runtime.requestRender();
  }, [svgMarkup, variant]);

  // Update active focal region highlight without rebuilding WebGL geometry.
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) {
      return;
    }
    applyActiveRegionHighlight(runtime, activeRegionId, pathIdToRegionMap);
    runtime.requestRender();
  }, [activeRegionId, pathIdToRegionMap, variant]);

  // Trigger on-demand render when fingertip beacon coordinates change.
  useEffect(() => {
    runtimeRef.current?.requestRender();
  }, [pointerNorm, variant]);

  // Load or clear aligned photo: true base plate texture.
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) {
      return;
    }

    const palette = getVariantPalette(variant);

    const clearTexture = (): void => {
      if (runtime.disposables.texture) {
        runtime.disposables.texture.dispose();
        runtime.disposables.texture = null;
      }
      runtime.basePlateMaterial.map = null;
      runtime.basePlateMaterial.color.set(palette.plate);
      runtime.basePlateMaterial.needsUpdate = true;
      runtime.requestRender();
    };

    if (!photoUrl) {
      clearTexture();
      return;
    }

    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      photoUrl,
      (texture) => {
        if (cancelled || runtimeRef.current !== runtime) {
          texture.dispose();
          return;
        }
        clearTexture();
        texture.colorSpace = THREE.SRGBColorSpace;
        runtime.disposables.texture = texture;
        runtime.basePlateMaterial.map = texture;
        runtime.basePlateMaterial.color.set('#FFFFFF');
        runtime.basePlateMaterial.needsUpdate = true;
        runtime.requestRender();
      },
      undefined,
      () => {
        if (!cancelled && runtimeRef.current === runtime) {
          clearTexture();
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [photoUrl, variant]);

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    orbitRef.current.dragging = true;
    orbitRef.current.lastX = event.clientX;
    orbitRef.current.lastY = event.clientY;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may fail on synthetic events.
    }
    runtimeRef.current?.requestRender();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const orbit = orbitRef.current;
    if (!orbit.dragging) {
      return;
    }
    const dx = event.clientX - orbit.lastX;
    const dy = event.clientY - orbit.lastY;
    orbit.lastX = event.clientX;
    orbit.lastY = event.clientY;
    orbit.targetAzimuth = Math.max(-0.95, Math.min(0.95, orbit.targetAzimuth + dx * 0.008));
    orbit.targetElevation = Math.max(0.14, Math.min(1.22, orbit.targetElevation + dy * 0.007));
    runtimeRef.current?.requestRender();
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    orbitRef.current.dragging = false;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic release mismatch.
    }
    runtimeRef.current?.requestRender();
  };

  const handleWheel = (event: React.WheelEvent<HTMLCanvasElement>): void => {
    orbitRef.current.distance = Math.max(
      84,
      Math.min(195, orbitRef.current.distance + event.deltaY * 0.08)
    );
    runtimeRef.current?.requestRender();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>): void => {
    const orbit = orbitRef.current;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      orbit.targetAzimuth = Math.max(-0.95, orbit.targetAzimuth - 0.14);
      runtimeRef.current?.requestRender();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      orbit.targetAzimuth = Math.min(0.95, orbit.targetAzimuth + 0.14);
      runtimeRef.current?.requestRender();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      orbit.targetElevation = Math.min(1.22, orbit.targetElevation + 0.12);
      runtimeRef.current?.requestRender();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      orbit.targetElevation = Math.max(0.14, orbit.targetElevation - 0.12);
      runtimeRef.current?.requestRender();
    } else if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      orbit.targetAzimuth = 0.24;
      orbit.targetElevation = 0.56;
      orbit.distance = 132;
      runtimeRef.current?.requestRender();
    }
  };

  const locale = useA11yStore((s) => s.locale);

  const containerSurface =
    variant === 'stage-dark'
      ? 'bg-[var(--ft-surface-espresso)] text-[var(--ft-espresso-ink)] border-[var(--ft-hairline)]'
      : 'bg-[var(--ft-deck-tray)] text-[var(--ft-deck-ink)] border-[var(--ft-hairline)]';

  const fallbackEyebrow =
    locale === 'de' ? '3D-Relief · WebGL nicht verfügbar' : '3D relief · WebGL unavailable';
  const fallbackBody =
    locale === 'de'
      ? '3D-Vorschau in diesem Browser nicht verfügbar. STL-Platte oder Schwellpapier exportieren.'
      : '3D preview unavailable in this browser. Export the STL plaque or swell paper file.';
  const canvasAriaLabel =
    locale === 'de'
      ? 'Taktile 3D-Reliefvorschau. Ziehen oder Pfeiltasten zum Drehen. R setzt die Ansicht zurück.'
      : '3D tactile relief preview. Drag or use arrow keys to orbit. Press R to reset view.';

  return (
    <div
      ref={containerRef}
      data-curtain-hide="true"
      className={`relative h-full w-full overflow-hidden border-[length:var(--ft-hairline-width)] select-none ${containerSurface} ${className}`.trim()}
    >
      {webglUnavailable ? (
        <div
          role="status"
          className="flex h-full w-full flex-col items-start justify-between gap-3 p-6 font-normal"
        >
          <span className="text-[0.75rem] leading-[1.35] tracking-[0.02em] opacity-75">
            {fallbackEyebrow}
          </span>
          <p className="max-w-sm break-words text-[length:var(--ft-min-body-size)] leading-[1.35]">
            {fallbackBody}
          </p>
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          tabIndex={0}
          aria-label={canvasAriaLabel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          className="absolute inset-0 block h-full w-full cursor-grab touch-none active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ft-focus-inner)]"
        />
      )}
    </div>
  );
}

export default ThreeReliefCanvas;
