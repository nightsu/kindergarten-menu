import fs from 'node:fs';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  MenuWeekSchema,
  PublicSettingsSchema,
  PushSettingsSchema,
  dayHasServedDishes,
  isMondayDate,
  isValidCalendarDate,
  type AdminBootstrapResponse,
  type AdminSessionResponse,
  type AdminWeekResponse,
  type AdminWeeksListResponse,
  type MenuWeek,
} from '@kabu-menu/shared';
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
}

function toAdminWeekResponse(row: AdminWeeklyMenuRow): AdminWeekResponse {
  return {
    week: row.payload,
    imageUrl: row.imageFilename
      ? `/api/public/images/${row.imageFilename}`
      : null,
    revision: row.revision,
    hasPreviousRevision: row.hasPreviousRevision,
    previousRevision: row.previousRevision,
    updatedAt: row.updatedAt,
  };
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
  } = deps;

  // Sliding-window quota limiter for on-demand AI advice generation (counts every accepted call)
  const adviceQuotaLimiter = new DualLayerRateLimiter({
    perIpMaxFailures: 20,
    perIpWindowMs: 15 * 60 * 1000,
    globalMaxFailures: 60,
    globalWindowMs: 60 * 60 * 1000,
    clock,
  });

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

      db.savePublicSettings(parsed.data, new Date(clock()).toISOString());
      return c.json({ settings: db.getPublicSettings() }, 200);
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
        pushEngine,
        clock,
        toAdminWeekResponse,
      }),
    );

  return {
    routes,
    isAdminAuthenticated,
  };
}
