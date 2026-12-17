import { hc } from 'hono/client';
import type { AppType } from '@kabu-menu/server';
import {
  FamilyPassRequiredResponseSchema,
  PublicBootstrapResponseSchema,
  PublicWeekResponseSchema,
  type ComplianceConfig,
  type PublicBootstrapResponse,
  type PublicWeekResponse,
} from '@kabu-menu/shared';

const client = hc<AppType>('/');

export type PublicBootstrapResult =
  | { status: 'ok'; data: PublicBootstrapResponse }
  | { status: 'family_pass_required'; compliance: ComplianceConfig };

export async function fetchPublicBootstrap(): Promise<PublicBootstrapResult> {
  const res = await client.api.public.bootstrap.$get();
  if ((res.status as number) === 401) {
    const raw: unknown = await res.json().catch(() => null);
    const parsed = FamilyPassRequiredResponseSchema.safeParse(raw);
    if (parsed.success) {
      return {
        status: 'family_pass_required',
        compliance: parsed.data.compliance,
      };
    }
  }
  if (!res.ok) {
    throw new Error(`加载食谱失败 (${res.status})`);
  }
  const data = await res.json();
  return {
    status: 'ok',
    data: PublicBootstrapResponseSchema.parse(data),
  };
}

export async function fetchPublicWeek(
  weekStart: string,
): Promise<PublicWeekResponse> {
  const res = await client.api.public.weeks[':weekStart'].$get({
    param: { weekStart },
  });
  if (!res.ok) {
    throw new Error(`加载周食谱失败 (${res.status})`);
  }
  const data = await res.json();
  return PublicWeekResponseSchema.parse(data);
}

export async function submitFamilyPasscode(passcode: string): Promise<void> {
  const res = await fetch('/api/public/family-pass', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ passcode }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | { error?: string }
      | null;
    throw new Error(body?.error ?? `验证失败 (${res.status})`);
  }
}
