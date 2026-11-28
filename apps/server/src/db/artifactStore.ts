import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import {
  captureIdSchema,
  decodeBase64ToBytes,
  detectImageMagicBytes,
  plateIdSchema,
  plateSlugSchema,
  type DetectedImageMime,
  type EspressoLanguage,
  type LivingAidSpec,
  type PlateCategory,
  type PlateDedication,
  type PlateKind,
  type PlateSummary,
  type SvgViewBox,
  type TactilePlate,
  type TransitAlert,
  type VerifiedCitation,
} from '@fingertip/shared';
import { badRequestError } from '../lib/errors.js';
import type { SqliteStore } from './sqlite.js';

export interface ListPublicPlatesFilter {
  readonly category?: PlateCategory;
  readonly language?: EspressoLanguage;
  readonly q?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface PublishPlateInput {
  readonly plateId: string;
  readonly title?: string;
  readonly dedication?: PlateDedication;
  readonly isPublic?: boolean;
}

export interface SavedPhotoRef {
  readonly sha256: string;
  readonly byteLength: number;
  readonly photoUrl: string;
}

export interface StoredCapture {
  readonly id: string;
  readonly mimeType: DetectedImageMime;
  readonly sha256: string;
  readonly byteLength: number;
  readonly bytes: Uint8Array;
  readonly createdAt: string;
  readonly expiresAtMs: number;
}

interface PlateRow {
  id: string;
  slug: string;
  title: string;
  title_de: string | null;
  prompt: string;
  kind: string;
  category: string;
  language: string;
  svg: string;
  view_box_json: string;
  photo_url: string | null;
  photo_sha256: string | null;
  photo_width: number | null;
  photo_height: number | null;
  living_aid_json: string;
  citations_json: string;
  transit_alerts_json: string | null;
  dedication_json: string | null;
  is_public: number;
  is_seeded: number;
  generation_ms: number;
  created_at: string;
}

interface CaptureRow {
  id: string;
  mime_type: string;
  sha256: string;
  byte_length: number;
  image_bytes: Uint8Array;
  created_at: string;
  expires_at: number;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const DEFAULT_CAPTURE_TTL_MS = 15 * 60 * 1000;

function escapeLikePattern(term: string): string {
  return term.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function rowToPlate(row: PlateRow): TactilePlate {
  const viewBox = JSON.parse(row.view_box_json) as SvgViewBox;
  const livingAid = JSON.parse(row.living_aid_json) as LivingAidSpec;
  const citations = JSON.parse(row.citations_json) as VerifiedCitation[];
  const transitAlerts = row.transit_alerts_json
    ? (JSON.parse(row.transit_alerts_json) as TransitAlert[])
    : undefined;
  const dedication = row.dedication_json
    ? (JSON.parse(row.dedication_json) as PlateDedication)
    : undefined;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    ...(row.title_de ? { titleDe: row.title_de } : {}),
    prompt: row.prompt,
    kind: row.kind as PlateKind,
    category: row.category as PlateCategory,
    language: row.language as EspressoLanguage,
    svg: row.svg,
    viewBox,
    photoUrl: row.photo_url,
    ...(row.photo_width !== null ? { photoWidth: row.photo_width } : {}),
    ...(row.photo_height !== null ? { photoHeight: row.photo_height } : {}),
    livingAid,
    citations,
    ...(transitAlerts ? { transitAlerts } : {}),
    ...(dedication ? { dedication } : {}),
    isPublic: row.is_public === 1,
    isSeeded: row.is_seeded === 1,
    generationMs: row.generation_ms,
    createdAt: row.created_at,
  };
}

function rowToSummary(row: PlateRow): PlateSummary {
  const livingAid = JSON.parse(row.living_aid_json) as LivingAidSpec;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    ...(row.title_de ? { titleDe: row.title_de } : {}),
    prompt: row.prompt,
    kind: row.kind as PlateKind,
    category: row.category as PlateCategory,
    language: row.language as EspressoLanguage,
    hasPhoto: Boolean(row.photo_url || row.photo_sha256),
    photoUrl: row.photo_url,
    regionCount: livingAid.regions.length,
    livingMode: livingAid.mode,
    overviewSummary: livingAid.overviewSummary,
    ...(livingAid.overviewSummaryDe ? { overviewSummaryDe: livingAid.overviewSummaryDe } : {}),
    isSeeded: row.is_seeded === 1,
    createdAt: row.created_at,
  };
}

export class ArtifactStore {
  private readonly store: SqliteStore;
  private readonly photosRoot: string;
  private readonly photosRootPrefix: string;

