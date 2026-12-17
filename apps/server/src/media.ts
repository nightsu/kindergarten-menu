import fs from 'node:fs';
import path from 'node:path';
import type { Context } from 'hono';
import type {
  AdminWeekPublishResponse,
  AdminWeekResponse,
} from '@kabu-menu/shared';
import type { SupportedImageMimeType } from './ai/vision-parser.js';
import type { PushEngine } from './push/engine.js';

export const IMAGE_FILENAME_RE =
  /^[a-zA-Z0-9_-]+\.[a-f0-9]{8}\.(jpg|jpeg|png|webp)$/;

export const IMAGE_SANDBOX_CSP = "default-src 'none'; img-src 'self'; sandbox";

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

export interface DetectedImageInfo {
  mimeType: SupportedImageMimeType;
  ext: 'jpg' | 'png' | 'webp';
}

/**
 * Inspects real leading binary magic bytes for JPEG, PNG, or WebP.
 * Never trusts file extensions or client-supplied Content-Type headers.
 */
export function detectImageMagicBytes(
  bytes: Uint8Array,
): DetectedImageInfo | null {
  if (bytes.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }

  // WebP: RIFF .... WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }

  return null;
}

export function isSafeMediaFilename(filename: string): boolean {
  return IMAGE_FILENAME_RE.test(filename);
}

export function getContentTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPE_BY_EXT[ext] ?? 'application/octet-stream';
}

/**
 * Resolves a filename or relative path strictly within baseDir, returning null
 * if the path escapes baseDir or does not exist as a regular file.
 */
export function resolveSafeFileInDir(
  baseDir: string,
  relativePath: string,
): string | null {
  const resolvedBase = path.resolve(baseDir);
  const candidate = path.resolve(resolvedBase, relativePath);
  const isInside =
    candidate === resolvedBase ||
    candidate.startsWith(`${resolvedBase}${path.sep}`);
  if (!isInside || !fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    return null;
  }
  return candidate;
}

export function sendSandboxedImage(
  c: Context,
  filePath: string,
  cacheControl: string,
) {
  const bytes = fs.readFileSync(filePath);
  c.header('Content-Type', getContentTypeForPath(filePath));
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Content-Security-Policy', IMAGE_SANDBOX_CSP);
  c.header('Cache-Control', cacheControl);
  return c.body(bytes, 200);
}

export function buildRequestOrigin(c: Context): string {
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
  const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
  if (forwardedProto && forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  try {
    return new URL(c.req.url).origin;
  } catch {
    return '';
  }
}

/**
 * Reads a bounded request body up to maxBytes so oversized uploads are rejected
 * with 413 before buffering arbitrarily large payloads or invoking AI.
 */
export async function readBoundedRequestBuffer(
  c: Context,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  const contentLengthHeader = c.req.header('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false };
    }
  }

  const stream = c.req.raw.body;
  if (!stream) {
    return { ok: true, bytes: new Uint8Array(0) };
  }

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

export function extractPublishPayload(rawBody: unknown): {
  pushImmediately: boolean;
  weekCandidate: unknown;
} {
  if (
    rawBody &&
    typeof rawBody === 'object' &&
    'pushImmediately' in rawBody
  ) {
    const { pushImmediately: rawFlag, ...rest } = rawBody as Record<
      string,
      unknown
    >;
    return {
      pushImmediately: rawFlag === true,
      weekCandidate: rest,
    };
  }
  return {
    pushImmediately: false,
    weekCandidate: rawBody,
  };
}

export async function respondWithPublishedWeek(
  c: Context,
  baseResponse: AdminWeekResponse,
  pushImmediately: boolean,
  pushEngine: PushEngine,
) {
  if (!pushImmediately) {
    return c.json(baseResponse, 200);
  }
  const pushDispatch = await pushEngine.sendImmediateTomorrowPreview(
    buildRequestOrigin(c) || undefined,
  );
  const publishResponse: AdminWeekPublishResponse = {
    ...baseResponse,
    pushDispatch,
  };
  return c.json(publishResponse, 200);
}
