import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MenuWeekSchema,
  PublicSettingsSchema,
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
  updatedAt: string;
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
    const currentVersion = versionRow?.user_version ?? 0;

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
    }
  }

  healthCheck(): boolean {
    const row = this.db.prepare('SELECT 1 AS ok').get() as
      | { ok: number }
      | undefined;
    return row?.ok === 1;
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
    imageFilename: string | null,
    updatedAt: string,
  ): void {
    const validated = MenuWeekSchema.parse(week);
    this.db
      .prepare(
        `INSERT INTO weekly_menus (week_start, week_end, payload_json, image_filename, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(week_start) DO UPDATE SET
           week_end = excluded.week_end,
           payload_json = excluded.payload_json,
           image_filename = excluded.image_filename,
           updated_at = excluded.updated_at`,
      )
      .run(
        validated.weekStart,
        validated.weekEnd,
        JSON.stringify(validated),
        imageFilename,
        updatedAt,
      );
  }

  listWeeks(): WeeklyMenuRow[] {
    const rows = this.db
      .prepare(
        `SELECT week_start, week_end, payload_json, image_filename, updated_at
         FROM weekly_menus
         ORDER BY week_start ASC`,
      )
      .all() as Array<{
      week_start: string;
      week_end: string;
      payload_json: string;
      image_filename: string | null;
      updated_at: string;
    }>;

    const results: WeeklyMenuRow[] = [];
    for (const row of rows) {
      try {
        const parsed = MenuWeekSchema.safeParse(JSON.parse(row.payload_json));
        if (parsed.success) {
          results.push({
            weekStart: row.week_start,
            weekEnd: row.week_end,
            payload: parsed.data,
            imageFilename: row.image_filename,
            updatedAt: row.updated_at,
          });
        }
      } catch {
        // Ignore corrupt JSON rows instead of crashing bootstrap
      }
    }
    return results;
  }

  getWeek(weekStart: string): WeeklyMenuRow | null {
    const row = this.db
      .prepare(
        `SELECT week_start, week_end, payload_json, image_filename, updated_at
         FROM weekly_menus
         WHERE week_start = ?`,
      )
      .get(weekStart) as
      | {
          week_start: string;
          week_end: string;
          payload_json: string;
          image_filename: string | null;
          updated_at: string;
        }
      | undefined;

    if (!row) {
      return null;
    }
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
        updatedAt: row.updated_at,
      };
    } catch {
      return null;
    }
  }

  close(): void {
    this.db.close();
  }
}
