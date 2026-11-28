import type { BufferGeometry, Shape } from 'three';
import { compileBrailleCells, TACTILE_CONSTANTS, type TactilePlate } from '@fingertip/shared';

export interface StlExportOptions {
  plaqueWidthMm?: number;
  baseHeightMm?: number;
  reliefHeightMm?: number;
}

export interface StlExportResult {
  blob: Blob;
  filename: string;
  triangleCount: number;
  byteLength: number;
}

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
  'style',
]);

const MAX_STL_RIB_SEGMENTS = 900;

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : 'fingertip-plaque';
}

function isNonRenderedNode(node: Element | undefined): boolean {
  let current: Element | null | undefined = node;
  while (current) {
    const tag = current.tagName.toLowerCase();
    if (NON_RENDERED_TAGS.has(tag)) {
      return true;
    }
    const display = current.getAttribute('display');
    if (display !== null && display.trim().toLowerCase() === 'none') {
      return true;
    }
    if (current.getAttribute('data-non-rendered') === 'true') {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

/**
 * Dynamically loads Three.js (`SVGLoader` + `ExtrudeGeometry` + `STLExporter`)
 * so the critical-path web bundle stays <= 110 KB gzipped, and generates a
 * watertight 120 mm FDM-safe tactile plaque with DIN 32976 Braille dot domes.
 */
export async function exportPlateToStl(
  plate: TactilePlate,
  options: StlExportOptions = {}
): Promise<StlExportResult> {
  const [THREE, { SVGLoader }, { STLExporter }] = await Promise.all([
    import('three'),
    import('three/examples/jsm/loaders/SVGLoader.js'),
    import('three/examples/jsm/exporters/STLExporter.js'),
  ]);

  const plaqueWidthMm = Math.min(220, Math.max(60, options.plaqueWidthMm ?? 120));
  const baseHeightMm = Math.min(6, Math.max(1.2, options.baseHeightMm ?? 2.0));
  const reliefHeightMm = Math.min(4, Math.max(0.6, options.reliefHeightMm ?? 1.4));

  const vbW = Math.max(1, plate.viewBox.width);
  const vbH = Math.max(1, plate.viewBox.height);
  const aspect = Math.min(1.45, Math.max(0.55, vbH / vbW));

  const frameMarginMm = 6;
  const brailleHeaderMm = 14;
  const artWidthMm = plaqueWidthMm - frameMarginMm * 2;
  const artHeightMm = artWidthMm * aspect;
  const plaqueHeightMm = artHeightMm + brailleHeaderMm + frameMarginMm * 2;

  const root = new THREE.Group();
  const geometries: Array<{ dispose(): void }> = [];
  const sharedMaterial = new THREE.MeshBasicMaterial();
  const overlapMm = 0.25;

  const addSolid = (
    geometry: BufferGeometry,
    x: number,
    y: number,
    z: number,
    rotZ = 0
  ): void => {
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, sharedMaterial);
    mesh.position.set(x, y, z);
    if (rotZ !== 0) {
      mesh.rotation.z = rotZ;
    }
    mesh.updateMatrixWorld(true);
    root.add(mesh);
  };

  try {
    // 1. Solid FDM base slab resting flat on Z = 0..baseHeightMm.
    const baseGeo = new THREE.BoxGeometry(plaqueWidthMm, plaqueHeightMm, baseHeightMm);
    addSolid(baseGeo, 0, 0, baseHeightMm * 0.5);

    // 2. Raised tactile perimeter rail (1.2 mm FDM nozzle-safe width).
    const railWidth = 1.2;
    const railHeight = Math.min(reliefHeightMm * 0.65, 0.9);
    const railZ = baseHeightMm - overlapMm + (railHeight + overlapMm) * 0.5;
    const halfW = plaqueWidthMm * 0.5;
    const halfH = plaqueHeightMm * 0.5;

    addSolid(
      new THREE.BoxGeometry(plaqueWidthMm, railWidth, railHeight + overlapMm),
      0,
      halfH - railWidth * 0.5,
      railZ
    );
    addSolid(
      new THREE.BoxGeometry(plaqueWidthMm, railWidth, railHeight + overlapMm),
      0,
      -halfH + railWidth * 0.5,
      railZ
    );
    addSolid(
      new THREE.BoxGeometry(railWidth, plaqueHeightMm - railWidth * 2, railHeight + overlapMm),
      -halfW + railWidth * 0.5,
      0,
      railZ
    );
    addSolid(
      new THREE.BoxGeometry(railWidth, plaqueHeightMm - railWidth * 2, railHeight + overlapMm),
      halfW - railWidth * 0.5,
      0,
      railZ
    );

    // 3. Raised top-right corner tactile orientation notch (right-triangle prism).
    const notchSizeMm = 8.0;
    const notchShape = new THREE.Shape([
      new THREE.Vector2(halfW - frameMarginMm - notchSizeMm, halfH - frameMarginMm),
      new THREE.Vector2(halfW - frameMarginMm, halfH - frameMarginMm),
      new THREE.Vector2(halfW - frameMarginMm, halfH - frameMarginMm - notchSizeMm),
    ]);
    const notchGeo = new THREE.ExtrudeGeometry(notchShape, {
      depth: reliefHeightMm + overlapMm,
      bevelEnabled: false,
    });
    addSolid(notchGeo, 0, 0, baseHeightMm - overlapMm);

    // 4. Extruded SVG relief plateaus and watertight FDM contour ribs.
    const artCenterY = -brailleHeaderMm * 0.5;
    const svgScale = Math.min(artWidthMm / vbW, artHeightMm / vbH);
    const svgCenterX = plate.viewBox.x + vbW * 0.5;
    const svgCenterY = plate.viewBox.y + vbH * 0.5;
    const vbArea = Math.max(1, vbW * vbH);

    const mapX = (svgX: number): number => (svgX - svgCenterX) * svgScale;
    const mapY = (svgY: number): number => -(svgY - svgCenterY) * svgScale + artCenterY;

    const ribWidthMm = 1.2;
    const ribTotalHeightMm = reliefHeightMm + overlapMm;
    const ribCenterZ = baseHeightMm - overlapMm + ribTotalHeightMm * 0.5;
    const jointGeo = new THREE.CylinderGeometry(
      ribWidthMm * 0.5,
      ribWidthMm * 0.5,
      ribTotalHeightMm,
      8
    );
    jointGeo.rotateX(Math.PI * 0.5);
    geometries.push(jointGeo);

    const loader = new SVGLoader();
    const parsed = loader.parse(plate.svg);
    let ribCount = 0;

    for (const shapePath of parsed.paths) {
      const userData = shapePath.userData as
        | { node?: Element; style?: { fill?: string } }
        | undefined;
      if (isNonRenderedNode(userData?.node)) {
        continue;
      }

      const fillAttr = userData?.style?.fill;
      const hasFill =
        fillAttr !== undefined &&
        fillAttr !== 'none' &&
        fillAttr !== 'transparent' &&
        fillAttr.toLowerCase() !== '#ffffff' &&
        fillAttr.toLowerCase() !== '#fff' &&
        fillAttr.toLowerCase() !== 'white';

      if (hasFill) {
        let shapes: Shape[] = [];
        try {
          shapes = shapePath.toShapes();
        } catch {
          shapes = [];
        }

        for (const shape of shapes) {
          const pts = shape.getPoints(6);
          if (pts.length < 3) continue;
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
          const areaRatio = ((maxX - minX) * (maxY - minY)) / vbArea;
          if (areaRatio > 0.85 || areaRatio < 0.0005) {
            continue;
          }

          const mappedShape = new THREE.Shape(
            pts.map((p) => new THREE.Vector2(mapX(p.x), mapY(p.y)))
          );
          const plateauGeo = new THREE.ExtrudeGeometry(mappedShape, {
            depth: reliefHeightMm * 0.45 + overlapMm,
            bevelEnabled: false,
            curveSegments: 6,
          });
          addSolid(plateauGeo, 0, 0, baseHeightMm - overlapMm);
        }
      }

      if (ribCount >= MAX_STL_RIB_SEGMENTS) {
        continue;
      }

      for (const subPath of shapePath.subPaths) {
        const pts = subPath.getPoints(8);
        if (pts.length < 2) continue;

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
        if (((maxX - minX) * (maxY - minY)) / vbArea > 0.9 && pts.length <= 5) {
          continue;
        }

        for (let i = 0; i + 1 < pts.length && ribCount < MAX_STL_RIB_SEGMENTS; i += 1) {
          const p0 = pts[i];
          const p1 = pts[i + 1];
          if (!p0 || !p1) continue;

          const x0 = mapX(p0.x);
          const y0 = mapY(p0.y);
          const x1 = mapX(p1.x);
          const y1 = mapY(p1.y);
          const dx = x1 - x0;
          const dy = y1 - y0;
          const segLen = Math.hypot(dx, dy);
          if (segLen < 0.2) continue;

          const segGeo = new THREE.BoxGeometry(segLen, ribWidthMm, ribTotalHeightMm);
          addSolid(
            segGeo,
            (x0 + x1) * 0.5,
            (y0 + y1) * 0.5,
            ribCenterZ,
            Math.atan2(dy, dx)
          );

          const jointMesh = new THREE.Mesh(jointGeo, sharedMaterial);
          jointMesh.position.set(x0, y0, ribCenterZ);
          jointMesh.updateMatrixWorld(true);
          root.add(jointMesh);

          ribCount += 1;
        }
      }
    }

    // 5. Tactile Braille dot domes in the top plaque header (DIN 32976 >= 0.5 mm height).
    const usableBrailleWidthMm = plaqueWidthMm - frameMarginMm * 2 - notchSizeMm - 4;
    const maxBrailleCells = Math.max(
      4,
      Math.floor(usableBrailleWidthMm / TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM)
    );
    const dotRadiusMm = TACTILE_CONSTANTS.BRAILLE_DOT_NOMINAL_DIAMETER_MM * 0.5; // 0.75 mm
    const dotHeightMm = Math.max(TACTILE_CONSTANTS.BRAILLE_TARGET_RAISED_HEIGHT_MM, 0.65);

    const braille = compileBrailleCells(plate.title.slice(0, maxBrailleCells), {
      dotRadiusMm,
      dotPitchMm: TACTILE_CONSTANTS.BRAILLE_DOT_PITCH_MM,
      cellPitchMm: TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM,
      linePitchMm: TACTILE_CONSTANTS.BRAILLE_LINE_PITCH_MM,
      maxCellsPerLine: maxBrailleCells,
    });

    const domeGeo = new THREE.SphereGeometry(dotRadiusMm, 10, 8);
    domeGeo.scale(1, 1, dotHeightMm / dotRadiusMm);
    geometries.push(domeGeo);

    const brailleOriginX = -halfW + frameMarginMm + 1;
    const brailleOriginY = halfH - frameMarginMm - 1.5;

    for (const dot of braille.dots) {
      if (dot.cyMm > brailleHeaderMm - 2) {
        continue;
      }
      const domeMesh = new THREE.Mesh(domeGeo, sharedMaterial);
      domeMesh.position.set(
        brailleOriginX + dot.cxMm,
        brailleOriginY - dot.cyMm,
        baseHeightMm - 0.08
      );
      domeMesh.updateMatrixWorld(true);
      root.add(domeMesh);
    }

    root.updateMatrixWorld(true);

    const exporter = new STLExporter();
    const binaryView = exporter.parse(root, { binary: true });
    const triangleCount = binaryView.byteLength >= 84 ? binaryView.getUint32(80, true) : 0;
    const blob = new Blob([binaryView.buffer], { type: 'model/stl' });
    const filename = `${sanitizeSlug(plate.slug || plate.title)}-tactile-plaque.stl`;

    return {
      blob,
      filename,
      triangleCount,
      byteLength: binaryView.byteLength,
    };
  } finally {
    for (const geo of geometries) {
      geo.dispose();
    }
    sharedMaterial.dispose();
  }
}

export async function downloadPlateStl(
  plate: TactilePlate,
  options?: StlExportOptions
): Promise<StlExportResult> {
  const result = await exportPlateToStl(plate, options);

  if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = result.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return result;
}
