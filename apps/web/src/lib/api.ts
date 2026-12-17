import { hc } from 'hono/client';
import type { AppType } from '@kabu-menu/server';
import {
  PublicBootstrapResponseSchema,
  PublicWeekResponseSchema,
  type PublicBootstrapResponse,
  type PublicWeekResponse,
} from '@kabu-menu/shared';

const client = hc<AppType>('/');

export async function fetchPublicBootstrap(): Promise<PublicBootstrapResponse> {
  const res = await client.api.public.bootstrap.$get();
  if (!res.ok) {
    throw new Error(`加载食谱失败 (${res.status})`);
  }
  const data = await res.json();
  return PublicBootstrapResponseSchema.parse(data);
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
