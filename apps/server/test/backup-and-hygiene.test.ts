import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { runOnlineBackup } from '../src/backup.js';

describe('Seam 2: @kabu-menu/server health write-probe, online backups, and OSS hygiene', () => {
  let tempDir: string;
  let dataDir: string;
  let dbPath: string;
  let uploadsDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kabu-menu-ops-'));
    dataDir = path.join(tempDir, 'data');
    dbPath = path.join(dataDir, 'kabu-menu.db');
    uploadsDir = path.join(dataDir, 'uploads');
    fs.mkdirSync(uploadsDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('GET /api/health performs a real SQLite write-probe and returns 503 when DB is read-only', async () => {
    const fixedNowMs = Date.parse('2026-12-16T18:00:00+08:00');
    const { app, db, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      clock: () => fixedNowMs,
    });

    try {
      const okRes = await app.request('/api/health');
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('cache-control')).toBe(
        'no-cache, no-store, must-revalidate',
      );
      const okBody = (await okRes.json()) as { status: string; db: string };
      expect(okBody).toEqual({ status: 'ok', db: 'ok' });

      // Confirm write-probe actually persisted a health_probe row in app_settings
      const verifyDb = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const row = verifyDb
          .prepare('SELECT value_json FROM app_settings WHERE key = ?')
          .get('health_probe') as { value_json: string } | undefined;
        expect(row).toBeDefined();
      } finally {
        verifyDb.close();
      }

      // Switch SQLite connection into query_only mode to simulate SQLITE_READONLY bind-mount failure
      // (works reliably even if tests run as root in CI containers)
      db.setReadOnlyForTesting(true);

      const failRes = await app.request('/api/health');
      expect(failRes.status).toBe(503);
      expect(failRes.headers.get('cache-control')).toBe(
        'no-cache, no-store, must-revalidate',
      );
      const failBody = (await failRes.json()) as { status: string; db: string };
      expect(failBody).toEqual({ status: 'error', db: 'error' });
    } finally {
      close();
    }
  });

  it('runs online VACUUM INTO backup on a live WAL DB, copies uploads with 0600 mode, and prunes old snapshots', async () => {
    const fixedNowMs = Date.parse('2026-12-16T18:30:45+08:00');
    const backupDir = path.join(tempDir, 'external-backups');

    const { db, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: true,
      clock: () => fixedNowMs,
    });

    try {
      // Write a synthetic JPEG into uploads/ while the app's WAL connection is live
      const mediaFilename = 'week-photo.abcdef12.jpg';
      const mediaBytes = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      ]);
      fs.writeFileSync(path.join(uploadsDir, mediaFilename), mediaBytes);

      // Keep the app's DB connection open and active during backup
      expect(db.countWeeks()).toBe(1);

      const result = runOnlineBackup({
        dataDir,
        backupDir,
        keepCount: 8,
        nowMs: fixedNowMs,
      });

      expect(result.snapshotName).toBe('kabu-menu-20261216-183045');
      expect(fs.existsSync(result.dbBackupPath)).toBe(true);
      expect(result.copiedUploadsCount).toBeGreaterThanOrEqual(2); // demo image + our photo

      // Verify restrictive permissions (0700 on snapshot dir, 0600 on db & media)
      if (process.platform !== 'win32') {
        expect(fs.statSync(backupDir).mode & 0o777).toBe(0o700);
        expect(fs.statSync(result.snapshotDir).mode & 0o777).toBe(0o700);
        expect(fs.statSync(result.dbBackupPath).mode & 0o777).toBe(0o600);
        const backedUpPhoto = path.join(result.uploadsBackupDir, mediaFilename);
        expect(fs.existsSync(backedUpPhoto)).toBe(true);
        expect(fs.statSync(backedUpPhoto).mode & 0o777).toBe(0o600);
        expect(fs.readFileSync(backedUpPhoto)).toEqual(mediaBytes);
      }

      // Independently open the backed-up SQLite snapshot and verify MenuWeek integrity
      const snapshotDb = new DatabaseSync(result.dbBackupPath, { readOnly: true });
      try {
        const integrity = snapshotDb
          .prepare('PRAGMA integrity_check')
          .get() as { integrity_check: string } | undefined;
        expect(integrity?.integrity_check).toBe('ok');

        const weekRow = snapshotDb
          .prepare('SELECT week_start, payload_json FROM weekly_menus WHERE week_start = ?')
          .get('2026-12-14') as { week_start: string; payload_json: string } | undefined;
        expect(weekRow?.week_start).toBe('2026-12-14');
        expect(weekRow?.payload_json).toContain('2026-12-14');
      } finally {
        snapshotDb.close();
      }
    } finally {
      close();
    }
  });

  it('rejects backupDir when it resolves inside dataDir', () => {
    const { close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
    });
    try {
      expect(() =>
        runOnlineBackup({
          dataDir,
          backupDir: path.join(dataDir, 'backups'),
        }),
      ).toThrow(/outside/i);

      expect(() =>
        runOnlineBackup({
          dataDir,
          backupDir: dataDir,
        }),
      ).toThrow(/outside/i);
    } finally {
      close();
    }
  });

  it('retains only the newest keepCount snapshots and prunes older snapshots without touching unrelated entries', () => {
    const backupDir = path.join(tempDir, 'retention-backups');
    const { close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
    });

    try {
      fs.mkdirSync(backupDir, { recursive: true });
      // Unrelated file in backupDir must never be deleted by retention pruning
      const unrelatedFile = path.join(backupDir, 'README.txt');
      fs.writeFileSync(unrelatedFile, 'keep me');

      const timestamps = [
        Date.parse('2026-12-01T03:00:00+08:00'),
        Date.parse('2026-12-08T03:00:00+08:00'),
        Date.parse('2026-12-15T03:00:00+08:00'),
        Date.parse('2026-12-22T03:00:00+08:00'),
      ];

      let lastResult = null;
      for (const ts of timestamps) {
        lastResult = runOnlineBackup({
          dataDir,
          backupDir,
          keepCount: 2,
          nowMs: ts,
        });
      }

      const remaining = fs
        .readdirSync(backupDir)
        .filter((name) => name.startsWith('kabu-menu-'))
        .sort();

      expect(remaining).toEqual([
        'kabu-menu-20261215-030000',
        'kabu-menu-20261222-030000',
      ]);
      expect(lastResult?.prunedSnapshots).toEqual(['kabu-menu-20261208-030000']);
      expect(fs.existsSync(unrelatedFile)).toBe(true);
    } finally {
      close();
    }
  });
});
