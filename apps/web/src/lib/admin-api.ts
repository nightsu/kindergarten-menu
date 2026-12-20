import {
  AdminBootstrapResponseSchema,
  AdminDraftsListResponseSchema,
  AdminSessionResponseSchema,
  AdminWeekPublishResponseSchema,
  AdminWeekResponseSchema,
  DietarySyncSummarySchema,
  MenuDraftResponseSchema,
  MenuWeekSchema,
  PublicSettingsSchema,
  PushDispatchResponseSchema,
  PushSettingsSchema,
  type AdminBootstrapResponse,
  type AdminDraftsListResponse,
  type AdminSessionResponse,
  type AdminWeekPublishResponse,
  type AdminWeekResponse,
  type DietarySyncSummary,
  type MenuDraftResponse,
  type MenuWeek,
  type PublicSettings,
  type PushDispatchResponse,
  type PushSettings,
} from '@kabu-menu/shared';

export class AdminApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    status: number,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function parseError(res: Response, fallback: string): Promise<AdminApiError> {
  const retryAfterHeader = res.headers.get('retry-after');
  const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : null;
  const body = (await res.json().catch(() => null)) as
    | {
        error?: string;
        retryAfterSeconds?: number;
        issues?: Array<{ path: string; message: string }>;
      }
    | null;

  let message = body?.error ?? `${fallback} (${res.status})`;
  if (body?.issues && body.issues.length > 0) {
    const first = body.issues[0];
    if (first) {
      message = `${message}：${first.path ? `${first.path} ` : ''}${first.message}`;
    }
  }

  return new AdminApiError(
    message,
    res.status,
    body?.retryAfterSeconds ??
      (retryAfterSeconds && Number.isFinite(retryAfterSeconds)
        ? retryAfterSeconds
        : null),
  );
}

export async function fetchAdminSession(): Promise<AdminSessionResponse> {
  const res = await fetch('/api/admin/session', {
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw await parseError(res, '检查登录状态失败');
  }
  return AdminSessionResponseSchema.parse(await res.json());
}

export async function loginAdmin(password: string): Promise<AdminSessionResponse> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    throw await parseError(res, '登录失败');
  }
  return AdminSessionResponseSchema.parse(await res.json());
}

export async function logoutAdmin(revokeAll = false): Promise<void> {
  const res = await fetch('/api/admin/logout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Request': '1',
    },
    body: JSON.stringify({ revokeAll }),
  });
  if (!res.ok && res.status !== 401) {
    throw await parseError(res, '退出登录失败');
  }
}

export async function fetchAdminBootstrap(): Promise<AdminBootstrapResponse> {
  const res = await fetch('/api/admin/bootstrap', {
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw await parseError(res, '加载后台数据失败');
  }
  return AdminBootstrapResponseSchema.parse(await res.json());
}

export async function saveAdminWeek(
  week: MenuWeek,
  options?: { pushImmediately?: boolean },
): Promise<AdminWeekPublishResponse> {
  const payload = options?.pushImmediately
    ? { ...week, pushImmediately: true }
    : week;
  const res = await fetch(
    `/api/admin/weeks/${encodeURIComponent(week.weekStart)}`,
    {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Request': '1',
      },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw await parseError(res, '保存食谱失败');
  }
  return AdminWeekPublishResponseSchema.parse(await res.json());
}

export async function deleteAdminWeek(weekStart: string): Promise<void> {
  const res = await fetch(
    `/api/admin/weeks/${encodeURIComponent(weekStart)}`,
    {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: {
        'X-Admin-Request': '1',
      },
    },
  );
  if (!res.ok) {
    throw await parseError(res, '删除周食谱失败');
  }
}

export async function rollbackAdminWeek(
  weekStart: string,
): Promise<AdminWeekResponse> {
  const res = await fetch(
    `/api/admin/weeks/${encodeURIComponent(weekStart)}/rollback`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'X-Admin-Request': '1',
      },
    },
  );
  if (!res.ok) {
    throw await parseError(res, '回滚失败');
  }
  return AdminWeekResponseSchema.parse(await res.json());
}

