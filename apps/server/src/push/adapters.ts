export interface BarkPushPayload {
  serverUrl: string;
  deviceKeys: readonly string[];
  title: string;
  body: string;
  group: string;
  url?: string;
}

export interface WxPusherPayload {
  appToken: string;
  topicIds: readonly number[];
  summary: string;
  content: string;
  contentType: 2 | 3;
  url?: string;
}

export interface PushSendResult {
  ok: boolean;
  detail: string;
}

export interface PushSenderPort {
  sendBark(payload: BarkPushPayload): Promise<PushSendResult>;
  sendWxPusher(payload: WxPusherPayload): Promise<PushSendResult>;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const WXPUSHER_SEND_URL = 'https://wxpusher.zjiecode.com/api/send/message';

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

          if (res.ok && (json === null || json.code === undefined || json.code === 200)) {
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

    async sendWxPusher(payload: WxPusherPayload): Promise<PushSendResult> {
      if (!payload.appToken || payload.topicIds.length === 0) {
        return { ok: false, detail: '未配置 WxPusher AppToken 或 Topic IDs' };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(WXPUSHER_SEND_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({
            appToken: payload.appToken,
            content: payload.content,
            summary: payload.summary.slice(0, 90),
            contentType: payload.contentType,
            topicIds: [...payload.topicIds],
            ...(payload.url ? { url: payload.url } : {}),
          }),
          signal: controller.signal,
        });

        const json = (await res.json().catch(() => null)) as {
          code?: number;
          msg?: string;
        } | null;

        if (res.ok && json?.code === 1000) {
          return {
            ok: true,
            detail: `已群发至 ${payload.topicIds.length} 个微信主题`,
          };
        }

        return {
          ok: false,
          detail: `WxPusher 推送失败：HTTP ${res.status}${json?.code !== undefined ? ` (code=${json.code})` : ''}${json?.msg ? ` ${json.msg}` : ''}`,
        };
      } catch (err) {
        return {
          ok: false,
          detail: `WxPusher 请求失败：${err instanceof Error ? err.message : String(err)}`,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
