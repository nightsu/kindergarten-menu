import { BellRing, Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ActionButton } from '@/components/arc/action-button/action-button';
import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { Switch } from '@/components/arc/switch/switch';
import { TimePicker } from '@/components/arc/time-picker/time-picker';
import type {
  PushChannelStatus,
  PushDeliveryLogEntry,
  PushDispatchResponse,
  PushSettings,
} from '@kabu-menu/shared';
import styles from './AdminPushPanel.module.css';

interface AdminPushPanelProps {
  pushSettings: PushSettings;
  channelStatus: PushChannelStatus;
  recentLogs: PushDeliveryLogEntry[];
  familyPassEnabled: boolean;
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
  wxpusher: 'WxPusher',
};

export function AdminPushPanel({
  pushSettings,
  channelStatus,
  recentLogs,
  familyPassEnabled,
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

  const performSave = async () => {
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

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performSave();
  };

  const testTone = lastTestResult
    ? lastTestResult.results.some((r) => !r.ok && !r.skipped)
      ? 'danger'
      : 'success'
    : 'info';

  return (
    <div className={styles.stack}>
      <section aria-labelledby="push-readiness-heading" className={styles.section}>
        <div>
          <h2 id="push-readiness-heading" className={styles.sectionTitle}>
            推送通道就绪状态
          </h2>
          <p className={styles.sectionDesc}>
            通道凭据仅从服务器 .env 文件读取，页面全程脱敏展示
          </p>
        </div>

        <div className={styles.channelGrid}>
          <div className={styles.channelCard}>
            <div className={styles.channelHeader}>
              <span className={styles.channelName}>Bark (iPhone 锁屏推送)</span>
              <Badge
                tone={channelStatus.bark.configured ? 'success' : 'neutral'}
                dot
                pill
              >
                {channelStatus.bark.configured ? '已配置' : '未配置'}
              </Badge>
            </div>
            {channelStatus.bark.configured ? (
              <div className={styles.metaList}>
                <span>
                  设备数量：
                  <span className={styles.mono}>
                    {channelStatus.bark.deviceCount} 台 (
                    {channelStatus.bark.maskedKeys.join(', ')})
                  </span>
                </span>
                <span>
                  服务器：
                  <span className={styles.mono}>
                    {channelStatus.bark.serverUrl}
                  </span>
                </span>
                <span>
                  周日管理员提醒：
                  {channelStatus.bark.adminReminderReady
                    ? '已就绪'
                    : '未配置 BARK_ADMIN_KEYS'}
                </span>
              </div>
            ) : (
              <p className={styles.rowDesc}>
                尚未在服务器 .env 中配置 BARK_DEVICE_KEYS
              </p>
            )}
          </div>

          <div className={styles.channelCard}>
            <div className={styles.channelHeader}>
              <span className={styles.channelName}>WxPusher (多端客户端群发)</span>
              <Badge
                tone={channelStatus.wxpusher.configured ? 'success' : 'neutral'}
                dot
                pill
              >
                {channelStatus.wxpusher.configured ? '已配置' : '未配置'}
              </Badge>
            </div>
            {channelStatus.wxpusher.configured ? (
              <div className={styles.metaList}>
                <span>
                  AppToken：
                  <span className={styles.mono}>
                    {channelStatus.wxpusher.maskedAppToken}
                  </span>
                </span>
                <span>
                  Topic IDs：
                  <span className={styles.mono}>
                    {channelStatus.wxpusher.topicIds.join(', ')}
                  </span>
                </span>
              </div>
            ) : (
              <p className={styles.rowDesc}>
                尚未在服务器 .env 中配置 WXPUSHER_APP_TOKEN 与 WXPUSHER_TOPIC_IDS
              </p>
            )}
          </div>
        </div>

        {channelStatus.publicBaseUrl ? (
          <p className={styles.rowDesc}>
            推送通知深链域名：
            <span className={styles.mono}> {channelStatus.publicBaseUrl}</span>
          </p>
        ) : (
          <Alert tone="warning" title="未配置推送深链域名">
            建议在服务器 .env 中设置 PUBLIC_BASE_URL，确保点击锁屏通知可直接打开食谱网页。
          </Alert>
        )}
      </section>

      <form onSubmit={handleSubmit} className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>定时推送策略 (北京时间)</h2>
          <p className={styles.sectionDesc}>
            仅在明日有已发布食谱时推送，周五、周六及法定节假日前夜会自动静默跳过
          </p>
        </div>

        <div className={styles.timeGrid}>
          <TimePicker
            label="每日明日食谱预告时间"
            value={dailyPushTime}
            onChange={setDailyPushTime}
            minuteStep={15}
            format="24h"
            description="推荐设为放学后 18:00"
          />
          <TimePicker
            label="周日缺菜单提醒时间"
            value={sundayReminderTime}
            onChange={setSundayReminderTime}
            minuteStep={15}
            format="24h"
            description="周日晚若未上传下周食谱则提醒管理员"
          />
        </div>

        <div className={styles.group}>
          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-daily-push" className={styles.rowTitle}>
                启用每日晚间明日食谱预告
              </p>
              <p id="sw-daily-push-desc" className={styles.rowDesc}>
                每天按设定时间自动汇总明日五餐、今日已吃午晚餐与忌口预警
              </p>
            </div>
            <Switch
              aria-labelledby="sw-daily-push"
              aria-describedby="sw-daily-push-desc"
              checked={dailyPushEnabled}
              onCheckedChange={setDailyPushEnabled}
            />
          </div>

          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-bark" className={styles.rowTitle}>
                启用 Bark 通道
              </p>
              <p className={styles.rowDesc}>向已配置的 iPhone 设备发送锁屏通知</p>
            </div>
            <Switch
              aria-labelledby="sw-bark"
              checked={barkEnabled}
              onCheckedChange={setBarkEnabled}
            />
          </div>

          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-wxpusher" className={styles.rowTitle}>
                启用 WxPusher 通道
              </p>
              <p className={styles.rowDesc}>向已关注的主题订阅者群发排版卡片</p>
            </div>
            <Switch
              aria-labelledby="sw-wxpusher"
              checked={wxpusherEnabled}
              onCheckedChange={setWxpusherEnabled}
            />
          </div>

          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-sunday" className={styles.rowTitle}>
                启用周日缺菜单管理员提醒
              </p>
              <p className={styles.rowDesc}>
                仅发给 BARK_ADMIN_KEYS，不会打扰家里老人
              </p>
            </div>
            <Switch
              aria-labelledby="sw-sunday"
              checked={sundayReminderEnabled}
              onCheckedChange={setSundayReminderEnabled}
            />
          </div>

          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-family-link" className={styles.rowTitle}>
                推送链接自动附带家庭免密参数
              </p>
              <p className={styles.rowDesc}>
                {familyPassEnabled
                  ? '家人点击推送通知即可自动获得 365 天免密通行证'
                  : '当前未设置 FAMILY_PASSCODE，此开关暂不生效'}
              </p>
            </div>
            <Switch
              aria-labelledby="sw-family-link"
              checked={includeFamilyPassInLinks}
              onCheckedChange={setIncludeFamilyPassInLinks}
            />
          </div>
        </div>

        <div className={styles.actions}>
          <ActionButton
            label="保存推送设置"
            pendingLabel="正在保存"
            successLabel="已保存推送设置"
            onAction={performSave}
          />
          <Button
            type="button"
            variant="secondary"
            loading={testing}
            onClick={() => void onSendTest()}
          >
            <Send
              size={15}
              strokeWidth={1.75}
              aria-hidden="true"
              className={styles.buttonIcon}
            />
            发送测试推送
          </Button>
        </div>

        {lastTestResult ? (
          <Alert
            tone={testTone}
            title={`测试推送结果${lastTestResult.targetDate ? ` (${lastTestResult.targetDate})` : ''}`}
          >
            {lastTestResult.results
              .map(
                (item) =>
                  `${CHANNEL_LABELS[item.channel]}：${item.ok ? '成功' : item.skipped ? '已跳过' : '失败'} (${item.detail})`,
              )
              .join('；')}
          </Alert>
        ) : null}
      </form>

      <section aria-labelledby="push-logs-heading" className={styles.section}>
        <div>
          <h2 id="push-logs-heading" className={styles.sectionTitle}>
            最近推送记录
          </h2>
          <p className={styles.sectionDesc}>保留最近 10 条投递记录（不含敏感凭据）</p>
        </div>

        {recentLogs.length === 0 ? (
          <EmptyState
            icon={<BellRing size={22} strokeWidth={1.75} />}
            title="暂无推送记录"
            description="点击上方的「发送测试推送」，即可验证手机锁屏与卡片通知是否畅通。"
          />
        ) : (
          <ul className={styles.logList}>
            {recentLogs.map((log) => (
              <li key={log.id} className={styles.logItem}>
                <div>
                  <div className={styles.logMeta}>
                    <span className={styles.mono}>{log.targetDate}</span>
                    <Badge size="sm" tone="neutral">
                      {CHANNEL_LABELS[log.channel]}
                    </Badge>
                    <span>{TRIGGER_LABELS[log.triggerType]}</span>
                  </div>
                  {log.detail ? (
                    <p className={styles.logDetail}>{log.detail}</p>
                  ) : null}
                </div>
                <Badge
                  tone={log.status === 'sent' ? 'success' : 'danger'}
                  pill
                >
                  {log.status === 'sent' ? '已发送' : '失败'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
