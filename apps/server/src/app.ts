import fs from 'node:fs';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  MenuWeekSchema,
  PublicSettingsSchema,
  isMondayDate,
  isValidCalendarDate,
  resolveTargetView,
  type AdminBootstrapResponse,
  type AdminSessionResponse,
  type AdminWeekResponse,
  type AdminWeeksListResponse,
  type ComplianceConfig,
  type FamilyPassRequiredResponse,
  type MenuWeek,
  type PublicBootstrapResponse,
  type PublicWeekResponse,
  type WeekSummary,
} from '@kabu-menu/shared';
import {
  MenuDatabase,
  type AdminWeeklyMenuRow,
  type WeeklyMenuRow,
} from './db.js';
import { seedDemoDataIfEmpty } from './demo-seed.js';
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  DualLayerRateLimiter,
  FAMILY_COOKIE_NAME,
  FAMILY_PASS_TTL_SECONDS,
  constantTimeEqualString,
  createSignedToken,
  deriveAdminSigningKey,
  deriveFamilySigningKey,
  extractClientIp,
  isSecureRequest,
  parseCookies,
  readTrimmedEnv,
  resolveSecurityConfig,
  sanitizeSafeLocalPath,
  serializeCookie,
  sleepMs,
  verifyCsrfHeaders,
  verifySignedToken,
  type ServerEnv,
} from './middleware/security.js';

export type { ServerEnv };

export interface CreateAppOptions {
  dbPath?: string;
  uploadsDir?: string;
  webDistDir?: string;
  fixturesDir?: string;
  clock?: () => number;
  env?: ServerEnv;
  seedDemoIfEmpty?: boolean;
  loginFailureDelayMs?: number;
}

const IMAGE_FILENAME_RE = /^[a-zA-Z0-9_-]+\.[a-f0-9]{8}\.(jpg|jpeg|png|webp)$/;

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
};

const LoginBodySchema = z.object({
  password: z.string().min(1),
});

const LogoutBodySchema = z
  .object({
    revokeAll: z.boolean().optional(),
  })
  .optional();

const FamilyPassBodySchema = z.object({
  passcode: z.string().min(1),
});

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function buildComplianceConfig(env: ServerEnv): ComplianceConfig {
  return {
    icpNumber: readTrimmedEnv(env, 'ICP_NUMBER'),
    psbNumber: readTrimmedEnv(env, 'PSB_NUMBER'),
    psbCode: readTrimmedEnv(env, 'PSB_CODE'),
  };
}

function sanitizeWeekForPublic(
  week: MenuWeek,
  hideSchoolName: boolean,
): MenuWeek {
  if (!hideSchoolName) {
    return week;
  }
  return {
    ...week,
    schoolName: null,
  };
}