  constructor(sqliteStore: SqliteStore, photosDir: string) {
    this.store = sqliteStore;
    this.photosRoot = resolve(photosDir);
    this.photosRootPrefix = this.photosRoot.endsWith(sep)
      ? this.photosRoot
      : `${this.photosRoot}${sep}`;

    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Server-configured PHOTOS_DIR canonicalized with path.resolve at startup.
    mkdirSync(this.photosRoot, { recursive: true });
  }

  private resolveSafePhotoPath(sha256: string): string {
    if (!SHA256_HEX_RE.test(sha256)) {
      throw badRequestError('Invalid photo digest identifier.', 'invalid_photo_id');
    }
    const candidate = resolve(this.photosRoot, `${sha256}.png`);
    if (!candidate.startsWith(this.photosRootPrefix)) {
      throw badRequestError('Photo path escaped configured photos directory.', 'path_traversal_blocked');
    }
    return candidate;
  }

  savePlate(plate: TactilePlate, options: { photoSha256?: string | null } = {}): TactilePlate {
    const idCheck = plateIdSchema.safeParse(plate.id);
    const slugCheck = plateSlugSchema.safeParse(plate.slug);
    if (!idCheck.success || !slugCheck.success) {
      throw badRequestError('Plate id or slug failed validation.', 'invalid_plate_identifier');
    }

    const photoSha256 =
      options.photoSha256 && SHA256_HEX_RE.test(options.photoSha256)
        ? options.photoSha256
        : null;

    const stmt = this.store.db.prepare(`
      INSERT INTO plates (
        id, slug, title, title_de, prompt, kind, category, language,
        svg, view_box_json, photo_url, photo_sha256, photo_width, photo_height,
        living_aid_json, citations_json, transit_alerts_json, dedication_json,
        is_public, is_seeded, generation_ms, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        slug = excluded.slug,
        title = excluded.title,
        title_de = excluded.title_de,
        prompt = excluded.prompt,
        kind = excluded.kind,
        category = excluded.category,
        language = excluded.language,
        svg = excluded.svg,
        view_box_json = excluded.view_box_json,
        photo_url = excluded.photo_url,
        photo_sha256 = COALESCE(excluded.photo_sha256, plates.photo_sha256),
        photo_width = excluded.photo_width,
        photo_height = excluded.photo_height,
        living_aid_json = excluded.living_aid_json,
        citations_json = excluded.citations_json,
        transit_alerts_json = excluded.transit_alerts_json,
        dedication_json = excluded.dedication_json,
        is_public = excluded.is_public,
        is_seeded = excluded.is_seeded,
        generation_ms = excluded.generation_ms
    `);

    stmt.run(
      plate.id,
      plate.slug,
      plate.title,
      plate.titleDe ?? null,
      plate.prompt,
      plate.kind,
      plate.category,
      plate.language,
      plate.svg,
      JSON.stringify(plate.viewBox),
      plate.photoUrl,
      photoSha256,
      plate.photoWidth ?? null,
      plate.photoHeight ?? null,
      JSON.stringify(plate.livingAid),
      JSON.stringify(plate.citations),
      plate.transitAlerts ? JSON.stringify(plate.transitAlerts) : null,
      plate.dedication ? JSON.stringify(plate.dedication) : null,
      plate.isPublic ? 1 : 0,
      plate.isSeeded ? 1 : 0,
      Math.max(0, Math.round(plate.generationMs)),
      plate.createdAt
    );

    return plate;
  }

