import { createHash, randomBytes } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';
import {
  brailleDocumentSchema,
  captureIdSchema,
  decodeBase64ToBytes,
  detectImageMagicBytes,
  plateIdSchema,
  plateSlugSchema,
  type BrailleDocument,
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
  braille_document_json: string | null;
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

interface CaptureRow {
  id: string;
  mime_type: string;
  sha256: string;
  byte_length: number;
  image_bytes: Uint8Array;
  created_at: string;
  expires_at: number;
}

interface CaptureMetaRow {
  id: string;
  byte_length: number;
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
  readonly insertCapture: StatementSync;
  readonly getCapture: StatementSync;
  readonly deleteExpiredCaptures: StatementSync;
  readonly listCapturesFifo: StatementSync;
  readonly deleteCaptureById: StatementSync;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const DEFAULT_CAPTURE_TTL_MS = 15 * 60 * 1000;
const CAPTURE_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
export const MAX_CAPTURES = 32;
export const MAX_TOTAL_CAPTURE_BYTES = 64 * 1024 * 1024;

function escapeLikePattern(term: string): string {
  return term.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function buildUniqueCloneSlug(titleOrSlug: string, hexSuffix: string): string {
  const base = titleOrSlug
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const shortSuffix = hexSuffix.slice(0, 8);
  const combined = `${base || 'plate'}-${shortSuffix}`.slice(0, 64).replace(/-+$/g, '');
  return plateSlugSchema.safeParse(combined).success ? combined : `plate-${shortSuffix}`;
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

  let brailleDocument: BrailleDocument | undefined;
  if (row.braille_document_json) {
    try {
      const parsedDoc = brailleDocumentSchema.safeParse(JSON.parse(row.braille_document_json));
      if (parsedDoc.success) {
        brailleDocument = parsedDoc.data;
      }
    } catch {
      brailleDocument = undefined;
    }
  }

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
    ...(brailleDocument ? { brailleDocument } : {}),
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

export class ArtifactStore {
  private readonly store: SqliteStore;
  private readonly stmts: PreparedStatements;
  private readonly captureSweepTimer: ReturnType<typeof setInterval>;

  constructor(sqliteStore: SqliteStore) {
    this.store = sqliteStore;
    const db = sqliteStore.db;

    this.stmts = {
      savePlate: db.prepare(`
        INSERT INTO plates (
          id, slug, title, title_de, prompt, kind, category, language,
          svg, view_box_json, photo_url, photo_sha256, photo_width, photo_height,
          living_aid_json, braille_document_json, citations_json, transit_alerts_json, dedication_json,
          is_public, is_seeded, generation_ms, created_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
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
          braille_document_json = excluded.braille_document_json,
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
      insertCapture: db.prepare(`
        INSERT INTO captures (id, mime_type, sha256, byte_length, image_bytes, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `),
      getCapture: db.prepare(`
        SELECT id, mime_type, sha256, byte_length, image_bytes, created_at, expires_at
        FROM captures
        WHERE id = ? AND expires_at > ?
        LIMIT 1
      `),
      deleteExpiredCaptures: db.prepare('DELETE FROM captures WHERE expires_at <= ?'),
      listCapturesFifo: db.prepare('SELECT id, byte_length FROM captures ORDER BY rowid ASC'),
      deleteCaptureById: db.prepare('DELETE FROM captures WHERE id = ?'),
    };

    // Periodically sweep expired camera captures so RAM-backed Cloud Run /tmp never leaks
    this.captureSweepTimer = setInterval(() => {
      if (this.store.isClosed) {
        clearInterval(this.captureSweepTimer);
        return;
      }
      try {
        this.deleteExpiredCaptures();
      } catch {
        // Store closed during shutdown
      }
    }, CAPTURE_SWEEP_INTERVAL_MS);
    this.captureSweepTimer.unref();
  }

  dispose(): void {
    clearInterval(this.captureSweepTimer);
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

    let brailleDocumentJson: string | null = null;
    if (plate.brailleDocument !== undefined) {
      const parsedDoc = brailleDocumentSchema.safeParse(plate.brailleDocument);
      if (!parsedDoc.success) {
        throw badRequestError('Braille document failed validation.', 'invalid_braille_document');
      }
      brailleDocumentJson = JSON.stringify(parsedDoc.data);
    }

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
      brailleDocumentJson,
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
    const shouldClone =
      existing.isSeeded || (existing.isPublic && existing.dedication !== undefined);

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
    if (detected !== 'image/png') {
      throw badRequestError(
        'Photo bytes must be a valid PNG image within 5 MB.',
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

  saveCapture(rawImage: Uint8Array | string, ttlMs = DEFAULT_CAPTURE_TTL_MS): StoredCapture {
    let bytes: Uint8Array | null;
    if (typeof rawImage === 'string') {
      const trimmed = rawImage.trim();
      if (/^https?:\/\//i.test(trimmed) || /^data:image\/svg\+xml/i.test(trimmed)) {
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
    this.enforceCaptureCaps(bytes.byteLength);

    const id = `cap_${randomBytes(12).toString('base64url')}`;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const createdAt = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + Math.max(60_000, ttlMs);

    this.stmts.insertCapture.run(id, mimeType, sha256, bytes.byteLength, bytes, createdAt, expiresAtMs);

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

  private enforceCaptureCaps(incomingByteLength: number): void {
    const existing = this.stmts.listCapturesFifo.all() as unknown as CaptureMetaRow[];
    let count = existing.length;
    let totalBytes = 0;
    for (const row of existing) {
      totalBytes += row.byte_length;
    }

    for (const row of existing) {
      if (count < MAX_CAPTURES && totalBytes + incomingByteLength <= MAX_TOTAL_CAPTURE_BYTES) {
        break;
      }
      this.stmts.deleteCaptureById.run(row.id);
      count -= 1;
      totalBytes = Math.max(0, totalBytes - row.byte_length);
    }
  }

  getCapture(captureId: string): StoredCapture | null {
    const parsed = captureIdSchema.safeParse(captureId);
    if (!parsed.success) {
      return null;
    }

    const row = this.stmts.getCapture.get(parsed.data, Date.now()) as CaptureRow | undefined;
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      mimeType: row.mime_type as DetectedImageMime,
      sha256: row.sha256,
      byteLength: row.byte_length,
      bytes: toArrayBufferView(row.image_bytes),
      createdAt: row.created_at,
      expiresAtMs: row.expires_at,
    };
  }

  deleteExpiredCaptures(nowMs = Date.now()): number {
    const info = this.stmts.deleteExpiredCaptures.run(nowMs);
    return Number(info.changes);
  }
}