function toPublicWeekResponse(
  row: WeeklyMenuRow,
  hideSchoolName: boolean,
): PublicWeekResponse {
  return {
    week: sanitizeWeekForPublic(row.payload, hideSchoolName),
    imageUrl: row.imageFilename
      ? `/api/public/images/${row.imageFilename}`
      : null,
    updatedAt: row.updatedAt,
  };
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

function buildRequestOrigin(c: Context): string {
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
  const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
  if (forwardedProto && forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  try {
    const parsed = new URL(c.req.url);
    return parsed.origin;
  } catch {
    return '';
  }
}

export function createApp(options: CreateAppOptions = {}) {
  const env = options.env ?? process.env;
  const security = resolveSecurityConfig(env);
  const clock = options.clock ?? (() => Date.now());
  const loginFailureDelayMs = options.loginFailureDelayMs ?? 300;

  const dataDir =
    readTrimmedEnv(env, 'DATA_DIR') ?? path.resolve(process.cwd(), 'data');
  const dbPath = options.dbPath ?? path.join(dataDir, 'kabu-menu.db');
  const uploadsDir = path.resolve(
    options.uploadsDir ?? path.join(dataDir, 'uploads'),
  );
  const webDistDir = options.webDistDir
    ? path.resolve(options.webDistDir)
    : undefined;

  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = new MenuDatabase(dbPath);

  const shouldSeed =
    options.seedDemoIfEmpty ??
    (env['NODE_ENV'] !== 'production' && env['SEED_DEMO_DATA'] !== 'false');

  if (shouldSeed) {
    seedDemoDataIfEmpty({
      db,
      uploadsDir,
      fixturesDir: options.fixturesDir,
      nowMs: clock(),
    });
  }

  const adminLoginLimiter = new DualLayerRateLimiter({
    perIpMaxFailures: 5,
    perIpWindowMs: 15 * 60 * 1000,
    globalMaxFailures: 40,
    globalWindowMs: 60 * 60 * 1000,
    clock,
  });

  const familyPassLimiter = new DualLayerRateLimiter({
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

  function isFamilyPassAuthorized(c: Context): boolean {
    if (!security.familyPasscode) {
      return true;
    }
    if (isAdminAuthenticated(c)) {
      return true;
    }
    const cookies = parseCookies(c.req.header('cookie'));
    const token = cookies[FAMILY_COOKIE_NAME];
    if (!token) {
      return false;
    }
    const key = deriveFamilySigningKey(
      security.sessionSecret,
      security.familyPasscode,
    );
    return verifySignedToken(token, key, clock()) !== null;
  }

  function setFamilyPassCookie(c: Context): void {
    if (!security.familyPasscode) {
      return;
    }
    const key = deriveFamilySigningKey(
      security.sessionSecret,
      security.familyPasscode,
    );
    const token = createSignedToken(key, clock(), FAMILY_PASS_TTL_SECONDS);
    c.header(
      'Set-Cookie',
      serializeCookie(FAMILY_COOKIE_NAME, token, {
        path: '/',
        maxAge: FAMILY_PASS_TTL_SECONDS,
        sameSite: 'Lax',
        secure: isSecureRequest(c, security.isProduction),
      }),
      { append: true },
    );
  }

  function buildFamilyPassRequiredResponse(c: Context) {
    c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
    const body: FamilyPassRequiredResponse = {
      error: 'FAMILY_PASS_REQUIRED',
      familyPassRequired: true,
      compliance: buildComplianceConfig(env),
    };
    return c.json(body, 401);
  }

  const baseApp = new Hono();

  // Global security & privacy headers
  baseApp.use('*', async (c, next) => {
    await next();
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Frame-Options', 'SAMEORIGIN');
  });

  // FamilyPass ?k=<passcode> exchange on any non-API GET route (rate-limited & open-redirect safe)
  baseApp.use('*', async (c, next) => {
    if (
      c.req.method === 'GET' &&
      !c.req.path.startsWith('/api/') &&
      security.familyPasscode
    ) {
      const candidate = c.req.query('k');
      if (candidate !== undefined) {
        const ip = extractClientIp(c, security.trustProxy);
        const limit = familyPassLimiter.check(ip);
        if (!limit.allowed) {
          c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
          c.header('Retry-After', String(limit.retryAfterSeconds));
          return c.text('尝试次数过多，请稍后再试', 429);
        }

        if (constantTimeEqualString(candidate, security.familyPasscode)) {
          familyPassLimiter.resetIp(ip);
          setFamilyPassCookie(c);
          const url = new URL(c.req.url);
          url.searchParams.delete('k');
          const safePath = sanitizeSafeLocalPath(url.pathname);
          const cleanSearch = url.searchParams.toString();
          const location = cleanSearch
            ? `${safePath}?${cleanSearch}`
            : safePath;
          c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
          return c.redirect(location, 302);
        }

        familyPassLimiter.recordFailure(ip);
        await sleepMs(loginFailureDelayMs);
      }
    }
    await next();
  });

  // Public FamilyPass gate for /api/public/* (except /api/public/family-pass)
  baseApp.use('/api/public/*', async (c, next) => {
    if (c.req.path === '/api/public/family-pass') {
      await next();
      return;
    }
    if (!isFamilyPassAuthorized(c)) {
      return buildFamilyPassRequiredResponse(c);
    }
    await next();
  });

  // Admin auth + CSRF + sliding cookie renewal middleware for /api/admin/*
  baseApp.use('/api/admin/*', async (c, next) => {
    c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
    const reqPath = c.req.path;

    // Login & session status are publicly reachable (login enforces rate limit, session returns boolean)
    if (reqPath === '/api/admin/login' || reqPath === '/api/admin/session') {
      await next();
      return;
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

    // Sliding 30-day renewal for authenticated admin requests (except logout which clears the cookie)
    if (reqPath !== '/api/admin/logout') {
      setAdminCookie(c);
    }
  });

  const apiRoutes = baseApp
    .get('/api/health', (c) => {
      const ok = db.healthCheck();
      if (!ok) {
        return c.json({ status: 'error', db: 'error' }, 503);
      }
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      return c.json({ status: 'ok', db: 'ok' }, 200);
    })
    .post('/api/public/family-pass', async (c) => {
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      if (!security.familyPasscode) {
        return c.json({ ok: true }, 200);
      }

      const ip = extractClientIp(c, security.trustProxy);
      const limit = familyPassLimiter.check(ip);
      if (!limit.allowed) {
        c.header('Retry-After', String(limit.retryAfterSeconds));
        return c.json(
          {
            error: '尝试次数过多，请稍后再试',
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

      const parsed = FamilyPassBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json({ error: '请输入家庭访问口令' }, 400);
      }

      if (!constantTimeEqualString(parsed.data.passcode, security.familyPasscode)) {
        familyPassLimiter.recordFailure(ip);
        await sleepMs(loginFailureDelayMs);
        return c.json({ error: '家庭访问口令不正确' }, 401);
      }

      familyPassLimiter.resetIp(ip);
      setFamilyPassCookie(c);
      return c.json({ ok: true }, 200);
    })
    .get('/api/public/bootstrap', (c) => {
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      const nowMs = clock();
      const settings = db.getPublicSettings();
      const compliance = buildComplianceConfig(env);
      const allWeeks = db.listWeeks();

      const availableWeeks: WeekSummary[] = allWeeks.map((row) => ({
        weekStart: row.weekStart,
        weekEnd: row.weekEnd,
        dayDates: row.payload.days.map((day) => day.date),
        imageUrl: row.imageFilename
          ? `/api/public/images/${row.imageFilename}`
          : null,
      }));

      const publishedDates = availableWeeks.flatMap((w) => w.dayDates);
      const resolved = resolveTargetView({
        nowMs,
        cutoffHour: settings.cutoffHour,
        publishedDates,
      });

      const initialRow = resolved.targetWeekStart
        ? (allWeeks.find((w) => w.weekStart === resolved.targetWeekStart) ??
          null)
        : null;

      const response: PublicBootstrapResponse = {
        serverTime: nowMs,
        settings,
        compliance,
        availableWeeks,
        initialWeek: initialRow
          ? toPublicWeekResponse(initialRow, settings.hideSchoolName)
          : null,
      };
      return c.json(response, 200);
    })
    .get('/api/public/weeks/:weekStart', (c) => {
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      const weekStart = c.req.param('weekStart');
      if (!isValidCalendarDate(weekStart)) {
        return c.json({ error: 'Invalid weekStart date format' }, 400);
      }
      const row = db.getWeek(weekStart);
      if (!row) {
        return c.json({ error: 'Menu week not found' }, 404);
      }
      const settings = db.getPublicSettings();
      return c.json(
        toPublicWeekResponse(row, settings.hideSchoolName),
        200,
      );
    })
    .get('/api/public/images/:filename', (c) => {
      const filename = c.req.param('filename');
      if (!IMAGE_FILENAME_RE.test(filename)) {
        return c.json({ error: 'Invalid image filename' }, 400);
      }

      const resolvedPath = path.resolve(uploadsDir, filename);
      if (
        !resolvedPath.startsWith(`${uploadsDir}${path.sep}`) ||
        !fs.existsSync(resolvedPath)
      ) {
        return c.json({ error: 'Image not found' }, 404);
      }

      const ext = path.extname(filename).toLowerCase();
      const contentType = CONTENT_TYPE_BY_EXT[ext] ?? 'application/octet-stream';
      const bytes = fs.readFileSync(resolvedPath);

      c.header('Content-Type', contentType);
      c.header('X-Content-Type-Options', 'nosniff');
      c.header(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self'; sandbox",
      );
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
      return c.body(bytes, 200);
    })
    // ---- Admin Auth Routes ----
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

      if (!constantTimeEqualString(parsed.data.password, security.adminPassword)) {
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
    // ---- Admin Data & Management Routes ----
    .get('/api/admin/bootstrap', (c) => {
      const origin = buildRequestOrigin(c);
      const familyShareUrl = security.familyPasscode
        ? `${origin}/?k=${encodeURIComponent(security.familyPasscode)}`
        : null;
      const response: AdminBootstrapResponse = {
        serverTime: clock(),
        settings: db.getPublicSettings(),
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
        return c.json({ error: 'weekStart 必须是有效的周一日期 (YYYY-MM-DD)' }, 400);
      }

      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const parsed = MenuWeekSchema.safeParse(rawBody);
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

      const updatedAt = new Date(clock()).toISOString();
      const saved = db.upsertWeek(parsed.data, undefined, updatedAt);
      return c.json(toAdminWeekResponse(saved), 200);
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
    });

  // Serve built static SPA in production when webDistDir exists
  if (webDistDir && fs.existsSync(webDistDir)) {
    const indexHtmlPath = path.join(webDistDir, 'index.html');

    apiRoutes.get('/robots.txt', (c) => {
      c.header('Content-Type', 'text/plain; charset=utf-8');
      c.header('Cache-Control', 'no-cache');
      return c.body('User-agent: *\nDisallow: /\n', 200);
    });

    apiRoutes.get('*', (c) => {
      const reqPath = c.req.path;
      if (reqPath.startsWith('/api/')) {
        return c.json({ error: 'Not found' }, 404);
      }

      const relative = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const candidate = path.resolve(webDistDir, relative);
      const isSafeSubpath =
        candidate === webDistDir ||
        candidate.startsWith(`${webDistDir}${path.sep}`);

      if (isSafeSubpath && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        c.header(
          'Content-Type',
          CONTENT_TYPE_BY_EXT[ext] ?? 'application/octet-stream',
        );
        if (reqPath.startsWith('/assets/')) {
          c.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
        return c.body(fs.readFileSync(candidate), 200);
      }

      if (fs.existsSync(indexHtmlPath)) {
        c.header('Content-Type', 'text/html; charset=utf-8');
        c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
        return c.body(fs.readFileSync(indexHtmlPath), 200);
      }

      return c.text('Not Found', 404);
    });
  }

  return {
    app: apiRoutes,
    db,
    close: () => db.close(),
  };
}

export type AppType = ReturnType<typeof createApp>['app'];