export async function saveAdminSettings(settings: PublicSettings): Promise<{
  settings: PublicSettings;
  dietarySync: DietarySyncSummary;
}> {
  const res = await fetch('/api/admin/settings', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Request': '1',
    },
    body: JSON.stringify(settings),
  });
  if (!res.ok) {
    throw await parseError(res, '保存站点设置失败');
  }
  const data = (await res.json()) as {
    settings: unknown;
    dietarySync?: unknown;
  };
  return {
    settings: PublicSettingsSchema.parse(data.settings),
    dietarySync: data.dietarySync
      ? DietarySyncSummarySchema.parse(data.dietarySync)
      : { triggered: false, updatedWeeks: 0, updatedDrafts: 0 },
  };
}

export async function fetchAdminDrafts(): Promise<AdminDraftsListResponse> {
  const res = await fetch('/api/admin/drafts', {
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw await parseError(res, '加载 AI 草稿列表失败');
  }
  return AdminDraftsListResponseSchema.parse(await res.json());
}

export async function uploadMenuImageForDraft(params: {
  blob: Blob;
  filename: string;
  weekStart?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<{
  uploadId: string;
  targetWeekStart: string;
  dailyQuota: AdminDraftsListResponse['dailyQuota'];
}> {
  const form = new FormData();
  form.append('file', params.blob, params.filename);
  if (params.weekStart) {
    form.append('weekStart', params.weekStart);
  }

  // Use XMLHttpRequest when available in browser for real byte-level upload progress (0% -> 100%)
  if (typeof XMLHttpRequest !== 'undefined') {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/drafts/upload');
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Admin-Request', '1');

      const onAbort = () => {
        xhr.abort();
        reject(new DOMException('Upload aborted', 'AbortError'));
      };
      if (params.signal) {
        if (params.signal.aborted) {
          onAbort();
          return;
        }
        params.signal.addEventListener('abort', onAbort, { once: true });
      }

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
          params.onProgress?.(pct);
        }
      };

      xhr.onerror = () => {
        params.signal?.removeEventListener('abort', onAbort);
        reject(new AdminApiError('网络连接异常，上传食谱图片失败', 0));
      };

      xhr.onload = () => {
        params.signal?.removeEventListener('abort', onAbort);
        type UploadResponsePayload = {
          uploadId?: string;
          targetWeekStart?: string;
          dailyQuota?: AdminDraftsListResponse['dailyQuota'];
          error?: string;
          retryAfterSeconds?: number;
        };
        let body: UploadResponsePayload | null = null;
        try {
          body = JSON.parse(xhr.responseText) as UploadResponsePayload;
        } catch {
          body = null;
        }

        if (xhr.status >= 200 && xhr.status < 300 && body?.uploadId && body.dailyQuota) {
          params.onProgress?.(100);
          resolve({
            uploadId: body.uploadId,
            targetWeekStart: body.targetWeekStart ?? '',
            dailyQuota: body.dailyQuota,
          });
          return;
        }

        const retryHeader = xhr.getResponseHeader('retry-after');
        const retrySecs = retryHeader ? Number(retryHeader) : null;
        reject(
          new AdminApiError(
            body?.error ?? `上传食谱图片失败 (${xhr.status})`,
            xhr.status,
            body?.retryAfterSeconds ??
              (retrySecs && Number.isFinite(retrySecs) ? retrySecs : null),
          ),
        );
      };

      xhr.send(form);
    });
  }

  const res = await fetch('/api/admin/drafts/upload', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-Admin-Request': '1' },
    body: form,
    signal: params.signal,
  });
  if (!res.ok) {
    throw await parseError(res, '上传食谱图片失败');
  }
  params.onProgress?.(100);
  return (await res.json()) as {
    uploadId: string;
    targetWeekStart: string;
    dailyQuota: AdminDraftsListResponse['dailyQuota'];
  };
}

export async function parseUploadedMenuImageToDraft(
  uploadId: string,
  options?: { asyncAdvice?: boolean },
): Promise<{
  draft: MenuDraftResponse;
  dailyQuota: AdminDraftsListResponse['dailyQuota'];
  adviceWarning?: string;
}> {
  const query = options?.asyncAdvice === false ? '?asyncAdvice=0' : '?asyncAdvice=1';
  const res = await fetch(
    `/api/admin/drafts/uploads/${encodeURIComponent(uploadId)}/parse${query}`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'X-Admin-Request': '1',
      },
    },
  );
  if (!res.ok) {
    throw await parseError(res, 'AI 识别食谱图失败');
  }
  const raw = (await res.json()) as {
    draft: unknown;
    dailyQuota: AdminDraftsListResponse['dailyQuota'];
    adviceWarning?: unknown;
  };
  const adviceWarning =
    typeof raw.adviceWarning === 'string' && raw.adviceWarning.trim().length > 0
      ? raw.adviceWarning.trim()
      : undefined;
  return {
    draft: MenuDraftResponseSchema.parse(raw.draft),
    dailyQuota: raw.dailyQuota,
    ...(adviceWarning ? { adviceWarning } : {}),
  };
}

