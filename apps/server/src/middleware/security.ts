import crypto from 'node:crypto';
import type { Context } from 'hono';

export type ServerEnv = Record<string, string | undefined>;

export interface SecurityConfig {
  isProduction: boolean;
  adminPassword: string;
  sessionSecret: string;
  familyPasscode: string | null;
  shortcutDraftToken: string | null;
  trustProxy: boolean;
}

const DEV_FALLBACK_ADMIN_PASSWORD = 'dev-admin-password-change-me';
const DEV_FALLBACK_SESSION_SECRET =
  'dev-session-secret-change-me-32-chars-minimum-0000';

export const ADMIN_COOKIE_NAME = 'kabu_admin_session';
export const FAMILY_COOKIE_NAME = 'kabu_family_pass';

export const ADMIN_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const FAMILY_PASS_TTL_SECONDS = 365 * 24 * 60 * 60; // 365 days

export function readTrimmedEnv(env: ServerEnv, key: string): string | null {
  const val = env[key]?.trim();
  return val ? val : null;
}

export function resolveSecurityConfig(env: ServerEnv): SecurityConfig {
  const isProduction = env['NODE_ENV'] === 'production';
  const rawAdminPassword = env['ADMIN_PASSWORD'] ?? '';
  const rawSessionSecret = env['SESSION_SECRET'] ?? '';

  if (isProduction) {
    if (rawAdminPassword.length < 10) {
      throw new Error(
        'Production boot failed: ADMIN_PASSWORD must be set and at least 10 characters long.',
      );
    }
    if (rawSessionSecret.length < 32) {
      throw new Error(
        'Production boot failed: SESSION_SECRET must be set and at least 32 characters long.',
      );
    }
  }

  return {
    isProduction,
    adminPassword: rawAdminPassword || DEV_FALLBACK_ADMIN_PASSWORD,
    sessionSecret: rawSessionSecret || DEV_FALLBACK_SESSION_SECRET,
    familyPasscode: readTrimmedEnv(env, 'FAMILY_PASSCODE'),
    shortcutDraftToken: readTrimmedEnv(env, 'SHORTCUT_DRAFT_TOKEN'),
    trustProxy: env['TRUST_PROXY'] === 'true',
  };
}

export function sha256Buffer(input: string): Buffer {
  return crypto.createHash('sha256').update(input, 'utf8').digest();
}

export function sha256Hex(input: string): string {
  return sha256Buffer(input).toString('hex');
}

export function constantTimeEqualString(a: string, b: string): boolean {
  const hashA = sha256Buffer(a);
  const hashB = sha256Buffer(b);
  return crypto.timingSafeEqual(hashA, hashB);
}

export function deriveAdminSigningKey(
  sessionSecret: string,
  adminPassword: string,
  sessionVersion: number,
): Buffer {
  return sha256Buffer(
    `${sessionSecret}:${sha256Hex(adminPassword)}:${sessionVersion}`,
  );
}

export function deriveFamilySigningKey(
  sessionSecret: string,
  familyPasscode: string,
): Buffer {
  return sha256Buffer(`${sessionSecret}:family:${sha256Hex(familyPasscode)}`);
}

interface SignedTokenPayload {
  iat: number;
  exp: number;
}

export function createSignedToken(
  key: Buffer,
  nowMs: number,
  ttlSeconds: number,
): string {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ iat, exp }), 'utf8').toString(
    'base64url',
  );
  const sigB64 = crypto
    .createHmac('sha256', key)
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

export function verifySignedToken(
  token: string | undefined,
  key: Buffer,
  nowMs: number,
): SignedTokenPayload | null {
  if (!token) {
    return null;
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== token.lastIndexOf('.')) {
    return null;
  }
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) {
    return null;
  }

  const expectedSig = crypto
    .createHmac('sha256', key)
    .update(payloadB64, 'utf8')
    .digest();

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }

  if (
    actualSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(actualSig, expectedSig)
  ) {
    return null;
  }

  try {
    const raw: unknown = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    );
    if (
      typeof raw !== 'object' ||
      raw === null ||
      typeof (raw as { iat?: unknown }).iat !== 'number' ||
      typeof (raw as { exp?: unknown }).exp !== 'number'
    ) {
      return null;
    }
    const payload = raw as SignedTokenPayload;
    const nowSec = Math.floor(nowMs / 1000);
    if (payload.exp <= nowSec) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) {
    return result;
  }
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (name) {
      result[name] = value;
    }
  }
  return result;
}

export interface CookieSerializeOptions {
  path: string;
  maxAge: number;
  sameSite: 'Strict' | 'Lax';
  secure: boolean;
}

