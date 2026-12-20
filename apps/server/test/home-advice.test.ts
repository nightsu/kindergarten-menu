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
});
