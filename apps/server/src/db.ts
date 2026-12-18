import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DraftWarningSchema,
  MenuWeekSchema,
  PublicSettingsSchema,
  PushSettingsSchema,
  computeDraftWarnings,
  type DraftWarning,
  type MenuRevisionSummary,
  type MenuWeek,
  type PublicSettings,
  type PushChannel,
  type PushDeliveryLogEntry,
  type PushSettings,
  type PushTriggerType,
} from '@kabu-menu/shared';

export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  siteTitle: '宝宝每日食谱',
  hideSchoolName: true,
  cutoffHour: 16,
  likedKeywords: [],
  allergyKeywords: [],
  dislikeKeywords: ['菠萝', '凤梨'],
};

export const DEFAULT_PUSH_SETTINGS: PushSettings = {
  dailyPushEnabled: true,
  dailyPushTime: '20:00',
  morningPushEnabled: true,
  morningPushTime: '15:00',
  barkEnabled: true,
  wxpusherEnabled: true,
  sundayReminderEnabled: true,
  sundayReminderTime: '19:00',
  includeFamilyPassInLinks: true,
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

export interface DraftRecord {
  id: string;
  targetWeekStart: string;
  week: MenuWeek;
  warnings: DraftWarning[];
  imageFilename: string | null;
  modelUsed: string;
  createdAt: string;
  expiresAt: string;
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

interface RawDraftRow {
  id: string;
  target_week_start: string;
  payload_json: string;
  warnings_json: string;
  image_filename: string | null;
  model_used: string;
  created_at: string;
  expires_at: string;
}

interface RawPushLogRow {
  id: number;
  target_date: string;
  channel: string;
  trigger_type: string;
  status: string;
  detail: string | null;
  sent_at: string;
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
        currentVersion = 2;
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (currentVersion < 3) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS menu_drafts (
            id TEXT PRIMARY KEY,
            target_week_start TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            warnings_json TEXT NOT NULL,
            image_filename TEXT,
            model_used TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_menu_drafts_expires_at
            ON menu_drafts (expires_at);
          CREATE INDEX IF NOT EXISTS idx_menu_drafts_created_at
            ON menu_drafts (created_at DESC);

          CREATE TABLE IF NOT EXISTS ai_parse_quotas (
            shanghai_date TEXT PRIMARY KEY,
            parse_count INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS push_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            target_date TEXT NOT NULL,
            channel TEXT NOT NULL,
            trigger_type TEXT NOT NULL,
            status TEXT NOT NULL,
            detail TEXT,
            sent_at TEXT NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS idx_push_logs_scheduled_dedup
            ON push_logs (target_date, channel, trigger_type)
            WHERE trigger_type IN ('daily_preview', 'missing_upload_reminder') AND status = 'sent';

          PRAGMA user_version = 3;
          COMMIT;
        `);
        currentVersion = 3;
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (currentVersion < 4) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          DROP INDEX IF EXISTS idx_push_logs_scheduled_dedup;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_push_logs_scheduled_dedup
            ON push_logs (target_date, channel, trigger_type)
            WHERE trigger_type IN ('daily_preview', 'morning_today', 'missing_upload_reminder') AND status = 'sent';

          PRAGMA user_version = 4;
          COMMIT;
        `);
        currentVersion = 4;
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  getSchemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as
      | { user_version: number }
      | undefined;
    return row?.user_version ?? 0;
  }

  healthCheck(nowIso: string): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as
        | { ok: number }
        | undefined;
      if (row?.ok !== 1) {
        return false;
      }
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value_json, updated_at)
           VALUES ('health_probe', ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at = excluded.updated_at`,
        )
        .run(JSON.stringify(nowIso), nowIso);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Toggles SQLite PRAGMA query_only for testing read-only failure handling
   * deterministically across environments (including root containers).
   */
  setReadOnlyForTesting(readOnly: boolean): void {
    this.db.exec(`PRAGMA query_only = ${readOnly ? 'ON' : 'OFF'};`);
  }

  // ---- Settings & Session Version ----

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

  getPushSettings(): PushSettings {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('push_settings') as { value_json: string } | undefined;

    if (!row) {
      return DEFAULT_PUSH_SETTINGS;
    }
    try {
      const parsed = PushSettingsSchema.safeParse(JSON.parse(row.value_json));
      return parsed.success ? parsed.data : DEFAULT_PUSH_SETTINGS;
    } catch {
      return DEFAULT_PUSH_SETTINGS;
    }
  }

  savePushSettings(settings: PushSettings, updatedAt: string): void {
    const validated = PushSettingsSchema.parse(settings);
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run('push_settings', JSON.stringify(validated), updatedAt);
  }

  // ---- Push Delivery Logs ----

  hasScheduledPushBeenSent(
    targetDate: string,
    channel: PushChannel,
    triggerType: 'daily_preview' | 'morning_today' | 'missing_upload_reminder',
  ): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS found
         FROM push_logs
         WHERE target_date = ? AND channel = ? AND trigger_type = ? AND status = 'sent'
         LIMIT 1`,
      )
      .get(targetDate, channel, triggerType) as { found: number } | undefined;
    return row?.found === 1;
  }

  recordPushDelivery(entry: {
    targetDate: string;
    channel: PushChannel;
    triggerType: PushTriggerType;
    status: 'sent' | 'failed';
    detail: string | null;
    sentAt: string;
  }): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO push_logs (target_date, channel, trigger_type, status, detail, sent_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.targetDate,
        entry.channel,
        entry.triggerType,
        entry.status,
        entry.detail,
        entry.sentAt,
      );
    return Number(result.changes) > 0;
  }

  listRecentPushLogs(limit = 10): PushDeliveryLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, target_date, channel, trigger_type, status, detail, sent_at
         FROM push_logs
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as RawPushLogRow[];

    const results: PushDeliveryLogEntry[] = [];
    for (const row of rows) {
      if (
        (row.channel === 'bark' || row.channel === 'wxpusher') &&
        (row.trigger_type === 'daily_preview' ||
          row.trigger_type === 'morning_today' ||
          row.trigger_type === 'missing_upload_reminder' ||
          row.trigger_type === 'manual_test' ||
          row.trigger_type === 'publish_immediate') &&
        (row.status === 'sent' || row.status === 'failed')
      ) {
        results.push({
          id: row.id,
          targetDate: row.target_date,
          channel: row.channel,
          triggerType: row.trigger_type,
          status: row.status,
          detail: row.detail,
          sentAt: row.sent_at,
        });
      }
    }
    return results;
  }

  // ---- AI Parse Quotas & Menu Drafts ----

  getAiParseCount(shanghaiDate: string): number {
    const row = this.db
      .prepare('SELECT parse_count FROM ai_parse_quotas WHERE shanghai_date = ?')
      .get(shanghaiDate) as { parse_count: number } | undefined;
    return row?.parse_count ?? 0;
  }

  incrementAiParseCount(shanghaiDate: string, updatedAt: string): number {
    this.db
      .prepare(
        `INSERT INTO ai_parse_quotas (shanghai_date, parse_count, updated_at)
         VALUES (?, 1, ?)
         ON CONFLICT(shanghai_date) DO UPDATE SET
           parse_count = ai_parse_quotas.parse_count + 1,
           updated_at = excluded.updated_at`,
      )
      .run(shanghaiDate, updatedAt);
    return this.getAiParseCount(shanghaiDate);
  }

  insertDraft(record: DraftRecord): void {
    this.db
      .prepare(
        `INSERT INTO menu_drafts (
           id, target_week_start, payload_json, warnings_json,
           image_filename, model_used, created_at, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.targetWeekStart,
        JSON.stringify(record.week),
        JSON.stringify(record.warnings),
        record.imageFilename,
        record.modelUsed,
        record.createdAt,
        record.expiresAt,
      );
  }

  private parseDraftRow(row: RawDraftRow): DraftRecord | null {
    try {
      const parsedWeek = MenuWeekSchema.safeParse(JSON.parse(row.payload_json));
      if (!parsedWeek.success) {
        return null;
      }
      const parsedWarnings = DraftWarningSchema.array().safeParse(
        JSON.parse(row.warnings_json),
      );
      return {
        id: row.id,
        targetWeekStart: row.target_week_start,
        week: parsedWeek.data,
        warnings: parsedWarnings.success
          ? parsedWarnings.data
          : computeDraftWarnings(parsedWeek.data),
        imageFilename: row.image_filename,
        modelUsed: row.model_used,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      };
    } catch {
      return null;
    }
  }

  listDraftRows(): DraftRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, target_week_start, payload_json, warnings_json,
                image_filename, model_used, created_at, expires_at
         FROM menu_drafts
         ORDER BY created_at DESC`,
      )
      .all() as unknown as RawDraftRow[];

    const results: DraftRecord[] = [];
    for (const row of rows) {
      const parsed = this.parseDraftRow(row);
      if (parsed) {
        results.push(parsed);
      }
    }
    return results;
  }

  getDraftRow(id: string): DraftRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, target_week_start, payload_json, warnings_json,
                image_filename, model_used, created_at, expires_at
         FROM menu_drafts
         WHERE id = ?`,
      )
      .get(id) as unknown as RawDraftRow | undefined;
    return row ? this.parseDraftRow(row) : null;
  }

  updateDraftWeek(
    id: string,
    week: MenuWeek,
    expectedWeekJson?: string,
  ): boolean {
    const validated = MenuWeekSchema.parse(week);
    const warnings = computeDraftWarnings(validated);
    if (expectedWeekJson !== undefined) {
      const current = this.getDraftRow(id);
      if (!current || JSON.stringify(current.week) !== expectedWeekJson) {
        return false;
      }
    }
    const result = this.db
      .prepare(
        `UPDATE menu_drafts
         SET target_week_start = ?, payload_json = ?, warnings_json = ?
         WHERE id = ?`,
      )
      .run(
        validated.weekStart,
        JSON.stringify(validated),
        JSON.stringify(warnings),
        id,
      );
    return Number(result.changes) > 0;
  }

  deleteDraftRow(id: string): void {
    this.db.prepare('DELETE FROM menu_drafts WHERE id = ?').run(id);
  }

  deleteExpiredDraftRows(nowIso: string): Array<{ id: string; imageFilename: string | null }> {
    const expired = this.db
      .prepare(
        'SELECT id, image_filename FROM menu_drafts WHERE expires_at <= ?',
      )
      .all(nowIso) as Array<{ id: string; image_filename: string | null }>;

    if (expired.length > 0) {
      this.db
        .prepare('DELETE FROM menu_drafts WHERE expires_at <= ?')
        .run(nowIso);
    }

    return expired.map((row) => ({
      id: row.id,
      imageFilename: row.image_filename,
    }));
  }

  listActiveDraftImageFilenames(): Set<string> {
    const rows = this.db
      .prepare(
        'SELECT image_filename FROM menu_drafts WHERE image_filename IS NOT NULL',
      )
      .all() as Array<{ image_filename: string }>;
    return new Set(rows.map((r) => r.image_filename));
  }

  // ---- Published Weekly Menus & Revisions ----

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

  updateWeekInPlace(
    week: MenuWeek,
    updatedAt: string,
    expected?: { updatedAt: string; revision: number },
  ): boolean {
    const validated = MenuWeekSchema.parse(week);
    const result = expected
      ? this.db
          .prepare(
            `UPDATE weekly_menus
             SET week_end = ?, payload_json = ?, updated_at = ?
             WHERE week_start = ? AND updated_at = ? AND revision = ?`,
          )
          .run(
            validated.weekEnd,
            JSON.stringify(validated),
            updatedAt,
            validated.weekStart,
            expected.updatedAt,
            expected.revision,
          )
      : this.db
          .prepare(
            `UPDATE weekly_menus
             SET week_end = ?, payload_json = ?, updated_at = ?
             WHERE week_start = ?`,
          )
          .run(
            validated.weekEnd,
            JSON.stringify(validated),
            updatedAt,
            validated.weekStart,
          );
    return Number(result.changes) > 0;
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

  /**
   * Deletes a published week and its revision snapshots inside a transaction.
   * Returns any image filenames that belonged to the deleted week/revisions
   * and are no longer referenced by any remaining week, revision, or draft.
   */
  deleteWeek(weekStart: string): {
    deleted: boolean;
    orphanedImageFilenames: string[];
  } {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = this.db
        .prepare('SELECT image_filename FROM weekly_menus WHERE week_start = ?')
        .get(weekStart) as { image_filename: string | null } | undefined;

      if (!existing) {
        this.db.exec('ROLLBACK;');
        return { deleted: false, orphanedImageFilenames: [] };
      }

      const revRows = this.db
        .prepare(
          'SELECT image_filename FROM menu_revisions WHERE week_start = ? AND image_filename IS NOT NULL',
        )
        .all(weekStart) as Array<{ image_filename: string }>;

      const candidateImages = new Set<string>();
      if (existing.image_filename) {
        candidateImages.add(existing.image_filename);
      }
      for (const r of revRows) {
        candidateImages.add(r.image_filename);
      }

      this.db
        .prepare('DELETE FROM menu_revisions WHERE week_start = ?')
        .run(weekStart);
      this.db
        .prepare('DELETE FROM weekly_menus WHERE week_start = ?')
        .run(weekStart);

      const orphanedImageFilenames: string[] = [];
      for (const filename of candidateImages) {
        const stillInWeeks = this.db
          .prepare('SELECT 1 AS found FROM weekly_menus WHERE image_filename = ? LIMIT 1')
          .get(filename) as { found: number } | undefined;
        const stillInRevisions = this.db
          .prepare('SELECT 1 AS found FROM menu_revisions WHERE image_filename = ? LIMIT 1')
          .get(filename) as { found: number } | undefined;
        const stillInDrafts = this.db
          .prepare('SELECT 1 AS found FROM menu_drafts WHERE image_filename = ? LIMIT 1')
          .get(filename) as { found: number } | undefined;
        if (!stillInWeeks && !stillInRevisions && !stillInDrafts) {
          orphanedImageFilenames.push(filename);
        }
      }

      this.db.exec('COMMIT;');
      return { deleted: true, orphanedImageFilenames };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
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

  private parseWeekRow(row: RawWeeklyMenuRow): WeeklyMenuRow | null {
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
      const parsed = this.parseWeekRow(row);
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

    return row ? this.parseWeekRow(row) : null;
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
