import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as sqlite from 'node:sqlite';
import type { DatabaseSync, StatementSync } from 'node:sqlite';

export interface SqliteStoreOptions {
  readonly dbPath: string;
}

type SqliteDatabaseCtor = typeof sqlite.DatabaseSync;

const SqliteDatabase: SqliteDatabaseCtor =
  (sqlite as typeof sqlite & { Database?: SqliteDatabaseCtor }).Database ?? sqlite.DatabaseSync;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS plates (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  title_de TEXT,
  prompt TEXT NOT NULL,
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  language TEXT NOT NULL,
  svg TEXT NOT NULL,
  view_box_json TEXT NOT NULL,
  photo_url TEXT,
  photo_sha256 TEXT,
  photo_width INTEGER,
  photo_height INTEGER,
  living_aid_json TEXT NOT NULL,
  braille_document_json TEXT,
  citations_json TEXT NOT NULL,
  transit_alerts_json TEXT,
  dedication_json TEXT,
  is_public INTEGER NOT NULL DEFAULT 0,
  is_seeded INTEGER NOT NULL DEFAULT 0,
  generation_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plates_public_created
  ON plates (is_public, is_seeded DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_plates_category_lang
  ON plates (category, language);

CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY,
  mime_type TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  byte_length INTEGER NOT NULL,
  image_bytes BLOB NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_captures_expires
  ON captures (expires_at);

CREATE TABLE IF NOT EXISTS photos (
  sha256 TEXT PRIMARY KEY,
  png_bytes BLOB NOT NULL,
  byte_length INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
`;

function ensureParentDirectory(resolvedFilePath: string): void {
  const parentDir = dirname(resolvedFilePath);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Server-configured DB_PATH canonicalized with path.resolve at startup.
  mkdirSync(parentDir, { recursive: true });
}

export class SqliteStore {
  readonly db: DatabaseSync;
  readonly dbPath: string;
  readonly isMemory: boolean;
  private readonly pingStmt: StatementSync;
  private closed = false;

  constructor(options: SqliteStoreOptions) {
    this.isMemory = options.dbPath === ':memory:';
    this.dbPath = this.isMemory ? ':memory:' : resolve(options.dbPath);

    if (!this.isMemory) {
      ensureParentDirectory(this.dbPath);
    }

    this.db = new SqliteDatabase(this.dbPath, {
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    });

    if (!this.isMemory) {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA_SQL);
    this.ensurePlatesColumns();
    this.pingStmt = this.db.prepare('SELECT 1 AS ok');
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private ensurePlatesColumns(): void {
    const columns = this.db.prepare('PRAGMA table_info(plates)').all() as Array<{ name?: string }>;
    if (!columns.some((col) => col.name === 'braille_document_json')) {
      this.db.exec('ALTER TABLE plates ADD COLUMN braille_document_json TEXT');
    }
  }

  ping(): boolean {
    if (this.closed) {
      return false;
    }
    try {
      const row = this.pingStmt.get() as { ok?: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  checkpointAndClose(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      if (!this.isMemory) {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      }
    } finally {
      this.db.close();
    }
  }
}