export function serializeCookie(
  name: string,
  value: string,
  options: CookieSerializeOptions,
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${Math.max(0, Math.floor(options.maxAge))}`,
    'HttpOnly',
    `SameSite=${options.sameSite}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function isSecureRequest(c: Context, isProduction: boolean): boolean {
  if (isProduction) {
    return true;
  }
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
  if (proto === 'https') {
    return true;
  }
  return c.req.url.startsWith('https://');
}

export function extractClientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const realIp = c.req.header('x-real-ip')?.split(',')[0]?.trim();
    if (realIp) {
      return realIp;
    }
  }
  const envAny = c.env as
    | { incoming?: { socket?: { remoteAddress?: string } } }
    | undefined;
  const socketIp = envAny?.incoming?.socket?.remoteAddress?.trim();
  if (socketIp) {
    return socketIp;
  }
  return 'local';
}

export function sanitizeSafeLocalPath(pathname: string): string {
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\')) {
    return '/';
  }
  return pathname;
}

export interface DualLayerRateLimiterOptions {
  perIpMaxFailures: number;
  perIpWindowMs: number;
  globalMaxFailures: number;
  globalWindowMs: number;
  clock: () => number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
  scope?: 'ip' | 'global';
}

const MAX_TRACKED_IPS = 2048;

export class DualLayerRateLimiter {
  private readonly perIpFailures = new Map<string, number[]>();
  private globalFailures: number[] = [];
  private readonly opts: DualLayerRateLimiterOptions;

  constructor(options: DualLayerRateLimiterOptions) {
    this.opts = options;
  }

  private prune(timestamps: number[], windowMs: number, nowMs: number): number[] {
    const cutoff = nowMs - windowMs;
    return timestamps.filter((t) => t > cutoff);
  }

  private sweepStaleIps(nowMs: number): void {
    for (const [key, timestamps] of this.perIpFailures.entries()) {
      const active = this.prune(timestamps, this.opts.perIpWindowMs, nowMs);
      if (active.length === 0) {
        this.perIpFailures.delete(key);
      } else {
        this.perIpFailures.set(key, active);
      }
    }
    while (this.perIpFailures.size > MAX_TRACKED_IPS) {
      const oldestKey = this.perIpFailures.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.perIpFailures.delete(oldestKey);
    }
  }

  check(ip: string): RateLimitCheckResult {
    const nowMs = this.opts.clock();
    this.globalFailures = this.prune(
      this.globalFailures,
      this.opts.globalWindowMs,
      nowMs,
    );

    if (this.globalFailures.length >= this.opts.globalMaxFailures) {
      const oldest = this.globalFailures[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldest + this.opts.globalWindowMs - nowMs);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        scope: 'global',
      };
    }

    const existing = this.prune(
      this.perIpFailures.get(ip) ?? [],
      this.opts.perIpWindowMs,
      nowMs,
    );
    if (existing.length > 0) {
      this.perIpFailures.set(ip, existing);
    } else {
      this.perIpFailures.delete(ip);
    }

    if (existing.length >= this.opts.perIpMaxFailures) {
      const oldest = existing[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldest + this.opts.perIpWindowMs - nowMs);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        scope: 'ip',
      };
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordFailure(ip: string): void {
    const nowMs = this.opts.clock();
    this.globalFailures = this.prune(
      this.globalFailures,
      this.opts.globalWindowMs,
      nowMs,
    );
    this.globalFailures.push(nowMs);

    const existing = this.prune(
      this.perIpFailures.get(ip) ?? [],
      this.opts.perIpWindowMs,
      nowMs,
    );
    this.perIpFailures.delete(ip);
    existing.push(nowMs);
    this.perIpFailures.set(ip, existing);
    if (this.perIpFailures.size > MAX_TRACKED_IPS) {
      this.sweepStaleIps(nowMs);
    }
  }

  /** Alias for quota-based endpoints where every accepted call consumes a slot. */
  recordAttempt(ip: string): void {
    this.recordFailure(ip);
  }

  resetIp(ip: string): void {
    this.perIpFailures.delete(ip);
  }
}

export function verifyCsrfHeaders(c: Context): { ok: true } | { ok: false; reason: string } {
  const adminHeader = c.req.header('x-admin-request');
  if (adminHeader !== '1') {
    return { ok: false, reason: 'Missing required X-Admin-Request header' };
  }

  const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return {
      ok: false,
      reason: `Rejected Sec-Fetch-Site: ${secFetchSite}`,
    };
  }

  return { ok: true };
}

export async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}
