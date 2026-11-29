import { createHash, randomBytes } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';
import {
  detectImageMagicBytes,
  plateIdSchema,
  plateSlugSchema,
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
import { badRequestError, forbiddenError } from '../lib/errors.js';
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

export interface StoredPhotoAsset {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mimeType: 'image/png';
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

interface PlateSummaryRow {
  id: string;
  slug: string;
  title: string;
  title_de: string | null;
  prompt: string;
  kind: string;
  category: string;
  language: string;
  photo_url: string | null;
  photo_sha256: string | null;
  living_aid_json: string;
  is_seeded: number;
  created_at: string;
}

interface PreparedStatements {
  readonly savePlate: StatementSync;
  readonly getPlateById: StatementSync;
  readonly getPlateBySlug: StatementSync;
  readonly listPublicPlates: StatementSync;
  readonly updatePublishedPlate: StatementSync;
  readonly insertPhoto: StatementSync;
  readonly updatePlatePhoto: StatementSync;
  readonly readPhotoBySha256: StatementSync;
  readonly readPhotoByIdOrSlug: StatementSync;
  readonly deleteOverflowUnlistedPlates: StatementSync;
  readonly detachOverflowUnlistedPhotos: StatementSync;
  readonly deleteOrphanPhotos: StatementSync;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

function escapeLikePattern(term: string): string {
  return term.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function buildUniqueCloneSlug(titleOrSlug: string, hexSuffix: string): string {
  const base = titleOrSlug
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 46);
  // Keep the whole random suffix: the slug is as much an address for the copy as its id is.
  const combined = `${base || 'plate'}-${hexSuffix}`.slice(0, 64).replace(/-+$/g, '');
  return plateSlugSchema.safeParse(combined).success ? combined : `plate-${hexSuffix}`;
}

function toArrayBufferView(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(raw.buffer as ArrayBuffer, raw.byteOffset, raw.byteLength);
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

function rowToSummary(row: PlateSummaryRow): PlateSummary {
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

export interface ArtifactStoreOptions {
  /** Newest unlisted (not public, not seeded) plates kept; older ones are deleted. */
  readonly maxUnlistedPlates?: number;
  /** Newest unlisted plates that keep their generated photo; older ones keep only the SVG. */
  readonly maxUnlistedPhotos?: number;
  /** A photo is saved shortly before its plate, so unreferenced photos get this long to be claimed. */
  readonly orphanPhotoGraceMs?: number;
}

const DEFAULT_MAX_UNLISTED_PLATES = 1_000;
const DEFAULT_MAX_UNLISTED_PHOTOS = 64;
const DEFAULT_ORPHAN_PHOTO_GRACE_MS = 30 * 60 * 1000;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_PHOTO_DIMENSION_PX = 8_192;
const PNG_IHDR_END_OFFSET = 24;

/** Reads width/height from the PNG IHDR chunk, or null when the header is truncated or malformed. */
function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < PNG_IHDR_END_OFFSET) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Chunk type at offset 12 must be "IHDR"
  if (view.getUint32(12) !== 0x49484452) {
    return null;
  }
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export class ArtifactStore {
  private readonly stmts: PreparedStatements;
  private readonly maxUnlistedPlates: number;
  private readonly maxUnlistedPhotos: number;
  private readonly orphanPhotoGraceMs: number;

  constructor(sqliteStore: SqliteStore, options: ArtifactStoreOptions = {}) {
    const db = sqliteStore.db;
    this.maxUnlistedPlates = Math.max(1, options.maxUnlistedPlates ?? DEFAULT_MAX_UNLISTED_PLATES);
    this.maxUnlistedPhotos = Math.max(1, options.maxUnlistedPhotos ?? DEFAULT_MAX_UNLISTED_PHOTOS);
    this.orphanPhotoGraceMs = Math.max(
      0,
      options.orphanPhotoGraceMs ?? DEFAULT_ORPHAN_PHOTO_GRACE_MS
    );

    this.stmts = {
      savePlate: db.prepare(`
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
      `),
      getPlateById: db.prepare('SELECT * FROM plates WHERE id = ? LIMIT 1'),
      getPlateBySlug: db.prepare('SELECT * FROM plates WHERE slug = ? LIMIT 1'),
      listPublicPlates: db.prepare(`
        SELECT
          id, slug, title, title_de, prompt, kind, category, language,
          photo_url, photo_sha256, living_aid_json, is_seeded, created_at
        FROM plates
        WHERE is_public = 1
          AND (? IS NULL OR category = ?)
          AND (? IS NULL OR language = ?)
          AND (
            ? IS NULL
            OR slug LIKE ? ESCAPE '\\'
            OR category LIKE ? ESCAPE '\\'
            OR title LIKE ? ESCAPE '\\'
            OR COALESCE(title_de, '') LIKE ? ESCAPE '\\'
            OR prompt LIKE ? ESCAPE '\\'
            OR COALESCE(json_extract(living_aid_json, '$.overviewSummary'), '') LIKE ? ESCAPE '\\'
            OR COALESCE(json_extract(living_aid_json, '$.overviewSummaryDe'), '') LIKE ? ESCAPE '\\'
          )
        ORDER BY is_seeded DESC, created_at DESC
        LIMIT ? OFFSET ?
      `),
      updatePublishedPlate: db.prepare(`
        UPDATE plates
        SET title = ?, dedication_json = ?, is_public = ?
        WHERE id = ? AND is_seeded = 0
      `),
      insertPhoto: db.prepare(`
        INSERT OR IGNORE INTO photos (sha256, png_bytes, byte_length, created_at)
        VALUES (?, ?, ?, ?)
      `),
      updatePlatePhoto: db.prepare('UPDATE plates SET photo_sha256 = ?, photo_url = ? WHERE id = ?'),
      readPhotoBySha256: db.prepare('SELECT png_bytes FROM photos WHERE sha256 = ? LIMIT 1'),
      readPhotoByIdOrSlug: db.prepare(`
        SELECT ph.png_bytes
        FROM plates p
        INNER JOIN photos ph ON ph.sha256 = p.photo_sha256
        WHERE p.id = ? OR p.slug = ?
        LIMIT 1
      `),
      deleteOverflowUnlistedPlates: db.prepare(`
        DELETE FROM plates WHERE rowid IN (
          SELECT rowid FROM plates
          WHERE is_public = 0 AND is_seeded = 0
          ORDER BY created_at DESC
          LIMIT -1 OFFSET ?
        )
      `),
      detachOverflowUnlistedPhotos: db.prepare(`
        UPDATE plates INDEXED BY idx_plates_unlisted_photo
        SET photo_sha256 = NULL, photo_url = NULL, photo_width = NULL, photo_height = NULL
        WHERE is_public = 0 AND is_seeded = 0 AND photo_sha256 IS NOT NULL
          AND rowid NOT IN (
            SELECT rowid FROM plates INDEXED BY idx_plates_unlisted_photo
            WHERE is_public = 0 AND is_seeded = 0 AND photo_sha256 IS NOT NULL
            ORDER BY created_at DESC
            LIMIT ?
          )
      `),
      deleteOrphanPhotos: db.prepare(`
        DELETE FROM photos
        WHERE created_at <= ?
          AND NOT EXISTS (SELECT 1 FROM plates p WHERE p.photo_sha256 = photos.sha256)
      `),
    };
  }

  /**
   * Bounds what anonymous generation can store: only the newest unlisted plates are kept, only the
   * newest of those keep a photo, and photos no plate references are dropped. Public and seeded
   * plates, and the photos they reference, are never touched.
   */
  private pruneUnlisted(): void {
    this.stmts.deleteOverflowUnlistedPlates.run(this.maxUnlistedPlates);
    this.stmts.detachOverflowUnlistedPhotos.run(this.maxUnlistedPhotos);
    this.stmts.deleteOrphanPhotos.run(new Date(Date.now() - this.orphanPhotoGraceMs).toISOString());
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

    this.stmts.savePlate.run(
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

    if (!plate.isPublic && !plate.isSeeded) {
      this.pruneUnlisted();
    }

    return plate;
  }

  getPlateById(id: string): TactilePlate | null {
    const parsed = plateIdSchema.safeParse(id);
    if (!parsed.success) {
      return null;
    }
    const row = this.stmts.getPlateById.get(parsed.data) as PlateRow | undefined;
    return row ? rowToPlate(row) : null;
  }

  getPlateBySlug(slug: string): TactilePlate | null {
    const parsed = plateSlugSchema.safeParse(slug);
    if (!parsed.success) {
      return null;
    }
    const row = this.stmts.getPlateBySlug.get(parsed.data) as PlateRow | undefined;
    return row ? rowToPlate(row) : null;
  }

  private getPlateRowByIdOrSlug(idOrSlug: string): PlateRow | null {
    const idParsed = plateIdSchema.safeParse(idOrSlug);
    if (idParsed.success) {
      const byId = this.stmts.getPlateById.get(idParsed.data) as PlateRow | undefined;
      if (byId) {
        return byId;
      }
    }
    const slugParsed = plateSlugSchema.safeParse(idOrSlug);
    if (slugParsed.success) {
      const bySlug = this.stmts.getPlateBySlug.get(slugParsed.data) as PlateRow | undefined;
      if (bySlug) {
        return bySlug;
      }
    }
    return null;
  }

  getPlateByIdOrSlug(idOrSlug: string): TactilePlate | null {
    const row = this.getPlateRowByIdOrSlug(idOrSlug);
    return row ? rowToPlate(row) : null;
  }

  listPublicPlates(filter: ListPublicPlatesFilter = {}): PlateSummary[] {
    const category = filter.category ?? null;
    const language = filter.language ?? null;
    const trimmedQ = filter.q?.trim().slice(0, 120) ?? '';
    const like = trimmedQ.length > 0 ? `%${escapeLikePattern(trimmedQ)}%` : null;
    const limit = Math.max(1, Math.min(100, Math.floor(filter.limit ?? 50)));
    const offset = Math.max(0, Math.floor(filter.offset ?? 0));

    const rows = this.stmts.listPublicPlates.all(
      category,
      category,
      language,
      language,
      like,
      like,
      like,
      like,
      like,
      like,
      like,
      like,
      limit,
      offset
    ) as unknown as PlateSummaryRow[];

    return rows.map((row) => rowToSummary(row));
  }

  publishPlate(input: PublishPlateInput): TactilePlate | null {
    const row = this.getPlateRowByIdOrSlug(input.plateId);
    if (!row) {
      return null;
    }

    const existing = rowToPlate(row);
    const nextIsPublic = input.isPublic ?? true;

    if (existing.isSeeded && !nextIsPublic) {
      throw forbiddenError(
        'Seeded Commons plates cannot be unpublished.',
        'seeded_plate_immutable'
      );
    }

    const nextTitle =
      input.title && input.title.trim().length > 0 ? input.title.trim() : existing.title;
    const nextDedication = input.dedication ?? existing.dedication;
    // Copy-on-write for anything already visible in the Commons: plates have no owner, so an
    // in-place update would let any caller rename, re-dedicate, or unpublish someone else's plate.
    const shouldClone = existing.isSeeded || existing.isPublic;

    if (shouldClone) {
      const hexSuffix = randomBytes(8).toString('hex');
      const newId = `pl_${hexSuffix}`;
      const existingPhotoSha256 =
        row.photo_sha256 && SHA256_HEX_RE.test(row.photo_sha256) ? row.photo_sha256 : null;
      const nextPhotoUrl = existingPhotoSha256
        ? `/api/artifacts/${newId}/photo`
        : existing.photoUrl;

      const cloned: TactilePlate = {
        ...existing,
        id: newId,
        slug: buildUniqueCloneSlug(nextTitle || existing.slug, hexSuffix),
        title: nextTitle,
        photoUrl: nextPhotoUrl,
        ...(nextDedication ? { dedication: nextDedication } : {}),
        isPublic: nextIsPublic,
        isSeeded: false,
        createdAt: new Date().toISOString(),
      };

      return this.savePlate(cloned, { photoSha256: existingPhotoSha256 });
    }

    this.stmts.updatePublishedPlate.run(
      nextTitle,
      nextDedication ? JSON.stringify(nextDedication) : null,
      nextIsPublic ? 1 : 0,
      existing.id
    );

    return this.getPlateById(existing.id);
  }

  savePhotoBytes(bytes: Uint8Array, plateId?: string): SavedPhotoRef {
    const detected = detectImageMagicBytes(bytes);
    const dimensions = detected === 'image/png' ? readPngDimensions(bytes) : null;
    // A tiny PNG can declare a huge canvas, so bound the declared size as well as the byte length.
    if (
      dimensions === null ||
      bytes.byteLength > MAX_PHOTO_BYTES ||
      dimensions.width < 1 ||
      dimensions.height < 1 ||
      dimensions.width > MAX_PHOTO_DIMENSION_PX ||
      dimensions.height > MAX_PHOTO_DIMENSION_PX
    ) {
      throw badRequestError(
        'Photo bytes must be a valid PNG image within 5 MB and 8192 px per side.',
        'invalid_photo_bytes'
      );
    }

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const createdAt = new Date().toISOString();
    this.stmts.insertPhoto.run(sha256, bytes, bytes.byteLength, createdAt);

    const validPlateId =
      plateId && plateIdSchema.safeParse(plateId).success ? plateId : null;
    const photoUrl = `/api/artifacts/${validPlateId ?? sha256}/photo`;

    if (validPlateId) {
      this.stmts.updatePlatePhoto.run(sha256, photoUrl, validPlateId);
    }

    return {
      sha256,
      byteLength: bytes.byteLength,
      photoUrl,
    };
  }

  readPhotoByPlateIdOrSlug(idOrSlug: string): StoredPhotoAsset | null {
    const trimmed = idOrSlug.trim();
    let photoRow: { png_bytes?: Uint8Array } | undefined;

    if (SHA256_HEX_RE.test(trimmed)) {
      photoRow = this.stmts.readPhotoBySha256.get(trimmed) as
        | { png_bytes?: Uint8Array }
        | undefined;
    } else if (
      plateIdSchema.safeParse(trimmed).success ||
      plateSlugSchema.safeParse(trimmed).success
    ) {
      photoRow = this.stmts.readPhotoByIdOrSlug.get(trimmed, trimmed) as
        | { png_bytes?: Uint8Array }
        | undefined;
    }

    if (!photoRow?.png_bytes) {
      return null;
    }
    return {
      bytes: toArrayBufferView(photoRow.png_bytes),
      mimeType: 'image/png',
    };
  }
}
