import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  isValidCalendarDate,
  resolveTargetView,
  type ComplianceConfig,
  type FamilyPassRequiredResponse,
  type MenuWeek,
  type PublicBootstrapResponse,
  type PublicWeekResponse,
  type WeekSummary,
} from '@kabu-menu/shared';
import type { MenuDatabase, WeeklyMenuRow } from '../db.js';
import {
  isSafeMediaFilename,
  resolveSafeFileInDir,
  sendSandboxedImage,
} from '../media.js';
import {
  DualLayerRateLimiter,
  FAMILY_COOKIE_NAME,
  FAMILY_PASS_TTL_SECONDS,
  constantTimeEqualString,
  createSignedToken,
  deriveFamilySigningKey,
  extractClientIp,
  isSecureRequest,
  parseCookies,
  readTrimmedEnv,
  sanitizeSafeLocalPath,
  serializeCookie,
  sleepMs,
  verifySignedToken,
  type SecurityConfig,
  type ServerEnv,
} from '../middleware/security.js';

const FamilyPassBodySchema = z.object({
  passcode: z.string().min(1),
});

export interface PublicRoutesDeps {
  db: MenuDatabase;
  env: ServerEnv;
  security: SecurityConfig;
  uploadsDir: string;
  clock: () => number;
  loginFailureDelayMs: number;
  isAdminAuthenticated: (c: Context) => boolean;
}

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

export function createPublicRoutes(deps: PublicRoutesDeps) {
  const { db, env, security, uploadsDir, clock, loginFailureDelayMs } = deps;

  const familyPassLimiter = new DualLayerRateLimiter({
    perIpMaxFailures: 10,
    perIpWindowMs: 15 * 60 * 1000,
    globalMaxFailures: 60,
    globalWindowMs: 60 * 60 * 1000,
    clock,
  });

  function isFamilyPassAuthorized(c: Context): boolean {
    if (!security.familyPasscode) {
      return true;
    }
    if (deps.isAdminAuthenticated(c)) {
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

  const router = new Hono();

  // FamilyPass ?k=<passcode> exchange on any non-API GET route (rate-limited & open-redirect safe)
  router.use('*', async (c, next) => {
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
  router.use('/api/public/*', async (c, next) => {
    if (c.req.path === '/api/public/family-pass') {
      await next();
      return;
    }
    if (!isFamilyPassAuthorized(c)) {
      return buildFamilyPassRequiredResponse(c);
    }
    await next();
  });

  return router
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

      if (
        !constantTimeEqualString(parsed.data.passcode, security.familyPasscode)
      ) {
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
        revision: row.revision,
        updatedAt: row.updatedAt,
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
      if (!isSafeMediaFilename(filename)) {
        return c.json({ error: 'Invalid image filename' }, 400);
      }

      const resolvedPath = resolveSafeFileInDir(uploadsDir, filename);
      if (!resolvedPath) {
        return c.json({ error: 'Image not found' }, 404);
      }

      return sendSandboxedImage(
        c,
        resolvedPath,
        'public, max-age=31536000, immutable',
      );
    });
}
