import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getShanghaiDateTime } from '@kabu-menu/shared';

export const DEFAULT_BACKUP_KEEP_COUNT = 8;

const SNAPSHOT_DIR_RE = /^kabu-menu-\d{8}-\d{6}(?:-\d+)?$/;

export interface OnlineBackupOptions {
  dataDir: string;
  backupDir: string;
  dbFilename?: string;
  keepCount?: number;
  nowMs?: number;
}

export interface OnlineBackupResult {
  snapshotName: string;
  snapshotDir: string;
  dbBackupPath: string;
  uploadsBackupDir: string;
  copiedUploadsCount: number;
  prunedSnapshots: string[];
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatShanghaiSnapshotName(nowMs: number): string {
  const dt = getShanghaiDateTime(nowMs);
  const datePart = `${String(dt.year).padStart(4, '0')}${pad2(dt.month)}${pad2(dt.day)}`;
  const timePart = `${pad2(dt.hour)}${pad2(dt.minute)}${pad2(dt.second)}`;
  return `kabu-menu-${datePart}-${timePart}`;
}

function isSameOrInside(candidatePath: string, parentPath: string): boolean {
  const relative = path.relative(parentPath, candidatePath);
  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  );
}

function safeChmod(targetPath: string, mode: number): void {
  if (process.platform !== 'win32') {
    fs.chmodSync(targetPath, mode);
  }
}

function resolveUniqueSnapshotDir(
  backupDir: string,
  baseName: string,
): { snapshotName: string; snapshotDir: string } {
  let snapshotName = baseName;
  let snapshotDir = path.join(backupDir, snapshotName);
  let suffix = 1;
  while (fs.existsSync(snapshotDir)) {
    snapshotName = `${baseName}-${suffix}`;
    snapshotDir = path.join(backupDir, snapshotName);
    suffix += 1;
  }
  return { snapshotName, snapshotDir };
}

function copyUploadsFiles(
  sourceUploadsDir: string,
  destUploadsDir: string,
): number {
  fs.mkdirSync(destUploadsDir, { recursive: true, mode: 0o700 });
  safeChmod(destUploadsDir, 0o700);

  if (!fs.existsSync(sourceUploadsDir)) {
    return 0;
  }

  let copiedCount = 0;
  const entries = fs.readdirSync(sourceUploadsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }
    const src = path.join(sourceUploadsDir, entry.name);
    const dst = path.join(destUploadsDir, entry.name);
    fs.copyFileSync(src, dst);
    safeChmod(dst, 0o600);
    copiedCount += 1;
  }

  return copiedCount;
}

function pruneOldSnapshots(backupDir: string, keepCount: number): string[] {
  const entries = fs.readdirSync(backupDir, { withFileTypes: true });
  const snapshotNames = entries
    .filter((entry) => entry.isDirectory() && SNAPSHOT_DIR_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  if (snapshotNames.length <= keepCount) {
    return [];
  }

  const toPrune = snapshotNames.slice(0, snapshotNames.length - keepCount);
  for (const name of toPrune) {
    fs.rmSync(path.join(backupDir, name), { recursive: true, force: true });
  }
  return toPrune;
}

/**
 * Performs a zero-dependency online backup of a live WAL SQLite database using
 * `VACUUM INTO` plus a restrictive-permission copy of `uploads/` media files,
 * then prunes old snapshots beyond `keepCount`.
 */
export function runOnlineBackup(
  options: OnlineBackupOptions,
): OnlineBackupResult {
  const resolvedDataDir = path.resolve(options.dataDir);
  const resolvedBackupDir = path.resolve(options.backupDir);
  const dbFilename = options.dbFilename ?? 'kabu-menu.db';
  const keepCount = options.keepCount ?? DEFAULT_BACKUP_KEEP_COUNT;
  const nowMs = options.nowMs ?? Date.now();

  if (!Number.isInteger(keepCount) || keepCount < 1) {
    throw new Error(
      `Invalid backup keepCount (${String(keepCount)}): must be an integer >= 1.`,
    );
  }

  if (isSameOrInside(resolvedBackupDir, resolvedDataDir)) {
    throw new Error(
      `Backup directory (${resolvedBackupDir}) must live outside DATA_DIR (${resolvedDataDir}).`,
    );
  }

  const sourceDbPath = path.join(resolvedDataDir, dbFilename);
  if (!fs.existsSync(sourceDbPath)) {
    throw new Error(`Source SQLite database not found: ${sourceDbPath}`);
  }

  fs.mkdirSync(resolvedBackupDir, { recursive: true, mode: 0o700 });
  safeChmod(resolvedBackupDir, 0o700);

  const baseName = formatShanghaiSnapshotName(nowMs);
  const { snapshotName, snapshotDir } = resolveUniqueSnapshotDir(
    resolvedBackupDir,
    baseName,
  );
  const dbBackupPath = path.join(snapshotDir, dbFilename);
  const uploadsBackupDir = path.join(snapshotDir, 'uploads');

  fs.mkdirSync(snapshotDir, { recursive: true, mode: 0o700 });
  safeChmod(snapshotDir, 0o700);

  const db = new DatabaseSync(sourceDbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.prepare('VACUUM INTO ?').run(dbBackupPath);
  } catch (err) {
    fs.rmSync(snapshotDir, { recursive: true, force: true });
    throw err;
  } finally {
    db.close();
  }

  safeChmod(dbBackupPath, 0o600);

  const sourceUploadsDir = path.join(resolvedDataDir, 'uploads');
  const copiedUploadsCount = copyUploadsFiles(
    sourceUploadsDir,
    uploadsBackupDir,
  );

  const prunedSnapshots = pruneOldSnapshots(resolvedBackupDir, keepCount);

  return {
    snapshotName,
    snapshotDir,
    dbBackupPath,
    uploadsBackupDir,
    copiedUploadsCount,
    prunedSnapshots,
  };
}
