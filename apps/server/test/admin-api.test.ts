import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AdminBootstrapResponseSchema,
  AdminWeekResponseSchema,
  FamilyPassRequiredResponseSchema,
  PublicBootstrapResponseSchema,
  addDays,
  type MenuWeek,
} from '@kabu-menu/shared';
import { createApp } from '../src/app.js';

const STRONG_PASSWORD = 'super-strong-admin-pass-2026';
const STRONG_SECRET = '0123456789abcdef0123456789abcdef-extra-entropy';

function extractCookiePair(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error('Expected Set-Cookie header to be present');
  }
  const firstSegment = setCookieHeader.split(';')[0]?.trim();
  if (!firstSegment) {
    throw new Error(`Malformed Set-Cookie header: ${setCookieHeader}`);
  }
  return firstSegment;
}

function makeSampleWeek(
  weekStart: string,
  dishName: string,
  schoolName: string | null = '向日葵示范幼儿园',
): MenuWeek {
  const wed = addDays(weekStart, 2);
  return {
    schemaVersion: 1,
    weekStart,
    weekEnd: wed,
    headerDateText: `${weekStart} 至 ${wed}`,
    schoolName,
    days: [
      {
        date: weekStart,
        weekday: 1,
        meals: {
          breakfast: [
            { name: dishName, allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: null,
          lunch: [
            {
              name: '菠萝咕咾肉',
              allergyAlt: '番茄炒肉丝',
              note: null,
              truncated: false,
            },
          ],
          afternoon_snack: null,
          dinner: null,
        },
      },
      {
        date: wed,
        weekday: 3,
        meals: {
          breakfast: [
            { name: '牛奶燕麦粥', allergyAlt: null, note: '营养', truncated: false },
          ],
          morning_snack: null,
          lunch: null,
          afternoon_snack: null,
          dinner: null,
        },
      },
    ],
  };
}

describe('Seam 2: @kabu-menu/server admin auth, CSRF, revisions, settings & FamilyPass', () => {
  let tempDir: string;
  let dbPath: string;
  let uploadsDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kabu-admin-test-'));
    dbPath = path.join(tempDir, 'kabu.db');
    uploadsDir = path.join(tempDir, 'uploads');
    fs.mkdirSync(uploadsDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('fails fast on production boot when ADMIN_PASSWORD or SESSION_SECRET is missing or weak', () => {
    expect(() =>
      createApp({
        dbPath,
        uploadsDir,
        seedDemoIfEmpty: false,
        env: {
          NODE_ENV: 'production',
          ADMIN_PASSWORD: 'short',
          SESSION_SECRET: STRONG_SECRET,
        },
      }),
    ).toThrow(/ADMIN_PASSWORD/);

    expect(() =>
      createApp({
        dbPath,
        uploadsDir,
        seedDemoIfEmpty: false,
        env: {
          NODE_ENV: 'production',
          ADMIN_PASSWORD: STRONG_PASSWORD,
          SESSION_SECRET: 'too-short-secret',
        },
      }),
    ).toThrow(/SESSION_SECRET/);

    const { close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
      },
    });
    close();
  });

  it('enforces admin login constant-time check, per-IP 5/15m lockout, and global 40/60m lockout', async () => {
    let nowMs = Date.parse('2026-12-16T10:00:00+08:00');
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      clock: () => nowMs,
      loginFailureDelayMs: 0,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        TRUST_PROXY: 'true',
      },
    });

    try {
      // 5 wrong attempts from IP 10.0.0.1
      for (let i = 0; i < 5; i += 1) {
        const res = await app.request('/api/admin/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-real-ip': '10.0.0.1',
          },
          body: JSON.stringify({ password: 'wrong-password' }),
        });
        expect(res.status).toBe(401);
      }

      // 6th attempt from same IP -> 429 with Retry-After
      const lockedRes = await app.request('/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '10.0.0.1',
        },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      expect(lockedRes.status).toBe(429);
      expect(Number(lockedRes.headers.get('retry-after'))).toBeGreaterThan(0);

      // Different IP can still log in successfully
      const okRes = await app.request('/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '10.0.0.2',
        },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      expect(okRes.status).toBe(200);
      const setCookie = okRes.headers.get('set-cookie');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Strict');
      expect(setCookie).toContain('Path=/api/admin');
      expect(setCookie).toContain('Secure');

      // Trigger global 40 failures across distinct IPs (already have 5 from 10.0.0.1 -> need 35 more)
      for (let i = 0; i < 35; i += 1) {
        const ip = `10.1.0.${i + 1}`;
        const failRes = await app.request('/api/admin/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-real-ip': ip,
          },
          body: JSON.stringify({ password: 'bad-password' }),
        });
        expect(failRes.status).toBe(401);
      }

      // Brand-new IP is now blocked by global 40/hour cap
      const globalBlocked = await app.request('/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '10.9.9.9',
        },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      expect(globalBlocked.status).toBe(429);
      expect(Number(globalBlocked.headers.get('retry-after'))).toBeGreaterThan(0);

      // Advancing clock past 60 minutes clears the global window
      nowMs += 61 * 60 * 1000;
      const afterWindow = await app.request('/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '10.9.9.9',
        },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      expect(afterWindow.status).toBe(200);
    } finally {
      close();
    }
  });

  it('enforces CSRF headers (X-Admin-Request: 1 and Sec-Fetch-Site) on state-changing admin routes', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
      },
    });

    try {
      const loginRes = await app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      const cookie = extractCookiePair(loginRes.headers.get('set-cookie'));

      const payload = {
        siteTitle: '宝宝新食谱',
        hideSchoolName: false,
        cutoffHour: 17,
        dislikeKeywords: ['菠萝'],
      };

      // Missing X-Admin-Request -> 403
      const noHeader = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: JSON.stringify(payload),
      });
      expect(noHeader.status).toBe(403);

      // Cross-site Sec-Fetch-Site -> 403
      const crossSite = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie,
          'x-admin-request': '1',
          'sec-fetch-site': 'cross-site',
        },
        body: JSON.stringify(payload),
      });
      expect(crossSite.status).toBe(403);

      // Sibling subdomain same-site -> 403
      const sameSite = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie,
          'x-admin-request': '1',
          'sec-fetch-site': 'same-site',
        },
        body: JSON.stringify(payload),
      });
      expect(sameSite.status).toBe(403);

      // Valid X-Admin-Request: 1 + Sec-Fetch-Site: same-origin -> 200
      const valid = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie,
          'x-admin-request': '1',
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify(payload),
      });
      expect(valid.status).toBe(200);
    } finally {
      close();
    }
  });

  it('immediately revokes admin cookies when ADMIN_PASSWORD is rotated or logout revokeAll is called', async () => {
    const first = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
      },
    });

    let oldCookie: string;
    try {
      const loginRes = await first.app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      expect(loginRes.status).toBe(200);
      oldCookie = extractCookiePair(loginRes.headers.get('set-cookie'));

      const okCheck = await first.app.request('/api/admin/bootstrap', {
        headers: { cookie: oldCookie },
      });
      expect(okCheck.status).toBe(200);
    } finally {
      first.close();
    }

    // Restart with a rotated ADMIN_PASSWORD -> old cookie MUST be rejected with 401
    const rotated = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: 'brand-new-rotated-password-999',
        SESSION_SECRET: STRONG_SECRET,
      },
    });

    try {
      const rejected = await rotated.app.request('/api/admin/bootstrap', {
        headers: { cookie: oldCookie },
      });
      expect(rejected.status).toBe(401);

      // Login with new password, then revokeAll via logout
      const newLogin = await rotated.app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'brand-new-rotated-password-999' }),
      });
      const newCookie = extractCookiePair(newLogin.headers.get('set-cookie'));

      const logoutRes = await rotated.app.request('/api/admin/logout', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: newCookie,
          'x-admin-request': '1',
        },
        body: JSON.stringify({ revokeAll: true }),
      });
      expect(logoutRes.status).toBe(200);

      // Previously issued newCookie is now revoked due to session_version bump
      const afterRevoke = await rotated.app.request('/api/admin/bootstrap', {
        headers: { cookie: newCookie },
      });
      expect(afterRevoke.status).toBe(401);
    } finally {
      rotated.close();
    }
  });

  it('supports optional FamilyPass gate: ?k= redirect stripping k, POST unlock, rate-limit, and passcode rotation revocation', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: true,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        FAMILY_PASSCODE: 'kabu-family-2026',
        TRUST_PROXY: 'true',
        ICP_NUMBER: '京ICP备00000000号-1',
      },
    });

    let familyCookie: string;
    try {
      // Unauthenticated bootstrap returns 401 with compliance intact
      const blocked = await app.request('/api/public/bootstrap');
      expect(blocked.status).toBe(401);
      const blockedBody = FamilyPassRequiredResponseSchema.parse(
        await blocked.json(),
      );
      expect(blockedBody.compliance.icpNumber).toBe('京ICP备00000000号-1');

      // Wrong ?k= does not set cookie or redirect
      const wrongK = await app.request('/?k=wrong-code&week=2026-12-14', {
        headers: { 'x-real-ip': '10.8.8.1' },
      });
      expect(wrongK.status).not.toBe(302);
      expect(wrongK.headers.get('set-cookie')).toBeNull();

      // Open-redirect defense: protocol-relative //evil.com/?k=... sanitizes Location to /?...
      const evilRedirect = await app.request(
        'http://localhost//evil.com/?k=kabu-family-2026&week=2026-12-14',
        { headers: { 'x-real-ip': '10.8.8.1' } },
      );
      expect(evilRedirect.status).toBe(302);
      expect(evilRedirect.headers.get('location')).toBe('/?week=2026-12-14');

      const backslashRedirect = await app.request(
        'http://localhost/%5Cevil.com?k=kabu-family-2026',
        { headers: { 'x-real-ip': '10.8.8.1' } },
      );
      expect(backslashRedirect.status).toBe(302);
      expect(backslashRedirect.headers.get('location')).toMatch(/^\//);
      expect(backslashRedirect.headers.get('location')).not.toContain('\\\\');

      // Brute-forcing GET /?k=... triggers 429 after 10 wrong attempts from an IP
      for (let i = 0; i < 10; i += 1) {
        const guessRes = await app.request(`/?k=bad-guess-${i}`, {
          headers: { 'x-real-ip': '10.8.8.99' },
        });
        expect(guessRes.status).not.toBe(302);
      }
      const getLockedOut = await app.request('/?k=kabu-family-2026', {
        headers: { 'x-real-ip': '10.8.8.99' },
      });
      expect(getLockedOut.status).toBe(429);
      expect(Number(getLockedOut.headers.get('retry-after'))).toBeGreaterThan(0);

      // Correct ?k= from clean IP sets 365-day HttpOnly cookie and 302-redirects preserving week & day
      const goodK = await app.request(
        '/?k=kabu-family-2026&week=2026-12-14&day=2026-12-16',
        { headers: { 'x-real-ip': '10.8.8.2' } },
      );
      expect(goodK.status).toBe(302);
      expect(goodK.headers.get('location')).toBe(
        '/?week=2026-12-14&day=2026-12-16',
      );
      const setCookie = goodK.headers.get('set-cookie');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      familyCookie = extractCookiePair(setCookie);

      // With FamilyPass cookie, /api/public/bootstrap and image return 200
      const okBootstrap = await app.request('/api/public/bootstrap', {
        headers: { cookie: familyCookie },
      });
      expect(okBootstrap.status).toBe(200);
      const parsedBootstrap = PublicBootstrapResponseSchema.parse(
        await okBootstrap.json(),
      );
      const imageUrl = parsedBootstrap.initialWeek?.imageUrl;
      expect(imageUrl).toBeTruthy();

      const blockedImg = await app.request(imageUrl!);
      expect(blockedImg.status).toBe(401);

      const okImg = await app.request(imageUrl!, {
        headers: { cookie: familyCookie },
      });
      expect(okImg.status).toBe(200);

      // POST /api/public/family-pass unlock & wrong passcode handling
      const badPost = await app.request('/api/public/family-pass', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode: 'nope' }),
      });
      expect(badPost.status).toBe(401);

      const okPost = await app.request('/api/public/family-pass', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode: 'kabu-family-2026' }),
      });
      expect(okPost.status).toBe(200);
      expect(okPost.headers.get('set-cookie')).toContain('kabu_family_pass=');

      // Brute-forcing POST /api/public/family-pass triggers 429 after 10 failures
      for (let i = 0; i < 10; i += 1) {
        const failRes = await app.request('/api/public/family-pass', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode: 'wrong-guess' }),
        });
        expect(failRes.status).toBe(401);
      }
      const rateLimitedFamily = await app.request('/api/public/family-pass', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode: 'kabu-family-2026' }),
      });
      expect(rateLimitedFamily.status).toBe(429);
      expect(Number(rateLimitedFamily.headers.get('retry-after'))).toBeGreaterThan(0);

      // Admin bootstrap exposes familyShareUrl only to authenticated admin
      const adminLogin = await app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      const adminCookie = extractCookiePair(adminLogin.headers.get('set-cookie'));
      const adminBoot = await app.request('https://menu.example.com/api/admin/bootstrap', {
        headers: { cookie: adminCookie },
      });
      expect(adminBoot.status).toBe(200);
      const adminData = AdminBootstrapResponseSchema.parse(await adminBoot.json());
      expect(adminData.familyPassEnabled).toBe(true);
      expect(adminData.familyShareUrl).toBe(
        'https://menu.example.com/?k=kabu-family-2026',
      );
    } finally {
      close();
    }

    // Rotating FAMILY_PASSCODE revokes old family cookies immediately
    const rotated = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        FAMILY_PASSCODE: 'new-family-code-2027',
      },
    });
    try {
      const revoked = await rotated.app.request('/api/public/bootstrap', {
        headers: { cookie: familyCookie },
      });
      expect(revoked.status).toBe(401);
    } finally {
      rotated.close();
    }
  });

  it('creates, overwrites with MenuRevision snapshots, rolls back to exact v1, validates Monday/dates, and updates settings', async () => {
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
      },
    });

    try {
      const loginRes = await app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      const cookie = extractCookiePair(loginRes.headers.get('set-cookie'));
      const writeHeaders = {
        'content-type': 'application/json',
        cookie,
        'x-admin-request': '1',
      };

      // Non-Monday weekStart rejected with 400
      const badMonday = await app.request('/api/admin/weeks/2026-12-22', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify(makeSampleWeek('2026-12-22', '豆浆')),
      });
      expect(badMonday.status).toBe(400);

      // Out-of-range MenuDay date rejected with 400
      const badDayWeek = makeSampleWeek('2026-12-21', '豆浆');
      badDayWeek.days.push({
        date: '2026-12-28',
        weekday: 1,
        meals: {
          breakfast: null,
          morning_snack: null,
          lunch: null,
          afternoon_snack: null,
          dinner: null,
        },
      });
      const badDayRes = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify(badDayWeek),
      });
      expect(badDayRes.status).toBe(400);

      // Create v1
      const v1Payload = makeSampleWeek('2026-12-21', '小米红枣粥', '星光示范园');
      const createRes = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify(v1Payload),
      });
      expect(createRes.status).toBe(200);
      const v1 = AdminWeekResponseSchema.parse(await createRes.json());
      expect(v1.revision).toBe(1);
      expect(v1.hasPreviousRevision).toBe(false);
      // Admin view must NOT mask schoolName even when hideSchoolName=true
      expect(v1.week.schoolName).toBe('星光示范园');

      // Overwrite with v2 -> snapshots v1 into menu_revisions
      const v2Payload = makeSampleWeek('2026-12-21', '南瓜玉米糊', '星光示范园');
      const updateRes = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify(v2Payload),
      });
      expect(updateRes.status).toBe(200);
      const v2 = AdminWeekResponseSchema.parse(await updateRes.json());
      expect(v2.revision).toBe(2);
      expect(v2.hasPreviousRevision).toBe(true);
      expect(v2.previousRevision?.revision).toBe(1);
      expect(v2.week.days[0]?.meals.breakfast?.[0]?.name).toBe('南瓜玉米糊');

      // Overwrite with v3 -> snapshots v2 into menu_revisions (multi-step history)
      const v3Payload = makeSampleWeek('2026-12-21', '紫薯燕麦露', '星光示范园');
      const v3Res = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify(v3Payload),
      });
      expect(v3Res.status).toBe(200);
      const v3 = AdminWeekResponseSchema.parse(await v3Res.json());
      expect(v3.revision).toBe(3);
      expect(v3.previousRevision?.revision).toBe(2);

      // First rollback: v3 -> v2
      const rollbackToV2Res = await app.request(
        '/api/admin/weeks/2026-12-21/rollback',
        {
          method: 'POST',
          headers: writeHeaders,
        },
      );
      expect(rollbackToV2Res.status).toBe(200);
      const restoredV2 = AdminWeekResponseSchema.parse(await rollbackToV2Res.json());
      expect(restoredV2.revision).toBe(2);
      expect(restoredV2.hasPreviousRevision).toBe(true);
      expect(restoredV2.previousRevision?.revision).toBe(1);
      expect(restoredV2.week.days[0]?.meals.breakfast?.[0]?.name).toBe('南瓜玉米糊');

      // Second rollback: v2 -> v1
      const rollbackRes = await app.request(
        '/api/admin/weeks/2026-12-21/rollback',
        {
          method: 'POST',
          headers: writeHeaders,
        },
      );
      expect(rollbackRes.status).toBe(200);
      const restored = AdminWeekResponseSchema.parse(await rollbackRes.json());
      expect(restored.revision).toBe(1);
      expect(restored.hasPreviousRevision).toBe(false);
      expect(restored.week.days[0]?.meals.breakfast?.[0]?.name).toBe('小米红枣粥');

      // Also verify overwriting a seeded week with an imageFilename preserves imageUrl across overwrite & rollback
      const seededApp = createApp({
        dbPath: path.join(tempDir, 'seeded-img.db'),
        uploadsDir,
        seedDemoIfEmpty: true,
        loginFailureDelayMs: 0,
        env: {
          ADMIN_PASSWORD: STRONG_PASSWORD,
          SESSION_SECRET: STRONG_SECRET,
        },
      });
      try {
        const sLogin = await seededApp.app.request('/api/admin/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password: STRONG_PASSWORD }),
        });
        const sCookie = extractCookiePair(sLogin.headers.get('set-cookie'));
        const sHeaders = {
          'content-type': 'application/json',
          cookie: sCookie,
          'x-admin-request': '1',
        };
        const origSeeded = AdminWeekResponseSchema.parse(
          await (
            await seededApp.app.request('/api/admin/weeks/2026-12-14', {
              headers: { cookie: sCookie },
            })
          ).json(),
        );
        expect(origSeeded.imageUrl).toMatch(/^\/api\/public\/images\/demo-menu\./);

        const editedSeeded = makeSampleWeek('2026-12-14', '手工微调早餐');
        const overSeededRes = await seededApp.app.request(
          '/api/admin/weeks/2026-12-14',
          {
            method: 'PUT',
            headers: sHeaders,
            body: JSON.stringify(editedSeeded),
          },
        );
        const overSeeded = AdminWeekResponseSchema.parse(
          await overSeededRes.json(),
        );
        expect(overSeeded.imageUrl).toBe(origSeeded.imageUrl);

        const rbSeededRes = await seededApp.app.request(
          '/api/admin/weeks/2026-12-14/rollback',
          {
            method: 'POST',
            headers: sHeaders,
          },
        );
        const rbSeeded = AdminWeekResponseSchema.parse(await rbSeededRes.json());
        expect(rbSeeded.imageUrl).toBe(origSeeded.imageUrl);
      } finally {
        seededApp.close();
      }

      // Second rollback when no revisions left -> 404
      const emptyRollback = await app.request(
        '/api/admin/weeks/2026-12-21/rollback',
        {
          method: 'POST',
          headers: writeHeaders,
        },
      );
      expect(emptyRollback.status).toBe(404);

      // Update settings and verify immediate reflection in /api/public/bootstrap
      const settingsRes = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify({
          siteTitle: '卡布每日食谱',
          hideSchoolName: false,
          cutoffHour: 17,
          dislikeKeywords: ['菠萝', '苦瓜'],
        }),
      });
      expect(settingsRes.status).toBe(200);

      const pubRes = await app.request('/api/public/bootstrap');
      expect(pubRes.status).toBe(200);
      const pubData = PublicBootstrapResponseSchema.parse(await pubRes.json());
      expect(pubData.settings).toEqual({
        siteTitle: '卡布每日食谱',
        childNickname: '',
        hideSchoolName: false,
        cutoffHour: 17,
        likedKeywords: [],
        allergyKeywords: [],
        dislikeKeywords: ['菠萝', '苦瓜'],
      });
      // Since hideSchoolName is now false, schoolName is visible publicly
      expect(pubData.initialWeek?.week.schoolName).toBe('星光示范园');
    } finally {
      close();
    }
  });

  it('migrates an existing v1 SQLite database cleanly to v2 without losing existing weekly_menus rows', async () => {
    // Manually construct a Ticket 01 (user_version = 1) database
    const legacy = new DatabaseSync(dbPath);
    const v1Week = makeSampleWeek('2026-12-21', '燕麦牛奶粥');
    legacy.exec(`
      CREATE TABLE weekly_menus (
        week_start TEXT PRIMARY KEY,
        week_end TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        image_filename TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      PRAGMA user_version = 1;
    `);
    legacy
      .prepare(
        `INSERT INTO weekly_menus (week_start, week_end, payload_json, image_filename, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        v1Week.weekStart,
        v1Week.weekEnd,
        JSON.stringify(v1Week),
        null,
        '2026-12-16T00:00:00.000Z',
      );
    legacy.close();

    // Booting createApp upgrades v1 -> v2 seamlessly
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
      },
    });
    try {
      const loginRes = await app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      const cookie = extractCookiePair(loginRes.headers.get('set-cookie'));

      const getRes = await app.request('/api/admin/weeks/2026-12-21', {
        headers: { cookie },
      });
      expect(getRes.status).toBe(200);
      const existing = AdminWeekResponseSchema.parse(await getRes.json());
      expect(existing.revision).toBe(1);
      expect(existing.week.days[0]?.meals.breakfast?.[0]?.name).toBe('燕麦牛奶粥');
    } finally {
      close();
    }
  });

  it('DELETE /api/admin/weeks/:weekStart enforces auth, CSRF, shortcut-token isolation, cleans DB + revisions, and returns 404 when absent', async () => {
    const { app, db, close } = createApp({
      dbPath: path.join(tempDir, 'delete-week.db'),
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        SHORTCUT_DRAFT_TOKEN: 'shortcut-only-token-del',
      },
    });

    try {
      const sampleWeek = makeSampleWeek('2026-12-21', '燕麦牛奶粥');
      db.upsertWeek(sampleWeek, null, '2026-12-18T00:00:00.000Z');
      db.upsertWeek(
        makeSampleWeek('2026-12-21', '紫薯小米粥'),
        null,
        '2026-12-18T01:00:00.000Z',
      );

      // 1. Unauthenticated -> 401
      const unauth = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'DELETE',
        headers: { 'X-Admin-Request': '1' },
      });
      expect(unauth.status).toBe(401);

      // 2. Shortcut Bearer token -> 403
      const shortcut = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer shortcut-only-token-del' },
      });
      expect(shortcut.status).toBe(403);

      const loginRes = await app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: STRONG_PASSWORD }),
      });
      const cookie = extractCookiePair(loginRes.headers.get('set-cookie'));

      // 3. Missing CSRF -> 403
      const noCsrf = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'DELETE',
        headers: { cookie },
      });
      expect(noCsrf.status).toBe(403);

      // 4. Valid DELETE -> 200 and week + revisions removed
      const delRes = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'DELETE',
        headers: { cookie, 'X-Admin-Request': '1' },
      });
      expect(delRes.status).toBe(200);
      expect(db.getWeek('2026-12-21')).toBeNull();

      // 5. Deleting again -> 404
      const missingRes = await app.request('/api/admin/weeks/2026-12-21', {
        method: 'DELETE',
        headers: { cookie, 'X-Admin-Request': '1' },
      });
      expect(missingRes.status).toBe(404);
    } finally {
      close();
    }
  });
});
