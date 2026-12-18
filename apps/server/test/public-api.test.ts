import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PublicBootstrapResponseSchema, PublicWeekResponseSchema } from '@kabu-menu/shared';
import { createApp } from '../src/app.js';

describe('Seam 2: @kabu-menu/server public HTTP routes', () => {
  let tempDir: string;
  let dbPath: string;
  let uploadsDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kabu-menu-test-'));
    dbPath = path.join(tempDir, 'kabu.db');
    uploadsDir = path.join(tempDir, 'uploads');
    fs.mkdirSync(uploadsDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('GET /api/health returns 200 ok with SQLite probe and noindex header', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
    });
    try {
      const res = await app.request('/api/health');
      expect(res.status).toBe(200);
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      const body = (await res.json()) as { status: string; db: string };
      expect(body.status).toBe('ok');
      expect(body.db).toBe('ok');
    } finally {
      close();
    }
  });

  it('GET /api/public/bootstrap seeds demo data when enabled, masks schoolName by default, and includes compliance config', async () => {
    const fixedNowMs = Date.parse('2026-12-16T16:05:00+08:00');
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: true,
      clock: () => fixedNowMs,
      env: {
        ICP_NUMBER: '京ICP备00000000号-1',
        PSB_NUMBER: '京公网安备00000000000000号',
        PSB_CODE: '00000000000000',
      },
    });

    try {
      const res = await app.request('/api/public/bootstrap');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe(
        'no-cache, no-store, must-revalidate',
      );
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');

      const json = await res.json();
      const data = PublicBootstrapResponseSchema.parse(json);

      expect(data.serverTime).toBe(fixedNowMs);
      expect(data.settings.cutoffHour).toBe(16);
      expect(data.settings.hideSchoolName).toBe(true);
      expect(data.settings.dislikeKeywords).toEqual(['菠萝', '凤梨']);
      expect(data.compliance).toEqual({
        icpNumber: '京ICP备00000000号-1',
        psbNumber: '京公网安备00000000000000号',
        psbCode: '00000000000000',
      });
      expect(data.availableWeeks).toHaveLength(1);
      expect(data.availableWeeks[0]?.weekStart).toBe('2026-12-14');
      expect(data.initialWeek).not.toBeNull();
      // schoolName must be masked when hideSchoolName is true
      expect(data.initialWeek?.week.schoolName).toBeNull();
      expect(data.initialWeek?.imageUrl).toMatch(
        /^\/api\/public\/images\/demo-menu\.[a-f0-9]{8}\.png$/,
      );

      // Verify the referenced demo image is served with immutable cache & sandbox CSP
      const imgRes = await app.request(data.initialWeek!.imageUrl!);
      expect(imgRes.status).toBe(200);
      expect(imgRes.headers.get('content-type')).toBe('image/png');
      expect(imgRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(imgRes.headers.get('content-security-policy')).toBe(
        "default-src 'none'; img-src 'self'; sandbox",
      );
      expect(imgRes.headers.get('cache-control')).toBe(
        'public, max-age=31536000, immutable',
      );
    } finally {
      close();
    }
  });

  it('GET /api/public/weeks/:weekStart returns week data or 404 for unknown weeks', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: true,
    });
    try {
      const okRes = await app.request('/api/public/weeks/2026-12-14');
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('cache-control')).toBe(
        'no-cache, no-store, must-revalidate',
      );
      const parsed = PublicWeekResponseSchema.parse(await okRes.json());
      expect(parsed.week.weekStart).toBe('2026-12-14');
      expect(parsed.week.schoolName).toBeNull();

      const missingRes = await app.request('/api/public/weeks/2099-01-05');
      expect(missingRes.status).toBe(404);

      const invalidRes = await app.request('/api/public/weeks/not-a-date');
      expect(invalidRes.status).toBe(400);
    } finally {
      close();
    }
  });

  it('GET /api/public/images/:filename rejects path traversal, SVG, and invalid filenames', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
    });
    try {
      // Plant a secret file outside uploadsDir
      fs.writeFileSync(path.join(tempDir, 'secret.txt'), 'top-secret');
      // Plant an SVG inside uploadsDir
      fs.writeFileSync(
        path.join(uploadsDir, 'evil.12345678.svg'),
        '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      );

      const traversalRes = await app.request(
        '/api/public/images/..%2Fsecret.txt',
      );
      expect([400, 404]).toContain(traversalRes.status);

      const svgRes = await app.request('/api/public/images/evil.12345678.svg');
      expect(svgRes.status).toBe(400);

      const badHashRes = await app.request('/api/public/images/menu.jpg');
      expect(badHashRes.status).toBe(400);

      const missingValidRes = await app.request(
        '/api/public/images/nonexistent.abcdef12.jpg',
      );
      expect(missingValidRes.status).toBe(404);
    } finally {
      close();
    }
  });

  it('returns null compliance fields when env vars are unset', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      env: {},
    });
    try {
      const res = await app.request('/api/public/bootstrap');
      expect(res.status).toBe(200);
      const data = PublicBootstrapResponseSchema.parse(await res.json());
      expect(data.compliance).toEqual({
        icpNumber: null,
        psbNumber: null,
        psbCode: null,
      });
      expect(data.availableWeeks).toEqual([]);
      expect(data.initialWeek).toBeNull();
    } finally {
      close();
    }
  });

  it('FamilyPass ?k= exchange 302 redirect strips k while preserving week, day, and advice=1', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        FAMILY_PASSCODE: 'family2026',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef-extra-entropy',
      },
    });
    try {
      const res = await app.request(
        '/?week=2026-12-14&day=2026-12-15&advice=1&k=family2026',
      );
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(
        '/?week=2026-12-14&day=2026-12-15&advice=1',
      );
      expect(res.headers.get('set-cookie')).toContain('kabu_family_pass=');
    } finally {
      close();
    }
  });
});
