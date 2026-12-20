import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AdminBootstrapResponseSchema,
  AdminWeekPublishResponseSchema,
  PushDispatchResponseSchema,
  buildDietaryProfileKey,
  type MenuWeek,
} from '@kabu-menu/shared';
import { createApp } from '../src/app.js';
import {
  createHttpPushSender,
  type BarkPushPayload,
  type FetchLike,
  type PushSenderPort,
} from '../src/push/adapters.js';

const STRONG_PASSWORD = 'super-strong-admin-pass-2026';
const STRONG_SECRET = '0123456789abcdef0123456789abcdef-extra-entropy';
const BARK_KEY_1 = 'barkSecretHusbandKey123456';
const BARK_KEY_2 = 'barkSecretWifeKey987654';
const BARK_ADMIN_KEY = 'barkSecretAdminOnlyKey5555';

const DECORATIVE_EMOJI_RE =
  /(?:🌙|🏠|🥗|🚫|📋|😄|🙂|😐|☹️|☹|📌|🚨|❤️|❤|😣|✨|📊)/u;

function extractCookiePair(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error('Expected Set-Cookie header');
  }
  const first = setCookieHeader.split(';')[0]?.trim();
  if (!first) {
    throw new Error(`Malformed Set-Cookie header: ${setCookieHeader}`);
  }
  return first;
}

class FakePushSender implements PushSenderPort {
  readonly barkCalls: BarkPushPayload[] = [];
  barkOk = true;

  async sendBark(payload: BarkPushPayload) {
    this.barkCalls.push(payload);
    return this.barkOk
      ? { ok: true, detail: `sent ${payload.deviceKeys.length} devices` }
      : { ok: false, detail: 'simulated bark failure' };
  }
}