  getPlateById(id: string): TactilePlate | null {
    const parsed = plateIdSchema.safeParse(id);
    if (!parsed.success) {
      return null;
    }
    const stmt = this.store.db.prepare('SELECT * FROM plates WHERE id = ? LIMIT 1');
    const row = stmt.get(parsed.data) as PlateRow | undefined;
    return row ? rowToPlate(row) : null;
  }

  getPlateBySlug(slug: string): TactilePlate | null {
    const parsed = plateSlugSchema.safeParse(slug);
    if (!parsed.success) {
      return null;
    }
    const stmt = this.store.db.prepare('SELECT * FROM plates WHERE slug = ? LIMIT 1');
    const row = stmt.get(parsed.data) as PlateRow | undefined;
    return row ? rowToPlate(row) : null;
  }

  getPlateByIdOrSlug(idOrSlug: string): TactilePlate | null {
    const byId = this.getPlateById(idOrSlug);
    if (byId) {
      return byId;
    }
    return this.getPlateBySlug(idOrSlug);
  }

  listPublicPlates(filter: ListPublicPlatesFilter = {}): PlateSummary[] {
    const clauses: string[] = ['is_public = 1'];
    const params: Array<string | number> = [];

    if (filter.category) {
      clauses.push('category = ?');
      params.push(filter.category);
    }
    if (filter.language) {
      clauses.push('language = ?');
      params.push(filter.language);
    }
    if (filter.q && filter.q.trim().length > 0) {
      const like = `%${escapeLikePattern(filter.q.trim().slice(0, 120))}%`;
      clauses.push("(title LIKE ? ESCAPE '\\' OR COALESCE(title_de, '') LIKE ? ESCAPE '\\' OR prompt LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }

    const limit = Math.max(1, Math.min(100, Math.floor(filter.limit ?? 50)));
    const offset = Math.max(0, Math.floor(filter.offset ?? 0));
    params.push(limit, offset);

    const sql = `
      SELECT * FROM plates
      WHERE ${clauses.join(' AND ')}
      ORDER BY is_seeded DESC, created_at DESC
      LIMIT ? OFFSET ?
    `;

    const stmt = this.store.db.prepare(sql);
    const rows = stmt.all(...params) as unknown as PlateRow[];
    return rows.map((row) => rowToSummary(row));
  }

  publishPlate(input: PublishPlateInput): TactilePlate | null {
    const existing = this.getPlateByIdOrSlug(input.plateId);
    if (!existing) {
      return null;
    }

    const nextTitle = input.title && input.title.trim().length > 0 ? input.title.trim() : existing.title;
    const nextIsPublic = input.isPublic ?? true;
    const nextDedication = input.dedication ?? existing.dedication;

    const stmt = this.store.db.prepare(`
      UPDATE plates
      SET title = ?, dedication_json = ?, is_public = ?
      WHERE id = ?
    `);
    stmt.run(
      nextTitle,
      nextDedication ? JSON.stringify(nextDedication) : null,
      nextIsPublic ? 1 : 0,
      existing.id
    );

    return this.getPlateById(existing.id);
  }

  savePhotoBytes(bytes: Uint8Array, plateId?: string): SavedPhotoRef {
    const detected = detectImageMagicBytes(bytes);
    if (detected !== 'image/png') {
      throw badRequestError('Photo bytes must be a valid PNG image within 5 MB.', 'invalid_photo_bytes');
    }

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const targetPath = this.resolveSafePhotoPath(sha256);

    // eslint-disable-next-line security/detect-non-literal-fs-filename -- targetPath is validated against 64-hex sha256 and canonicalized photosRoot prefix.
    if (!existsSync(targetPath)) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- targetPath is validated against 64-hex sha256 and canonicalized photosRoot prefix.
      writeFileSync(targetPath, bytes);
    }

    const urlId = plateId && plateIdSchema.safeParse(plateId).success ? plateId : sha256;
    const photoUrl = `/api/artifacts/${urlId}/photo`;

    if (plateId && plateIdSchema.safeParse(plateId).success) {
      const updateStmt = this.store.db.prepare(
        'UPDATE plates SET photo_sha256 = ?, photo_url = ? WHERE id = ?'
      );
      updateStmt.run(sha256, photoUrl, plateId);
    }

    return {
      sha256,
      byteLength: bytes.byteLength,
      photoUrl,
    };
  }

  readPhotoBytes(plateIdOrSha256: string): Uint8Array | null {
    const trimmed = plateIdOrSha256.trim();
    let sha256: string | null = null;

    if (SHA256_HEX_RE.test(trimmed)) {
      sha256 = trimmed;
    } else if (plateIdSchema.safeParse(trimmed).success || plateSlugSchema.safeParse(trimmed).success) {
      const stmt = this.store.db.prepare(
        'SELECT photo_sha256 FROM plates WHERE id = ? OR slug = ? LIMIT 1'
      );
      const row = stmt.get(trimmed, trimmed) as { photo_sha256?: string | null } | undefined;
      if (row?.photo_sha256 && SHA256_HEX_RE.test(row.photo_sha256)) {
        sha256 = row.photo_sha256;
      }
    }

    if (!sha256) {
      return null;
    }

    const filePath = this.resolveSafePhotoPath(sha256);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- filePath is validated against 64-hex sha256 and canonicalized photosRoot prefix.
    if (!existsSync(filePath)) {
      return null;
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- filePath is validated against 64-hex sha256 and canonicalized photosRoot prefix.
    const buf = readFileSync(filePath);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  saveCapture(rawImage: Uint8Array | string, ttlMs = DEFAULT_CAPTURE_TTL_MS): StoredCapture {
    let bytes: Uint8Array | null;
    if (typeof rawImage === 'string') {
      if (/^https?:\/\//i.test(rawImage.trim()) || /^data:image\/svg\+xml/i.test(rawImage.trim())) {
        throw badRequestError(
          'Remote URLs and SVG uploads are rejected for camera captures.',
          'invalid_capture_image'
        );
      }
      bytes = decodeBase64ToBytes(rawImage);
    } else {
      bytes = rawImage;
    }

    if (!bytes) {
      throw badRequestError('Capture payload could not be decoded.', 'invalid_capture_image');
    }

    const mimeType = detectImageMagicBytes(bytes);
    if (!mimeType) {
      throw badRequestError(
        'Capture image must be valid PNG, JPEG, or WebP bytes within 5 MB.',
        'invalid_capture_image'
      );
    }

    const nowMs = Date.now();
    this.deleteExpiredCaptures(nowMs);

    const id = `cap_${randomBytes(12).toString('base64url')}`;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const createdAt = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + Math.max(60_000, ttlMs);

    const stmt = this.store.db.prepare(`
      INSERT INTO captures (id, mime_type, sha256, byte_length, image_bytes, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, mimeType, sha256, bytes.byteLength, bytes, createdAt, expiresAtMs);

    return {
      id,
      mimeType,
      sha256,
      byteLength: bytes.byteLength,
      bytes,
      createdAt,
      expiresAtMs,
    };
  }

  getCapture(captureId: string): StoredCapture | null {
    const parsed = captureIdSchema.safeParse(captureId);
    if (!parsed.success) {
      return null;
    }

    const nowMs = Date.now();
    const stmt = this.store.db.prepare(`
      SELECT id, mime_type, sha256, byte_length, image_bytes, created_at, expires_at
      FROM captures
      WHERE id = ? AND expires_at > ?
      LIMIT 1
    `);
    const row = stmt.get(parsed.data, nowMs) as CaptureRow | undefined;
    if (!row) {
      return null;
    }

    const rawBytes = new Uint8Array(
      row.image_bytes.buffer,
      row.image_bytes.byteOffset,
      row.image_bytes.byteLength
    );

    return {
      id: row.id,
      mimeType: row.mime_type as DetectedImageMime,
      sha256: row.sha256,
      byteLength: row.byte_length,
      bytes: rawBytes,
      createdAt: row.created_at,
      expiresAtMs: row.expires_at,
    };
  }

  deleteExpiredCaptures(nowMs = Date.now()): number {
    const stmt = this.store.db.prepare('DELETE FROM captures WHERE expires_at <= ?');
    const info = stmt.run(nowMs);
    return Number(info.changes);
  }
}
