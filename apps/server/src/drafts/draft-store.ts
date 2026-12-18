import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MenuWeekSchema,
  computeDraftWarnings,
  getShanghaiDateTime,
  type MenuDraftResponse,
  type MenuWeek,
} from '@kabu-menu/shared';
import type {
  AdminWeeklyMenuRow,
  DraftRecord,
  MenuDatabase,
} from '../db.js';
import {
  isSafeMediaFilename,
  resolveSafeFileInDir,
} from '../media.js';

export type { DraftRecord };

export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_MAX_DAILY_PARSES = 20;

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup of stale draft media
  }
}

export interface DraftStoreOptions {
  menuDb: MenuDatabase;
  draftsDir: string;
  uploadsDir: string;
  maxDailyParses: number;
}

export interface DailyQuotaStatus {
  date: string;
  used: number;
  limit: number;
}

export class DraftStore {
  private readonly menuDb: MenuDatabase;
  private readonly draftsDir: string;
  private readonly uploadsDir: string;
  private readonly maxDailyParses: number;

  constructor(options: DraftStoreOptions) {
    this.menuDb = options.menuDb;
    this.draftsDir = path.resolve(options.draftsDir);
    this.uploadsDir = path.resolve(options.uploadsDir);
    this.maxDailyParses = Math.max(1, Math.floor(options.maxDailyParses));

    fs.mkdirSync(this.draftsDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });
  }

  getDailyQuota(nowMs: number): DailyQuotaStatus {
    const shanghaiDate = getShanghaiDateTime(nowMs).dateStr;
    return {
      date: shanghaiDate,
      used: this.menuDb.getAiParseCount(shanghaiDate),
      limit: this.maxDailyParses,
    };
  }

  canConsumeParseQuota(nowMs: number): {
    allowed: boolean;
    quota: DailyQuotaStatus;
  } {
    const quota = this.getDailyQuota(nowMs);
    return {
      allowed: quota.used < quota.limit,
      quota,
    };
  }

  incrementParseQuota(nowMs: number): DailyQuotaStatus {
    const shanghaiDate = getShanghaiDateTime(nowMs).dateStr;
    const updatedAt = new Date(nowMs).toISOString();
    const used = this.menuDb.incrementAiParseCount(shanghaiDate, updatedAt);
    return {
      date: shanghaiDate,
      used,
      limit: this.maxDailyParses,
    };
  }

  purgeExpiredDrafts(nowMs: number): number {
    const nowIso = new Date(nowMs).toISOString();
    const expiredRows = this.menuDb.deleteExpiredDraftRows(nowIso);

    for (const row of expiredRows) {
      if (row.imageFilename && isSafeMediaFilename(row.imageFilename)) {
        safeUnlink(path.join(this.draftsDir, row.imageFilename));
      }
    }

    // Also remove any orphan files in draftsDir no longer referenced by menu_drafts
    const activeFiles = this.menuDb.listActiveDraftImageFilenames();
    try {
      for (const entry of fs.readdirSync(this.draftsDir)) {
        if (!activeFiles.has(entry)) {
          safeUnlink(path.join(this.draftsDir, entry));
        }
      }
    } catch {
      // Ignore transient filesystem errors during sweep
    }

    return expiredRows.length;
  }

  toResponse(record: DraftRecord): MenuDraftResponse {
    return {
      id: record.id,
      targetWeekStart: record.targetWeekStart,
      week: record.week,
      warnings: record.warnings,
      imageUrl: record.imageFilename
        ? `/api/admin/drafts/${encodeURIComponent(record.id)}/image`
        : null,
      modelUsed: record.modelUsed,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    };
  }

  createDraft(params: {
    targetWeekStart: string;
    week: MenuWeek;
    imageBytes: Uint8Array;
    imageExt: 'jpg' | 'png' | 'webp';
    modelUsed: string;
    nowMs: number;
  }): DraftRecord {
    const validatedWeek = MenuWeekSchema.parse(params.week);
    const warnings = computeDraftWarnings(validatedWeek);
    const id = crypto.randomUUID();
    const hash8 = crypto
      .createHash('sha256')
      .update(params.imageBytes)
      .digest('hex')
      .slice(0, 8);
    const imageFilename = `${id}.${hash8}.${params.imageExt}`;
    const targetPath = path.join(this.draftsDir, imageFilename);

    fs.writeFileSync(targetPath, params.imageBytes);

    const record: DraftRecord = {
      id,
      targetWeekStart: params.targetWeekStart,
      week: validatedWeek,
      warnings,
      imageFilename,
      modelUsed: params.modelUsed,
      createdAt: new Date(params.nowMs).toISOString(),
      expiresAt: new Date(params.nowMs + DRAFT_TTL_MS).toISOString(),
    };

    try {
      this.menuDb.insertDraft(record);
    } catch (err) {
      safeUnlink(targetPath);
      throw err;
    }

    return record;
  }

  listDrafts(nowMs: number): DraftRecord[] {
    this.purgeExpiredDrafts(nowMs);
    return this.menuDb.listDraftRows();
  }

  getDraft(id: string, nowMs: number): DraftRecord | null {
    this.purgeExpiredDrafts(nowMs);
    return this.menuDb.getDraftRow(id);
  }

  getDraftImagePath(record: DraftRecord): string | null {
    if (!record.imageFilename || !isSafeMediaFilename(record.imageFilename)) {
      return null;
    }
    return resolveSafeFileInDir(this.draftsDir, record.imageFilename);
  }

  updateDraftWeek(
    id: string,
    week: MenuWeek,
    nowMs: number,
    expectedWeekJson?: string,
  ): boolean {
    this.purgeExpiredDrafts(nowMs);
    return this.menuDb.updateDraftWeek(id, week, expectedWeekJson);
  }

  deleteDraft(id: string, nowMs: number): boolean {
    const existing = this.getDraft(id, nowMs);
    if (!existing) {
      return false;
    }
    this.menuDb.deleteDraftRow(id);
    if (existing.imageFilename && isSafeMediaFilename(existing.imageFilename)) {
      safeUnlink(path.join(this.draftsDir, existing.imageFilename));
    }
    return true;
  }

  /**
   * Atomically promotes a reviewed MenuDraft into a published MenuWeek:
   * copies draft image -> uploads/, upserts weekly_menus (snapshotting prior MenuRevision),
   * and deletes the draft row + draft file.
   */
  publishDraft(
    id: string,
    editedWeek: MenuWeek,
    nowMs: number,
  ): AdminWeeklyMenuRow | null {
    const draft = this.getDraft(id, nowMs);
    if (!draft) {
      return null;
    }

    const validatedWeek = MenuWeekSchema.parse(editedWeek);
    let promotedFilename: string | null = null;
    let promotedDestPath: string | null = null;

    if (draft.imageFilename && isSafeMediaFilename(draft.imageFilename)) {
      const srcPath = resolveSafeFileInDir(this.draftsDir, draft.imageFilename);
      if (srcPath) {
        const destPath = path.resolve(this.uploadsDir, draft.imageFilename);
        fs.copyFileSync(srcPath, destPath);
        promotedFilename = draft.imageFilename;
        promotedDestPath = destPath;
      }
    }

    const updatedAt = new Date(nowMs).toISOString();
    let saved: AdminWeeklyMenuRow;
    try {
      saved = this.menuDb.upsertWeek(
        validatedWeek,
        promotedFilename ?? undefined,
        updatedAt,
      );
    } catch (err) {
      if (promotedDestPath) {
        safeUnlink(promotedDestPath);
      }
      throw err;
    }

    this.menuDb.deleteDraftRow(id);
    if (draft.imageFilename && isSafeMediaFilename(draft.imageFilename)) {
      safeUnlink(path.join(this.draftsDir, draft.imageFilename));
    }

    return saved;
  }
}
