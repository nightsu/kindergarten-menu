export interface BarkPushPayload {
  serverUrl: string;
  deviceKeys: readonly string[];
  title: string;
  subtitle?: string;
  body: string;
  group: string;
  url?: string;
}

export interface PushSendResult {
  ok: boolean;
  detail: string;
}

export interface PushSenderPort {
  sendBark(payload: BarkPushPayload): Promise<PushSendResult>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export function createHttpPushSender(
  fetchImpl: FetchLike = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): PushSenderPort {
  return {
    async sendBark(payload: BarkPushPayload): Promise<PushSendResult> {
      if (payload.deviceKeys.length === 0) {
        return { ok: false, detail: '未配置 Bark 设备 Key' };
      }

      const endpoint = `${payload.serverUrl.replace(/\/+$/, '')}/push`;
      let successCount = 0;
      const errors: string[] = [];

      for (const deviceKey of payload.deviceKeys) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetchImpl(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({
              device_key: deviceKey,
              title: payload.title,
              ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
              body: payload.body,
              group: payload.group,
              ...(payload.url ? { url: payload.url } : {}),
            }),
            signal: controller.signal,
          });

          const json = (await res.json().catch(() => null)) as {
            code?: number;
            message?: string;
          } | null;

          if (
            res.ok &&
            (json === null || json.code === undefined || json.code === 200)
          ) {
            successCount += 1;
          } else {
            errors.push(
              `HTTP ${res.status}${json?.message ? `: ${json.message}` : ''}`,
            );
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : 'Bark 请求失败');
        } finally {
          clearTimeout(timer);
        }
      }

      if (successCount === payload.deviceKeys.length) {
        return {
          ok: true,
          detail: `已送达 ${successCount}/${payload.deviceKeys.length} 台 iOS 设备`,
        };
      }
      if (successCount > 0) {
        return {
          ok: false,
          detail: `部分失败：仅送达 ${successCount}/${payload.deviceKeys.length} 台设备（失败：${errors.join('；')}）`,
        };
      }
      return {
        ok: false,
        detail: `Bark 推送失败：${errors.join('；')}`,
      };
    },
  };
}