function makeWeekWithPineappleOnTuesday(): MenuWeek {
  return {
    schemaVersion: 1,
    weekStart: '2026-12-14', // Monday
    weekEnd: '2026-12-17', // Thursday (Friday 2026-12-18 is an unpublished holiday!)
    headerDateText: '2026年12月14日-12月17日',
    schoolName: '向日葵示例幼儿园',
    days: [
      {
        date: '2026-12-14',
        weekday: 1,
        meals: {
          breakfast: [
            { name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: null,
          lunch: [
            { name: '番茄炒蛋', allergyAlt: null, note: null, truncated: false },
            { name: '红烧牛肉面', allergyAlt: null, note: null, truncated: false },
          ],
          afternoon_snack: null,
          dinner: [
            { name: '青菜肉丝粥', allergyAlt: null, note: null, truncated: false },
          ],
        },
      },
      {
        date: '2026-12-15',
        weekday: 2,
        meals: {
          breakfast: [
            { name: '奶香花卷', allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: [
            { name: '时令水果', allergyAlt: null, note: null, truncated: false },
          ],
          lunch: [
            {
              name: '菠萝咕咾肉',
              allergyAlt: '番茄炒肉丝',
              note: '营养均衡',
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
        date: '2026-12-17',
        weekday: 4,
        meals: {
          breakfast: [
            { name: '牛奶燕麦粥', allergyAlt: null, note: null, truncated: false },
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
}

describe('Seam 2: @kabu-menu/server Bark-only parent-perspective push engine', () => {
  let tempDir: string;
  let dbPath: string;
  let uploadsDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kabu-push-test-'));
    dbPath = path.join(tempDir, 'kabu.db');
    uploadsDir = path.join(tempDir, 'uploads');
    fs.mkdirSync(uploadsDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function loginAdmin(
    app: ReturnType<typeof createApp>['app'],
  ): Promise<string> {
    const res = await app.request('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: STRONG_PASSWORD }),
    });
    expect(res.status).toBe(200);
    return extractCookiePair(res.headers.get('set-cookie'));
  }

  it('masks push channel credentials in /api/admin/bootstrap and never leaks raw secrets', async () => {
    const sender = new FakePushSender();
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        PUBLIC_BASE_URL: 'https://kabu-menu.ethan-snacks.top/',
        BARK_SERVER_URL: 'https://api.day.app/',
        BARK_DEVICE_KEYS: `${BARK_KEY_1}, ${BARK_KEY_2}`,
        BARK_ADMIN_KEYS: BARK_ADMIN_KEY,
      },
    });

    try {
      const cookie = await loginAdmin(app);
      const res = await app.request('/api/admin/bootstrap', {
        headers: { Cookie: cookie },
      });
      expect(res.status).toBe(200);

      const rawText = await res.text();
      expect(rawText).not.toContain(BARK_KEY_1);
      expect(rawText).not.toContain(BARK_KEY_2);
      expect(rawText).not.toContain(BARK_ADMIN_KEY);

      const parsed = AdminBootstrapResponseSchema.parse(JSON.parse(rawText));
      expect(parsed.pushChannelStatus.publicBaseUrl).toBe(
        'https://kabu-menu.ethan-snacks.top',
      );
      expect(parsed.pushChannelStatus.bark).toEqual({
        configured: true,
        deviceCount: 2,
        maskedKeys: ['******', '******'],
        serverUrl: 'https://api.day.app',
        adminReminderReady: true,
        maskedAdminKeys: ['******'],
      });
      expect('wxpusher' in parsed.pushChannelStatus).toBe(false);
    } finally {
      close();
    }
  });

  it('sends 20:00 Asia/Shanghai tomorrow-only preview with parent subtitle, zero decorative emojis, no stale today recap, and deduplicates across restarts', async () => {
    // Monday 2026-12-14 20:00:00 Asia/Shanghai (while TZ=America/New_York!)
    let nowMs = Date.parse('2026-12-14T20:00:00+08:00');
    const sender1 = new FakePushSender();

    const env = {
      NODE_ENV: 'production',
      ADMIN_PASSWORD: STRONG_PASSWORD,
      SESSION_SECRET: STRONG_SECRET,
      FAMILY_PASSCODE: 'family2026',
      PUBLIC_BASE_URL: 'https://kabu-menu.ethan-snacks.top',
      BARK_SERVER_URL: 'https://api.day.app',
      BARK_DEVICE_KEYS: `${BARK_KEY_1},${BARK_KEY_2}`,
    };

    const instance1 = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      pushSender: sender1,
      env,
    });

    try {
      const week = makeWeekWithPineappleOnTuesday();
      week.days[0]!.homeAdvice = {
        headline: '今日过期晚餐建议不应出现在20点明日预告中',
        summary: '今日在园主食丰富。',
        shouldEat: ['清蒸鲈鱼'],
        avoidOrLess: ['少吃红烧牛肉'],
      };
      instance1.db.upsertWeek(week, null, new Date(nowMs).toISOString());

      const tick1 = await instance1.pushEngine.runScheduledTick(nowMs);
      expect(tick1.dailyPreview?.targetDate).toBe('2026-12-15');
      expect(sender1.barkCalls).toHaveLength(1);

      const bark = sender1.barkCalls[0]!;
      expect(bark.deviceKeys).toEqual([BARK_KEY_1, BARK_KEY_2]);
      expect(bark.group).toBe('kabu-menu');
      expect(bark.title).toBe('明日周二食谱预告 · 12/15');
      expect(bark.subtitle).toContain('菠萝咕咾肉可能不爱吃');
      expect(bark.body).toContain('菠萝咕咾肉（替：番茄炒肉丝）');
      // Strictly tomorrow-only at 20:00: no stale today recap or today HomeAdvice
      expect(bark.body).not.toContain('今日在园已吃');
      expect(bark.body).not.toContain('今晚回家饮食建议');
      expect(bark.body).not.toContain('今日过期晚餐建议');
      expect(bark.body).not.toContain('番茄炒蛋');
      expect(bark.body).not.toContain('青菜肉丝粥');
      // Zero decorative emojis and zero ⚠️ when no allergen matched
      expect(bark.title).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(bark.subtitle).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(bark.body).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(bark.title).not.toContain('⚠️');
      expect(bark.body).not.toContain('⚠️');
      expect(bark.url).toBe(
        'https://kabu-menu.ethan-snacks.top/?week=2026-12-14&day=2026-12-15&k=family2026',
      );
      expect(bark.url).not.toContain('advice=');

      // Re-running tick at 20:01 must NOT duplicate
      nowMs = Date.parse('2026-12-14T20:01:00+08:00');
      await instance1.pushEngine.runScheduledTick(nowMs);
      expect(sender1.barkCalls).toHaveLength(1);
    } finally {
      instance1.close();
    }

    // Restarting createApp on the same SQLite DB at 20:05 must STILL NOT duplicate
    const sender2 = new FakePushSender();
    nowMs = Date.parse('2026-12-14T20:05:00+08:00');
    const instance2 = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      pushSender: sender2,
      env,
    });

    try {
      await instance2.pushEngine.runScheduledTick(nowMs);
      expect(sender2.barkCalls).toHaveLength(0);
    } finally {
      instance2.close();
    }
  });

  it('silently skips daily push on Friday, Saturday, and holiday eves when tomorrow has no published MenuDay', async () => {
    const sender = new FakePushSender();
    const { db, pushEngine, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        BARK_DEVICE_KEYS: BARK_KEY_1,
      },
    });

    try {
      db.upsertWeek(
        makeWeekWithPineappleOnTuesday(),
        null,
        '2026-12-14T08:00:00.000Z',
      );

      // Thursday 20:00 -> Friday 2026-12-18 is unpublished holiday
      await pushEngine.runScheduledTick(
        Date.parse('2026-12-17T20:00:00+08:00'),
      );
      // Friday 20:00 -> Saturday 2026-12-19 is weekend
      await pushEngine.runScheduledTick(
        Date.parse('2026-12-18T20:00:00+08:00'),
      );
      // Saturday 20:00 -> Sunday 2026-12-20 is weekend
      await pushEngine.runScheduledTick(
        Date.parse('2026-12-19T20:00:00+08:00'),
      );

      expect(sender.barkCalls).toHaveLength(0);
    } finally {
      close();
    }
  });

  it('sends Sunday 19:00 Asia/Shanghai missing-menu reminder ONLY to Bark admin keys without emojis, deduplicated, and skips when next Monday is published', async () => {
    const sender = new FakePushSender();
    const { db, pushEngine, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        PUBLIC_BASE_URL: 'https://kabu-menu.ethan-snacks.top',
        BARK_DEVICE_KEYS: `${BARK_KEY_1},${BARK_KEY_2}`,
        BARK_ADMIN_KEYS: BARK_ADMIN_KEY,
      },
    });

    try {
      // Sunday 2026-12-20 19:00 Asia/Shanghai -> next Monday 2026-12-21 is missing
      const sunday19 = Date.parse('2026-12-20T19:00:00+08:00');
      const tick1 = await pushEngine.runScheduledTick(sunday19);
      expect(tick1.sundayReminder?.ok).toBe(true);
      expect(sender.barkCalls).toHaveLength(1);

      const reminder = sender.barkCalls[0]!;
      expect(reminder.deviceKeys).toEqual([BARK_ADMIN_KEY]);
      expect(reminder.title).toBe('下周幼儿园食谱尚未上传');
      expect(reminder.title).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(reminder.url).toBe('https://kabu-menu.ethan-snacks.top/admin');

      // Deduplicated at 19:05
      await pushEngine.runScheduledTick(
        Date.parse('2026-12-20T19:05:00+08:00'),
      );
      expect(sender.barkCalls).toHaveLength(1);

      // Next Sunday 2026-12-27 19:00 when 2026-12-28 IS published -> sends nothing
      const nextWeek: MenuWeek = {
        schemaVersion: 1,
        weekStart: '2026-12-28',
        weekEnd: '2026-12-28',
        headerDateText: null,
        schoolName: null,
        days: [
          {
            date: '2026-12-28',
            weekday: 1,
            meals: {
              breakfast: [
                { name: '紫薯粥', allergyAlt: null, note: null, truncated: false },
              ],
              morning_snack: null,
              lunch: null,
              afternoon_snack: null,
              dinner: null,
            },
          },
        ],
      };
      db.upsertWeek(nextWeek, null, '2026-12-27T10:00:00.000Z');
      await pushEngine.runScheduledTick(
        Date.parse('2026-12-27T19:00:00+08:00'),
      );
      expect(sender.barkCalls).toHaveLength(1);
    } finally {
      close();
    }
  });

  it('enforces auth & CSRF on push routes, supports PUT /api/admin/push-settings, POST /api/admin/push/test, and pushImmediately on publish', async () => {
    // Sunday 2026-12-13 21:00 Asia/Shanghai (late Sunday upload for Monday 2026-12-14!)
    const nowMs = Date.parse('2026-12-13T21:00:00+08:00');
    const sender = new FakePushSender();
    const { app, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        FAMILY_PASSCODE: 'family2026',
        BARK_DEVICE_KEYS: BARK_KEY_1,
      },
    });

    try {
      // Unauthenticated -> 401
      const unauthTest = await app.request('/api/admin/push/test', {
        method: 'POST',
        headers: { 'X-Admin-Request': '1' },
      });
      expect(unauthTest.status).toBe(401);

      const cookie = await loginAdmin(app);

      // Missing CSRF header -> 403
      const noCsrfTest = await app.request('/api/admin/push/test', {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(noCsrfTest.status).toBe(403);

      // Update push settings (disable FamilyPass in links)
      const saveSettingsRes = await app.request('/api/admin/push-settings', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
          'X-Admin-Request': '1',
        },
        body: JSON.stringify({
          dailyPushEnabled: true,
          dailyPushTime: '20:30',
          morningPushEnabled: true,
          morningPushTime: '09:00',
          barkEnabled: true,
          sundayReminderEnabled: false,
          sundayReminderTime: '19:30',
          includeFamilyPassInLinks: false,
        }),
      });
      expect(saveSettingsRes.status).toBe(200);

      // Publish week with pushImmediately: true -> sends Monday 2026-12-14 preview immediately
      const week = makeWeekWithPineappleOnTuesday();
      const publishRes = await app.request('/api/admin/weeks/2026-12-14', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
          'X-Admin-Request': '1',
        },
        body: JSON.stringify({
          ...week,
          pushImmediately: true,
        }),
      });
      expect(publishRes.status).toBe(200);
      const publishBody = AdminWeekPublishResponseSchema.parse(
        await publishRes.json(),
      );
      expect(publishBody.pushDispatch?.targetDate).toBe('2026-12-14');
      expect(sender.barkCalls).toHaveLength(1);
      // includeFamilyPassInLinks was false -> no &k= in URL
      expect(sender.barkCalls[0]?.url).not.toContain('k=family2026');
      expect(sender.barkCalls[0]?.url).toContain('week=2026-12-14&day=2026-12-14');

      // Manual test push -> clearly marked [测试推送]
      const testPushRes = await app.request('/api/admin/push/test', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'X-Admin-Request': '1',
        },
      });
      expect(testPushRes.status).toBe(200);
      const testBody = PushDispatchResponseSchema.parse(
        await testPushRes.json(),
      );
      expect(testBody.results).toHaveLength(1);
      expect(testBody.results.every((r) => r.ok && !r.skipped)).toBe(true);
      expect(sender.barkCalls[1]?.title).toContain('[测试推送]');
    } finally {
      close();
    }
  });

  it('HTTP Bark adapter sends title, subtitle, body, group, and url JSON payload via fetch', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >;
      requests.push({ url, body });

      return new Response(JSON.stringify({ code: 200, message: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const httpSender = createHttpPushSender(mockFetch, 5000);
    const barkRes = await httpSender.sendBark({
      serverUrl: 'https://api.day.app',
      deviceKeys: [BARK_KEY_1, BARK_KEY_2],
      title: '明日周二食谱预告 · 12/15',
      subtitle: '午餐有小满爱吃的板栗烧鸡块，全天碳水偏多，明晚少做主食',
      body: '早：小米南瓜粥\n午：板栗烧鸡块',
      group: 'kabu-menu',
      url: 'https://kabu-menu.ethan-snacks.top/?week=2026-12-14&day=2026-12-15',
    });
    expect(barkRes.ok).toBe(true);

    expect(requests).toHaveLength(2);
    expect(requests[0]?.url).toBe('https://api.day.app/push');
    expect(requests[0]?.body['device_key']).toBe(BARK_KEY_1);
    expect(requests[0]?.body['subtitle']).toBe(
      '午餐有小满爱吃的板栗烧鸡块，全天碳水偏多，明晚少做主食',
    );
    expect(requests[1]?.body['device_key']).toBe(BARK_KEY_2);
    expect(requests[1]?.body['subtitle']).toBe(
      '午餐有小满爱吃的板栗烧鸡块，全天碳水偏多，明晚少做主食',
    );

    // Partial Bark failure marks ok=false so failed devices are surfaced and eligible for retry
    let callIdx = 0;
    const partialFetch: FetchLike = async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Response(JSON.stringify({ code: 200 }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: 500, message: 'bad key' }), {
        status: 500,
      });
    };
    const partialSender = createHttpPushSender(partialFetch, 5000);
    const partialRes = await partialSender.sendBark({
      serverUrl: 'https://api.day.app',
      deviceKeys: [BARK_KEY_1, BARK_KEY_2],
      title: '部分失败测试',
      body: '正文',
      group: 'kabu-menu',
    });
    expect(partialRes.ok).toBe(false);
    expect(partialRes.detail).toContain('1/2');
  });

  it('omits relative URLs when PUBLIC_BASE_URL is unset, enforces exclusive BARK_ADMIN_KEYS, and serializes concurrent publish + tick', async () => {
    const sender = new FakePushSender();
    const { db, pushEngine, close } = createApp({
      dbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        BARK_SERVER_URL: 'https://user:secretpass@bark.internal.example',
        BARK_DEVICE_KEYS: BARK_KEY_1,
        // BARK_ADMIN_KEYS intentionally omitted!
      },
    });

    try {
      // Status masks userinfo in BARK_SERVER_URL and reports adminReminderReady: false without BARK_ADMIN_KEYS
      const status = pushEngine.getChannelStatus();
      expect(status.bark.serverUrl).toBe('https://bark.internal.example');
      expect(status.bark.adminReminderReady).toBe(false);

      // Sunday 19:00 without BARK_ADMIN_KEYS sends nothing to family BARK_DEVICE_KEYS
      await pushEngine.runScheduledTick(
        Date.parse('2026-12-20T19:00:00+08:00'),
      );
      expect(sender.barkCalls).toHaveLength(0);

      db.savePushSettings(
        {
          dailyPushEnabled: true,
          dailyPushTime: '23:45',
          morningPushEnabled: true,
          morningPushTime: '09:00',
          barkEnabled: true,
          sundayReminderEnabled: true,
          sundayReminderTime: '19:00',
          includeFamilyPassInLinks: true,
        },
        '2026-12-14T10:00:00.000Z',
      );

      db.upsertWeek(
        makeWeekWithPineappleOnTuesday(),
        null,
        '2026-12-14T10:00:00.000Z',
      );

      // Concurrent sendImmediateTomorrowPreview + runScheduledTick at 23:50 must serialize and send ONLY ONCE
      const tickMs = Date.parse('2026-12-14T23:50:00+08:00');
      await Promise.all([
        pushEngine.sendImmediateTomorrowPreview(undefined, tickMs),
        pushEngine.runScheduledTick(tickMs),
      ]);

      expect(sender.barkCalls).toHaveLength(1);
      // Without PUBLIC_BASE_URL or fallbackOrigin, url is undefined rather than broken relative "/?week=..."
      expect(sender.barkCalls[0]?.url).toBeUndefined();
    } finally {
      close();
    }
  });

  it('dispatches 15:00 default morning_today with single ⚠️ ONLY on allergy, clean HomeAdvice body, advice=1 deep link, dedup, toggle, and weekend skip', async () => {
    const sender = new FakePushSender();
    const afternoonMs = Date.parse('2026-12-15T15:00:00+08:00');
    const { db, pushEngine, close } = createApp({
      dbPath: path.join(path.dirname(dbPath), 'morning.db'),
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => afternoonMs,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        FAMILY_PASSCODE: 'family2026',
        PUBLIC_BASE_URL: 'https://kabu-menu.ethan-snacks.top',
        BARK_DEVICE_KEYS: BARK_KEY_1,
      },
    });

    try {
      expect(db.getSchemaVersion()).toBe(4);
      expect(db.getPushSettings().morningPushTime).toBe('15:00');
      db.savePublicSettings(
        {
          siteTitle: '宝宝每日食谱',
          childNickname: '小满',
          hideSchoolName: true,
          cutoffHour: 16,
          likedKeywords: ['红豆沙包'],
          allergyKeywords: ['菠萝'],
          dislikeKeywords: ['花卷'],
        },
        new Date(afternoonMs).toISOString(),
      );
      const week = makeWeekWithPineappleOnTuesday();
      db.upsertWeek(week, null, new Date(afternoonMs).toISOString());

      const tick1 = await pushEngine.runScheduledTick(afternoonMs);
      expect(tick1.morningToday?.targetDate).toBe('2026-12-15');
      expect(sender.barkCalls).toHaveLength(1);

      const bark = sender.barkCalls[0]!;
      expect(bark.title).toContain('⚠️ 过敏提醒：含菠萝');
      expect(bark.title).toContain('今日周二放学备餐');
      expect(bark.subtitle).toBeTruthy();
      expect(bark.body).toContain('过敏提醒：午餐「菠萝咕咾肉」（可换：番茄炒肉丝）');
      // Strictly a SINGLE ⚠️ across the entire notification (in title only)
      const totalWarnings =
        `${bark.title}\n${bark.subtitle ?? ''}\n${bark.body}`.match(/⚠️/g) ?? [];
      expect(totalWarnings).toHaveLength(1);
      expect(bark.body).toContain('在园情况：');
      expect(bark.body).toContain('建议补充：');
      expect(bark.body).toContain('晚餐避重：');
      expect(bark.body).toContain('今日在园');
      // Zero decorative emojis and zero slogans
      expect(bark.title).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(bark.subtitle).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(bark.body).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(bark.body).not.toContain('干饭开心日');
      expect(bark.url).toBe(
        'https://kabu-menu.ethan-snacks.top/?week=2026-12-14&day=2026-12-15&advice=1&k=family2026',
      );

      // Dedup at 15:05
      await pushEngine.runScheduledTick(Date.parse('2026-12-15T15:05:00+08:00'));
      expect(sender.barkCalls).toHaveLength(1);

      // Weekend 15:00 -> silent
      await pushEngine.runScheduledTick(Date.parse('2026-12-19T15:00:00+08:00'));
      expect(sender.barkCalls).toHaveLength(1);

      // Disabled morningPushEnabled on Thursday 15:00 -> silent
      db.savePushSettings(
        {
          dailyPushEnabled: true,
          dailyPushTime: '20:00',
          morningPushEnabled: false,
          morningPushTime: '15:00',
          barkEnabled: true,
          sundayReminderEnabled: true,
          sundayReminderTime: '19:00',
          includeFamilyPassInLinks: true,
        },
        new Date(afternoonMs).toISOString(),
      );
      const tickDisabled = await pushEngine.runScheduledTick(
        Date.parse('2026-12-17T15:00:00+08:00'),
      );
      expect(tickDisabled.morningToday).toBeNull();
      expect(sender.barkCalls).toHaveLength(1);
    } finally {
      close();
    }
  });

  it('sendTestPush selects today during daytime and nearest upcoming served day after cutoffHour (never jumping to week end)', async () => {
    const sender = new FakePushSender();
    const { db, pushEngine, close } = createApp({
      dbPath: path.join(path.dirname(dbPath), 'smart-test.db'),
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        BARK_DEVICE_KEYS: BARK_KEY_1,
      },
    });

    try {
      // Publish current week (Mon 12-14 .. Fri 12-18) AND next week (Mon 12-21 .. Fri 12-25)
      const week1: MenuWeek = {
        schemaVersion: 1,
        weekStart: '2026-12-14',
        weekEnd: '2026-12-18',
        headerDateText: null,
        schoolName: null,
        days: [
          {
            date: '2026-12-18',
            weekday: 5,
            meals: {
              breakfast: [{ name: '鲜蔬肉丝通心粉', allergyAlt: null, note: null, truncated: false }],
              morning_snack: null,
              lunch: null,
              afternoon_snack: null,
              dinner: null,
            },
          },
        ],
      };
      const week2: MenuWeek = {
        schemaVersion: 1,
        weekStart: '2026-12-21',
        weekEnd: '2026-12-25',
        headerDateText: null,
        schoolName: null,
        days: [
          {
            date: '2026-12-21',
            weekday: 1,
            meals: {
              breakfast: [{ name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false }],
              morning_snack: null,
              lunch: null,
              afternoon_snack: null,
              dinner: null,
            },
          },
          {
            date: '2026-12-25',
            weekday: 5,
            meals: {
              breakfast: [{ name: '牛奶燕麦粥', allergyAlt: null, note: null, truncated: false }],
              morning_snack: null,
              lunch: null,
              afternoon_snack: null,
              dinner: null,
            },
          },
        ],
      };
      db.upsertWeek(week1, null, '2026-12-14T08:00:00.000Z');
      db.upsertWeek(week2, null, '2026-12-18T02:00:00.000Z');

      // Friday 11:26 (< 16:00) -> selects today 2026-12-18 with same-day format + advice=1 deep link
      const daytimeRes = await pushEngine.sendTestPush(
        'https://kabu-menu.ethan-snacks.top',
        Date.parse('2026-12-18T11:26:00+08:00'),
      );
      expect(daytimeRes.targetDate).toBe('2026-12-18');
      expect(sender.barkCalls[0]!.title).toContain('[测试推送]');
      expect(sender.barkCalls[0]!.title).toContain('今日周五放学备餐');
      expect(sender.barkCalls[0]!.title).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(sender.barkCalls[0]!.url).toBe(
        'https://kabu-menu.ethan-snacks.top/?week=2026-12-14&day=2026-12-18&advice=1',
      );

      // Friday 18:30 (>= 16:00) -> selects nearest upcoming served day 2026-12-21 (NOT 2026-12-25!) without advice=1
      const eveningRes = await pushEngine.sendTestPush(
        'https://kabu-menu.ethan-snacks.top',
        Date.parse('2026-12-18T18:30:00+08:00'),
      );
      expect(eveningRes.targetDate).toBe('2026-12-21');
      expect(sender.barkCalls[1]!.title).toContain('[测试推送]');
      expect(sender.barkCalls[1]!.title).toContain('12/21');
      expect(sender.barkCalls[1]!.url).toBe(
        'https://kabu-menu.ethan-snacks.top/?week=2026-12-21&day=2026-12-21',
      );
    } finally {
      close();
    }
  });

  it('produces calm parent-perspective subtitle with childNickname, highlights liked/high-carb/picky dishes, and emits zero decorative emojis across all non-allergy verdicts', async () => {
    const sender = new FakePushSender();
    const nowMs = Date.parse('2026-12-14T20:00:00+08:00');
    const { db, pushEngine, close } = createApp({
      dbPath: path.join(path.dirname(dbPath), 'five-tier-push.db'),
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      clock: () => nowMs,
      pushSender: sender,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
        BARK_DEVICE_KEYS: BARK_KEY_1,
      },
    });

    try {
      const profile = {
        allergyKeywords: [] as string[],
        dislikeKeywords: ['鹌鹑蛋', '香菜'],
        likedKeywords: ['红烧肉', '牛肉'],
      };
      db.savePublicSettings(
        {
          siteTitle: '宝宝每日食谱',
          childNickname: '豆豆',
          hideSchoolName: true,
          cutoffHour: 16,
          ...profile,
        },
        new Date(nowMs).toISOString(),
      );

      const profileHash = buildDietaryProfileKey(profile);
      const week: MenuWeek = {
        schemaVersion: 1,
        weekStart: '2026-12-14',
        weekEnd: '2026-12-16',
        headerDateText: null,
        schoolName: null,
        days: [
          {
            date: '2026-12-15',
            weekday: 2,
            meals: {
              breakfast: [
                { name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false },
                { name: '奶香小馒头', allergyAlt: null, note: null, truncated: false },
              ],
              morning_snack: null,
              lunch: [
                {
                  name: '鹌鹑蛋红烧肉',
                  allergyAlt: null,
                  note: null,
                  truncated: false,
                  dietaryFlags: {
                    likedHits: ['红烧肉'],
                    dislikeHits: ['鹌鹑蛋'],
                    allergyHits: [],
                    altLikedHits: [],
                    altDislikeHits: [],
                    altAllergyHits: [],
                    conflictResolution: 'maybe_liked',
                    profileHash,
                  },
                },
                {
                  name: '清炖牛肉',
                  allergyAlt: null,
                  note: null,
                  truncated: false,
                },
                { name: '香米饭', allergyAlt: null, note: null, truncated: false },
              ],
              afternoon_snack: [
                { name: '桂花米糕', allergyAlt: null, note: null, truncated: false },
              ],
              dinner: null,
            },
          },
          {
            date: '2026-12-16',
            weekday: 3,
            meals: {
              breakfast: null,
              morning_snack: null,
              lunch: [
                {
                  name: '香菜碎拌牛肉',
                  allergyAlt: null,
                  note: null,
                  truncated: false,
                  dietaryFlags: {
                    likedHits: ['牛肉'],
                    dislikeHits: ['香菜'],
                    allergyHits: [],
                    altLikedHits: [],
                    altDislikeHits: [],
                    altAllergyHits: [],
                    conflictResolution: 'maybe_disliked',
                    profileHash,
                  },
                },
              ],
              afternoon_snack: null,
              dinner: null,
            },
          },
        ],
      };
      db.upsertWeek(week, null, new Date(nowMs).toISOString());

      // Tomorrow 12-15: liked meat dish + high-carb day + maybe_liked conflict
      await pushEngine.runScheduledTick(nowMs);
      expect(sender.barkCalls).toHaveLength(1);
      const day1 = sender.barkCalls[0]!;
      expect(day1.title).toBe('明日周二食谱预告 · 12/15');
      expect(day1.subtitle).toContain('午餐有豆豆爱吃的清炖牛肉');
      expect(day1.subtitle).toContain('碳水偏多');
      expect(day1.subtitle).not.toContain('可能不爱吃');
      expect(day1.body).toContain('鹌鹑蛋红烧肉');
      expect(day1.body).toContain('清炖牛肉');
      expect(day1.title).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(day1.subtitle).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(day1.body).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(day1.body).not.toContain('干饭开心日');

      // Tomorrow 12-16: maybe_disliked main dish -> warns in subtitle without emojis
      await pushEngine.runScheduledTick(Date.parse('2026-12-15T20:00:00+08:00'));
      expect(sender.barkCalls).toHaveLength(2);
      const day2 = sender.barkCalls[1]!;
      expect(day2.title).toBe('明日周三食谱预告 · 12/16');
      expect(day2.subtitle).toContain('午餐香菜碎拌牛肉可能不爱吃');
      expect(day2.title).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(day2.subtitle).not.toMatch(DECORATIVE_EMOJI_RE);
      expect(day2.body).not.toMatch(DECORATIVE_EMOJI_RE);
    } finally {
      close();
    }
  });

  it('handles legacy SQLite push_settings (wxpusherEnabled) and legacy push_logs (channel=wxpusher) gracefully', () => {
    const legacyDbPath = path.join(tempDir, 'legacy-wxpusher.db');
    const instance = createApp({
      dbPath: legacyDbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
      },
    });
    instance.close();

    // Inject legacy wxpusherEnabled JSON into app_settings and a wxpusher row into push_logs
    const rawDb = new DatabaseSync(legacyDbPath);
    rawDb
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES ('push_settings', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(
        JSON.stringify({
          dailyPushEnabled: true,
          dailyPushTime: '20:00',
          morningPushEnabled: true,
          morningPushTime: '15:00',
          barkEnabled: true,
          wxpusherEnabled: true,
          sundayReminderEnabled: true,
          sundayReminderTime: '19:00',
          includeFamilyPassInLinks: true,
        }),
        '2026-12-10T00:00:00.000Z',
      );
    rawDb
      .prepare(
        `INSERT INTO push_logs (target_date, channel, trigger_type, status, detail, sent_at)
         VALUES ('2026-12-14', 'wxpusher', 'daily_preview', 'sent', 'legacy wxpusher', '2026-12-13T12:00:00.000Z'),
                ('2026-12-14', 'bark', 'daily_preview', 'sent', 'bark ok', '2026-12-13T12:00:01.000Z')`,
      )
      .run();
    rawDb.close();

    const reopened = createApp({
      dbPath: legacyDbPath,
      uploadsDir,
      seedDemoIfEmpty: false,
      loginFailureDelayMs: 0,
      env: {
        NODE_ENV: 'production',
        ADMIN_PASSWORD: STRONG_PASSWORD,
        SESSION_SECRET: STRONG_SECRET,
      },
    });

    try {
      const settings = reopened.db.getPushSettings();
      expect(settings.barkEnabled).toBe(true);
      expect('wxpusherEnabled' in settings).toBe(false);

      const logs = reopened.db.listRecentPushLogs(10);
      expect(logs).toHaveLength(1);
      expect(logs[0]?.channel).toBe('bark');
      expect(logs[0]?.detail).toBe('bark ok');
    } finally {
      reopened.close();
    }
  });
});
