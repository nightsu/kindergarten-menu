import fs from 'node:fs';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  MenuWeekSchema,
  PublicSettingsSchema,
  PushSettingsSchema,
  buildDietaryProfileKey,
  dayHasServedDishes,
  getShanghaiDateTime,
  isMondayDate,
  isValidCalendarDate,
  type AdminBootstrapResponse,
  type AdminSessionResponse,
  type AdminWeekResponse,
  type AdminWeeksListResponse,
  type DietarySyncStatus,
  type DietarySyncSummary,
  type MenuWeek,
  type PublicSettings,
} from '@kabu-menu/shared';
import { BackgroundAdviceRunner } from '../ai/background-advice-runner.js';
import {
  HomeAdviceGeneratorError,
  type HomeAdviceGeneratorPort,
} from '../ai/home-advice-generator.js';
import type { VisionParserPort } from '../ai/vision-parser.js';
import type { AdminWeeklyMenuRow, MenuDatabase } from '../db.js';
import type { DraftStore } from '../drafts/draft-store.js';
import {
  buildRequestOrigin,
  extractPublishPayload,
  isSafeMediaFilename,
  resolveSafeFileInDir,
  respondWithPublishedWeek,
} from '../media.js';
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  DualLayerRateLimiter,
  constantTimeEqualString,
  createSignedToken,
  deriveAdminSigningKey,
  extractClientIp,
  isSecureRequest,
  parseCookies,
  serializeCookie,
  sleepMs,
  verifyCsrfHeaders,
  verifySignedToken,
  type SecurityConfig,
} from '../middleware/security.js';
import type { PushEngine } from '../push/engine.js';
import { createDraftRoutes } from './drafts.js';

const LoginBodySchema = z.object({
  password: z.string().min(1),
});

const LogoutBodySchema = z
  .object({
    revokeAll: z.boolean().optional(),
  })
  .optional();

const GenerateAdviceBodySchema = z.object({
  week: MenuWeekSchema,
});

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface AdminRoutesDeps {
  db: MenuDatabase;
  uploadsDir: string;
  security: SecurityConfig;
  draftStore: DraftStore;
  visionParser: VisionParserPort;
  homeAdviceGenerator: HomeAdviceGeneratorPort;
  pushEngine: PushEngine;
  clock: () => number;
  loginFailureDelayMs: number;
  inlineSyncBudgetMs?: number;
}

