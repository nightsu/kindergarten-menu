import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminWeekPublishResponse, MenuWeek } from '@kabu-menu/shared';
import {
  OpenAICompatibleVisionParser,
  type VisionCompletionRequest,
  type VisionParserPort,
} from '../src/ai/vision-parser.js';
import { createApp } from '../src/app.js';
import { MenuDatabase } from '../src/db.js';
import type {
  BarkPushPayload,
  PushSenderPort,
  WxPusherPayload,
} from '../src/push/adapters.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kabu-ai-drafts-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

// Minimal valid binary headers (>= 12 bytes) for magic-byte inspection
const FAKE_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0xff, 0xd9,
]);

const FAKE_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const FAKE_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

function makeParsedWeek(
  weekStart = '2026-12-14',
  headerDateText = '2026. 12. 14-2026. 12. 18',
): MenuWeek {
  return {
    schemaVersion: 1,
    weekStart,
    weekEnd: weekStart === '2026-12-14' ? '2026-12-18' : weekStart,
    headerDateText,
    schoolName: '示例幼儿园',
    days:
      weekStart === '2026-12-14'
        ? [
            {
              date: '2026-12-14',
              weekday: 1,
              meals: {
                breakfast: [
                  {
                    name: '小米南瓜粥',
                    allergyAlt: null,
                    note: '健脾养胃',
                    truncated: false,
                  },
                ],
                morning_snack: [
                  {
                    name: '香蕉',
                    allergyAlt: null,
                    note: null,
                    truncated: false,
                  },
                ],
                lunch: [
                  {
                    name: '菠萝咕咾肉',
                    allergyAlt: '番茄炒肉丝',
                    note: null,
                    truncated: false,
                  },
                ],
                afternoon_snack: [
                  {
                    name: '雪梨银耳汤',
                    allergyAlt: null,
                    note: '生津止咳，滋阴润',
                    truncated: true,
                  },
                ],
                dinner: null,
              },
            },
            {
              date: '2026-12-18',
              weekday: 5,
              meals: {
                breakfast: [
                  {
                    name: '青菜肉丝面',
                    allergyAlt: null,
                    note: null,
                    truncated: false,
                  },
                ],
                morning_snack: null,
                lunch: [
                  {
                    name: '红豆米饭',
                    allergyAlt: null,
                    note: null,
                    truncated: false,
                  },
                ],
                afternoon_snack: [
                  {
                    name: '红豆米饭',
                    allergyAlt: null,
                    note: null,
                    truncated: false,
                  },
                ],
                dinner: null,
              },
            },
          ]
        : [
            {
              date: weekStart,
              weekday: 1,
              meals: {
                breakfast: [
                  {
                    name: '鸡蛋羹',
                    allergyAlt: null,
                    note: null,
                    truncated: false,
                  },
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

function buildUploadForm(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  weekStart?: string,
  fieldName = 'file',
): FormData {
  const form = new FormData();
  form.append(fieldName, new Blob([Buffer.from(bytes)], { type: mimeType }), filename);
  if (weekStart) {
    form.append('weekStart', weekStart);
  }
  return form;
}

async function loginAsAdmin(
  app: ReturnType<typeof createApp>['app'],
  password = 'super-secret-admin-pass',
): Promise<string> {
  const res = await app.request('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = /kabu_admin_session=([^;]+)/.exec(setCookie);
  if (!match?.[1]) {
    throw new Error('Expected kabu_admin_session cookie');
  }
  return `kabu_admin_session=${match[1]}`;
}

describe('Seam 2: AI Vision Parsing, Persisted Drafts & Shortcut Token', () => {
  it('enforces auth, CSRF on cookie uploads, and strict SHORTCUT_DRAFT_TOKEN scope isolation', async () => {
    const dir = makeTempDir();
    const parseSpy = vi.fn(async ({ targetWeekStart }: { targetWeekStart: string }) => ({
      week: makeParsedWeek(targetWeekStart),
      modelUsed: 'deepseek-flash',
      retried: false,
      usedFallback: false,
    }));
    const fakeParser: VisionParserPort = { parseMenuImage: parseSpy };

    const { app, close } = createApp({
      dbPath: path.join(dir, 'test.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => Date.parse('2026-12-14T02:00:00Z'), // 2026-12-14 10:00 Shanghai
      visionParser: fakeParser,
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        SHORTCUT_DRAFT_TOKEN: 'ios-shortcut-secret-token-123',
      },
    });

    try {
      // 1. Unauthenticated upload -> 401
      const unauth = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        body: buildUploadForm(FAKE_JPEG_BYTES, 'menu.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(unauth.status).toBe(401);
      expect(parseSpy).not.toHaveBeenCalled();

      // 2. Admin cookie upload without X-Admin-Request CSRF header -> 403
      const cookie = await loginAsAdmin(app);
      const noCsrf = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'menu.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(noCsrf.status).toBe(403);
      expect(parseSpy).not.toHaveBeenCalled();

      // 3. Invalid Bearer token -> 401
      const badBearer = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-token' },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'menu.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(badBearer.status).toBe(401);
      expect(parseSpy).not.toHaveBeenCalled();

      // 4. Valid SHORTCUT_DRAFT_TOKEN succeeds on POST /api/admin/drafts/parse (no CSRF cookie needed)
      const shortcutUpload = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Authorization: 'Bearer ios-shortcut-secret-token-123' },
        body: buildUploadForm(FAKE_PNG_BYTES, 'shortcut.png', 'image/png', '2026-12-14', 'image'),
      });
      expect(shortcutUpload.status).toBe(201);
      const uploadBody = (await shortcutUpload.json()) as { draft: { id: string } };
      expect(uploadBody.draft.id).toBeTruthy();
      expect(parseSpy).toHaveBeenCalledTimes(1);

      // 5. Valid SHORTCUT_DRAFT_TOKEN succeeds on GET /api/admin/drafts
      const shortcutList = await app.request('/api/admin/drafts', {
        headers: { Authorization: 'Bearer ios-shortcut-secret-token-123' },
      });
      expect(shortcutList.status).toBe(200);

      // 6. SHORTCUT_DRAFT_TOKEN MUST be rejected (403) on publish, manual week PUT, rollback, settings, bootstrap
      const forbiddenPublish = await app.request(
        `/api/admin/drafts/${uploadBody.draft.id}/publish`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ios-shortcut-secret-token-123',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(makeParsedWeek('2026-12-14')),
        },
      );
      expect(forbiddenPublish.status).toBe(403);

      const forbiddenPutWeek = await app.request('/api/admin/weeks/2026-12-14', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ios-shortcut-secret-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(makeParsedWeek('2026-12-14')),
      });
      expect(forbiddenPutWeek.status).toBe(403);

      const forbiddenSettings = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ios-shortcut-secret-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          siteTitle: 'Hacked',
          hideSchoolName: false,
          cutoffHour: 16,
          dislikeKeywords: [],
        }),
      });
      expect(forbiddenSettings.status).toBe(403);

      const forbiddenRollback = await app.request(
        '/api/admin/weeks/2026-12-14/rollback',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ios-shortcut-secret-token-123' },
        },
      );
      expect(forbiddenRollback.status).toBe(403);

      const forbiddenBootstrap = await app.request('/api/admin/bootstrap', {
        headers: { Authorization: 'Bearer ios-shortcut-secret-token-123' },
      });
      expect(forbiddenBootstrap.status).toBe(403);
    } finally {
      close();
    }
  });

  it('rejects spoofed/SVG magic bytes (400) and >10MB uploads (413) BEFORE calling VisionParserPort', async () => {
    const dir = makeTempDir();
    const parseSpy = vi.fn(async ({ targetWeekStart }: { targetWeekStart: string }) => ({
      week: makeParsedWeek(targetWeekStart),
      modelUsed: 'deepseek-flash',
      retried: false,
      usedFallback: false,
    }));

    const { app, close } = createApp({
      dbPath: path.join(dir, 'test.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      visionParser: { parseMenuImage: parseSpy },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const cookie = await loginAsAdmin(app);

      // Spoofed SVG pretending to be .jpg
      const svgBytes = new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      );
      const badMagic = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(svgBytes, 'spoofed.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(badMagic.status).toBe(400);
      expect(parseSpy).not.toHaveBeenCalled();

      // Oversized payload > 10MB
      const hugeBytes = new Uint8Array(10 * 1024 * 1024 + 512);
      hugeBytes.set(FAKE_JPEG_BYTES, 0);
      const tooLarge = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(hugeBytes, 'huge.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(tooLarge.status).toBe(413);
      expect(parseSpy).not.toHaveBeenCalled();

      // Valid WebP magic bytes should pass through
      const webpOk = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_WEBP_BYTES, 'menu.webp', 'image/webp', '2026-12-14'),
      });
      expect(webpOk.status).toBe(201);
      expect(parseSpy).toHaveBeenCalledTimes(1);
    } finally {
      close();
    }
  });

  it('enforces MAX_DAILY_PARSES quota anchored to Asia/Shanghai date and resets next Shanghai day', async () => {
    const dir = makeTempDir();
    // 2026-12-14 23:55 Shanghai = 2026-12-14T15:55:00Z
    let nowMs = Date.parse('2026-12-14T15:55:00Z');
    const parseSpy = vi.fn(async ({ targetWeekStart }: { targetWeekStart: string }) => ({
      week: makeParsedWeek(targetWeekStart),
      modelUsed: 'deepseek-flash',
      retried: false,
      usedFallback: false,
    }));

    const { app, close } = createApp({
      dbPath: path.join(dir, 'test.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      visionParser: { parseMenuImage: parseSpy },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        MAX_DAILY_PARSES: '2',
      },
    });

    try {
      const cookie = await loginAsAdmin(app);

      const r1 = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'm1.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(r1.status).toBe(201);

      const r2 = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'm2.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(r2.status).toBe(201);

      // Third attempt on the same Shanghai day -> 429 BEFORE calling AI
      const r3 = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'm3.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(r3.status).toBe(429);
      expect(parseSpy).toHaveBeenCalledTimes(2);

      // Advance 10 minutes -> 2026-12-15 00:05 Shanghai -> quota resets!
      nowMs = Date.parse('2026-12-14T16:05:00Z');
      const r4 = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'm4.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(r4.status).toBe(201);
      expect(parseSpy).toHaveBeenCalledTimes(3);
    } finally {
      close();
    }
  });

  it('persists drafts, purges expired 7-day drafts & files, and atomically promotes image + snapshots MenuRevision on publish', async () => {
    const dir = makeTempDir();
    const uploadsDir = path.join(dir, 'uploads');
    const draftsDir = path.join(dir, 'drafts');
    let nowMs = Date.parse('2026-12-14T02:00:00Z');

    const { app, close } = createApp({
      dbPath: path.join(dir, 'test.db'),
      uploadsDir,
      draftsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      visionParser: {
        parseMenuImage: async ({ targetWeekStart }) => ({
          week: makeParsedWeek(targetWeekStart),
          modelUsed: 'deepseek-flash',
          retried: false,
          usedFallback: false,
        }),
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const cookie = await loginAsAdmin(app);

      // Seed an existing v1 week for 2026-12-14 so publishing a draft tests MenuRevision snapshotting
      const initialWeek = makeParsedWeek('2026-12-14');
      const putRes = await app.request('/api/admin/weeks/2026-12-14', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
          'X-Admin-Request': '1',
        },
        body: JSON.stringify(initialWeek),
      });
      expect(putRes.status).toBe(200);

      // Upload draft A (will be published)
      const uploadA = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'week.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(uploadA.status).toBe(201);
      const { draft: draftA } = (await uploadA.json()) as {
        draft: {
          id: string;
          imageUrl: string;
          warnings: Array<{ type: string }>;
          week: MenuWeek;
        };
      };

      expect(draftA.warnings.some((w) => w.type === 'truncated_text')).toBe(true);
      expect(draftA.warnings.some((w) => w.type === 'duplicate_dish')).toBe(true);
      expect(fs.readdirSync(draftsDir)).toHaveLength(1);

      // Draft image preview requires admin auth & returns nosniff + sandbox CSP
      const unauthImg = await app.request(draftA.imageUrl);
      expect(unauthImg.status).toBe(401);

      const authImg = await app.request(draftA.imageUrl, {
        headers: { Cookie: cookie },
      });
      expect(authImg.status).toBe(200);
      expect(authImg.headers.get('x-content-type-options')).toBe('nosniff');
      expect(authImg.headers.get('content-security-policy')).toContain('sandbox');

      // Publish draft A with human edits -> promotes image to uploads/, increments revision to 2, deletes draft
      const editedWeek: MenuWeek = {
        ...draftA.week,
        days: draftA.week.days.map((d) =>
          d.date === '2026-12-14'
            ? {
                ...d,
                meals: {
                  ...d.meals,
                  afternoon_snack: [
                    {
                      name: '雪梨银耳汤',
                      allergyAlt: null,
                      note: '生津止咳，滋阴润肺',
                      truncated: false,
                    },
                  ],
                },
              }
            : d,
        ),
      };

      const publishRes = await app.request(
        `/api/admin/drafts/${draftA.id}/publish`,
        {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
            'X-Admin-Request': '1',
          },
          body: JSON.stringify(editedWeek),
        },
      );
      expect(publishRes.status).toBe(200);
      const published = (await publishRes.json()) as {
        revision: number;
        hasPreviousRevision: boolean;
        imageUrl: string | null;
      };
      expect(published.revision).toBe(2);
      expect(published.hasPreviousRevision).toBe(true);
      expect(published.imageUrl).toMatch(/^\/api\/public\/images\/.+\.jpg$/);

      // Draft file was removed from draftsDir and promoted to uploadsDir
      expect(fs.readdirSync(draftsDir)).toHaveLength(0);
      expect(fs.readdirSync(uploadsDir)).toHaveLength(1);

      // Public week endpoint serves the newly published week & working imageUrl
      const publicWeekRes = await app.request('/api/public/weeks/2026-12-14');
      expect(publicWeekRes.status).toBe(200);
      const publicWeekBody = (await publicWeekRes.json()) as {
        imageUrl: string | null;
      };
      expect(publicWeekBody.imageUrl).toBe(published.imageUrl);

      const publicImgRes = await app.request(publicWeekBody.imageUrl ?? '');
      expect(publicImgRes.status).toBe(200);
      expect(publicImgRes.headers.get('content-type')).toBe('image/jpeg');

      // Upload draft B and advance clock past 7-day TTL -> expired draft & file are purged automatically
      const uploadB = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_PNG_BYTES, 'expiring.png', 'image/png', '2026-12-21'),
      });
      expect(uploadB.status).toBe(201);
      expect(fs.readdirSync(draftsDir)).toHaveLength(1);

      nowMs += 8 * 24 * 60 * 60 * 1000; // +8 days
      const listAfterExpiry = await app.request('/api/admin/drafts', {
        headers: { Cookie: cookie },
      });
      expect(listAfterExpiry.status).toBe(200);
      const listBody = (await listAfterExpiry.json()) as { drafts: unknown[] };
      expect(listBody.drafts).toHaveLength(0);
      expect(fs.readdirSync(draftsDir)).toHaveLength(0);
    } finally {
      close();
    }
  });

  it('exercises OpenAICompatibleVisionParser primary retry with Zod feedback and secondary fallback recovery', async () => {
    const calls: VisionCompletionRequest[] = [];
    const validWeekJson = JSON.stringify(makeParsedWeek('2026-12-14'));

    // Scenario 1: Primary returns malformed JSON first, then valid JSON on retry with feedback
    const retryGenerator = vi.fn(async (req: VisionCompletionRequest) => {
      calls.push(req);
      if (calls.length === 1) {
        return '   '; // blank/whitespace DeepSeek quirk
      }
      return `\`\`\`json\n${validWeekJson}\n\`\`\``;
    });

    const retryParser = new OpenAICompatibleVisionParser(
      {
        primary: {
          providerName: 'primaryVision',
          apiKey: 'sk-primary',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
        },
        fallback: {
          providerName: 'fallbackVision',
          apiKey: 'sk-fallback',
          baseUrl: 'https://api.moonshot.cn/v1',
          model: 'kimi-k3',
        },
      },
      retryGenerator,
    );

    const retryResult = await retryParser.parseMenuImage({
      imageBytes: FAKE_JPEG_BYTES,
      mimeType: 'image/jpeg',
      targetWeekStart: '2026-12-14',
    });

    expect(retryResult.modelUsed).toBe('deepseek-flash');
    expect(retryResult.retried).toBe(true);
    expect(retryResult.usedFallback).toBe(false);
    expect(retryGenerator).toHaveBeenCalledTimes(2);
    expect(calls[1]?.userPrompt).toContain('未通过结构校验');

    // Scenario 2: Primary fails initial + retry (Zod bracket violation), fallback model recovers
    const fallbackCalls: VisionCompletionRequest[] = [];
    const invalidBracketWeek = JSON.stringify({
      ...makeParsedWeek('2026-12-14'),
      days: [
        {
          date: '2026-12-14',
          weekday: 1,
          meals: {
            breakfast: [
              {
                name: '小米粥（带括号违规）',
                allergyAlt: null,
                note: null,
                truncated: false,
              },
            ],
            morning_snack: null,
            lunch: null,
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
    });

    const fallbackGenerator = vi.fn(async (req: VisionCompletionRequest) => {
      fallbackCalls.push(req);
      if (req.modelConfig.model === 'deepseek-flash') {
        return invalidBracketWeek;
      }
      return validWeekJson;
    });

    const fallbackParser = new OpenAICompatibleVisionParser(
      {
        primary: {
          providerName: 'primaryVision',
          apiKey: 'sk-primary',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
        },
        fallback: {
          providerName: 'fallbackVision',
          apiKey: 'sk-fallback',
          baseUrl: 'https://api.moonshot.cn/v1',
          model: 'kimi-k3',
        },
      },
      fallbackGenerator,
    );

    const fallbackResult = await fallbackParser.parseMenuImage({
      imageBytes: FAKE_JPEG_BYTES,
      mimeType: 'image/jpeg',
      targetWeekStart: '2026-12-14',
    });

    expect(fallbackResult.modelUsed).toBe('kimi-k3');
    expect(fallbackResult.retried).toBe(true);
    expect(fallbackResult.usedFallback).toBe(true);
    expect(fallbackGenerator).toHaveBeenCalledTimes(3);
    expect(fallbackCalls[0]?.modelConfig.model).toBe('deepseek-flash');
    expect(fallbackCalls[1]?.modelConfig.model).toBe('deepseek-flash');
    expect(fallbackCalls[1]?.userPrompt).toContain('菜名不能包含括号');
    expect(fallbackCalls[2]?.modelConfig.model).toBe('kimi-k3');
  });

  it('does not burn daily quota when AI is unconfigured (503), and preserves uploaded image in a manual-fallback draft when AI fails (502)', async () => {
    const dir = makeTempDir();
    // Case A: unconfigured AI (503) -> quota stays 0
    const unconf = createApp({
      dbPath: path.join(dir, 'unconf.db'),
      uploadsDir: path.join(dir, 'uploads-a'),
      draftsDir: path.join(dir, 'drafts-a'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const cookie = await loginAsAdmin(unconf.app);
      const res503 = await unconf.app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'X-Admin-Request': '1',
          // Stray Authorization header when SHORTCUT_DRAFT_TOKEN is unset should still honor valid admin cookie!
          Authorization: 'Bearer stray-extension-header',
        },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'menu.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(res503.status).toBe(503);

      const listAfter503 = await unconf.app.request('/api/admin/drafts', {
        headers: { Cookie: cookie },
      });
      const listJson = (await listAfter503.json()) as {
        dailyQuota: { used: number };
      };
      expect(listJson.dailyQuota.used).toBe(0);
    } finally {
      unconf.close();
    }

    // Case B: total AI upstream failure (502) -> saves uploaded image as a manual-fallback draft so upload is never lost!
    const failing = createApp({
      dbPath: path.join(dir, 'fail.db'),
      uploadsDir: path.join(dir, 'uploads-b'),
      draftsDir: path.join(dir, 'drafts-b'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      visionParser: {
        isConfigured: () => true,
        parseMenuImage: async () => {
          throw new Error('Upstream 504 timeout');
        },
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const cookie = await loginAsAdmin(failing.app);
      const res502 = await failing.app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(FAKE_JPEG_BYTES, 'menu.jpg', 'image/jpeg', '2026-12-14'),
      });
      expect(res502.status).toBe(502);
      const body502 = (await res502.json()) as {
        draft?: { id: string; modelUsed: string; imageUrl: string | null };
      };
      expect(body502.draft?.modelUsed).toBe('manual-fallback');
      expect(body502.draft?.imageUrl).toBeTruthy();

      // Draft image is persisted and viewable in admin
      const imgRes = await failing.app.request(body502.draft!.imageUrl!, {
        headers: { Cookie: cookie },
      });
      expect(imgRes.status).toBe(200);
    } finally {
      failing.close();
    }
  });

  it('publishes an AI-parsed draft with pushImmediately=true, promoting image and dispatching deduplicated tomorrow preview', async () => {
    const dir = makeTempDir();
    const draftsDir = path.join(dir, 'drafts');
    const uploadsDir = path.join(dir, 'uploads');

    // Sunday 2026-12-13 20:30 Asia/Shanghai -> tomorrow is Monday 2026-12-14 (has 菠萝咕咾肉!)
    let nowMs = Date.parse('2026-12-13T20:30:00+08:00');
    const barkCalls: BarkPushPayload[] = [];
    const wxCalls: WxPusherPayload[] = [];

    const fakePushSender: PushSenderPort = {
      sendBark: async (input) => {
        barkCalls.push(input);
        return { ok: true, detail: 'ok' };
      },
      sendWxPusher: async (input) => {
        wxCalls.push(input);
        return { ok: true, detail: 'ok' };
      },
    };

    const parsedWeek = makeParsedWeek('2026-12-14');
    const fakeVision: VisionParserPort = {
      isConfigured: () => true,
      parseMenuImage: async () => ({
        week: parsedWeek,
        modelUsed: 'deepseek-flash',
        retried: false,
        usedFallback: false,
      }),
    };

    const { app, pushEngine, close } = createApp({
      dbPath: path.join(dir, 'draft-push.db'),
      uploadsDir,
      draftsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      visionParser: fakeVision,
      pushSender: fakePushSender,
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        PUBLIC_BASE_URL: 'https://kabu-menu.example.com',
        BARK_SERVER_URL: 'https://api.day.app',
        BARK_DEVICE_KEYS: 'parent-key-1',
        WXPUSHER_APP_TOKEN: 'AT_test_token_123456',
        WXPUSHER_TOPIC_IDS: '9988',
      },
    });

    try {
      const cookie = await loginAsAdmin(app);

      // 1. Upload & parse into MenuDraft
      const parseRes = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: buildUploadForm(
          FAKE_JPEG_BYTES,
          'sunday-late-menu.jpg',
          'image/jpeg',
          '2026-12-14',
        ),
      });
      expect(parseRes.status).toBe(201);
      const { draft } = (await parseRes.json()) as { draft: { id: string } };

      // 2. Publish draft with pushImmediately: true
      const publishRes = await app.request(
        `/api/admin/drafts/${draft.id}/publish`,
        {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
            'X-Admin-Request': '1',
          },
          body: JSON.stringify({ ...parsedWeek, pushImmediately: true }),
        },
      );
      expect(publishRes.status).toBe(200);
      const published = (await publishRes.json()) as AdminWeekPublishResponse;

      // Draft image was promoted to uploads/ and draft file removed
      expect(published.imageUrl).toMatch(/^\/api\/public\/images\/.+\.jpg$/);
      expect(fs.readdirSync(uploadsDir).length).toBe(1);
      expect(fs.readdirSync(draftsDir).length).toBe(0);

      // PushEngine immediately dispatched tomorrow's (2026-12-14) preview to both Bark & WxPusher
      expect(published.pushDispatch?.targetDate).toBe('2026-12-14');
      expect(barkCalls).toHaveLength(1);
      expect(barkCalls[0]?.title).toContain('☹️');
      expect(barkCalls[0]?.body).toContain('菠萝咕咾肉');
      expect(wxCalls).toHaveLength(1);
      expect(wxCalls[0]?.content).toContain('菠萝咕咾肉');

      // 3. Subsequent scheduled tick at 18:00/20:30 window must NOT double-send (deduplicated via daily_preview)
      nowMs = Date.parse('2026-12-13T18:00:00+08:00');
      await pushEngine.runScheduledTick(nowMs);
      expect(barkCalls).toHaveLength(1);
      expect(wxCalls).toHaveLength(1);
    } finally {
      close();
    }
  });

  it('upgrades an existing SQLite v2 database cleanly to PRAGMA user_version = 3 without losing data', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'legacy-v2.db');

    // Seed a real v2 database (weekly_menus with revision, app_settings, menu_revisions — no v3 tables)
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE weekly_menus (
        week_start TEXT PRIMARY KEY,
        week_end TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        image_filename TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE menu_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        week_start TEXT NOT NULL,
        revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        image_filename TEXT,
        created_at TEXT NOT NULL
      );
      PRAGMA user_version = 2;
    `);
    const sampleWeek = makeParsedWeek('2026-12-14');
    legacy
      .prepare(
        `INSERT INTO weekly_menus (week_start, week_end, payload_json, image_filename, revision, updated_at)
         VALUES (?, ?, ?, NULL, 2, ?)`,
      )
      .run(
        sampleWeek.weekStart,
        sampleWeek.weekEnd,
        JSON.stringify(sampleWeek),
        '2026-12-13T10:00:00.000Z',
      );
    legacy.close();

    // Opening with MenuDatabase must atomically migrate v2 -> v4 and preserve existing data
    const upgraded = new MenuDatabase(dbPath);
    try {
      expect(upgraded.getSchemaVersion()).toBe(4);
      const preserved = upgraded.getWeek('2026-12-14');
      expect(preserved?.revision).toBe(2);
      expect(preserved?.payload.days).toHaveLength(2);

      // v3/v4 tables (ai_parse_quotas, menu_drafts, push_logs) are immediately operational
      expect(upgraded.incrementAiParseCount('2026-12-14', '2026-12-14T08:00:00.000Z')).toBe(1);
      expect(upgraded.listDraftRows()).toEqual([]);
      expect(
        upgraded.recordPushDelivery({
          targetDate: '2026-12-14',
          channel: 'bark',
          triggerType: 'daily_preview',
          status: 'sent',
          detail: 'ok',
          sentAt: '2026-12-13T10:00:00.000Z',
        }),
      ).toBe(true);
      expect(upgraded.hasScheduledPushBeenSent('2026-12-14', 'bark', 'daily_preview')).toBe(true);
      expect(
        upgraded.recordPushDelivery({
          targetDate: '2026-12-14',
          channel: 'bark',
          triggerType: 'morning_today',
          status: 'sent',
          detail: 'ok',
          sentAt: '2026-12-14T01:00:00.000Z',
        }),
      ).toBe(true);
      expect(upgraded.hasScheduledPushBeenSent('2026-12-14', 'bark', 'morning_today')).toBe(true);
    } finally {
      upgraded.close();
    }
  });

  it('auto-infers weekStart from headerDateText and re-anchors days when weekStart form field is omitted', async () => {
    const dir = makeTempDir();
    // Friday 2026-12-18 11:00 -> getLogicalAdminTargetMonday is 2026-12-21,
    // but image header says 2026. 12. 14-2026. 12. 18 -> must auto-reanchor to 2026-12-14!
    const nowMs = Date.parse('2026-12-18T11:00:00+08:00');
    const fakeParser: VisionParserPort = {
      isConfigured: () => true,
      parseMenuImage: async ({ targetWeekStart }) => {
        expect(targetWeekStart).toBe('2026-12-21');
        return {
          week: makeParsedWeek('2026-12-21', '2026. 12. 14-2026. 12. 18'),
          modelUsed: 'deepseek-flash',
          retried: false,
          usedFallback: false,
        };
      },
    };

    const { app, close } = createApp({
      dbPath: path.join(dir, 'infer.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      visionParser: fakeParser,
      homeAdviceGenerator: {
        isConfigured: () => false,
        populateWeekAdvice: async ({ week }) => ({
          week,
          modelUsed: 'none',
          retried: false,
          usedFallback: false,
        }),
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const loginRes = await app.request('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'super-secret-admin-pass' }),
      });
      const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]!;

      const form = new FormData();
      form.append(
        'file',
        new Blob([Buffer.from(FAKE_JPEG_BYTES)], { type: 'image/jpeg' }),
        'menu.jpg',
      );
      // Intentionally omit weekStart!

      const parseRes = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: form,
      });
      expect(parseRes.status).toBe(201);
      const body = (await parseRes.json()) as {
        draft: { targetWeekStart: string; week: MenuWeek };
      };
      expect(body.draft.targetWeekStart).toBe('2026-12-14');
      expect(body.draft.week.weekStart).toBe('2026-12-14');
      expect(body.draft.week.days[0]?.date).toBe('2026-12-14');
    } finally {
      close();
    }
  });
});