export async function parseMenuImageToDraft(params: {
  blob: Blob;
  filename: string;
  weekStart?: string;
  asyncAdvice?: boolean;
}): Promise<{
  draft: MenuDraftResponse;
  dailyQuota: AdminDraftsListResponse['dailyQuota'];
  adviceWarning?: string;
}> {
  const form = new FormData();
  form.append('file', params.blob, params.filename);
  if (params.weekStart) {
    form.append('weekStart', params.weekStart);
  }
  if (params.asyncAdvice) {
    form.append('asyncAdvice', '1');
  }

  const res = await fetch('/api/admin/drafts/parse', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'X-Admin-Request': '1',
    },
    body: form,
  });
  if (!res.ok) {
    throw await parseError(res, 'AI 识别食谱图失败');
  }
  const raw = (await res.json()) as {
    draft: unknown;
    dailyQuota: AdminDraftsListResponse['dailyQuota'];
    adviceWarning?: unknown;
  };
  const adviceWarning =
    typeof raw.adviceWarning === 'string' && raw.adviceWarning.trim().length > 0
      ? raw.adviceWarning.trim()
      : undefined;
  return {
    draft: MenuDraftResponseSchema.parse(raw.draft),
    dailyQuota: raw.dailyQuota,
    ...(adviceWarning ? { adviceWarning } : {}),
  };
}

export async function deleteAdminDraft(draftId: string): Promise<void> {
  const res = await fetch(`/api/admin/drafts/${encodeURIComponent(draftId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: {
      'X-Admin-Request': '1',
    },
  });
  if (!res.ok) {
    throw await parseError(res, '删除草稿失败');
  }
}

export async function saveAdminPushSettings(
  pushSettings: PushSettings,
): Promise<PushSettings> {
  const res = await fetch('/api/admin/push-settings', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Request': '1',
    },
    body: JSON.stringify(pushSettings),
  });
  if (!res.ok) {
    throw await parseError(res, '保存推送设置失败');
  }
  const data = (await res.json()) as { pushSettings: unknown };
  return PushSettingsSchema.parse(data.pushSettings);
}

export async function sendAdminTestPush(): Promise<PushDispatchResponse> {
  const res = await fetch('/api/admin/push/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'X-Admin-Request': '1',
    },
  });
  if (!res.ok) {
    throw await parseError(res, '发送测试推送失败');
  }
  return PushDispatchResponseSchema.parse(await res.json());
}

export async function publishAdminDraft(
  draftId: string,
  week: MenuWeek,
  options?: { pushImmediately?: boolean },
): Promise<AdminWeekPublishResponse> {
  const payload = options?.pushImmediately
    ? { ...week, pushImmediately: true }
    : week;
  const res = await fetch(
    `/api/admin/drafts/${encodeURIComponent(draftId)}/publish`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Request': '1',
      },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw await parseError(res, '发布草稿失败');
  }
  return AdminWeekPublishResponseSchema.parse(await res.json());
}

export async function generateAdminHomeAdvice(week: MenuWeek): Promise<{
  week: MenuWeek;
  modelUsed: string;
}> {
  const res = await fetch('/api/admin/advice/generate', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Request': '1',
    },
    body: JSON.stringify({ week }),
  });
  if (!res.ok) {
    throw await parseError(res, '生成本周回家营养建议失败');
  }
  const raw = (await res.json()) as {
    week: unknown;
    modelUsed?: string;
  };
  return {
    week: MenuWeekSchema.parse(raw.week),
    modelUsed: raw.modelUsed ?? 'ai',
  };
}

export async function regeneratePublishedWeekAdvice(
  weekStart: string,
): Promise<AdminWeekResponse> {
  const res = await fetch(
    `/api/admin/weeks/${encodeURIComponent(weekStart)}/advice/regenerate`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'X-Admin-Request': '1',
      },
    },
  );
  if (!res.ok) {
    throw await parseError(res, '重算本周回家营养建议失败');
  }
  return AdminWeekResponseSchema.parse(await res.json());
}
