import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenuWeekSchema, type HomeAdvice, type MenuWeek } from '@kabu-menu/shared';
import {
  OpenAICompatibleHomeAdviceGenerator,
  type AdviceCompletionRequest,
  type HomeAdviceGeneratorPort,
} from '../src/ai/home-advice-generator.js';
import { createApp } from '../src/app.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kabu-advice-test-'));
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

const FAKE_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0xff, 0xd9,
]);

function makeWeekWithServedAndEmptyDays(): MenuWeek {
  return {
    schemaVersion: 1,
    weekStart: '2026-12-14',
    weekEnd: '2026-12-15',
    headerDateText: '2026.12.14 - 2026.12.15',
    schoolName: '阳光示范幼儿园',
    days: [
      {
        date: '2026-12-14',
        weekday: 1,
        meals: {
          breakfast: [
            { name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: [
            { name: '香蕉', allergyAlt: null, note: null, truncated: false },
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
            { name: '红豆沙包', allergyAlt: null, note: null, truncated: false },
          ],
          dinner: null,
        },
      },
      {
        date: '2026-12-15',
        weekday: 2,
        meals: {
          breakfast: null,
          morning_snack: null,
          lunch: null,
          afternoon_snack: null,
          dinner: null,
        },
      },
    ],
  };
}

const SAMPLE_ADVICE: HomeAdvice = {
  headline: '宜补清蒸鱼虾与绿叶菜 · 晚餐少吃猪肉重油',
  summary: '今日在园主食与猪肉类充足，水产优质蛋白与深色绿叶菜偏少。',
  shouldEat: [
    '清蒸鲈鱼或白灼虾（补优质水产蛋白与 DHA）',
    '蒜蓉西兰花或清炒菠菜（补深色绿叶菜维 C）',
    '放学垫肚子可选一小杯原味酸奶或蓝莓',
  ],
  avoidOrLess: ['今晚尽量少吃油炸或红烧猪肉类主菜，避免重复'],
};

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

describe('Seam 2: HomeAdviceGenerator, Step 2 draft enrichment & POST /api/admin/advice/generate', () => {
  it('populates served days, sets empty days to null, injects dislikeKeywords, retries malformed JSON, and falls back to secondary model', async () => {
    const week = makeWeekWithServedAndEmptyDays();
    const validResponseJson = JSON.stringify({
      days: {
        '2026-12-14': SAMPLE_ADVICE,
      },
    });

    // Scenario 1: Primary fails once with invalid JSON, succeeds on retry
    const retryCalls: AdviceCompletionRequest[] = [];
    const retryGen = vi.fn(async (req: AdviceCompletionRequest) => {
      retryCalls.push(req);
      if (retryCalls.length === 1) {
        return '{ broken json';
      }
      return validResponseJson;
    });

    const generator = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'primaryAdvice',
          apiKey: 'sk-primary',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
        },
        fallback: {
          providerName: 'fallbackAdvice',
          apiKey: 'sk-fallback',
          baseUrl: 'https://api.moonshot.cn/v1',
          model: 'kimi-k3',
        },
      },
      retryGen,
    );

    const retryResult = await generator.populateWeekAdvice({
      week,
      allergyKeywords: ['花生', '芒果'],
      dislikeKeywords: ['菠萝', '苦瓜'],
    });
    expect(retryResult.modelUsed).toBe('deepseek-flash');
    expect(retryResult.retried).toBe(true);
    expect(retryResult.usedFallback).toBe(false);
    expect(retryCalls[0]?.userPrompt).toContain('花生');
    expect(retryCalls[0]?.userPrompt).toContain('芒果');
    expect(retryCalls[0]?.userPrompt).toContain('同源衍生食材');
    expect(retryCalls[0]?.userPrompt).toContain('菠萝');
    expect(retryCalls[0]?.userPrompt).toContain('苦瓜');
    expect(retryCalls[1]?.userPrompt).toContain('JSON.parse');
    expect(retryResult.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);
    expect(retryResult.week.days[1]?.homeAdvice).toBeNull();

    // Scenario 1b: Rejects & retries when AI accidentally recommends an allergy derivative ("酸奶" when allergic to "牛奶")
    let derivativeAttempts = 0;
    const derivativeGen = vi.fn(async (req: AdviceCompletionRequest) => {
      derivativeAttempts += 1;
      if (derivativeAttempts === 1) {
        return validResponseJson; // SAMPLE_ADVICE contains "酸奶"
      }
      expect(req.userPrompt).toContain('违反过敏/忌口规避红线');
      expect(req.userPrompt).toContain('酸奶');
      return JSON.stringify({
        days: {
          '2026-12-14': {
            headline: '宜补清蒸鲈鱼与绿叶菜 · 晚餐少吃猪肉重油',
            summary: SAMPLE_ADVICE.summary,
            shouldEat: ['清蒸鲈鱼补优质蛋白', '蒜蓉西兰花补维 C'],
            avoidOrLess: SAMPLE_ADVICE.avoidOrLess,
          },
        },
      });
    });
    const derivativeGenerator = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'primaryAdvice',
          apiKey: 'sk-primary',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
        },
        fallback: null,
      },
      derivativeGen,
    );
    const safeResult = await derivativeGenerator.populateWeekAdvice({
      week,
      allergyKeywords: ['牛奶'],
      dislikeKeywords: ['菠萝'],
    });
    expect(safeResult.retried).toBe(true);
    expect(safeResult.week.days[0]?.homeAdvice?.shouldEat.join(' ')).not.toContain(
      '酸奶',
    );

    // Scenario 2: Primary fails both attempts (Zod violation: empty shouldEat), fallback recovers
    const fallbackCalls: AdviceCompletionRequest[] = [];
    const fallbackGen = vi.fn(async (req: AdviceCompletionRequest) => {
      fallbackCalls.push(req);
      if (req.modelConfig.model === 'deepseek-flash') {
        return JSON.stringify({
          days: {
            '2026-12-14': {
              ...SAMPLE_ADVICE,
              shouldEat: [],
            },
          },
        });
      }
      return validResponseJson;
    });

    const fallbackGenerator = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'primaryAdvice',
          apiKey: 'sk-primary',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
        },
        fallback: {
          providerName: 'fallbackAdvice',
          apiKey: 'sk-fallback',
          baseUrl: 'https://api.moonshot.cn/v1',
          model: 'kimi-k3',
        },
      },
      fallbackGen,
    );

    const fbResult = await fallbackGenerator.populateWeekAdvice({
      week,
      dislikeKeywords: ['菠萝'],
    });
    expect(fbResult.modelUsed).toBe('kimi-k3');
    expect(fbResult.usedFallback).toBe(true);
    expect(fallbackCalls).toHaveLength(3);
    expect(fbResult.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);
    expect(fbResult.week.days[1]?.homeAdvice).toBeNull();
  });

  it('auto-populates HomeAdvice after OCR in POST /api/admin/drafts/parse and degrades gracefully when advice generation fails', async () => {
    const dir = makeTempDir();
    const baseWeek = makeWeekWithServedAndEmptyDays();

    // Case A: Step 2 succeeds -> draft contains populated homeAdvice
    const adviceSpy = vi.fn(async ({ week }: { week: MenuWeek }) => ({
      week: {
        ...week,
        days: week.days.map((d) =>
          d.date === '2026-12-14'
            ? { ...d, homeAdvice: SAMPLE_ADVICE }
            : { ...d, homeAdvice: null },
        ),
      },
      modelUsed: 'deepseek-flash',
      retried: false,
      usedFallback: false,
    }));

    const appOk = createApp({
      dbPath: path.join(dir, 'ok.db'),
      uploadsDir: path.join(dir, 'uploads-ok'),
      draftsDir: path.join(dir, 'drafts-ok'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      visionParser: {
        isConfigured: () => true,
        parseMenuImage: async () => ({
          week: baseWeek,
          modelUsed: 'deepseek-flash',
          retried: false,
          usedFallback: false,
        }),
      },
      homeAdviceGenerator: {
        isConfigured: () => true,
        populateWeekAdvice: adviceSpy,
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const cookie = await loginAsAdmin(appOk.app);
      const form = new FormData();
      form.append(
        'file',
        new Blob([Buffer.from(FAKE_JPEG_BYTES)], { type: 'image/jpeg' }),
        'menu.jpg',
      );
      form.append('weekStart', '2026-12-14');

      const res = await appOk.app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: form,
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as { draft: { week: MenuWeek } };
      expect(adviceSpy).toHaveBeenCalledTimes(1);
      expect(body.draft.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);
    } finally {
      appOk.close();
    }

    // Case B: Step 2 throws -> OCR draft STILL succeeds (201) without losing OCR result
    const appResilient = createApp({
      dbPath: path.join(dir, 'resilient.db'),
      uploadsDir: path.join(dir, 'uploads-r'),
      draftsDir: path.join(dir, 'drafts-r'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      visionParser: {
        isConfigured: () => true,
        parseMenuImage: async () => ({
          week: baseWeek,
          modelUsed: 'deepseek-flash',
          retried: false,
          usedFallback: false,
        }),
      },
      homeAdviceGenerator: {
        isConfigured: () => true,
        populateWeekAdvice: async () => {
          throw new Error('Advice model timeout');
        },
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const cookie = await loginAsAdmin(appResilient.app);
      const form = new FormData();
      form.append(
        'file',
        new Blob([Buffer.from(FAKE_JPEG_BYTES)], { type: 'image/jpeg' }),
        'menu.jpg',
      );
      form.append('weekStart', '2026-12-14');

      const res = await appResilient.app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: form,
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        draft: { week: MenuWeek };
        adviceWarning?: string;
      };
      expect(body.draft.week.days[0]?.meals.lunch?.[0]?.name).toBe('菠萝咕咾肉');
      expect(body.draft.week.days[0]?.homeAdvice ?? null).toBeNull();
      expect(body.adviceWarning).toBeTruthy();
    } finally {
      appResilient.close();
    }
  });

  it('protects POST /api/admin/advice/generate with auth, CSRF, shortcut-token isolation, validation, and rate limit', async () => {
    const dir = makeTempDir();
    const baseWeek = makeWeekWithServedAndEmptyDays();
    const populateSpy = vi.fn(async ({ week }: { week: MenuWeek }) => ({
      week: {
        ...week,
        days: week.days.map((d) =>
          d.date === '2026-12-14'
            ? { ...d, homeAdvice: SAMPLE_ADVICE }
            : { ...d, homeAdvice: null },
        ),
      },
      modelUsed: 'deepseek-flash',
      retried: false,
      usedFallback: false,
    }));
    const fakeAdvice: HomeAdviceGeneratorPort = {
      isConfigured: () => true,
      populateWeekAdvice: populateSpy,
    };

    const { app, close } = createApp({
      dbPath: path.join(dir, 'endpoint.db'),
      uploadsDir: path.join(dir, 'uploads-e'),
      draftsDir: path.join(dir, 'drafts-e'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      homeAdviceGenerator: fakeAdvice,
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        SHORTCUT_DRAFT_TOKEN: 'shortcut-only-token-999',
      },
    });

    try {
      // 1. Unauthenticated -> 401
      const unauth = await app.request('/api/admin/advice/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ week: baseWeek }),
      });
      expect(unauth.status).toBe(401);

      // 2. Shortcut Bearer token -> 403 (strictly scoped to drafts)
      const shortcut = await app.request('/api/admin/advice/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer shortcut-only-token-999',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ week: baseWeek }),
      });
      expect(shortcut.status).toBe(403);

      const cookie = await loginAsAdmin(app);

      // 3. Missing X-Admin-Request CSRF header -> 403
      const noCsrf = await app.request('/api/admin/advice/generate', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ week: baseWeek }),
      });
      expect(noCsrf.status).toBe(403);

      // 4. Invalid payload -> 400
      const invalidBody = await app.request('/api/admin/advice/generate', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'X-Admin-Request': '1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ week: { bad: true } }),
      });
      expect(invalidBody.status).toBe(400);
      expect(populateSpy).not.toHaveBeenCalled();

      // 5. Valid cookie + CSRF + MenuWeek -> 200 with enriched week
      const valid = await app.request('/api/admin/advice/generate', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'X-Admin-Request': '1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ week: baseWeek }),
      });
      expect(valid.status).toBe(200);
      const data = (await valid.json()) as {
        week: MenuWeek;
        modelUsed: string;
      };
      const parsedWeek = MenuWeekSchema.parse(data.week);
      expect(parsedWeek.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);
      expect(data.modelUsed).toBe('deepseek-flash');
      expect(populateSpy).toHaveBeenCalledTimes(1);

      // 6. Quota rate limit -> 429 after 20 calls within 15-minute window
      for (let i = 1; i < 20; i += 1) {
        const res = await app.request('/api/admin/advice/generate', {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'X-Admin-Request': '1',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ week: baseWeek }),
        });
        expect(res.status).toBe(200);
      }

      const rateLimited = await app.request('/api/admin/advice/generate', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'X-Admin-Request': '1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ week: baseWeek }),
      });
      expect(rateLimited.status).toBe(429);
      expect(rateLimited.headers.get('Retry-After')).toBeTruthy();
      expect(populateSpy).toHaveBeenCalledTimes(20);
    } finally {
      close();
    }
  });
});
