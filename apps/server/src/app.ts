import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import {
  isValidCalendarDate,
  resolveTargetView,
  type ComplianceConfig,
  type MenuWeek,
  type PublicBootstrapResponse,
  type PublicWeekResponse,
  type WeekSummary,
} from '@kabu-menu/shared';
import { MenuDatabase, type WeeklyMenuRow } from './db.js';
import { seedDemoDataIfEmpty } from './demo-seed.js';

export type ServerEnv = Record<string, string | undefined>;

export interface CreateAppOptions {
  dbPath?: string;
  uploadsDir?: string;
  webDistDir?: string;
  fixturesDir?: string;
  clock?: () => number;
  env?: ServerEnv;
  seedDemoIfEmpty?: boolean;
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

function readNonEmptyEnv(env: ServerEnv, key: string): string | null {
  const value = env[key]?.trim();
  return value ? value : null;
}

function buildComplianceConfig(env: ServerEnv): ComplianceConfig {
  return {
    icpNumber: readNonEmptyEnv(env, 'ICP_NUMBER'),
    psbNumber: readNonEmptyEnv(env, 'PSB_NUMBER'),
    psbCode: readNonEmptyEnv(env, 'PSB_CODE'),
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

export function createApp(options: CreateAppOptions = {}) {
  const env = options.env ?? process.env;
  const clock = options.clock ?? (() => Date.now());
  const dataDir = readNonEmptyEnv(env, 'DATA_DIR') ?? path.resolve(process.cwd(), 'data');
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

  const baseApp = new Hono();

  // Global security & privacy headers
  baseApp.use('*', async (c, next) => {
    await next();
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Frame-Options', 'SAMEORIGIN');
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