function extractBearerToken(c: Context): string | null {
  const authHeader = c.req.header('authorization')?.trim();
  if (!authHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
  return match?.[1] ?? null;
}

function isShortcutScopedRoute(method: string, reqPath: string): boolean {
  return (
    (method === 'POST' && reqPath === '/api/admin/drafts/parse') ||
    (method === 'GET' && reqPath === '/api/admin/drafts')
  );
}

export function createAdminRoutes(deps: AdminRoutesDeps) {
  const {
    db,
    uploadsDir,
    security,
    draftStore,
    visionParser,
    homeAdviceGenerator,
    pushEngine,
    clock,
    loginFailureDelayMs,
    inlineSyncBudgetMs = 15_000,
  } = deps;

  let activeSyncRunId = 0;
  let activeSyncPromise: Promise<void> | null = null;
  let latestSyncStatus: DietarySyncStatus = {
    running: false,
    updatedWeeks: 0,
    updatedDrafts: 0,
    warning: null,
    completedAt: null,
  };

  // Sliding-window quota limiter for on-demand and background AI advice generation
  const adviceQuotaLimiter = new DualLayerRateLimiter({
    perIpMaxFailures: 20,
    perIpWindowMs: 15 * 60 * 1000,
    globalMaxFailures: 60,
    globalWindowMs: 60 * 60 * 1000,
    clock,
  });

  const backgroundAdviceRunner = new BackgroundAdviceRunner({
    db,
    draftStore,
    homeAdviceGenerator,
    adviceQuotaLimiter,
    clock,
    isDietarySyncRunning: () => latestSyncStatus.running,
  });

  function toAdminWeekResponse(row: AdminWeeklyMenuRow): AdminWeekResponse {
    const adviceState = backgroundAdviceRunner.getPublishedWeekState(
      row.weekStart,
    );
    return {
      week: row.payload,
      imageUrl: row.imageFilename
        ? `/api/public/images/${row.imageFilename}`
        : null,
      revision: row.revision,
      hasPreviousRevision: row.hasPreviousRevision,
      previousRevision: row.previousRevision,
      updatedAt: row.updatedAt,
      ...(adviceState.status !== 'idle'
        ? {
            adviceStatus: adviceState.status,
            adviceError: adviceState.error,
          }
        : {}),
    };
  }

  async function runDietarySyncLoop(params: {
    runId: number;
    savedSettings: PublicSettings;
    ip: string;
    targetWeeks: ReturnType<MenuDatabase['listWeeks']>;
    targetDrafts: ReturnType<DraftStore['listDrafts']>;
  }): Promise<{
    superseded: boolean;
    updatedWeeks: number;
    updatedDrafts: number;
    warning?: string;
  }> {
    const { runId, savedSettings, ip, targetWeeks, targetDrafts } = params;
    const expectedProfileKey = buildDietaryProfileKey(savedSettings);
    const failures: string[] = [];
    let updatedWeeks = 0;
    let updatedDrafts = 0;

    const isSuperseded = () => {
      if (runId !== activeSyncRunId) {
        return true;
      }
      const latest = db.getPublicSettings();
      return (
        buildDietaryProfileKey(latest) !== expectedProfileKey ||
        latest.childNickname !== savedSettings.childNickname
      );
    };

    for (const row of targetWeeks) {
      if (isSuperseded()) {
        return { superseded: true, updatedWeeks, updatedDrafts };
      }
      const limit = adviceQuotaLimiter.check(ip);
      if (!limit.allowed) {
        failures.push('AI 重算触发频率已达上限');
        break;
      }
      adviceQuotaLimiter.recordAttempt(ip);
      try {
        const enriched = await homeAdviceGenerator.populateWeekAdvice({
          week: row.payload,
          allergyKeywords: savedSettings.allergyKeywords,
          dislikeKeywords: savedSettings.dislikeKeywords,
          likedKeywords: savedSettings.likedKeywords,
          childNickname: savedSettings.childNickname,
        });
        if (isSuperseded()) {
          return { superseded: true, updatedWeeks, updatedDrafts };
        }
        const writeIso = new Date(clock()).toISOString();
        const applied = db.updateWeekInPlace(enriched.week, writeIso, {
          updatedAt: row.updatedAt,
          revision: row.revision,
        });
        if (applied) {
          backgroundAdviceRunner.clearPublishedWeekState(row.weekStart);
          updatedWeeks += 1;
          latestSyncStatus = {
            ...latestSyncStatus,
            updatedWeeks,
          };
        } else {
          failures.push(`周食谱 ${row.weekStart} 在重算期间已被修改，已跳过覆盖以保护新改动`);
        }
      } catch (err) {
        failures.push(err instanceof Error ? err.message : '周食谱 AI 同步失败');
      }
    }

    for (const draft of targetDrafts) {
      if (isSuperseded()) {
        return { superseded: true, updatedWeeks, updatedDrafts };
      }
      const limit = adviceQuotaLimiter.check(ip);
      if (!limit.allowed) {
        failures.push('AI 重算触发频率已达上限');
        break;
      }
      adviceQuotaLimiter.recordAttempt(ip);
      const snapshotJson = JSON.stringify(draft.week);
      try {
        const enriched = await homeAdviceGenerator.populateWeekAdvice({
          week: draft.week,
          allergyKeywords: savedSettings.allergyKeywords,
          dislikeKeywords: savedSettings.dislikeKeywords,
          likedKeywords: savedSettings.likedKeywords,
          childNickname: savedSettings.childNickname,
        });
        if (isSuperseded()) {
          return { superseded: true, updatedWeeks, updatedDrafts };
        }
        const applied = draftStore.updateDraftWeek(
          draft.id,
          enriched.week,
          clock(),
          snapshotJson,
        );
        if (applied) {
          updatedDrafts += 1;
          latestSyncStatus = {
            ...latestSyncStatus,
            updatedDrafts,
          };
        } else {
          failures.push(`草稿 ${draft.targetWeekStart} 在重算期间已被修改或发布，已跳过覆盖`);
        }
      } catch (err) {
        failures.push(err instanceof Error ? err.message : '草稿 AI 同步失败');
      }
    }

    const warning =
      failures.length > 0
        ? `饮食档案已保存，但部分食谱 AI 重算未能完成（${failures[0]}），可在食谱页点击「重算回家建议」补齐。`
        : undefined;

    if (runId === activeSyncRunId) {
      latestSyncStatus = {
        running: false,
        updatedWeeks,
        updatedDrafts,
        warning: warning ?? null,
        completedAt: new Date(clock()).toISOString(),
      };
    }

    return { superseded: false, updatedWeeks, updatedDrafts, warning };
  }

  const adminLoginLimiter = new DualLayerRateLimiter({
    perIpMaxFailures: 5,
    perIpWindowMs: 15 * 60 * 1000,
    globalMaxFailures: 40,
    globalWindowMs: 60 * 60 * 1000,
    clock,
  });

  const shortcutTokenLimiter = new DualLayerRateLimiter({
    perIpMaxFailures: 10,
    perIpWindowMs: 15 * 60 * 1000,
    globalMaxFailures: 60,
    globalWindowMs: 60 * 60 * 1000,
    clock,
  });

  function isAdminAuthenticated(c: Context): boolean {
    const cookies = parseCookies(c.req.header('cookie'));
    const token = cookies[ADMIN_COOKIE_NAME];
    if (!token) {
      return false;
    }
    const key = deriveAdminSigningKey(
      security.sessionSecret,
      security.adminPassword,
      db.getSessionVersion(),
    );
    return verifySignedToken(token, key, clock()) !== null;
  }

  function adminCookieOptions(c: Context, maxAge: number) {
    return {
      path: '/api/admin',
      maxAge,
      sameSite: 'Strict' as const,
      secure: isSecureRequest(c, security.isProduction),
    };
  }

  function setAdminCookie(c: Context): void {
    const key = deriveAdminSigningKey(
      security.sessionSecret,
      security.adminPassword,
      db.getSessionVersion(),
    );
    const token = createSignedToken(key, clock(), ADMIN_SESSION_TTL_SECONDS);
    c.header(
      'Set-Cookie',
      serializeCookie(
        ADMIN_COOKIE_NAME,
        token,
        adminCookieOptions(c, ADMIN_SESSION_TTL_SECONDS),
      ),
      { append: true },
    );
  }

  function clearAdminCookie(c: Context): void {
    c.header(
      'Set-Cookie',
      serializeCookie(ADMIN_COOKIE_NAME, '', adminCookieOptions(c, 0)),
      { append: true },
    );
  }

  const router = new Hono();

  // Admin auth + Shortcut Bearer scope isolation + CSRF + sliding cookie renewal
  router.use('/api/admin/*', async (c, next) => {
    c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
    const reqPath = c.req.path;

    if (reqPath === '/api/admin/login' || reqPath === '/api/admin/session') {
      await next();
      return;
    }

    const bearerToken = extractBearerToken(c);
    if (bearerToken !== null) {
      if (!security.shortcutDraftToken) {
        if (!isAdminAuthenticated(c)) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
      } else {
        const ip = extractClientIp(c, security.trustProxy);
        const limit = shortcutTokenLimiter.check(ip);
        if (!limit.allowed) {
          c.header('Retry-After', String(limit.retryAfterSeconds));
          return c.json(
            {
              error: '令牌尝试次数过多，请稍后再试',
              retryAfterSeconds: limit.retryAfterSeconds,
            },
            429,
          );
        }

        if (
          !constantTimeEqualString(bearerToken, security.shortcutDraftToken)
        ) {
          shortcutTokenLimiter.recordFailure(ip);
          await sleepMs(loginFailureDelayMs);
          return c.json({ error: 'Unauthorized' }, 401);
        }

        shortcutTokenLimiter.resetIp(ip);

        if (!isShortcutScopedRoute(c.req.method, reqPath)) {
          return c.json(
            {
              error:
                'Forbidden: Shortcut token is scoped strictly to draft creation and listing',
            },
            403,
          );
        }

        await next();
        return;
      }
    }

    if (!isAdminAuthenticated(c)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    if (STATE_CHANGING_METHODS.has(c.req.method)) {
      const csrf = verifyCsrfHeaders(c);
      if (!csrf.ok) {
        return c.json({ error: csrf.reason }, 403);
      }
    }

    await next();

    if (reqPath !== '/api/admin/logout') {
      setAdminCookie(c);
    }
  });

  const routes = router
    .get('/api/admin/session', (c) => {
      const authenticated = isAdminAuthenticated(c);
      if (authenticated) {
        setAdminCookie(c);
      }
      const response: AdminSessionResponse = {
        authenticated,
        familyPassEnabled: security.familyPasscode !== null,
      };
      return c.json(response, 200);
    })
    .post('/api/admin/login', async (c) => {
      const ip = extractClientIp(c, security.trustProxy);
      const limit = adminLoginLimiter.check(ip);
      if (!limit.allowed) {
        c.header('Retry-After', String(limit.retryAfterSeconds));
        return c.json(
          {
            error:
              limit.scope === 'global'
                ? '登录失败次数过多，系统已临时锁定，请稍后再试'
                : '密码错误次数过多，请稍后再试',
            retryAfterSeconds: limit.retryAfterSeconds,
          },
          429,
        );
      }

      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const parsed = LoginBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json({ error: '请输入管理员密码' }, 400);
      }

      if (
        !constantTimeEqualString(parsed.data.password, security.adminPassword)
      ) {
        adminLoginLimiter.recordFailure(ip);
        await sleepMs(loginFailureDelayMs);
        return c.json({ error: '管理员密码不正确' }, 401);
      }

      adminLoginLimiter.resetIp(ip);
      setAdminCookie(c);
      const response: AdminSessionResponse = {
        authenticated: true,
        familyPassEnabled: security.familyPasscode !== null,
      };
      return c.json(response, 200);
    })
    .post('/api/admin/logout', async (c) => {
      let revokeAll = false;
      try {
        const text = await c.req.text();
        if (text.trim()) {
          const parsed = LogoutBodySchema.safeParse(JSON.parse(text));
          if (parsed.success && parsed.data?.revokeAll) {
            revokeAll = true;
          }
        }
      } catch {
        // Ignore empty/non-JSON logout body
      }

      if (revokeAll) {
        db.bumpSessionVersion(new Date(clock()).toISOString());
      }
      clearAdminCookie(c);
      return c.json({ ok: true }, 200);
    })
    .get('/api/admin/bootstrap', (c) => {
      const origin = buildRequestOrigin(c);
      const familyShareUrl = security.familyPasscode
        ? `${origin}/?k=${encodeURIComponent(security.familyPasscode)}`
        : null;
      const response: AdminBootstrapResponse = {
        serverTime: clock(),
        settings: db.getPublicSettings(),
        pushSettings: db.getPushSettings(),
        pushChannelStatus: pushEngine.getChannelStatus(),
        recentPushLogs: db.listRecentPushLogs(10),
        familyPassEnabled: security.familyPasscode !== null,
        familyShareUrl,
        weeks: db.listAdminWeeks().map(toAdminWeekResponse),
        dietarySyncStatus: {
          ...latestSyncStatus,
          running:
            latestSyncStatus.running ||
            backgroundAdviceRunner.hasRunningPublishedEnrichment(),
        },
      };
      return c.json(response, 200);
    })
    .get('/api/admin/weeks', (c) => {
      const response: AdminWeeksListResponse = {
        weeks: db.listAdminWeeks().map(toAdminWeekResponse),
      };
      return c.json(response, 200);
    })
    .get('/api/admin/weeks/:weekStart', (c) => {
      const weekStart = c.req.param('weekStart');
      if (!isValidCalendarDate(weekStart) || !isMondayDate(weekStart)) {
        return c.json({ error: 'weekStart 必须是有效的周一日期' }, 400);
      }
      const row = db.getAdminWeek(weekStart);
      if (!row) {
        return c.json({ error: 'Menu week not found' }, 404);
      }
      return c.json(toAdminWeekResponse(row), 200);
    })
    .put('/api/admin/weeks/:weekStart', async (c) => {
      const weekStart = c.req.param('weekStart');
      if (!isValidCalendarDate(weekStart) || !isMondayDate(weekStart)) {
        return c.json(
          { error: 'weekStart 必须是有效的周一日期 (YYYY-MM-DD)' },
          400,
        );
      }

      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const { pushImmediately, weekCandidate } = extractPublishPayload(rawBody);
      const parsed = MenuWeekSchema.safeParse(weekCandidate);
      if (!parsed.success) {
        return c.json(
          {
            error: '食谱数据校验失败',
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
          400,
        );
      }

      if (parsed.data.weekStart !== weekStart) {
        return c.json(
          {
            error: `请求体 weekStart (${parsed.data.weekStart}) 与路径参数 (${weekStart}) 不一致`,
          },
          400,
        );
      }

      const normalizedWeek: MenuWeek = {
        ...parsed.data,
        days: parsed.data.days.map((day) =>
          dayHasServedDishes(day) ? day : { ...day, homeAdvice: null },
        ),
      };

      const updatedAt = new Date(clock()).toISOString();
      const saved = db.upsertWeek(normalizedWeek, undefined, updatedAt);
      const clientIp = extractClientIp(c, security.trustProxy);
      const autoHealStarted =
        backgroundAdviceRunner.enqueuePublishedWeekAutoHeal(saved, clientIp);
      if (!autoHealStarted) {
        backgroundAdviceRunner.markPublishedWeekClean(weekStart);
      }
      return respondWithPublishedWeek(
        c,
        toAdminWeekResponse(saved),
        pushImmediately,
        pushEngine,
      );
    })
    .post('/api/admin/weeks/:weekStart/rollback', (c) => {
      const weekStart = c.req.param('weekStart');
      if (!isValidCalendarDate(weekStart) || !isMondayDate(weekStart)) {
        return c.json({ error: 'weekStart 必须是有效的周一日期' }, 400);
      }
      const rolledBack = db.rollbackWeek(
        weekStart,
        new Date(clock()).toISOString(),
      );
      if (!rolledBack) {
        return c.json({ error: '该周没有可回滚的历史版本' }, 404);
      }
      const clientIp = extractClientIp(c, security.trustProxy);
      const autoHealStarted =
        backgroundAdviceRunner.enqueuePublishedWeekAutoHeal(
          rolledBack,
          clientIp,
        );
      if (!autoHealStarted) {
        backgroundAdviceRunner.markPublishedWeekClean(weekStart);
      }
      return c.json(toAdminWeekResponse(rolledBack), 200);
    })
    .delete('/api/admin/weeks/:weekStart', (c) => {
      const weekStart = c.req.param('weekStart');
      if (!isValidCalendarDate(weekStart) || !isMondayDate(weekStart)) {
        return c.json({ error: 'weekStart 必须是有效的周一日期' }, 400);
      }
      const { deleted, orphanedImageFilenames } = db.deleteWeek(weekStart);
      if (!deleted) {
        return c.json({ error: 'Menu week not found' }, 404);
      }
      backgroundAdviceRunner.clearPublishedWeekState(weekStart);
      for (const filename of orphanedImageFilenames) {
        if (!isSafeMediaFilename(filename)) {
          continue;
        }
        const safePath = resolveSafeFileInDir(uploadsDir, filename);
        if (safePath) {
          try {
            fs.unlinkSync(safePath);
          } catch {
            // Best-effort cleanup of orphaned uploaded image
          }
        }
      }
      return c.json({ ok: true, weekStart }, 200);
    })
    .post('/api/admin/weeks/:weekStart/advice/regenerate', (c) => {
      const weekStart = c.req.param('weekStart');
      if (!isValidCalendarDate(weekStart) || !isMondayDate(weekStart)) {
        return c.json(
          { error: 'weekStart 必须是有效的周一日期 (YYYY-MM-DD)' },
          400,
        );
      }

      const ip = extractClientIp(c, security.trustProxy);
      const outcome = backgroundAdviceRunner.enqueuePublishedWeekRegeneration(
        weekStart,
        ip,
      );
      if (!outcome.started) {
        if (outcome.statusCode === 429 && outcome.retryAfterSeconds) {
          c.header('Retry-After', String(outcome.retryAfterSeconds));
          return c.json(
            {
              error: outcome.error ?? '营养建议生成过于频繁，请稍后再试',
              retryAfterSeconds: outcome.retryAfterSeconds,
            },
            429,
          );
        }
        return c.json(
          { error: outcome.error ?? '无法启动回家营养建议重算' },
          outcome.statusCode ?? 503,
        );
      }

      const row = db.getAdminWeek(weekStart);
      if (!row) {
        return c.json({ error: 'Menu week not found' }, 404);
      }
      return c.json(toAdminWeekResponse(row), 202);
    })
    .put('/api/admin/settings', async (c) => {
      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const parsed = PublicSettingsSchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json(
          {
            error: '站点设置校验失败',
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
          400,
        );
      }

      const nowMs = clock();
      const nowIso = new Date(nowMs).toISOString();
      const previousSettings = db.getPublicSettings();
      const dietaryProfileChanged =
        buildDietaryProfileKey(previousSettings) !==
        buildDietaryProfileKey(parsed.data);
      const childNicknameChanged =
        previousSettings.childNickname !== parsed.data.childNickname;

      db.savePublicSettings(parsed.data, nowIso);
      const savedSettings = db.getPublicSettings();

      const dietarySync: DietarySyncSummary = {
        triggered: false,
        updatedWeeks: 0,
        updatedDrafts: 0,
      };

      if (dietaryProfileChanged || childNicknameChanged) {
        const aiConfigured =
          !homeAdviceGenerator.isConfigured ||
          homeAdviceGenerator.isConfigured();

        if (!aiConfigured) {
          dietarySync.warning =
            '饮食档案已保存（字面匹配标签已立即生效）；当前服务器未配置 AI 密钥，语义级烹饪做法分析与回家建议未自动重算。';
        } else {
          const ip = extractClientIp(c, security.trustProxy);
          const limit = adviceQuotaLimiter.check(ip);
          if (!limit.allowed) {
            dietarySync.warning =
              '饮食档案已保存，但 AI 重算触发过于频繁，请稍后手动点击「重算回家建议」。';
          } else {
            const shanghaiToday = getShanghaiDateTime(nowMs).dateStr;
            const allWeeks = db.listWeeks();
            const activeWeeks = allWeeks.filter(
              (row) => row.weekEnd >= shanghaiToday,
            );
            const targetWeeks = (
              activeWeeks.length > 0
                ? activeWeeks
                : allWeeks.length > 0
                  ? [allWeeks[allWeeks.length - 1]!]
                  : []
            ).filter((row) => row.payload.days.some(dayHasServedDishes));

            const targetDrafts = draftStore
              .listDrafts(nowMs)
              .filter((draft) => draft.week.days.some(dayHasServedDishes));

            if (targetWeeks.length > 0 || targetDrafts.length > 0) {
              dietarySync.triggered = true;
              activeSyncRunId += 1;
              const runId = activeSyncRunId;
              latestSyncStatus = {
                running: true,
                updatedWeeks: 0,
                updatedDrafts: 0,
                warning: null,
                completedAt: null,
              };

              const jobPromise = runDietarySyncLoop({
                runId,
                savedSettings,
                ip,
                targetWeeks,
                targetDrafts,
              });
              const tracked = jobPromise.then(
                () => undefined,
                () => undefined,
              );
              activeSyncPromise = tracked;
              void tracked.finally(() => {
                if (activeSyncPromise === tracked) {
                  activeSyncPromise = null;
                }
              });

              let budgetTimer: ReturnType<typeof setTimeout> | undefined;
              const outcome = await Promise.race([
                jobPromise.then((res) => ({ kind: 'done' as const, res })),
                new Promise<{ kind: 'background' }>((resolve) => {
                  budgetTimer = setTimeout(
                    () => resolve({ kind: 'background' }),
                    inlineSyncBudgetMs,
                  );
                }),
              ]).finally(() => {
                if (budgetTimer !== undefined) {
                  clearTimeout(budgetTimer);
                }
              });

              if (outcome.kind === 'done') {
                dietarySync.updatedWeeks = outcome.res.updatedWeeks;
                dietarySync.updatedDrafts = outcome.res.updatedDrafts;
                if (outcome.res.warning) {
                  dietarySync.warning = outcome.res.warning;
                }
              } else {
                dietarySync.background = true;
                dietarySync.updatedWeeks = latestSyncStatus.updatedWeeks;
                dietarySync.updatedDrafts = latestSyncStatus.updatedDrafts;
              }
            }
          }
        }
      }

      return c.json({ settings: savedSettings, dietarySync }, 200);
    })
    .put('/api/admin/push-settings', async (c) => {
      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const parsed = PushSettingsSchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json(
          {
            error: '推送设置校验失败',
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
          400,
        );
      }

      db.savePushSettings(parsed.data, new Date(clock()).toISOString());
      return c.json({ pushSettings: db.getPushSettings() }, 200);
    })
    .post('/api/admin/push/test', async (c) => {
      const dispatch = await pushEngine.sendTestPush(
        buildRequestOrigin(c) || undefined,
      );
      return c.json(dispatch, 200);
    })
    .post('/api/admin/advice/generate', async (c) => {
      const ip = extractClientIp(c, security.trustProxy);
      const limit = adviceQuotaLimiter.check(ip);
      if (!limit.allowed) {
        c.header('Retry-After', String(limit.retryAfterSeconds));
        return c.json(
          {
            error: '营养建议生成过于频繁，请稍后再试',
            retryAfterSeconds: limit.retryAfterSeconds,
          },
          429,
        );
      }

      if (
        homeAdviceGenerator.isConfigured &&
        !homeAdviceGenerator.isConfigured()
      ) {
        return c.json(
          {
            error: 'AI 模型未配置：请设置 AI_API_KEY（或 DEEPSEEK_API_KEY）',
          },
          503,
        );
      }

      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const parsed = GenerateAdviceBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json(
          {
            error: '食谱数据校验失败',
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
          400,
        );
      }

      adviceQuotaLimiter.recordAttempt(ip);

      try {
        const publicSettings = db.getPublicSettings();
        const result = await homeAdviceGenerator.populateWeekAdvice({
          week: parsed.data.week,
          allergyKeywords: publicSettings.allergyKeywords,
          dislikeKeywords: publicSettings.dislikeKeywords,
          likedKeywords: publicSettings.likedKeywords,
          childNickname: publicSettings.childNickname,
        });
        return c.json(
          {
            week: result.week,
            modelUsed: result.modelUsed,
          },
          200,
        );
      } catch (err) {
        if (err instanceof HomeAdviceGeneratorError && err.statusCode === 503) {
          return c.json({ error: err.message }, 503);
        }
        const message =
          err instanceof Error ? err.message : '回家营养建议生成失败';
        return c.json({ error: message }, 502);
      }
    })
    .route(
      '/',
      createDraftRoutes({
        db,
        draftStore,
        visionParser,
        homeAdviceGenerator,
        backgroundAdviceRunner,
        pushEngine,
        clock,
        trustProxy: security.trustProxy,
        toAdminWeekResponse,
      }),
    );

  return {
    routes,
    isAdminAuthenticated,
    cancelBackgroundTasks: () => {
      activeSyncRunId += 1;
      backgroundAdviceRunner.cancel();
    },
  };
}
