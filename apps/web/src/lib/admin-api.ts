import {
  AdminBootstrapResponseSchema,
  AdminSessionResponseSchema,
  AdminWeekResponseSchema,
  PublicSettingsSchema,
  type AdminBootstrapResponse,
  type AdminSessionResponse,
  type AdminWeekResponse,
  type MenuWeek,
  type PublicSettings,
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
): Promise<AdminWeekResponse> {
  const res = await fetch(
    `/api/admin/weeks/${encodeURIComponent(week.weekStart)}`,
    {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Request': '1',
      },
      body: JSON.stringify(week),
    },
  );
  if (!res.ok) {
    throw await parseError(res, '保存食谱失败');
  }
  return AdminWeekResponseSchema.parse(await res.json());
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

export async function saveAdminSettings(
  settings: PublicSettings,
): Promise<PublicSettings> {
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
  const data = (await res.json()) as { settings: unknown };
  return PublicSettingsSchema.parse(data.settings);
}
