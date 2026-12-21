import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MenuWeekSchema,
  buildDietaryProfileKey,
  dayHasServedDishes,
  type HomeAdvice,
  type MenuWeek,
} from '@kabu-menu/shared';
import {
  OpenAICompatibleHomeAdviceGenerator,
  createDefaultAdviceTextGenerator,
  createHomeAdviceGeneratorFromEnv,
  type AdviceCompletionRequest,
  type AdviceSdkGenerateFn,
  type HomeAdviceGeneratorPort,
} from '../src/ai/home-advice-generator.js';
import { resolveVisionParserConfig } from '../src/ai/vision-parser.js';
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
      dishAlerts: {},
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
        dishAlerts: {},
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

  it('stamps sparse dishAlerts + profileHash on served dishes and injects likedKeywords into HomeAdviceGenerator', async () => {
    const week = makeWeekWithServedAndEmptyDays();
    week.days[0]!.meals.breakfast = [
      { name: '清水鹌鹑蛋', allergyAlt: null, note: null, truncated: false },
      { name: '番茄煎荷包蛋', allergyAlt: null, note: null, truncated: false },
    ];

    const calls: AdviceCompletionRequest[] = [];
    const gen = vi.fn(async (req: AdviceCompletionRequest) => {
      calls.push(req);
      return JSON.stringify({
        days: {
          '2026-12-14': SAMPLE_ADVICE,
        },
        dishAlerts: {
          '2026-12-14:breakfast:0': {
            dislikeHits: ['清水蛋'],
          },
          '2026-12-14:breakfast:1': {
            likedHits: ['煎鸡蛋'],
          },
        },
      });
    });

    const generator = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'primaryAdvice',
          apiKey: 'sk-primary',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
        },
        fallback: null,
      },
      gen,
    );

    const profile = {
      allergyKeywords: ['芒果'],
      dislikeKeywords: ['清水蛋'],
      likedKeywords: ['煎鸡蛋'],
    };
    const result = await generator.populateWeekAdvice({
      week,
      ...profile,
    });

    const expectedHash = buildDietaryProfileKey(profile);
    expect(calls[0]?.userPrompt).toContain('煎鸡蛋');
    expect(calls[0]?.userPrompt).toContain('[2026-12-14:breakfast:0] 清水鹌鹑蛋');
    expect(result.week.days[0]?.meals.breakfast?.[0]?.dietaryFlags).toEqual({
      likedHits: [],
      dislikeHits: ['清水蛋'],
      allergyHits: [],
      altLikedHits: [],
      altDislikeHits: [],
      altAllergyHits: [],
      profileHash: expectedHash,
    });
    expect(result.week.days[0]?.meals.breakfast?.[1]?.dietaryFlags).toEqual({
      likedHits: ['煎鸡蛋'],
      dislikeHits: [],
      allergyHits: [],
      altLikedHits: [],
      altDislikeHits: [],
      altAllergyHits: [],
      profileHash: expectedHash,
    });
    // Unlisted served dish still receives empty flags stamped with profileHash
    expect(result.week.days[0]?.meals.morning_snack?.[0]?.dietaryFlags).toEqual({
      likedHits: [],
      dislikeHits: [],
      allergyHits: [],
      altLikedHits: [],
      altDislikeHits: [],
      altAllergyHits: [],
      profileHash: expectedHash,
    });
  });

  it('auto-syncs active/future weeks and active drafts on PUT /api/admin/settings dietary change, skips old weeks, skips non-dietary updates, and degrades gracefully on AI error', async () => {
    const dir = makeTempDir();
    const nowMs = Date.parse('2026-12-16T10:00:00+08:00');
    const syncedWeeks: string[] = [];
    let shouldFailAi = false;

    const populateSpy = vi.fn(
      async ({
        week,
        allergyKeywords,
        dislikeKeywords,
        likedKeywords,
      }: {
        week: MenuWeek;
        allergyKeywords?: readonly string[];
        dislikeKeywords: readonly string[];
        likedKeywords?: readonly string[];
      }) => {
        if (shouldFailAi) {
          throw new Error('Upstream AI timeout');
        }
        syncedWeeks.push(week.weekStart);
        const profileHash = buildDietaryProfileKey({
          allergyKeywords,
          dislikeKeywords,
          likedKeywords,
        });
        return {
          week: {
            ...week,
            days: week.days.map((d) => ({
              ...d,
              homeAdvice: SAMPLE_ADVICE,
              meals: {
                ...d.meals,
                breakfast:
                  d.meals.breakfast?.map((item) => ({
                    ...item,
                    dietaryFlags: {
                      likedHits: likedKeywords?.length ? [likedKeywords[0]!] : [],
                      dislikeHits: [],
                      allergyHits: [],
                      altLikedHits: [],
                      altDislikeHits: [],
                      altAllergyHits: [],
                      profileHash,
                    },
                  })) ?? null,
              },
            })),
          },
          modelUsed: 'deepseek-flash',
          retried: false,
          usedFallback: false,
        };
      },
    );

    const { app, db, close } = createApp({
      dbPath: path.join(dir, 'settings-sync.db'),
      uploadsDir: path.join(dir, 'uploads-s'),
      draftsDir: path.join(dir, 'drafts-s'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      visionParser: {
        isConfigured: () => true,
        parseMenuImage: async () => ({
          week: {
            ...makeWeekWithServedAndEmptyDays(),
            weekStart: '2026-12-21',
            weekEnd: '2026-12-21',
            days: [
              {
                ...makeWeekWithServedAndEmptyDays().days[0]!,
                date: '2026-12-21',
                weekday: 1,
              },
            ],
          },
          modelUsed: 'deepseek-flash',
          retried: false,
          usedFallback: false,
        }),
      },
      homeAdviceGenerator: {
        isConfigured: () => true,
        populateWeekAdvice: populateSpy,
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      // Seed an old historical week (weekEnd 2026-12-08 < today 2026-12-16) and current week (weekEnd 2026-12-18 >= today)
      const oldWeek: MenuWeek = {
        schemaVersion: 1,
        weekStart: '2026-12-07',
        weekEnd: '2026-12-08',
        headerDateText: null,
        schoolName: null,
        days: [
          {
            ...makeWeekWithServedAndEmptyDays().days[0]!,
            date: '2026-12-07',
            weekday: 1,
          },
          {
            ...makeWeekWithServedAndEmptyDays().days[0]!,
            date: '2026-12-08',
            weekday: 2,
          },
        ],
      };
      const activeWeek: MenuWeek = {
        schemaVersion: 1,
        weekStart: '2026-12-14',
        weekEnd: '2026-12-18',
        headerDateText: null,
        schoolName: null,
        days: [
          {
            ...makeWeekWithServedAndEmptyDays().days[0]!,
            date: '2026-12-14',
            weekday: 1,
          },
          {
            ...makeWeekWithServedAndEmptyDays().days[0]!,
            date: '2026-12-18',
            weekday: 5,
          },
        ],
      };
      db.upsertWeek(oldWeek, null, new Date(nowMs).toISOString());
      db.upsertWeek(activeWeek, null, new Date(nowMs).toISOString());

      const cookie = await loginAsAdmin(app);
      const writeHeaders = {
        Cookie: cookie,
        'X-Admin-Request': '1',
        'Content-Type': 'application/json',
      };

      // Create an active draft (2026-12-21) via parse endpoint
      const form = new FormData();
      form.append(
        'file',
        new Blob([Buffer.from(FAKE_JPEG_BYTES)], { type: 'image/jpeg' }),
        'next-week.jpg',
      );
      form.append('weekStart', '2026-12-21');
      const parseRes = await app.request('/api/admin/drafts/parse', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: form,
      });
      expect(parseRes.status).toBe(201);
      populateSpy.mockClear();
      syncedWeeks.length = 0;

      // 1. Updating only siteTitle / cutoffHour must NOT trigger AI sync
      const currentSettings = db.getPublicSettings();
      const nonDietaryRes = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify({
          ...currentSettings,
          siteTitle: '宝宝每日食谱 · 新标题',
          cutoffHour: 17,
        }),
      });
      expect(nonDietaryRes.status).toBe(200);
      const nonDietaryBody = (await nonDietaryRes.json()) as {
        dietarySync: { triggered: boolean; updatedWeeks: number; updatedDrafts: number };
      };
      expect(nonDietaryBody.dietarySync).toEqual({
        triggered: false,
        updatedWeeks: 0,
        updatedDrafts: 0,
      });
      expect(populateSpy).not.toHaveBeenCalled();

      // 1b. Updating childNickname DOES trigger AI sync while keeping buildDietaryProfileKey unchanged
      const nicknameRes = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify({
          ...currentSettings,
          siteTitle: '宝宝每日食谱 · 新标题',
          childNickname: '豆豆',
          cutoffHour: 17,
        }),
      });
      expect(nicknameRes.status).toBe(200);
      const nicknameBody = (await nicknameRes.json()) as {
        settings: { childNickname: string };
        dietarySync: {
          triggered: boolean;
          updatedWeeks: number;
          updatedDrafts: number;
        };
      };
      expect(nicknameBody.settings.childNickname).toBe('豆豆');
      expect(nicknameBody.dietarySync).toEqual({
        triggered: true,
        updatedWeeks: 1,
        updatedDrafts: 1,
      });
      populateSpy.mockClear();
      syncedWeeks.length = 0;

      // 2. Updating dietary keywords syncs current week + active draft, skips old historical week, preserves revision=1
      const dietaryRes = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify({
          ...currentSettings,
          siteTitle: '宝宝每日食谱 · 新标题',
          cutoffHour: 17,
          likedKeywords: ['煎鸡蛋'],
          dislikeKeywords: ['清水蛋'],
          allergyKeywords: ['芒果'],
        }),
      });
      expect(dietaryRes.status).toBe(200);
      const dietaryBody = (await dietaryRes.json()) as {
        settings: { likedKeywords: string[] };
        dietarySync: {
          triggered: boolean;
          updatedWeeks: number;
          updatedDrafts: number;
          warning?: string;
        };
      };
      expect(dietaryBody.settings.likedKeywords).toEqual(['煎鸡蛋']);
      expect(dietaryBody.dietarySync).toEqual({
        triggered: true,
        updatedWeeks: 1,
        updatedDrafts: 1,
      });
      expect(syncedWeeks).toEqual(['2026-12-14', '2026-12-21']);
      expect(syncedWeeks).not.toContain('2026-12-07');

      const refreshedActive = db.getAdminWeek('2026-12-14');
      expect(refreshedActive?.revision).toBe(1);
      expect(
        refreshedActive?.payload.days[0]?.meals.breakfast?.[0]?.dietaryFlags
          ?.likedHits,
      ).toEqual(['煎鸡蛋']);

      // 3. AI failure during settings save still returns HTTP 200 with saved settings + warning
      shouldFailAi = true;
      const failRes = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify({
          ...currentSettings,
          likedKeywords: ['清蒸虾'],
          dislikeKeywords: ['清水蛋'],
          allergyKeywords: ['芒果'],
        }),
      });
      expect(failRes.status).toBe(200);
      const failBody = (await failRes.json()) as {
        settings: { likedKeywords: string[] };
        dietarySync: {
          triggered: boolean;
          updatedWeeks: number;
          updatedDrafts: number;
          warning?: string;
        };
      };
      expect(failBody.settings.likedKeywords).toEqual(['清蒸虾']);
      expect(failBody.dietarySync.triggered).toBe(true);
      expect(failBody.dietarySync.warning).toContain('Upstream AI timeout');
    } finally {
      close();
    }
  });

  it('guards against lost updates when a week is edited mid-sync and switches cleanly to background mode when inline budget is exceeded', async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse('2026-12-16T10:00:00+08:00');
    let releaseAi!: () => void;
    const aiStarted = new Promise<void>((resolve) => {
      let notify = resolve;
      releaseAi = () => {
        notify();
      };
    });

    let gateResolve!: () => void;
    const aiGate = new Promise<void>((resolve) => {
      gateResolve = resolve;
    });

    const { app, db, close } = createApp({
      dbPath: path.join(dir, 'race-sync.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      inlineSyncBudgetMs: 15,
      clock: () => {
        nowMs += 1000;
        return nowMs;
      },
      homeAdviceGenerator: {
        isConfigured: () => true,
        populateWeekAdvice: async ({ week, likedKeywords }) => {
          releaseAi();
          await aiGate;
          return {
            week: {
              ...week,
              days: week.days.map((day) => ({
                ...day,
                homeAdvice: dayHasServedDishes(day) ? SAMPLE_ADVICE : null,
              })),
            },
            modelUsed: `mock-${(likedKeywords ?? []).join(',')}`,
            retried: false,
            usedFallback: false,
          };
        },
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const baseWeek: MenuWeek = {
        schemaVersion: 1,
        weekStart: '2026-12-14',
        weekEnd: '2026-12-18',
        headerDateText: null,
        schoolName: null,
        days: [
          {
            ...makeWeekWithServedAndEmptyDays().days[0]!,
            date: '2026-12-14',
            weekday: 1,
          },
          {
            ...makeWeekWithServedAndEmptyDays().days[0]!,
            date: '2026-12-18',
            weekday: 5,
          },
        ],
      };
      db.upsertWeek(baseWeek, null, new Date(nowMs).toISOString());

      const cookie = await loginAsAdmin(app);
      const writeHeaders = {
        Cookie: cookie,
        'X-Admin-Request': '1',
        'Content-Type': 'application/json',
      };

      // Trigger settings save: exceeds 15ms inlineSyncBudgetMs, so returns 200 immediately with background: true
      const settingsPromise = app.request('/api/admin/settings', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify({
          siteTitle: '宝宝每日食谱',
          hideSchoolName: true,
          cutoffHour: 16,
          likedKeywords: ['煎鸡蛋'],
          dislikeKeywords: [],
          allergyKeywords: [],
        }),
      });

      await aiStarted;
      const settingsRes = await settingsPromise;
      expect(settingsRes.status).toBe(200);
      const settingsBody = (await settingsRes.json()) as {
        dietarySync: { triggered: boolean; background?: boolean };
      };
      expect(settingsBody.dietarySync.triggered).toBe(true);
      expect(settingsBody.dietarySync.background).toBe(true);

      // While AI is still running in background, admin edits a dish via PUT /api/admin/weeks/2026-12-14
      const editedWeek: MenuWeek = {
        ...baseWeek,
        days: baseWeek.days.map((d, idx) =>
          idx === 0
            ? {
                ...d,
                meals: {
                  ...d.meals,
                  breakfast: [
                    {
                      name: '管理员并发手改新菜名',
                      allergyAlt: null,
                      note: null,
                      truncated: false,
                    },
                  ],
                },
              }
            : d,
        ),
      };
      const concurrentEditRes = await app.request('/api/admin/weeks/2026-12-14', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify(editedWeek),
      });
      expect(concurrentEditRes.status).toBe(200);

      // Now release background AI completion -> optimistic guard must NOT overwrite the concurrent edit!
      gateResolve();
      await new Promise((r) => setTimeout(r, 30));

      const afterWeek = db.getAdminWeek('2026-12-14');
      expect(afterWeek?.revision).toBe(2);
      expect(afterWeek?.payload.days[0]?.meals.breakfast?.[0]?.name).toBe(
        '管理员并发手改新菜名',
      );

      const bootRes = await app.request('/api/admin/bootstrap', {
        headers: { Cookie: cookie },
      });
      const bootBody = (await bootRes.json()) as {
        dietarySyncStatus?: { running: boolean; warning: string | null };
      };
      expect(bootBody.dietarySyncStatus?.running).toBe(false);
      expect(bootBody.dietarySyncStatus?.warning).toContain('已被修改');
    } finally {
      close();
    }
  });

  it('stamps conflictResolution on liked+dislike conflicts while preserving allergy red-line veto', async () => {
    const week = makeWeekWithServedAndEmptyDays();
    week.days[0]!.meals.lunch = [
      { name: '鹌鹑蛋红烧肉', allergyAlt: null, note: null, truncated: false },
      { name: '香菜碎拌牛肉', allergyAlt: null, note: null, truncated: false },
      { name: '牛奶炖牛肉', allergyAlt: null, note: null, truncated: false },
    ];

    const dairyFreeAdvice: HomeAdvice = {
      headline: '宜补清蒸鲈鱼与绿叶菜 · 晚餐清淡搭配',
      summary: '今日在园主菜蛋白质较丰富，晚餐可补深色绿叶菜与清淡鱼虾。',
      shouldEat: ['清蒸鲈鱼补优质蛋白', '蒜蓉西兰花补维 C'],
      avoidOrLess: ['今晚尽量少吃重油红肉'],
    };

    const gen = vi.fn(async () =>
      JSON.stringify({
        days: {
          '2026-12-14': dairyFreeAdvice,
        },
        dishAlerts: {
          '2026-12-14:lunch:0': {
            likedHits: ['红烧肉'],
            dislikeHits: ['鹌鹑蛋'],
            conflictResolution: 'maybe_liked',
          },
          '2026-12-14:lunch:1': {
            likedHits: ['牛肉'],
            dislikeHits: ['香菜'],
            conflictResolution: 'maybe_disliked',
          },
          '2026-12-14:lunch:2': {
            likedHits: ['牛肉'],
            allergyHits: ['牛奶'],
          },
        },
      }),
    );

    const generator = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'primaryAdvice',
          apiKey: 'sk-primary',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
        },
        fallback: null,
      },
      gen,
    );

    const result = await generator.populateWeekAdvice({
      week,
      allergyKeywords: ['牛奶'],
      dislikeKeywords: ['鹌鹑蛋', '香菜'],
      likedKeywords: ['红烧肉', '牛肉'],
    });

    const lunch = result.week.days[0]!.meals.lunch!;
    expect(lunch[0]?.dietaryFlags?.likedHits).toEqual(['红烧肉']);
    expect(lunch[0]?.dietaryFlags?.dislikeHits).toEqual(['鹌鹑蛋']);
    expect(lunch[0]?.dietaryFlags?.conflictResolution).toBe('maybe_liked');

    expect(lunch[1]?.dietaryFlags?.likedHits).toEqual(['牛肉']);
    expect(lunch[1]?.dietaryFlags?.dislikeHits).toEqual(['香菜']);
    expect(lunch[1]?.dietaryFlags?.conflictResolution).toBe('maybe_disliked');

    // Allergy red-line still suppresses likedHits
    expect(lunch[2]?.dietaryFlags?.allergyHits).toEqual(['牛奶']);
    expect(lunch[2]?.dietaryFlags?.likedHits).toEqual([]);
    expect(lunch[2]?.dietaryFlags?.conflictResolution).toBeUndefined();
  });

  it('supports asyncAdvice=1 in POST /api/admin/drafts/parse and split upload->parse endpoints with background enrichment and publish auto-heal', async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse('2026-12-16T10:00:00+08:00');
    const baseWeek = makeWeekWithServedAndEmptyDays();

    let adviceRelease!: () => void;
    let adviceGate = new Promise<void>((resolve) => {
      adviceRelease = resolve;
    });
    const adviceCalls: string[] = [];

    const { app, db, close } = createApp({
      dbPath: path.join(dir, 'async-pipeline.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => {
        nowMs += 1000;
        return nowMs;
      },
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
        populateWeekAdvice: async ({
          week,
          allergyKeywords,
          dislikeKeywords,
          likedKeywords,
        }) => {
          adviceCalls.push(week.weekStart);
          await adviceGate;
          const profileHash = buildDietaryProfileKey({
            allergyKeywords,
            dislikeKeywords,
            likedKeywords,
          });
          return {
            week: {
              ...week,
              days: week.days.map((d) =>
                dayHasServedDishes(d)
                  ? {
                      ...d,
                      homeAdvice: SAMPLE_ADVICE,
                      meals: {
                        ...d.meals,
                        breakfast:
                          d.meals.breakfast?.map((item) => ({
                            ...item,
                            dietaryFlags: {
                              likedHits: [],
                              dislikeHits: [],
                              allergyHits: [],
                              altLikedHits: [],
                              altDislikeHits: [],
                              altAllergyHits: [],
                              profileHash,
                            },
                          })) ?? null,
                      },
                    }
                  : { ...d, homeAdvice: null },
              ),
            },
            modelUsed: 'deepseek-flash',
            retried: false,
            usedFallback: false,
          };
        },
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      const cookie = await loginAsAdmin(app);

      // 1. Two-step upload -> parse returns immediately with adviceStatus='running'
      const uploadForm = new FormData();
      uploadForm.append(
        'file',
        new Blob([Buffer.from(FAKE_JPEG_BYTES)], { type: 'image/jpeg' }),
        'menu.jpg',
      );
      uploadForm.append('weekStart', '2026-12-14');

      const uploadRes = await app.request('/api/admin/drafts/upload', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        body: uploadForm,
      });
      expect(uploadRes.status).toBe(201);
      const { uploadId } = (await uploadRes.json()) as { uploadId: string };
      expect(uploadId).toBeTruthy();

      const parseRes = await app.request(
        `/api/admin/drafts/uploads/${encodeURIComponent(uploadId)}/parse`,
        {
          method: 'POST',
          headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        },
      );
      expect(parseRes.status).toBe(201);
      const parseBody = (await parseRes.json()) as {
        draft: { id: string; adviceStatus?: string; week: MenuWeek };
      };
      expect(parseBody.draft.adviceStatus).toBe('running');
      expect(parseBody.draft.week.days[0]?.homeAdvice ?? null).toBeNull();

      // Release background Step-2 -> draft gets populated and adviceStatus becomes 'done'
      adviceRelease();
      await new Promise((r) => setTimeout(r, 30));

      const draftsRes = await app.request('/api/admin/drafts', {
        headers: { Cookie: cookie },
      });
      const draftsBody = (await draftsRes.json()) as {
        drafts: Array<{ id: string; adviceStatus?: string; week: MenuWeek }>;
      };
      const enrichedDraft = draftsBody.drafts.find(
        (d) => d.id === parseBody.draft.id,
      );
      expect(enrichedDraft?.adviceStatus).toBe('done');
      expect(enrichedDraft?.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);

      // 2. Admin edits a typo (clearing homeAdvice) and publishes -> server auto-heals missing homeAdvice in background!
      adviceGate = Promise.resolve();
      const editedBeforePublish: MenuWeek = {
        ...enrichedDraft!.week,
        days: enrichedDraft!.week.days.map((d, idx) =>
          idx === 0
            ? {
                ...d,
                homeAdvice: null,
                meals: {
                  ...d.meals,
                  breakfast: [
                    {
                      name: '小米南瓜甜粥',
                      allergyAlt: null,
                      note: null,
                      truncated: false,
                      dietaryFlags: null,
                    },
                  ],
                },
              }
            : d,
        ),
      };
      const publishRes = await app.request(
        `/api/admin/drafts/${encodeURIComponent(parseBody.draft.id)}/publish`,
        {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'X-Admin-Request': '1',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(editedBeforePublish),
        },
      );
      expect(publishRes.status).toBe(200);
      await new Promise((r) => setTimeout(r, 30));

      const healedWeek = db.getAdminWeek('2026-12-14');
      expect(healedWeek?.payload.days[0]?.meals.breakfast?.[0]?.name).toBe(
        '小米南瓜甜粥',
      );
      expect(healedWeek?.payload.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);

      // 3. Public bootstrap includes revision and updatedAt on availableWeeks
      const pubRes = await app.request('/api/public/bootstrap');
      expect(pubRes.status).toBe(200);
      const pubBody = (await pubRes.json()) as {
        availableWeeks: Array<{
          weekStart: string;
          revision?: number;
          updatedAt?: string;
        }>;
      };
      expect(pubBody.availableWeeks[0]?.weekStart).toBe('2026-12-14');
      expect(pubBody.availableWeeks[0]?.revision).toBe(healedWeek?.revision);
      expect(pubBody.availableWeeks[0]?.updatedAt).toBe(healedWeek?.updatedAt);
    } finally {
      close();
    }
  });

  it('uses 16384 default maxOutputTokens for HomeAdviceGenerator without inheriting vision 8192 cap, supports AI_MAX_OUTPUT_TOKENS override, and recovers from empty-string reasoning responses, prose-wrapped JSON, and max_tokens 400 errors', async () => {
    const week = makeWeekWithServedAndEmptyDays();
    const validResponseJson = JSON.stringify({
      days: { '2026-12-14': SAMPLE_ADVICE },
      dishAlerts: {},
    });

    // 1. resolveVisionParserConfig leaves maxOutputTokens undefined by default so HomeAdviceGenerator uses 16384
    const defaultCfg = resolveVisionParserConfig({
      NODE_ENV: 'test',
      AI_API_KEY: 'sk-primary',
    });
    expect(defaultCfg.maxOutputTokens).toBeUndefined();

    const envOverrideCfg = resolveVisionParserConfig({
      NODE_ENV: 'test',
      AI_API_KEY: 'sk-primary',
      AI_MAX_OUTPUT_TOKENS: '12000',
    });
    expect(envOverrideCfg.maxOutputTokens).toBe(12000);

    const observedTokens: number[] = [];
    const envGen = createHomeAdviceGeneratorFromEnv({
      NODE_ENV: 'test',
      AI_API_KEY: 'sk-primary',
    });
    expect(envGen.isConfigured?.()).toBe(true);

    const tokenProbeGenerator = new OpenAICompatibleHomeAdviceGenerator(
      defaultCfg,
      async (req) => {
        observedTokens.push(req.maxOutputTokens);
        return `好的，以下是本周回家营养搭配建议：\n${validResponseJson}\n希望宝宝吃得开心！`;
      },
    );
    const proseResult = await tokenProbeGenerator.populateWeekAdvice({
      week,
      dislikeKeywords: ['菠萝'],
    });
    expect(observedTokens).toEqual([16_384]);
    expect(proseResult.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);

    // 2. defaultAdviceTextGenerator retries without response_format when first call returns empty text
    const emptyThenProseCalls: Array<{
      maxOutputTokens?: number;
      hasResponseFormat: boolean;
    }> = [];
    const emptyThenProseSdk: AdviceSdkGenerateFn = async (params) => {
      emptyThenProseCalls.push({
        maxOutputTokens: params.maxOutputTokens,
        hasResponseFormat: Boolean(params.providerOptions),
      });
      if (emptyThenProseCalls.length === 1) {
        return { text: '', finishReason: 'length', reasoningText: 'thinking...' };
      }
      return {
        text: `结果如下：\n${validResponseJson}`,
        finishReason: 'stop',
      };
    };
    const emptyFallbackGen = new OpenAICompatibleHomeAdviceGenerator(
      defaultCfg,
      createDefaultAdviceTextGenerator(emptyThenProseSdk),
    );
    const recovered = await emptyFallbackGen.populateWeekAdvice({
      week,
      dislikeKeywords: ['菠萝'],
    });
    expect(emptyThenProseCalls).toEqual([
      { maxOutputTokens: 16_384, hasResponseFormat: true },
      { maxOutputTokens: 16_384, hasResponseFormat: false },
    ]);
    expect(recovered.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);

    // 3. defaultAdviceTextGenerator recovers valid JSON embedded in reasoningText without a second network call
    const reasoningRecoverySdk = vi.fn<AdviceSdkGenerateFn>(async () => ({
      text: '',
      finishReason: 'length',
      reasoningText: `先分析一下每日菜品。\n最终输出：${validResponseJson}`,
    }));
    const reasoningRecoveryGen = new OpenAICompatibleHomeAdviceGenerator(
      defaultCfg,
      createDefaultAdviceTextGenerator(reasoningRecoverySdk),
    );
    const reasoningRecovered = await reasoningRecoveryGen.populateWeekAdvice({
      week,
      dislikeKeywords: ['菠萝'],
    });
    expect(reasoningRecoverySdk).toHaveBeenCalledTimes(1);
    expect(reasoningRecovered.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);

    // 4. defaultAdviceTextGenerator retries with 8192 when provider rejects 16384 max_tokens with HTTP 400
    const maxTokensCalls: Array<number | undefined> = [];
    const maxTokens400Sdk: AdviceSdkGenerateFn = async (params) => {
      maxTokensCalls.push(params.maxOutputTokens);
      if (maxTokensCalls.length === 1) {
        const err = new Error('Invalid max_tokens value, the valid range is [1, 8192]');
        Object.assign(err, { statusCode: 400 });
        throw err;
      }
      return { text: validResponseJson, finishReason: 'stop' };
    };
    const compatGen = new OpenAICompatibleHomeAdviceGenerator(
      defaultCfg,
      createDefaultAdviceTextGenerator(maxTokens400Sdk),
    );
    const compatResult = await compatGen.populateWeekAdvice({
      week,
      dislikeKeywords: ['菠萝'],
    });
    expect(maxTokensCalls).toEqual([16_384, 8192]);
    expect(compatResult.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);

    // 5. Persistent empty text surfaces clear finishReason diagnostic without multiplying primary calls (at most 2 SDK calls, not 4)
    const alwaysEmptySdk = vi.fn<AdviceSdkGenerateFn>(async () => ({
      text: '   ',
      finishReason: 'length',
      reasoningText: 'still thinking without json...',
    }));
    const alwaysEmptyGen = new OpenAICompatibleHomeAdviceGenerator(
      { primary: defaultCfg.primary, fallback: null },
      createDefaultAdviceTextGenerator(alwaysEmptySdk),
    );
    await expect(
      alwaysEmptyGen.populateWeekAdvice({ week, dislikeKeywords: ['菠萝'] }),
    ).rejects.toThrow(/finishReason=length/);
    expect(alwaysEmptySdk).toHaveBeenCalledTimes(2);

    // 6. Dislike contrast mention in shouldEat does not wipe out the week, while positive swaps ("把苹果换成菠萝") are still caught
    const contrastGen = new OpenAICompatibleHomeAdviceGenerator(
      { primary: defaultCfg.primary, fallback: null },
      async () =>
        JSON.stringify({
          days: {
            '2026-12-14': {
              headline: '宜补虾仁蒸水蛋与绿叶菜 · 晚餐清淡',
              summary: SAMPLE_ADVICE.summary,
              shouldEat: [
                '既然在园不爱吃清水蛋，放学可做虾仁蒸水蛋补蛋白',
                '蒜蓉西兰花补深色绿叶菜维 C',
              ],
              avoidOrLess: SAMPLE_ADVICE.avoidOrLess,
            },
          },
          dishAlerts: {},
        }),
    );
    const contrastResult = await contrastGen.populateWeekAdvice({
      week,
      dislikeKeywords: ['清水蛋'],
    });
    expect(contrastResult.retried).toBe(false);
    expect(contrastResult.week.days[0]?.homeAdvice?.shouldEat[0]).toContain(
      '虾仁蒸水蛋',
    );

    const positiveSwapCalls = vi.fn(async () =>
      JSON.stringify({
        days: {
          '2026-12-14': {
            headline: '宜补清蒸鲈鱼与绿叶菜 · 晚餐清淡',
            summary: SAMPLE_ADVICE.summary,
            shouldEat: ['放学水果可以把苹果换成菠萝补维 C'],
            avoidOrLess: SAMPLE_ADVICE.avoidOrLess,
          },
        },
        dishAlerts: {},
      }),
    );
    const positiveSwapGen = new OpenAICompatibleHomeAdviceGenerator(
      { primary: defaultCfg.primary, fallback: null },
      positiveSwapCalls,
    );
    await expect(
      positiveSwapGen.populateWeekAdvice({
        week,
        dislikeKeywords: ['菠萝'],
      }),
    ).rejects.toThrow(/违反过敏\/忌口规避红线/);
    expect(positiveSwapCalls).toHaveBeenCalledTimes(2);
  });

  it('supports async POST /api/admin/weeks/:weekStart/advice/regenerate with auth/CSRF/shortcut-isolation, running->done DB update, and failed error surfacing', async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse('2026-12-16T10:00:00+08:00');
    const baseWeek = makeWeekWithServedAndEmptyDays();

    let gateResolve!: () => void;
    let gate = new Promise<void>((resolve) => {
      gateResolve = resolve;
    });
    let shouldFail = false;

    const { app, db, close } = createApp({
      dbPath: path.join(dir, 'regen-published.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => {
        nowMs += 1000;
        return nowMs;
      },
      homeAdviceGenerator: {
        isConfigured: () => true,
        populateWeekAdvice: async ({ week }) => {
          await gate;
          if (shouldFail) {
            throw new Error(
              '回家营养建议生成失败：模型返回了空正文（finishReason=length）',
            );
          }
          return {
            week: {
              ...week,
              days: week.days.map((d) =>
                dayHasServedDishes(d)
                  ? { ...d, homeAdvice: SAMPLE_ADVICE }
                  : { ...d, homeAdvice: null },
              ),
            },
            modelUsed: 'deepseek-flash',
            retried: false,
            usedFallback: false,
          };
        },
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        SHORTCUT_DRAFT_TOKEN: 'shortcut-token-0123456789abcdef',
      },
    });

    try {
      db.upsertWeek(baseWeek, null, new Date(nowMs).toISOString());

      // 1. Auth, CSRF & Shortcut isolation
      const unauth = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        { method: 'POST', headers: { 'X-Admin-Request': '1' } },
      );
      expect(unauth.status).toBe(401);

      const shortcutRes = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer shortcut-token-0123456789abcdef',
          },
        },
      );
      expect(shortcutRes.status).toBe(403);

      const cookie = await loginAsAdmin(app);
      const noCsrf = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        { method: 'POST', headers: { Cookie: cookie } },
      );
      expect(noCsrf.status).toBe(403);

      const badMonday = await app.request(
        '/api/admin/weeks/2026-12-15/advice/regenerate',
        {
          method: 'POST',
          headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        },
      );
      expect(badMonday.status).toBe(400);

      const notFound = await app.request(
        '/api/admin/weeks/2026-12-21/advice/regenerate',
        {
          method: 'POST',
          headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        },
      );
      expect(notFound.status).toBe(404);

      // 2. Immediate 202 with adviceStatus='running', then background completion updates DB & adviceStatus='done'
      const startRes = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        {
          method: 'POST',
          headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        },
      );
      expect(startRes.status).toBe(202);
      const startBody = (await startRes.json()) as {
        adviceStatus?: string;
        adviceError?: string | null;
      };
      expect(startBody.adviceStatus).toBe('running');
      expect(startBody.adviceError).toBeNull();

      gateResolve();
      await new Promise((r) => setTimeout(r, 30));

      const doneRes = await app.request('/api/admin/weeks/2026-12-14', {
        headers: { Cookie: cookie },
      });
      expect(doneRes.status).toBe(200);
      const doneBody = (await doneRes.json()) as {
        week: MenuWeek;
        adviceStatus?: string;
        adviceError?: string | null;
      };
      expect(doneBody.adviceStatus).toBe('done');
      expect(doneBody.adviceError).toBeNull();
      expect(doneBody.week.days[0]?.homeAdvice).toEqual(SAMPLE_ADVICE);

      // 3. Failure surfaces adviceStatus='failed' + adviceError on AdminWeekResponse & bootstrap
      shouldFail = true;
      gate = new Promise<void>((resolve) => {
        gateResolve = resolve;
      });
      const failStartRes = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        {
          method: 'POST',
          headers: { Cookie: cookie, 'X-Admin-Request': '1' },
        },
      );
      expect(failStartRes.status).toBe(202);
      gateResolve();
      await new Promise((r) => setTimeout(r, 30));

      const bootRes = await app.request('/api/admin/bootstrap', {
        headers: { Cookie: cookie },
      });
      expect(bootRes.status).toBe(200);
      const bootBody = (await bootRes.json()) as {
        weeks: Array<{
          week: MenuWeek;
          adviceStatus?: string;
          adviceError?: string | null;
        }>;
      };
      expect(bootBody.weeks[0]?.adviceStatus).toBe('failed');
      expect(bootBody.weeks[0]?.adviceError).toContain('finishReason=length');
    } finally {
      close();
    }
  });

  it('deduplicates rapid double regeneration requests in-flight and clears stale failed status after subsequent sync or save', async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse('2026-12-16T10:00:00+08:00');
    const baseWeek = makeWeekWithServedAndEmptyDays();

    let gateResolve!: () => void;
    let gate = new Promise<void>((resolve) => {
      gateResolve = resolve;
    });
    let shouldFail = false;

    const populateSpy = vi.fn(
      async ({
        week,
        allergyKeywords,
        dislikeKeywords,
        likedKeywords,
      }: {
        week: MenuWeek;
        allergyKeywords?: readonly string[];
        dislikeKeywords: readonly string[];
        likedKeywords?: readonly string[];
      }) => {
        await gate;
        if (shouldFail) {
          throw new Error('Upstream AI error');
        }
        const profileHash = buildDietaryProfileKey({
          allergyKeywords,
          dislikeKeywords,
          likedKeywords,
        });
        const stampDishes = (dishes: MenuWeek['days'][number]['meals']['breakfast']) =>
          dishes?.map((dish) => ({
            ...dish,
            dietaryFlags: {
              likedHits: [],
              dislikeHits: [],
              allergyHits: [],
              altLikedHits: [],
              altDislikeHits: [],
              altAllergyHits: [],
              profileHash,
            },
          })) ?? null;

        return {
          week: {
            ...week,
            days: week.days.map((d) =>
              dayHasServedDishes(d)
                ? {
                    ...d,
                    homeAdvice: SAMPLE_ADVICE,
                    meals: {
                      breakfast: stampDishes(d.meals.breakfast),
                      morning_snack: stampDishes(d.meals.morning_snack),
                      lunch: stampDishes(d.meals.lunch),
                      afternoon_snack: stampDishes(d.meals.afternoon_snack),
                      dinner: stampDishes(d.meals.dinner),
                    },
                  }
                : { ...d, homeAdvice: null },
            ),
          },
          modelUsed: 'deepseek-flash',
          retried: false,
          usedFallback: false,
        };
      },
    );

    const { app, db, close } = createApp({
      dbPath: path.join(dir, 'dedupe-and-clear.db'),
      uploadsDir: path.join(dir, 'uploads'),
      draftsDir: path.join(dir, 'drafts'),
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => {
        nowMs += 1000;
        return nowMs;
      },
      homeAdviceGenerator: {
        isConfigured: () => true,
        populateWeekAdvice: populateSpy,
      },
      env: {
        NODE_ENV: 'test',
        ADMIN_PASSWORD: 'super-secret-admin-pass',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      },
    });

    try {
      db.upsertWeek(baseWeek, null, new Date(nowMs).toISOString());
      const cookie = await loginAsAdmin(app);
      const writeHeaders = {
        Cookie: cookie,
        'X-Admin-Request': '1',
        'Content-Type': 'application/json',
      };

      // 1. Rapid double POST /advice/regenerate while running deduplicates in-flight
      const firstReq = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        { method: 'POST', headers: { Cookie: cookie, 'X-Admin-Request': '1' } },
      );
      const secondReq = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        { method: 'POST', headers: { Cookie: cookie, 'X-Admin-Request': '1' } },
      );
      expect(firstReq.status).toBe(202);
      expect(secondReq.status).toBe(202);
      expect(populateSpy).toHaveBeenCalledTimes(1);

      gateResolve();
      await new Promise((r) => setTimeout(r, 30));

      // 2. Trigger a failure so published week enters stale 'failed' state
      shouldFail = true;
      gate = Promise.resolve();
      const failReq = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        { method: 'POST', headers: { Cookie: cookie, 'X-Admin-Request': '1' } },
      );
      expect(failReq.status).toBe(202);
      await new Promise((r) => setTimeout(r, 30));

      const failedWeekRes = await app.request('/api/admin/weeks/2026-12-14', {
        headers: { Cookie: cookie },
      });
      const failedWeekBody = (await failedWeekRes.json()) as {
        week: MenuWeek;
        adviceStatus?: string;
        adviceError?: string | null;
      };
      expect(failedWeekBody.adviceStatus).toBe('failed');
      expect(failedWeekBody.adviceError).toContain('Upstream AI error');

      // 3. Saving a complete, fresh week via PUT /api/admin/weeks/:weekStart clears stale 'failed' status
      shouldFail = false;
      const saveRes = await app.request('/api/admin/weeks/2026-12-14', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify(failedWeekBody.week),
      });
      expect(saveRes.status).toBe(200);
      const saveBody = (await saveRes.json()) as {
        adviceStatus?: string;
        adviceError?: string | null;
      };
      expect(saveBody.adviceStatus).toBeUndefined();
      expect(saveBody.adviceError).toBeUndefined();

      // 4. Trigger failure again, then verify successful PUT /api/admin/settings dietary sync clears 'failed'
      shouldFail = true;
      const failReq2 = await app.request(
        '/api/admin/weeks/2026-12-14/advice/regenerate',
        { method: 'POST', headers: { Cookie: cookie, 'X-Admin-Request': '1' } },
      );
      expect(failReq2.status).toBe(202);
      await new Promise((r) => setTimeout(r, 30));

      const failedAgain = (await (
        await app.request('/api/admin/weeks/2026-12-14', {
          headers: { Cookie: cookie },
        })
      ).json()) as { adviceStatus?: string };
      expect(failedAgain.adviceStatus).toBe('failed');

      shouldFail = false;
      const currentSettings = db.getPublicSettings();
      const syncRes = await app.request('/api/admin/settings', {
        method: 'PUT',
        headers: writeHeaders,
        body: JSON.stringify({
          ...currentSettings,
          likedKeywords: ['清蒸鱼'],
        }),
      });
      expect(syncRes.status).toBe(200);

      const afterSyncBody = (await (
        await app.request('/api/admin/weeks/2026-12-14', {
          headers: { Cookie: cookie },
        })
      ).json()) as { adviceStatus?: string; adviceError?: string | null };
      expect(afterSyncBody.adviceStatus).toBeUndefined();
      expect(afterSyncBody.adviceError).toBeUndefined();
    } finally {
      close();
    }
  });

  it('passes childNickname into prompts, sanitizes stray emojis/slogans in tomorrowPreview, and triggers AI sync when childNickname changes', async () => {
    let capturedUserPrompt = '';
    const gen = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'test',
          apiKey: 'k',
          baseUrl: 'http://localhost',
          model: 'test-model',
        },
        fallback: null,
      },
      async (req) => {
        capturedUserPrompt = req.userPrompt;
        return JSON.stringify({
          days: {
            '2026-12-14': {
              headline: '🥗 宜补绿叶菜',
              summary: '😄 今日在园主食充足（干饭开心日）。',
              tomorrowPreview:
                '🌙 午餐有小满爱吃的清蒸鳕鱼（干饭开心日），全天碳水偏多，明晚少做主食',
              shouldEat: ['🥦 清炒油菜'],
              avoidOrLess: ['🚫 少吃油炸'],
            },
          },
          dishAlerts: {},
        });
      },
    );

    const week: MenuWeek = {
      schemaVersion: 1,
      weekStart: '2026-12-14',
      weekEnd: '2026-12-14',
      headerDateText: null,
      schoolName: null,
      days: [
        {
          date: '2026-12-14',
          weekday: 1,
          meals: {
            breakfast: [
              { name: '小米粥', allergyAlt: null, note: null, truncated: false },
            ],
            morning_snack: null,
            lunch: [
              { name: '清蒸鳕鱼', allergyAlt: null, note: null, truncated: false },
            ],
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
    };

    const result = await gen.populateWeekAdvice({
      week,
      allergyKeywords: [],
      dislikeKeywords: ['菠萝'],
      likedKeywords: ['清蒸鳕鱼'],
      childNickname: '小满',
    });

    expect(capturedUserPrompt).toContain('小朋友昵称：小满');
    const advice = result.week.days[0]?.homeAdvice;
    expect(advice?.headline).toBe('宜补绿叶菜');
    expect(advice?.summary).toBe('今日在园主食充足。');
    expect(advice?.tomorrowPreview).toBe(
      '午餐有小满爱吃的清蒸鳕鱼，全天碳水偏多，明晚少做主食',
    );
    expect(advice?.shouldEat).toEqual(['清炒油菜']);
    expect(advice?.avoidOrLess).toEqual(['少吃油炸']);

    // Rejects & retries if an AI field becomes empty after stripping emojis/slogans (never falls back to raw emoji/slogan string)
    let retryAttempt = 0;
    const retryOnEmojiOnly = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'test',
          apiKey: 'k',
          baseUrl: 'http://localhost',
          model: 'test-model',
        },
        fallback: null,
      },
      async () => {
        retryAttempt += 1;
        if (retryAttempt === 1) {
          return JSON.stringify({
            days: {
              '2026-12-14': {
                headline: '😄🌙（干饭开心日）',
                summary: '今日在园主食充足。',
                shouldEat: ['清炒油菜'],
                avoidOrLess: ['少吃油炸'],
              },
            },
            dishAlerts: {},
          });
        }
        return JSON.stringify({
          days: {
            '2026-12-14': {
              headline: '宜补清炒时蔬',
              summary: '今日在园主食充足。',
              shouldEat: ['清炒油菜'],
              avoidOrLess: ['少吃油炸'],
            },
          },
          dishAlerts: {},
        });
      },
    );
    const retriedRes = await retryOnEmojiOnly.populateWeekAdvice({
      week,
      dislikeKeywords: [],
    });
    expect(retriedRes.retried).toBe(true);
    expect(retriedRes.week.days[0]?.homeAdvice?.headline).toBe('宜补清炒时蔬');
  });

  it('rejects and retries when AI shifts tomorrowPreview to D+1 dishes or weekend prose', async () => {
    const multiDayWeek: MenuWeek = {
      schemaVersion: 1,
      weekStart: '2026-12-21',
      weekEnd: '2026-12-25',
      headerDateText: '2026. 12. 21-2026. 12. 25',
      schoolName: null,
      days: [
        {
          date: '2026-12-22',
          weekday: 2,
          meals: {
            breakfast: [
              { name: '酱肉粉丝咚咚包', allergyAlt: null, note: null, truncated: false },
              { name: '水煮鹌鹑蛋', allergyAlt: null, note: null, truncated: false },
            ],
            morning_snack: null,
            lunch: [
              { name: '鹌鹑蛋红烧肉', allergyAlt: null, note: null, truncated: false },
            ],
            afternoon_snack: null,
            dinner: [
              { name: '鲜肉水饺', allergyAlt: null, note: null, truncated: false },
            ],
          },
        },
        {
          date: '2026-12-23',
          weekday: 3,
          meals: {
            breakfast: [
              { name: '三鲜肉丝蝴蝶面', allergyAlt: null, note: null, truncated: false },
              { name: '清水鸡蛋', allergyAlt: null, note: null, truncated: false },
            ],
            morning_snack: null,
            lunch: [
              { name: '香酥鳕鱼排', allergyAlt: null, note: null, truncated: false },
            ],
            afternoon_snack: null,
            dinner: [
              { name: '黑椒牛柳螺旋面', allergyAlt: null, note: null, truncated: false },
              { name: '薯条', allergyAlt: null, note: null, truncated: false },
            ],
          },
        },
        {
          date: '2026-12-25',
          weekday: 5,
          meals: {
            breakfast: [
              { name: '嫩牛肉米粉', allergyAlt: null, note: null, truncated: false },
            ],
            morning_snack: null,
            lunch: [
              { name: '快乐火锅宴', allergyAlt: null, note: null, truncated: false },
            ],
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
    };

    const capturedPrompts: string[] = [];
    let attempt = 0;
    const gen = new OpenAICompatibleHomeAdviceGenerator(
      {
        primary: {
          providerName: 'test',
          apiKey: 'k',
          baseUrl: 'http://localhost',
          model: 'test-model',
        },
        fallback: null,
      },
      async (req) => {
        capturedPrompts.push(req.userPrompt);
        attempt += 1;
        if (attempt === 1) {
          // Simulates the real off-by-one bug: Tuesday describes Wednesday's dishes, Friday describes weekend
          return JSON.stringify({
            days: {
              '2026-12-22': {
                headline: '补水产与绿叶菜 · 晚餐减主食',
                summary: '今日在园以猪肉和面点为主。',
                tomorrowPreview:
                  '早餐有爱吃的蝴蝶面，晚餐牛肉螺旋面爱吃，全天面食薯条偏多，明晚减主食',
                shouldEat: ['清蒸鲈鱼', '蒜蓉西兰花'],
                avoidOrLess: ['晚餐少吃面食'],
              },
              '2026-12-23': {
                headline: '宜清淡绿叶菜 · 晚餐少面食',
                summary: '今日有鳕鱼排和牛柳螺旋面。',
                tomorrowPreview:
                  '早餐有爱吃的蝴蝶面，晚餐牛柳螺旋面和薯条偏多，明晚减主食',
                shouldEat: ['清炒油菜'],
                avoidOrLess: ['少吃油炸薯条'],
              },
              '2026-12-25': {
                headline: '补水产绿叶菜 · 晚餐少主食',
                summary: '今日有牛肉米粉与火锅。',
                tomorrowPreview: '周末在家清淡三餐，多补绿叶菜和水产，少主食',
                shouldEat: ['清蒸鱼'],
                avoidOrLess: ['晚餐少吃主食'],
              },
            },
            dishAlerts: {},
          });
        }

        // Second attempt fixes each day's tomorrowPreview to describe that day's own dishes
        return JSON.stringify({
          days: {
            '2026-12-22': {
              headline: '补水产与绿叶菜 · 晚餐减主食',
              summary: '今日在园以猪肉和面点为主。',
              tomorrowPreview:
                '早餐鹌鹑蛋可能挑食，午餐有爱吃的红烧肉，全天包子水饺偏多，明晚减主食',
              shouldEat: ['清蒸鲈鱼', '蒜蓉西兰花'],
              avoidOrLess: ['晚餐少吃面食'],
            },
            '2026-12-23': {
              headline: '宜清淡绿叶菜 · 晚餐少面食',
              summary: '今日有鳕鱼排和牛柳螺旋面。',
              tomorrowPreview:
                '早餐有爱吃的蝴蝶面，晚餐牛柳螺旋面和薯条偏多，明晚减主食',
              shouldEat: ['清炒油菜'],
              avoidOrLess: ['少吃油炸薯条'],
            },
            '2026-12-25': {
              headline: '补水产绿叶菜 · 晚餐少主食',
              summary: '今日有牛肉米粉与火锅。',
              tomorrowPreview:
                '早餐有爱吃的嫩牛肉米粉，午餐快乐火锅宴，明晚清淡少主食',
              shouldEat: ['清蒸鱼'],
              avoidOrLess: ['晚餐少吃主食'],
            },
          },
          dishAlerts: {},
        });
      },
    );

    const res = await gen.populateWeekAdvice({
      week: multiDayWeek,
      dislikeKeywords: ['鹌鹑蛋'],
      likedKeywords: ['红烧肉', '面条', '牛肉'],
    });

    expect(res.retried).toBe(true);
    expect(attempt).toBe(2);
    expect(capturedPrompts[1]).toContain('tomorrowPreview 出现跨天错位');
    expect(capturedPrompts[1]).toContain('2026-12-22');
    expect(capturedPrompts[1]).toContain('2026-12-25');
    expect(res.week.days[0]?.homeAdvice?.tomorrowPreview).toContain('红烧肉');
    expect(res.week.days[2]?.homeAdvice?.tomorrowPreview).toContain('嫩牛肉米粉');
  });
});
