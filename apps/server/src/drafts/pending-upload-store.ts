import crypto from 'node:crypto';

export interface PendingUploadedImage {
  bytes: Uint8Array;
  ext: 'jpg' | 'png' | 'webp';
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  targetWeekStart: string;
  hasExplicitWeekStart: boolean;
  expiresAtMs: number;
}

export interface StagePendingUploadInput {
  bytes: Uint8Array;
  ext: 'jpg' | 'png' | 'webp';
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  targetWeekStart: string;
  hasExplicitWeekStart: boolean;
}

export const DEFAULT_PENDING_UPLOAD_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_MAX_PENDING_UPLOADS = 16;

/**
 * Bounded in-memory TTL staging store for split image upload -> AI parse flows.
 * Evicts expired entries and oldest entries beyond `maxItems`.
 */
export class PendingUploadStore {
  private readonly items = new Map<string, PendingUploadedImage>();
  private readonly ttlMs: number;
  private readonly maxItems: number;

  constructor(options?: { ttlMs?: number; maxItems?: number }) {
    this.ttlMs = options?.ttlMs ?? DEFAULT_PENDING_UPLOAD_TTL_MS;
    this.maxItems = Math.max(1, options?.maxItems ?? DEFAULT_MAX_PENDING_UPLOADS);
  }

  prune(nowMs: number): void {
    for (const [key, item] of this.items.entries()) {
      if (item.expiresAtMs <= nowMs) {
        this.items.delete(key);
      }
    }
    while (this.items.size >= this.maxItems) {
      const oldestKey = this.items.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.items.delete(oldestKey);
    }
  }

  stage(input: StagePendingUploadInput, nowMs: number): string {
    this.prune(nowMs);
    const uploadId = crypto.randomUUID();
    this.items.set(uploadId, {
      ...input,
      expiresAtMs: nowMs + this.ttlMs,
    });
    return uploadId;
  }

  take(uploadId: string, nowMs: number): PendingUploadedImage | null {
    this.prune(nowMs);
    const pending = this.items.get(uploadId);
    if (!pending) {
      return null;
    }
    this.items.delete(uploadId);
    return pending;
  }
}
