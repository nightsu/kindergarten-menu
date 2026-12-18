import {
  addDays,
  dayHasServedDishes,
  getShanghaiDateTime,
  type MenuDay,
  type MenuWeek,
  type PushChannel,
  type PushChannelDeliveryResult,
  type PushChannelStatus,
  type PushDispatchResponse,
  type PushTriggerType,
} from '@kabu-menu/shared';
import type { MenuDatabase } from '../db.js';
import { readTrimmedEnv, type ServerEnv } from '../middleware/security.js';
import { createHttpPushSender, type PushSenderPort } from './adapters.js';
import {
  buildAdminLink,
  buildMenuDeepLink,
  formatMissingUploadReminder,
  formatTodayMorningMessage,
  formatTomorrowMenuMessage,
  type FormattedPushMessage,
} from './formatter.js';

export interface PushEnvConfig {
  publicBaseUrl: string | null;
  barkServerUrl: string;
  barkDeviceKeys: string[];
  barkAdminKeys: string[];
  wxpusherAppToken: string | null;
  wxpusherTopicIds: number[];
}

const DEFAULT_BARK_SERVER_URL = 'https://api.day.app';
const SCHEDULE_WINDOW_MINUTES = 30;
const BARK_GROUP = 'kabu-menu';

export function maskSecret(secret: string): string {
  return secret.trim().length > 0 ? '******' : '';
}

function sanitizeDisplayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return rawUrl;
  }
}

