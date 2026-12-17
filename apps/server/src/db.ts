import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MenuWeekSchema,
  PublicSettingsSchema,
  type MenuRevisionSummary,
  type MenuWeek,
  type PublicSettings,
} from '@kabu-menu/shared';

export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  siteTitle: '宝宝每日食谱',
  hideSchoolName: true,
  cutoffHour: 16,
  dislikeKeywords: ['菠萝', '凤梨'],
};

export interface WeeklyMenuRow {
  weekStart: string;
  weekEnd: string;
  payload: MenuWeek;
  imageFilename: string | null;
  revision: number;
  updatedAt: string;
}

export interface AdminWeeklyMenuRow extends WeeklyMenuRow {
  hasPreviousRevision: boolean;
  previousRevision: MenuRevisionSummary | null;
}

interface RawWeeklyMenuRow {
  week_start: string;
  week_end: string;
  payload_json: string;
  image_filename: string | null;
  revision: number;
  updated_at: string;
}

interface RawRevisionRow {
  id: number;
  week_start: string;
  revision: number;
  payload_json: string;
  image_filename: string | null;
  created_at: string;
}

export class MenuDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initPragmas();
    this.migrate();
  }

  private initPragmas(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
    `);
  }

  private migrate(): void {
    const versionRow = this.db.prepare('PRAGMA user_version').get() as
      | { user_version: number }
      | undefined;
    let currentVersion = versionRow?.user_version ?? 0;

    if (currentVersion < 1) {
      this.db.exec(`
        BEGIN;
        CREATE TABLE IF NOT EXISTS weekly_menus (
          week_start TEXT PRIMARY KEY,
          week_end TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          image_filename TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        PRAGMA user_version = 1;
        COMMIT;
      `);
      currentVersion = 1;
    }

    if (currentVersion < 2) {
      const columns = this.db
        .prepare('PRAGMA table_info(weekly_menus)')
        .all() as Array<{ name: string }>;
      const hasRevisionColumn = columns.some((col) => col.name === 'revision');

      this.db.exec('BEGIN;');
      try {
        if (!hasRevisionColumn) {
          this.db.exec(
            'ALTER TABLE weekly_menus ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;',
          );
        }
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS menu_revisions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            week_start TEXT NOT NULL,
            revision INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            image_filename TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_menu_revisions_week_start_id
            ON menu_revisions (week_start, id DESC);
          PRAGMA user_version = 2;
          COMMIT;
        `);
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  healthCheck(): boolean {
    const row = this.db.prepare('SELECT 1 AS ok').get() as
      | { ok: number }
      | undefined;
    return row?.ok === 1;
  }

  getSessionVersion(): number {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('session_version') as { value_json: string } | undefined;

    if (!row) {
      return 1;
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json);
      if (typeof parsed === 'number' && Number.isInteger(parsed) && parsed >= 1) {
        return parsed;
      }
      return 1;
    } catch {
      return 1;
    }
  }

  bumpSessionVersion(updatedAt: string): number {
    const next = this.getSessionVersion() + 1;
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run('session_version', JSON.stringify(next), updatedAt);
    return next;
  }

  getPublicSettings(): PublicSettings {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('public_settings') as { value_json: string } | undefined;

    if (!row) {
      return DEFAULT_PUBLIC_SETTINGS;
    }
    try {
      const parsed = PublicSettingsSchema.safeParse(JSON.parse(row.value_json));
      return parsed.success ? parsed.data : DEFAULT_PUBLIC_SETTINGS;
    } catch {
      return DEFAULT_PUBLIC_SETTINGS;
    }
  }

  savePublicSettings(settings: PublicSettings, updatedAt: string): void {
    const validated = PublicSettingsSchema.parse(settings);
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run('public_settings', JSON.stringify(validated), updatedAt);
  }

  countWeeks(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM weekly_menus')
      .get() as { count: number } | undefined;
    return row?.count ?? 0;
  }

  upsertWeek(
    week: MenuWeek,
    imageFilename: string | null | undefined,
    updatedAt: string,
  ): AdminWeeklyMenuRow {
    const validated = MenuWeekSchema.parse(week);
    const payloadJson = JSON.stringify(validated);

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = this.db
        .prepare(
          `SELECT week_start, week_end, payload_json, image_filename, revision, updated_at
           FROM weekly_menus
           WHERE week_start = ?`,
        )
        .get(validated.weekStart) as unknown as RawWeeklyMenuRow | undefined;

      if (existing) {
        this.db
          .prepare(
            `INSERT INTO menu_revisions (week_start, revision, payload_json, image_filename, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(
            existing.week_start,
            existing.revision,
            existing.payload_json,
            existing.image_filename,
            existing.updated_at,
          );

        const nextRevision = existing.revision + 1;
        const resolvedImageFilename =
          imageFilename === undefined ? existing.image_filename : imageFilename;

        this.db
          .prepare(
            `UPDATE weekly_menus
             SET week_end = ?, payload_json = ?, image_filename = ?, revision = ?, updated_at = ?
             WHERE week_start = ?`,
          )
          .run(
            validated.weekEnd,
            payloadJson,
            resolvedImageFilename,
            nextRevision,
            updatedAt,
            validated.weekStart,
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO weekly_menus (week_start, week_end, payload_json, image_filename, revision, updated_at)
             VALUES (?, ?, ?, ?, 1, ?)`,
          )
          .run(
            validated.weekStart,
            validated.weekEnd,
            payloadJson,
            imageFilename ?? null,
            updatedAt,
          );
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    const updated = this.getAdminWeek(validated.weekStart);
    if (!updated) {
      throw new Error(`Failed to read back upserted week ${validated.weekStart}`);
    }
    return updated;
  }

  rollbackWeek(weekStart: string, rolledBackAt: string): AdminWeeklyMenuRow | null {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const latestRev = this.db
        .prepare(
          `SELECT id, week_start, revision, payload_json, image_filename, created_at
           FROM menu_revisions
           WHERE week_start = ?
           ORDER BY id DESC
           LIMIT 1`,
        )
        .get(weekStart) as unknown as RawRevisionRow | undefined;

      if (!latestRev) {
        this.db.exec('ROLLBACK;');
        return null;
      }

      const parsed = MenuWeekSchema.parse(JSON.parse(latestRev.payload_json));

      this.db
        .prepare(
          `INSERT INTO weekly_menus (week_start, week_end, payload_json, image_filename, revision, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(week_start) DO UPDATE SET
             week_end = excluded.week_end,
             payload_json = excluded.payload_json,
             image_filename = excluded.image_filename,
             revision = excluded.revision,
             updated_at = excluded.updated_at`,
        )
        .run(
          parsed.weekStart,
          parsed.weekEnd,
          JSON.stringify(parsed),
          latestRev.image_filename,
          latestRev.revision,
          rolledBackAt,
        );

      this.db.prepare('DELETE FROM menu_revisions WHERE id = ?').run(latestRev.id);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getAdminWeek(weekStart);
  }

  private getLatestRevisionSummary(weekStart: string): MenuRevisionSummary | null {
    const row = this.db
      .prepare(
        `SELECT revision, created_at
         FROM menu_revisions
         WHERE week_start = ?
         ORDER BY id DESC
         LIMIT 1`,
      )
      .get(weekStart) as { revision: number; created_at: string } | undefined;

    if (!row) {
      return null;
    }
    return {
      revision: row.revision,
      createdAt: row.created_at,
    };
  }

  private parseRow(row: RawWeeklyMenuRow): WeeklyMenuRow | null {
    try {
      const parsed = MenuWeekSchema.safeParse(JSON.parse(row.payload_json));
      if (!parsed.success) {
        return null;
      }
      return {
        weekStart: row.week_start,
        weekEnd: row.week_end,
        payload: parsed.data,
        imageFilename: row.image_filename,
        revision: row.revision,
        updatedAt: row.updated_at,
      };
    } catch {
      return null;
    }
  }

  listWeeks(): WeeklyMenuRow[] {
    const rows = this.db
      .prepare(
        `SELECT week_start, week_end, payload_json, image_filename, revision, updated_at
         FROM weekly_menus
         ORDER BY week_start ASC`,
      )
      .all() as unknown as RawWeeklyMenuRow[];

    const results: WeeklyMenuRow[] = [];
    for (const row of rows) {
      const parsed = this.parseRow(row);
      if (parsed) {
        results.push(parsed);
      }
    }
    return results;
  }

  listAdminWeeks(): AdminWeeklyMenuRow[] {
    return this.listWeeks().map((row) => {
      const previousRevision = this.getLatestRevisionSummary(row.weekStart);
      return {
        ...row,
        hasPreviousRevision: previousRevision !== null,
        previousRevision,
      };
    });
  }

  getWeek(weekStart: string): WeeklyMenuRow | null {
    const row = this.db
      .prepare(
        `SELECT week_start, week_end, payload_json, image_filename, revision, updated_at
         FROM weekly_menus
         WHERE week_start = ?`,
      )
      .get(weekStart) as unknown as RawWeeklyMenuRow | undefined;

    return row ? this.parseRow(row) : null;
  }

  getAdminWeek(weekStart: string): AdminWeeklyMenuRow | null {
    const base = this.getWeek(weekStart);
    if (!base) {
      return null;
    }
    const previousRevision = this.getLatestRevisionSummary(base.weekStart);
    return {
      ...base,
      hasPreviousRevision: previousRevision !== null,
      previousRevision,
    };
  }

  close(): void {
    this.db.close();
  }
}
