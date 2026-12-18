import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import {
  createHomeAdviceGeneratorFromEnv,
  type HomeAdviceGeneratorPort,
} from './ai/home-advice-generator.js';
import {
  createVisionParserFromEnv,
  type VisionParserPort,
} from './ai/vision-parser.js';
import { MenuDatabase } from './db.js';
import { seedDemoDataIfEmpty } from './demo-seed.js';
import {
  DEFAULT_MAX_DAILY_PARSES,
  DraftStore,
} from './drafts/draft-store.js';
import {
  readTrimmedEnv,
  resolveSecurityConfig,
  type ServerEnv,
} from './middleware/security.js';
import type { PushSenderPort } from './push/adapters.js';
import { PushEngine } from './push/engine.js';
import { createAdminRoutes } from './routes/admin.js';
import { createPublicRoutes } from './routes/public.js';
import { registerStaticSpa } from './static-spa.js';

export type { ServerEnv };

export interface CreateAppOptions {
  dbPath?: string;
  uploadsDir?: string;
  draftsDir?: string;
  webDistDir?: string;
  fixturesDir?: string;
  clock?: () => number;
  env?: ServerEnv;
  seedDemoIfEmpty?: boolean;
  loginFailureDelayMs?: number;
  visionParser?: VisionParserPort;
  homeAdviceGenerator?: HomeAdviceGeneratorPort;
  pushSender?: PushSenderPort;
  enableScheduler?: boolean;
  inlineSyncBudgetMs?: number;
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
  const draftsDir = path.resolve(
    options.draftsDir ?? path.join(dataDir, 'drafts'),
  );
  const webDistDir = options.webDistDir
    ? path.resolve(options.webDistDir)
    : undefined;

  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(draftsDir, { recursive: true });
  const db = new MenuDatabase(dbPath);

  const rawMaxDailyParses = Number(readTrimmedEnv(env, 'MAX_DAILY_PARSES'));
  const maxDailyParses =
    Number.isInteger(rawMaxDailyParses) && rawMaxDailyParses >= 1
      ? rawMaxDailyParses
      : DEFAULT_MAX_DAILY_PARSES;

  const draftStore = new DraftStore({
    menuDb: db,
    draftsDir,
    uploadsDir,
    maxDailyParses,
  });
  draftStore.purgeExpiredDrafts(clock());

  const visionParser = options.visionParser ?? createVisionParserFromEnv(env);
  const homeAdviceGenerator =
    options.homeAdviceGenerator ?? createHomeAdviceGeneratorFromEnv(env);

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

  const pushEngine = new PushEngine({
    db,
    env,
    familyPasscode: security.familyPasscode,
    clock,
    sender: options.pushSender,
  });

  if (options.enableScheduler) {
    pushEngine.startScheduler();
  }

  const adminModule = createAdminRoutes({
    db,
    uploadsDir,
    security,
    draftStore,
    visionParser,
    homeAdviceGenerator,
    pushEngine,
    clock,
    loginFailureDelayMs,
    inlineSyncBudgetMs: options.inlineSyncBudgetMs,
  });

  const publicRoutes = createPublicRoutes({
    db,
    env,
    security,
    uploadsDir,
    clock,
    loginFailureDelayMs,
    isAdminAuthenticated: adminModule.isAdminAuthenticated,
  });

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
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      if (!db.healthCheck(new Date(clock()).toISOString())) {
        return c.json({ status: 'error', db: 'error' }, 503);
      }
      return c.json({ status: 'ok', db: 'ok' }, 200);
    })
    .route('/', publicRoutes)
    .route('/', adminModule.routes);

  registerStaticSpa(apiRoutes as unknown as Hono, webDistDir);

  return {
    app: apiRoutes,
    db,
    pushEngine,
    close: () => {
      adminModule.cancelBackgroundTasks();
      pushEngine.stopScheduler();
      db.close();
    },
  };
}

export type AppType = ReturnType<typeof createApp>['app'];
