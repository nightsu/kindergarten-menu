import { useState, type FormEvent } from 'react';
import type {
  PushChannelStatus,
  PushDeliveryLogEntry,
  PushDispatchResponse,
  PushSettings,
} from '@kabu-menu/shared';

interface AdminPushPanelProps {
  pushSettings: PushSettings;
  channelStatus: PushChannelStatus;
  recentLogs: PushDeliveryLogEntry[];
  familyPassEnabled: boolean;
  saving: boolean;
  testing: boolean;
  lastTestResult: PushDispatchResponse | null;
  onSave: (settings: PushSettings) => Promise<void>;
  onSendTest: () => Promise<void>;
}

const TRIGGER_LABELS: Record<PushDeliveryLogEntry['triggerType'], string> = {
  daily_preview: '每日定时预告',
  missing_upload_reminder: '周日缺菜单提醒',
  manual_test: '手动测试',
  publish_immediate: '发布后立即推送',
};

const CHANNEL_LABELS: Record<PushDeliveryLogEntry['channel'], string> = {
  bark: 'Bark (iPhone)',
  wxpusher: 'WxPusher (微信)',
};

export function AdminPushPanel({
  pushSettings,
  channelStatus,
  recentLogs,
  familyPassEnabled,
  saving,
  testing,
  lastTestResult,
  onSave,
  onSendTest,
}: AdminPushPanelProps) {
  const [dailyPushEnabled, setDailyPushEnabled] = useState(
    pushSettings.dailyPushEnabled,
  );
  const [dailyPushTime, setDailyPushTime] = useState(
    pushSettings.dailyPushTime,
  );
  const [barkEnabled, setBarkEnabled] = useState(pushSettings.barkEnabled);
  const [wxpusherEnabled, setWxpusherEnabled] = useState(
    pushSettings.wxpusherEnabled,
  );
  const [sundayReminderEnabled, setSundayReminderEnabled] = useState(
    pushSettings.sundayReminderEnabled,
  );
  const [sundayReminderTime, setSundayReminderTime] = useState(
    pushSettings.sundayReminderTime,
  );
  const [includeFamilyPassInLinks, setIncludeFamilyPassInLinks] = useState(
    pushSettings.includeFamilyPassInLinks,
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await onSave({
      dailyPushEnabled,
      dailyPushTime,
      barkEnabled,
      wxpusherEnabled,
      sundayReminderEnabled,
      sundayReminderTime,
      includeFamilyPassInLinks,
    });
  };

  return (
    <div className="space-y-4">
      {/* Masked Channel Readiness Cards */}
      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <h2 className="text-[16px] font-bold text-ink">
          推送通道就绪状态（凭据仅从 .env 读取，脱敏展示）
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-paper p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold text-ink">
                Bark（iPhone 锁屏推送）
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  channelStatus.bark.configured
                    ? 'bg-warmbg text-warmtext'
                    : 'border border-line bg-card text-muted'
                }`}
              >
                {channelStatus.bark.configured ? '已配置' : '未配置'}
              </span>
            </div>
            {channelStatus.bark.configured ? (
              <div className="mt-1.5 space-y-1 text-[12px] text-muted">
                <p>
                  已配置 {channelStatus.bark.deviceCount} 台 iPhone 设备：
                  <span className="font-mono text-ink">
                    {channelStatus.bark.maskedKeys.join('、')}
                  </span>
                </p>
                <p className="truncate font-mono text-[11px]">
                  服务：{channelStatus.bark.serverUrl}
                </p>
                <p>
                  周日管理员提醒：
                  {channelStatus.bark.adminReminderReady
                    ? `就绪（${channelStatus.bark.maskedAdminKeys.join('、')}）`
                    : '未配置'}
                </p>
              </div>
            ) : (
              <p className="mt-1.5 text-[12px] text-muted">
                未在 .env 配置 BARK_DEVICE_KEYS
              </p>
            )}
          </div>

          <div className="rounded-xl border border-line bg-paper p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold text-ink">
                WxPusher（微信主题群发）
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  channelStatus.wxpusher.configured
                    ? 'bg-warmbg text-warmtext'
                    : 'border border-line bg-card text-muted'
                }`}
              >
                {channelStatus.wxpusher.configured ? '已配置' : '未配置'}
              </span>
            </div>
            {channelStatus.wxpusher.configured ? (
              <div className="mt-1.5 space-y-1 text-[12px] text-muted">
                <p>
                  AppToken：
                  <span className="font-mono text-ink">
                    {channelStatus.wxpusher.maskedAppToken}
                  </span>
                </p>
                <p>
                  Topic IDs：
                  <span className="font-mono text-ink">
                    {channelStatus.wxpusher.topicIds.join(', ')}
                  </span>
                </p>
              </div>
            ) : (
              <p className="mt-1.5 text-[12px] text-muted">
                未在 .env 配置 WXPUSHER_APP_TOKEN / WXPUSHER_TOPIC_IDS
              </p>
            )}
          </div>
        </div>
        {channelStatus.publicBaseUrl ? (
          <p className="mt-2.5 text-[12px] text-muted">
            推送跳转域名：
            <span className="font-mono text-ink">
              {channelStatus.publicBaseUrl}
            </span>
          </p>
        ) : (
          <p className="mt-2.5 text-[12px] text-muted">
            提示：建议在 .env 配置 PUBLIC_BASE_URL 以确保定时推送包含完整可点击链接。
          </p>
        )}
      </section>

      {/* Schedule & Toggle Settings */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-3.5 rounded-2xl border border-line bg-card p-4 shadow-sm"
      >
        <h2 className="text-[16px] font-bold text-ink">
          定时推送策略（Asia/Shanghai）
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3.5 py-2.5">
          <div>
            <p className="text-[14px] font-semibold text-ink">
              每日晚间明日食谱预告
            </p>
            <p className="text-[12px] text-muted">
              仅当明日有已发布食谱时发送，周五/周六及节假日前夜自动静默跳过
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <input
              type="time"
              aria-label="每日推送时间"
              value={dailyPushTime}
              onChange={(e) => setDailyPushTime(e.target.value)}
              className="rounded-lg border border-line bg-card px-2.5 py-1 font-mono text-[14px] text-ink outline-none focus:border-accent"
            />
            <input
              type="checkbox"
              checked={dailyPushEnabled}
              onChange={(e) => setDailyPushEnabled(e.target.checked)}
              className="h-5 w-5 accent-accent"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-line bg-paper px-3.5 py-2.5">
            <span className="text-[14px] font-medium text-ink">
              启用 Bark 推送
            </span>
            <input
              type="checkbox"
              checked={barkEnabled}
              onChange={(e) => setBarkEnabled(e.target.checked)}
              className="h-5 w-5 accent-accent"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-line bg-paper px-3.5 py-2.5">
            <span className="text-[14px] font-medium text-ink">
              启用 WxPusher 推送
            </span>
            <input
              type="checkbox"
              checked={wxpusherEnabled}
              onChange={(e) => setWxpusherEnabled(e.target.checked)}
              className="h-5 w-5 accent-accent"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3.5 py-2.5">
          <div>
            <p className="text-[14px] font-semibold text-ink">
              周日缺菜单管理员提醒（仅 Bark）
            </p>
            <p className="text-[12px] text-muted">
              若周日晚仍未发布下周一食谱，仅向管理员 Bark 发送上传提醒
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <input
              type="time"
              aria-label="周日提醒时间"
              value={sundayReminderTime}
              onChange={(e) => setSundayReminderTime(e.target.value)}
              className="rounded-lg border border-line bg-card px-2.5 py-1 font-mono text-[14px] text-ink outline-none focus:border-accent"
            />
            <input
              type="checkbox"
              checked={sundayReminderEnabled}
              onChange={(e) => setSundayReminderEnabled(e.target.checked)}
              className="h-5 w-5 accent-accent"
            />
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3.5 py-2.5">
          <div>
            <p className="text-[14px] font-semibold text-ink">
              推送链接携带家庭免密参数（&amp;k=）
            </p>
            <p className="text-[12px] text-muted">
              {familyPassEnabled
                ? '开启后，家人点击推送通知即可自动写入免密 Cookie 无需输入口令'
                : '当前未启用 FAMILY_PASSCODE，此开关暂不生效'}
            </p>
          </div>
          <input
            type="checkbox"
            checked={includeFamilyPassInLinks}
            onChange={(e) => setIncludeFamilyPassInLinks(e.target.checked)}
            className="h-5 w-5 accent-accent"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-accent px-4 py-2.5 text-[14px] font-semibold text-white transition-opacity disabled:opacity-50"
          >
            {saving ? '保存中…' : '保存推送设置'}
          </button>
          <button
            type="button"
            disabled={testing}
            onClick={() => void onSendTest()}
            className="rounded-xl border border-line bg-warmbg px-4 py-2.5 text-[14px] font-semibold text-warmtext hover:bg-orange hover:text-white disabled:opacity-50"
          >
            {testing ? '发送中…' : '🔔 立即发送测试推送'}
          </button>
        </div>

        {lastTestResult ? (
          <div className="rounded-xl border border-line bg-paper p-3 text-[13px]">
            <p className="font-semibold text-ink">
              测试推送结果
              {lastTestResult.targetDate ? `（${lastTestResult.targetDate}）` : ''}
            </p>
            <ul className="mt-1.5 space-y-1">
              {lastTestResult.results.map((item) => (
                <li
                  key={item.channel}
                  className={
                    item.ok
                      ? 'text-warmtext'
                      : item.skipped
                        ? 'text-muted'
                        : 'text-accent'
                  }
                >
                  {CHANNEL_LABELS[item.channel]}：
                  {item.ok ? '成功' : item.skipped ? '跳过' : '失败'} —{' '}
                  {item.detail}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </form>

      {/* Recent Push Delivery Logs */}
      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <h2 className="text-[16px] font-bold text-ink">
          最近推送记录（最近 10 条）
        </h2>
        {recentLogs.length === 0 ? (
          <p className="mt-2 text-[13px] text-muted">暂无推送记录</p>
        ) : (
          <ul className="mt-2.5 divide-y divide-line text-[13px]">
            {recentLogs.map((log) => (
              <li
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-semibold text-ink">
                      {log.targetDate}
                    </span>
                    <span className="rounded bg-paper px-1.5 py-0.5 text-[11px] text-muted">
                      {CHANNEL_LABELS[log.channel]}
                    </span>
                    <span className="text-[12px] text-muted">
                      {TRIGGER_LABELS[log.triggerType]}
                    </span>
                  </div>
                  {log.detail ? (
                    <p className="text-[12px] text-muted">{log.detail}</p>
                  ) : null}
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    log.status === 'sent'
                      ? 'bg-warmbg text-warmtext'
                      : 'border border-alertborder bg-alertbg text-accent'
                  }`}
                >
                  {log.status === 'sent' ? '已发送' : '失败'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