function parseCommaList(raw: string | null): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(/[,，]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function parsePositiveIntList(raw: string | null): number[] {
  const result: number[] = [];
  const seen = new Set<number>();
  for (const part of parseCommaList(raw)) {
    if (!/^\d+$/.test(part)) {
      continue;
    }
    const n = Number(part);
    if (Number.isSafeInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      result.push(n);
    }
  }
  return result;
}

export function resolvePushEnvConfig(env: ServerEnv): PushEnvConfig {
  const rawBaseUrl = readTrimmedEnv(env, 'PUBLIC_BASE_URL');
  const publicBaseUrl = rawBaseUrl ? rawBaseUrl.replace(/\/+$/, '') : null;

  const rawBarkServer = readTrimmedEnv(env, 'BARK_SERVER_URL');
  const barkServerUrl = (rawBarkServer ?? DEFAULT_BARK_SERVER_URL).replace(
    /\/+$/,
    '',
  );

  const barkDeviceKeys = parseCommaList(readTrimmedEnv(env, 'BARK_DEVICE_KEYS'));
  const barkAdminKeys = parseCommaList(readTrimmedEnv(env, 'BARK_ADMIN_KEYS'));

  const wxpusherAppToken = readTrimmedEnv(env, 'WXPUSHER_APP_TOKEN');
  const wxpusherTopicIds = parsePositiveIntList(
    readTrimmedEnv(env, 'WXPUSHER_TOPIC_IDS'),
  );

  return {
    publicBaseUrl,
    barkServerUrl,
    barkDeviceKeys,
    barkAdminKeys,
    wxpusherAppToken,
    wxpusherTopicIds,
  };
}

function parseHhMmMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

function isWithinScheduleWindow(
  currentMinutes: number,
  targetMinutes: number,
): boolean {
  const endMinutes = Math.min(24 * 60 - 1, targetMinutes + SCHEDULE_WINDOW_MINUTES);
  return currentMinutes >= targetMinutes && currentMinutes <= endMinutes;
}

export interface PushEngineOptions {
  db: MenuDatabase;
  env: ServerEnv;
  familyPasscode: string | null;
  clock: () => number;
  sender?: PushSenderPort;
}

export interface ScheduledTickSummary {
  morningToday: PushDispatchResponse | null;
  dailyPreview: PushDispatchResponse | null;
  sundayReminder: PushChannelDeliveryResult | null;
}

export class PushEngine {
  private readonly db: MenuDatabase;
  private readonly config: PushEnvConfig;
  private readonly familyPasscode: string | null;
  private readonly clock: () => number;
  private readonly sender: PushSenderPort;
  private timer: ReturnType<typeof setInterval> | null = null;
  private dispatchQueue: Promise<unknown> = Promise.resolve();

  constructor(options: PushEngineOptions) {
    this.db = options.db;
    this.config = resolvePushEnvConfig(options.env);
    this.familyPasscode = options.familyPasscode;
    this.clock = options.clock;
    this.sender = options.sender ?? createHttpPushSender();
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.dispatchQueue.then(fn, fn);
    this.dispatchQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  getChannelStatus(): PushChannelStatus {
    return {
      bark: {
        configured: this.config.barkDeviceKeys.length > 0,
        deviceCount: this.config.barkDeviceKeys.length,
        maskedKeys: this.config.barkDeviceKeys.map(maskSecret),
        serverUrl: sanitizeDisplayUrl(this.config.barkServerUrl),
        adminReminderReady: this.config.barkAdminKeys.length > 0,
        maskedAdminKeys: this.config.barkAdminKeys.map(maskSecret),
      },
      wxpusher: {
        configured:
          this.config.wxpusherAppToken !== null &&
          this.config.wxpusherTopicIds.length > 0,
        maskedAppToken: this.config.wxpusherAppToken
          ? maskSecret(this.config.wxpusherAppToken)
          : null,
        topicIds: [...this.config.wxpusherTopicIds],
      },
      publicBaseUrl: this.config.publicBaseUrl,
    };
  }

  startScheduler(intervalMs = 60_000): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runScheduledTick().catch((err: unknown) => {
        console.error('[kabu-menu] push scheduler tick failed:', err);
      });
    }, intervalMs);
    this.timer.unref();
  }

  stopScheduler(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runScheduledTick(nowMs = this.clock()): Promise<ScheduledTickSummary> {
    return this.runSerialized(async () => {
      const shanghai = getShanghaiDateTime(nowMs);
      const currentMinutes = shanghai.hour * 60 + shanghai.minute;
      const pushSettings = this.db.getPushSettings();
      const tomorrowDate = addDays(shanghai.dateStr, 1);

      let morningToday: PushDispatchResponse | null = null;
      if (
        pushSettings.morningPushEnabled &&
        isWithinScheduleWindow(
          currentMinutes,
          parseHhMmMinutes(pushSettings.morningPushTime),
        )
      ) {
        morningToday = await this.dispatchMorningTodayIfNeeded(
          shanghai.dateStr,
          nowMs,
        );
      }

      let dailyPreview: PushDispatchResponse | null = null;
      if (
        pushSettings.dailyPushEnabled &&
        isWithinScheduleWindow(
          currentMinutes,
          parseHhMmMinutes(pushSettings.dailyPushTime),
        )
      ) {
        dailyPreview = await this.dispatchDailyPreviewIfNeeded(
          shanghai.dateStr,
          tomorrowDate,
          nowMs,
        );
      }

      let sundayReminder: PushChannelDeliveryResult | null = null;
      if (
        shanghai.weekday === 7 &&
        pushSettings.sundayReminderEnabled &&
        isWithinScheduleWindow(
          currentMinutes,
          parseHhMmMinutes(pushSettings.sundayReminderTime),
        )
      ) {
        sundayReminder = await this.dispatchSundayMissingReminderIfNeeded(
          tomorrowDate,
          nowMs,
        );
      }

      return { morningToday, dailyPreview, sundayReminder };
    });
  }

  async sendImmediateTomorrowPreview(
    fallbackOrigin?: string,
    nowMs = this.clock(),
  ): Promise<PushDispatchResponse> {
    return this.runSerialized(async () => {
      const shanghai = getShanghaiDateTime(nowMs);
      const tomorrowDate = addDays(shanghai.dateStr, 1);
      const found = this.findDayByDate(tomorrowDate);
      if (!found || !dayHasServedDishes(found.day)) {
        const missingDetail = `明日（${tomorrowDate}）暂无已发布食谱，未发送推送`;
        return {
          targetDate: tomorrowDate,
          results: [
            {
              channel: 'bark',
              ok: false,
              skipped: true,
              detail: missingDetail,
            },
            {
              channel: 'wxpusher',
              ok: false,
              skipped: true,
              detail: missingDetail,
            },
          ],
        };
      }

      const todayFound = this.findDayByDate(shanghai.dateStr);
      const results = await this.deliverTomorrowPreview({
        tomorrowDay: found.day,
        tomorrowWeek: found.week,
        todayDay: todayFound?.day ?? null,
        triggerType: 'publish_immediate',
        nowMs,
        fallbackOrigin,
        deduplicateScheduled: false,
      });

      // Also mark daily_preview as sent for channels that succeeded so scheduled tick won't re-send
      const sentAt = new Date(nowMs).toISOString();
      for (const r of results) {
        if (r.ok && !r.skipped) {
          this.db.recordPushDelivery({
            targetDate: found.day.date,
            channel: r.channel,
            triggerType: 'daily_preview',
            status: 'sent',
            detail: '发布时已立即推送',
            sentAt,
          });
        }
      }

      return {
        targetDate: found.day.date,
        results,
      };
    });
  }

  async sendTestPush(
    fallbackOrigin?: string,
    nowMs = this.clock(),
  ): Promise<PushDispatchResponse> {
    const shanghai = getShanghaiDateTime(nowMs);
    const tomorrowDate = addDays(shanghai.dateStr, 1);
    const publicSettings = this.db.getPublicSettings();
    const servedDays = this.listServedPublishedDays();

    if (servedDays.length === 0) {
      const sampleDay: MenuDay = {
        date: tomorrowDate,
        weekday: getShanghaiDateTime(nowMs + 24 * 60 * 60 * 1000).weekday,
        meals: {
          breakfast: [
            { name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: null,
          lunch: [
            {
              name: '清蒸鳕鱼',
              allergyAlt: '嫩滑蒸蛋',
              note: null,
              truncated: false,
            },
          ],
          afternoon_snack: null,
          dinner: null,
        },
      };
      const sampleWeek: MenuWeek = {
        schemaVersion: 1,
        weekStart: addDays(tomorrowDate, -(sampleDay.weekday - 1)),
        weekEnd: tomorrowDate,
        headerDateText: null,
        schoolName: null,
        days: [sampleDay],
      };

      const results = await this.deliverTomorrowPreview({
        tomorrowDay: sampleDay,
        tomorrowWeek: sampleWeek,
        todayDay: null,
        triggerType: 'manual_test',
        nowMs,
        fallbackOrigin,
        titlePrefix: '[测试推送]',
        deduplicateScheduled: false,
      });

      return { targetDate: tomorrowDate, results };
    }

    const todayEntry =
      servedDays.find((item) => item.day.date === shanghai.dateStr) ?? null;
    const tomorrowEntry =
      servedDays.find((item) => item.day.date === tomorrowDate) ?? null;
    const nearestUpcoming =
      servedDays.find((item) => item.day.date > shanghai.dateStr) ?? null;
    const mostRecentPast =
      [...servedDays]
        .reverse()
        .find((item) => item.day.date <= shanghai.dateStr) ?? null;

    if (shanghai.hour < publicSettings.cutoffHour) {
      // Daytime: prefer today's morning format, else nearest upcoming served day, else most recent past
      if (todayEntry) {
        const results = await this.deliverMorningToday({
          todayDay: todayEntry.day,
          todayWeek: todayEntry.week,
          triggerType: 'manual_test',
          nowMs,
          fallbackOrigin,
          titlePrefix: '[测试推送]',
          deduplicateScheduled: false,
        });
        return { targetDate: todayEntry.day.date, results };
      }

      const fallbackTarget = nearestUpcoming ?? mostRecentPast ?? servedDays[0]!;
      const fallbackContextLabel =
        fallbackTarget.day.date === tomorrowDate
          ? '明日'
          : fallbackTarget.day.date > shanghai.dateStr
            ? '下一开园日'
            : '近期';
      const results = await this.deliverTomorrowPreview({
        tomorrowDay: fallbackTarget.day,
        tomorrowWeek: fallbackTarget.week,
        todayDay: null,
        triggerType: 'manual_test',
        nowMs,
        fallbackOrigin,
        titlePrefix: '[测试推送]',
        dayContextLabel: fallbackContextLabel,
        deduplicateScheduled: false,
      });
      return { targetDate: fallbackTarget.day.date, results };
    }

    // At or after cutoffHour: prefer tomorrow, else nearest upcoming served day, else today, else most recent past
    const eveningTarget =
      tomorrowEntry ?? nearestUpcoming ?? todayEntry ?? mostRecentPast ?? servedDays[0]!;
    const eveningContextLabel =
      eveningTarget.day.date === tomorrowDate
        ? '明日'
        : eveningTarget.day.date === shanghai.dateStr
          ? '今日'
          : eveningTarget.day.date > shanghai.dateStr
            ? '下一开园日'
            : '近期';
    const results = await this.deliverTomorrowPreview({
      tomorrowDay: eveningTarget.day,
      tomorrowWeek: eveningTarget.week,
      todayDay:
        todayEntry && todayEntry.day.date !== eveningTarget.day.date
          ? todayEntry.day
          : null,
      triggerType: 'manual_test',
      nowMs,
      fallbackOrigin,
      titlePrefix: '[测试推送]',
      dayContextLabel: eveningContextLabel,
      deduplicateScheduled: false,
    });

    return {
      targetDate: eveningTarget.day.date,
      results,
    };
  }

  private async dispatchMorningTodayIfNeeded(
    todayDate: string,
    nowMs: number,
  ): Promise<PushDispatchResponse | null> {
    const todayFound = this.findDayByDate(todayDate);
    if (!todayFound || !dayHasServedDishes(todayFound.day)) {
      return null;
    }
    const results = await this.deliverMorningToday({
      todayDay: todayFound.day,
      todayWeek: todayFound.week,
      triggerType: 'morning_today',
      nowMs,
      deduplicateScheduled: true,
    });
    return {
      targetDate: todayDate,
      results,
    };
  }

  private async dispatchDailyPreviewIfNeeded(
    todayDate: string,
    tomorrowDate: string,
    nowMs: number,
  ): Promise<PushDispatchResponse | null> {
    const tomorrowFound = this.findDayByDate(tomorrowDate);
    if (!tomorrowFound || !dayHasServedDishes(tomorrowFound.day)) {
      return null;
    }
    const todayFound = this.findDayByDate(todayDate);
    const results = await this.deliverTomorrowPreview({
      tomorrowDay: tomorrowFound.day,
      tomorrowWeek: tomorrowFound.week,
      todayDay: todayFound?.day ?? null,
      triggerType: 'daily_preview',
      nowMs,
      deduplicateScheduled: true,
    });
    return {
      targetDate: tomorrowDate,
      results,
    };
  }

  private async dispatchSundayMissingReminderIfNeeded(
    nextMondayDate: string,
    nowMs: number,
  ): Promise<PushChannelDeliveryResult | null> {
    // Skip if next Monday's week or day is already published
    if (
      this.db.getWeek(nextMondayDate) !== null ||
      this.findDayByDate(nextMondayDate) !== null
    ) {
      return null;
    }

    if (this.config.barkAdminKeys.length === 0) {
      return null;
    }

    if (
      this.db.hasScheduledPushBeenSent(
        nextMondayDate,
        'bark',
        'missing_upload_reminder',
      )
    ) {
      return null;
    }

    const adminUrl = buildAdminLink(this.config.publicBaseUrl);
    const reminder = formatMissingUploadReminder(nextMondayDate, adminUrl);
    const sendRes = await this.sender.sendBark({
      serverUrl: this.config.barkServerUrl,
      deviceKeys: this.config.barkAdminKeys,
      title: reminder.title,
      body: reminder.body,
      group: BARK_GROUP,
      url: reminder.url,
    });

    this.db.recordPushDelivery({
      targetDate: nextMondayDate,
      channel: 'bark',
      triggerType: 'missing_upload_reminder',
      status: sendRes.ok ? 'sent' : 'failed',
      detail: sendRes.detail,
      sentAt: new Date(nowMs).toISOString(),
    });

    return {
      channel: 'bark',
      ok: sendRes.ok,
      skipped: false,
      detail: sendRes.detail,
    };
  }

  private async deliverTomorrowPreview(params: {
    tomorrowDay: MenuDay;
    tomorrowWeek: MenuWeek;
    todayDay: MenuDay | null;
    triggerType: PushTriggerType;
    nowMs: number;
    fallbackOrigin?: string;
    titlePrefix?: string;
    dayContextLabel?: string;
    deduplicateScheduled: boolean;
  }): Promise<PushChannelDeliveryResult[]> {
    const pushSettings = this.db.getPushSettings();
    const publicSettings = this.db.getPublicSettings();
    const baseUrl = this.config.publicBaseUrl ?? params.fallbackOrigin ?? null;
    const deepLinkUrl = buildMenuDeepLink({
      baseUrl,
      weekStart: params.tomorrowWeek.weekStart,
      dayDate: params.tomorrowDay.date,
      familyPasscode: this.familyPasscode,
      includeFamilyPassInLinks: pushSettings.includeFamilyPassInLinks,
    });

    const formatted = formatTomorrowMenuMessage({
      tomorrowDay: params.tomorrowDay,
      tomorrowWeek: params.tomorrowWeek,
      todayDay: params.todayDay,
      settings: publicSettings,
      deepLinkUrl,
      titlePrefix: params.titlePrefix,
      dayContextLabel: params.dayContextLabel,
    });

    return this.deliverFormattedMessage({
      targetDate: params.tomorrowDay.date,
      formatted,
      triggerType: params.triggerType,
      nowMs: params.nowMs,
      deduplicateScheduled: params.deduplicateScheduled,
    });
  }

  private async deliverMorningToday(params: {
    todayDay: MenuDay;
    todayWeek: MenuWeek;
    triggerType: PushTriggerType;
    nowMs: number;
    fallbackOrigin?: string;
    titlePrefix?: string;
    deduplicateScheduled: boolean;
  }): Promise<PushChannelDeliveryResult[]> {
    const pushSettings = this.db.getPushSettings();
    const publicSettings = this.db.getPublicSettings();
    const baseUrl = this.config.publicBaseUrl ?? params.fallbackOrigin ?? null;
    const deepLinkUrl = buildMenuDeepLink({
      baseUrl,
      weekStart: params.todayWeek.weekStart,
      dayDate: params.todayDay.date,
      familyPasscode: this.familyPasscode,
      includeFamilyPassInLinks: pushSettings.includeFamilyPassInLinks,
      openAdvice: true,
    });

    const formatted = formatTodayMorningMessage({
      todayDay: params.todayDay,
      todayWeek: params.todayWeek,
      settings: publicSettings,
      deepLinkUrl,
      titlePrefix: params.titlePrefix,
    });

    return this.deliverFormattedMessage({
      targetDate: params.todayDay.date,
      formatted,
      triggerType: params.triggerType,
      nowMs: params.nowMs,
      deduplicateScheduled: params.deduplicateScheduled,
    });
  }

  private async deliverFormattedMessage(params: {
    targetDate: string;
    formatted: FormattedPushMessage;
    triggerType: PushTriggerType;
    nowMs: number;
    deduplicateScheduled: boolean;
  }): Promise<PushChannelDeliveryResult[]> {
    const pushSettings = this.db.getPushSettings();
    const sentAt = new Date(params.nowMs).toISOString();
    const results: PushChannelDeliveryResult[] = [];
    const { formatted } = params;

    const channels: Array<{
      channel: PushChannel;
      enabled: boolean;
      configured: boolean;
      send: () => Promise<{ ok: boolean; detail: string }>;
    }> = [
      {
        channel: 'bark',
        enabled: pushSettings.barkEnabled,
        configured: this.config.barkDeviceKeys.length > 0,
        send: () =>
          this.sender.sendBark({
            serverUrl: this.config.barkServerUrl,
            deviceKeys: this.config.barkDeviceKeys,
            title: formatted.title,
            body: formatted.barkBody,
            group: BARK_GROUP,
            url: formatted.deepLinkUrl,
          }),
      },
      {
        channel: 'wxpusher',
        enabled: pushSettings.wxpusherEnabled,
        configured:
          this.config.wxpusherAppToken !== null &&
          this.config.wxpusherTopicIds.length > 0,
        send: () =>
          this.sender.sendWxPusher({
            appToken: this.config.wxpusherAppToken ?? '',
            topicIds: this.config.wxpusherTopicIds,
            summary: formatted.wxPusherSummary,
            content: formatted.wxPusherHtml,
            contentType: 2,
            url: formatted.deepLinkUrl,
          }),
      },
    ];

    for (const item of channels) {
      if (!item.enabled) {
        results.push({
          channel: item.channel,
          ok: false,
          skipped: true,
          detail: '通道已在后台关闭',
        });
        continue;
      }
      if (!item.configured) {
        results.push({
          channel: item.channel,
          ok: false,
          skipped: true,
          detail: '未在 .env 配置该通道凭据',
        });
        continue;
      }
      if (
        params.deduplicateScheduled &&
        (params.triggerType === 'daily_preview' ||
          params.triggerType === 'morning_today') &&
        this.db.hasScheduledPushBeenSent(
          params.targetDate,
          item.channel,
          params.triggerType,
        )
      ) {
        results.push({
          channel: item.channel,
          ok: true,
          skipped: true,
          detail: '当日已推送（幂等去重跳过）',
        });
        continue;
      }

      const res = await item.send();
      this.db.recordPushDelivery({
        targetDate: params.targetDate,
        channel: item.channel,
        triggerType: params.triggerType,
        status: res.ok ? 'sent' : 'failed',
        detail: res.detail,
        sentAt,
      });

      results.push({
        channel: item.channel,
        ok: res.ok,
        skipped: false,
        detail: res.detail,
      });
    }

    return results;
  }

  private findDayByDate(
    dateStr: string,
  ): { week: MenuWeek; day: MenuDay } | null {
    const weeks = this.db.listWeeks();
    for (const row of weeks) {
      const day = row.payload.days.find((d) => d.date === dateStr);
      if (day) {
        return { week: row.payload, day };
      }
    }
    return null;
  }

  private listServedPublishedDays(): Array<{ week: MenuWeek; day: MenuDay }> {
    const weeks = this.db.listWeeks();
    const entries: Array<{ week: MenuWeek; day: MenuDay }> = [];
    for (const row of weeks) {
      for (const day of row.payload.days) {
        if (dayHasServedDishes(day)) {
          entries.push({ week: row.payload, day });
        }
      }
    }
    entries.sort((a, b) => a.day.date.localeCompare(b.day.date));
    return entries;
  }
}
