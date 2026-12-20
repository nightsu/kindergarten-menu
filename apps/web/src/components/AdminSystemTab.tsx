import { BellRing, Link2, Send } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ActionButton } from '@/components/arc/action-button/action-button';
import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { CopyButton } from '@/components/arc/copy-button/copy-button';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { Input } from '@/components/arc/input/input';
import { NumberField } from '@/components/arc/number-field/number-field';
import { Switch } from '@/components/arc/switch/switch';
import { TimePicker } from '@/components/arc/time-picker/time-picker';
import type {
  PushChannelStatus,
  PushDeliveryLogEntry,
  PushDispatchResponse,
  PushSettings,
} from '@kabu-menu/shared';
import type { AdminSiteSettings } from '../lib/admin-settings.js';
import styles from './AdminSystemTab.module.css';
import { BrickCard } from './BrickCard.js';

export interface AdminSystemTabProps {
  siteSettings: AdminSiteSettings;
  pushSettings: PushSettings;
  channelStatus: PushChannelStatus;
  recentLogs: PushDeliveryLogEntry[];
  familyPassEnabled: boolean;
  familyShareUrl: string | null;
  testing: boolean;
  lastTestResult: PushDispatchResponse | null;
  onSaveSiteSettings: (siteSettings: AdminSiteSettings) => Promise<void>;
  onSavePushSettings: (settings: PushSettings) => Promise<void>;
  onSendTestPush: () => Promise<void>;
}

const TRIGGER_LABELS: Record<PushDeliveryLogEntry['triggerType'], string> = {
  daily_preview: '晚间明日预告',
  morning_today: '当日食谱与备餐建议',
  missing_upload_reminder: '周日缺菜单提醒',
  manual_test: '手动测试',
  publish_immediate: '发布后立即推送',
};

const CHANNEL_LABELS: Record<PushDeliveryLogEntry['channel'], string> = {
  bark: 'Bark (iPhone)',
  wxpusher: 'WxPusher',
};

export function AdminSystemTab({
  siteSettings,
  pushSettings,
  channelStatus,
  recentLogs,
  familyPassEnabled,
  familyShareUrl,
  testing,
  lastTestResult,
  onSaveSiteSettings,
  onSavePushSettings,
  onSendTestPush,
}: AdminSystemTabProps) {
  // Site settings
  const [siteTitle, setSiteTitle] = useState(siteSettings.siteTitle);
  const [cutoffHour, setCutoffHour] = useState(siteSettings.cutoffHour);
  const [hideSchoolName, setHideSchoolName] = useState(
    siteSettings.hideSchoolName,
  );

  // Dual-window push settings
  const [dailyPushEnabled, setDailyPushEnabled] = useState(
    pushSettings.dailyPushEnabled,
  );
  const [dailyPushTime, setDailyPushTime] = useState(
    pushSettings.dailyPushTime,
  );
  const [morningPushEnabled, setMorningPushEnabled] = useState(
    pushSettings.morningPushEnabled,
  );
  const [morningPushTime, setMorningPushTime] = useState(
    pushSettings.morningPushTime,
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

  useEffect(() => {
    setSiteTitle(siteSettings.siteTitle);
    setCutoffHour(siteSettings.cutoffHour);
    setHideSchoolName(siteSettings.hideSchoolName);
  }, [
    siteSettings.siteTitle,
    siteSettings.cutoffHour,
    siteSettings.hideSchoolName,
  ]);

  useEffect(() => {
    setDailyPushEnabled(pushSettings.dailyPushEnabled);
    setDailyPushTime(pushSettings.dailyPushTime);
    setMorningPushEnabled(pushSettings.morningPushEnabled);
    setMorningPushTime(pushSettings.morningPushTime);
    setBarkEnabled(pushSettings.barkEnabled);
    setWxpusherEnabled(pushSettings.wxpusherEnabled);
    setSundayReminderEnabled(pushSettings.sundayReminderEnabled);
    setSundayReminderTime(pushSettings.sundayReminderTime);
    setIncludeFamilyPassInLinks(pushSettings.includeFamilyPassInLinks);
  }, [
    pushSettings.dailyPushEnabled,
    pushSettings.dailyPushTime,
    pushSettings.morningPushEnabled,
    pushSettings.morningPushTime,
    pushSettings.barkEnabled,
    pushSettings.wxpusherEnabled,
    pushSettings.sundayReminderEnabled,
    pushSettings.sundayReminderTime,
    pushSettings.includeFamilyPassInLinks,
  ]);

  const performSavePush = async () => {
    await onSavePushSettings({
      dailyPushEnabled,
      dailyPushTime,
      morningPushEnabled,
      morningPushTime,
      barkEnabled,
      wxpusherEnabled,
      sundayReminderEnabled,
      sundayReminderTime,
      includeFamilyPassInLinks,
    });
  };

  const handlePushSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performSavePush();
  };

  const performSaveSiteSettings = async () => {
    await onSaveSiteSettings({
      siteTitle: siteTitle.trim() || '宝宝每日食谱',
      hideSchoolName,
      cutoffHour: Math.max(0, Math.min(23, Math.trunc(cutoffHour))),
    });
  };

  const handleSiteSettingsSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performSaveSiteSettings();
  };

  const testTone = lastTestResult
    ? lastTestResult.results.some((r) => !r.ok && !r.skipped)
      ? 'danger'
      : 'success'
    : 'info';

  return (
    <div className={styles.stack}>
      {/* Card 1: Dual-Window Push Schedule */}
      <BrickCard
        as="form"
        tone="blue"
        studs={4}
        onSubmit={handlePushSubmit}
        bodyClassName={styles.cardBody}
        header={
          <div className={styles.brickHeader}>
            <h2 className={styles.brickTitle}>每日双时段推送 (北京时间)</h2>
            <span className={styles.brickMeta}>Bark · WxPusher</span>
          </div>
        }
      >
        <p className={styles.sectionDesc}>
          两个时段可独立开关与自定义时间，周末及未开园日自动静默不打扰
        </p>

        <div className={styles.scheduleGrid}>
          <div className={styles.scheduleCard}>
            <div className={styles.scheduleCardTop}>
              <div className={styles.rowCopy}>
                <p id="sw-evening-push" className={styles.rowTitle}>
                  前一晚明日食谱预告
                </p>
                <p id="sw-evening-push-desc" className={styles.rowDesc}>
                  前一晚推送次日五餐与过敏/挑食预警；周五、周六晚自动静默
                </p>
              </div>
              <Switch
                aria-labelledby="sw-evening-push"
                aria-describedby="sw-evening-push-desc"
                checked={dailyPushEnabled}
                onCheckedChange={setDailyPushEnabled}
              />
            </div>
            <TimePicker
              label="晚间推送时间"
              value={dailyPushTime}
              onChange={setDailyPushTime}
              minuteStep={15}
              format="24h"
            />
          </div>

          <div className={styles.scheduleCard}>
            <div className={styles.scheduleCardTop}>
              <div className={styles.rowCopy}>
                <p id="sw-morning-push" className={styles.rowTitle}>
                  当日在园食谱与放学备餐建议
                </p>
                <p id="sw-morning-push-desc" className={styles.rowDesc}>
                  开园日推送当日已吃与放学加餐/晚餐搭配建议，点击通知自动展开备餐卡片；周末自动静默
                </p>
              </div>
              <Switch
                aria-labelledby="sw-morning-push"
                aria-describedby="sw-morning-push-desc"
                checked={morningPushEnabled}
                onCheckedChange={setMorningPushEnabled}
              />
            </div>
            <TimePicker
              label="当日推送时间"
              value={morningPushTime}
              onChange={setMorningPushTime}
              minuteStep={15}
              format="24h"
            />
          </div>
        </div>

        <div className={styles.group}>
          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-bark" className={styles.rowTitle}>
                Bark 通道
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
                WxPusher 通道
              </p>
              <p className={styles.rowDesc}>向已关注的主题订阅者群发排版卡片</p>
            </div>
            <Switch
              aria-labelledby="sw-wxpusher"
              checked={wxpusherEnabled}
              onCheckedChange={setWxpusherEnabled}
            />
          </div>

          <div className={styles.rowStack}>
            <div className={styles.rowTop}>
              <div className={styles.rowCopy}>
                <p id="sw-sunday" className={styles.rowTitle}>
                  周日缺菜单管理员提醒 ({sundayReminderTime})
                </p>
                <p id="sw-sunday-desc" className={styles.rowDesc}>
                  周日晚若未上传下周食谱，仅发给 BARK_ADMIN_KEYS 提醒管理员
                </p>
              </div>
              <Switch
                aria-labelledby="sw-sunday"
                aria-describedby="sw-sunday-desc"
                checked={sundayReminderEnabled}
                onCheckedChange={setSundayReminderEnabled}
              />
            </div>
            {sundayReminderEnabled ? (
              <TimePicker
                label="提醒时间"
                value={sundayReminderTime}
                onChange={setSundayReminderTime}
                minuteStep={15}
                format="24h"
                className={styles.inlineTimePicker}
              />
            ) : null}
          </div>

          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-family-link" className={styles.rowTitle}>
                推送链接附带免密参数
              </p>
              <p className={styles.rowDesc}>
                {familyPassEnabled
                  ? '家人点开通知即可自动获得 365 天免密通行证'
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
            onAction={performSavePush}
          />
          <Button
            type="button"
            variant="secondary"
            loading={testing}
            onClick={() => void onSendTestPush()}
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
      </BrickCard>

      {/* Card 2: Channel Readiness & Recent Logs */}
      <BrickCard
        as="section"
        variant="plate"
        aria-labelledby="push-status-heading"
        bodyClassName={styles.cardBody}
        header={
          <div className={styles.plateHeadRow}>
            <span
              className={[styles.plateIconChip, styles.plateIconGreen].join(' ')}
              aria-hidden="true"
            >
              <BellRing size={15} strokeWidth={2} />
            </span>
            <h2 id="push-status-heading" className={styles.plateTitle}>
              通道就绪状态与最近推送记录
            </h2>
          </div>
        }
      >
        <p className={styles.sectionDesc}>
          通道凭据从服务器 .env 读取并脱敏展示，保留最近 10 条投递记录
        </p>

        <div className={styles.channelGrid}>
          <div className={styles.channelCard}>
            <div className={styles.channelHeader}>
              <span className={styles.channelName}>Bark (iPhone)</span>
              <Badge
                tone={channelStatus.bark.configured ? 'success' : 'neutral'}
                dot
                pill
              >
                {channelStatus.bark.configured ? '已配置' : '未配置'}
              </Badge>
            </div>
            {channelStatus.bark.configured ? (
              <p className={styles.rowDesc}>
                设备 {channelStatus.bark.deviceCount} 台 · 周日提醒
                {channelStatus.bark.adminReminderReady ? '已就绪' : '未配置'}
              </p>
            ) : (
              <p className={styles.rowDesc}>未配置 BARK_DEVICE_KEYS</p>
            )}
          </div>

          <div className={styles.channelCard}>
            <div className={styles.channelHeader}>
              <span className={styles.channelName}>WxPusher</span>
              <Badge
                tone={channelStatus.wxpusher.configured ? 'success' : 'neutral'}
                dot
                pill
              >
                {channelStatus.wxpusher.configured ? '已配置' : '未配置'}
              </Badge>
            </div>
            {channelStatus.wxpusher.configured ? (
              <p className={styles.rowDesc}>
                Topic IDs:{' '}
                <span className={styles.mono}>
                  {channelStatus.wxpusher.topicIds.join(', ')}
                </span>
              </p>
            ) : (
              <p className={styles.rowDesc}>
                未配置 WXPUSHER_APP_TOKEN / TOPIC_IDS
              </p>
            )}
          </div>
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
      </BrickCard>

      {/* Card 3: Site Basic Settings */}
      <BrickCard
        as="form"
        tone="indigo"
        studs={4}
        onSubmit={handleSiteSettingsSubmit}
        bodyClassName={styles.cardBody}
        header={
          <div className={styles.brickHeader}>
            <h2 className={styles.brickTitle}>站点基础设置</h2>
            <span className={styles.brickMeta}>展示与切日规则</span>
          </div>
        }
      >
        <p className={styles.sectionDesc}>
          配置首页展示标题、每日自动切至明日预告的整点与隐私脱敏选项
        </p>

        <div className={styles.secondaryGrid}>
          <Input
            label="站点标题"
            maxLength={40}
            required
            value={siteTitle}
            onChange={(e) => setSiteTitle(e.target.value)}
            description="首页顶部与桌面图标标题"
          />
          <NumberField
            label="放学切日整点"
            value={cutoffHour}
            onValueChange={setCutoffHour}
            min={0}
            max={23}
            suffix=":00"
            limitHint={false}
            description="到达该北京时间整点后自动切至明日预告"
          />
        </div>

        <div className={styles.group}>
          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="pref-hide-school" className={styles.rowTitle}>
                公开页面隐藏幼儿园名称
              </p>
              <p id="pref-hide-school-desc" className={styles.rowDesc}>
                开启后，首页与公开接口会自动脱敏幼儿园名称
              </p>
            </div>
            <Switch
              aria-labelledby="pref-hide-school"
              aria-describedby="pref-hide-school-desc"
              checked={hideSchoolName}
              onCheckedChange={setHideSchoolName}
            />
          </div>
        </div>

        <div className={styles.actions}>
          <ActionButton
            label="保存站点设置"
            pendingLabel="正在保存…"
            successLabel="已保存站点设置"
            onAction={performSaveSiteSettings}
          />
        </div>
      </BrickCard>

      {/* Card 4: Family Pass Share Link */}
      {familyPassEnabled && familyShareUrl ? (
        <BrickCard
          as="section"
          variant="plate"
          aria-labelledby="family-share-heading"
          bodyClassName={styles.cardBody}
          header={
            <div className={styles.plateHeadRow}>
              <span
                className={[styles.plateIconChip, styles.plateIconAmber].join(' ')}
                aria-hidden="true"
              >
                <Link2 size={15} strokeWidth={2} />
              </span>
              <h2 id="family-share-heading" className={styles.plateTitle}>
                家庭免密分享链接
              </h2>
            </div>
          }
        >
          <p className={styles.sectionDesc}>
            家人点开一次即可写入 365 天免密通行证并自动隐藏口令参数
          </p>
          <div className={styles.shareBox}>
            <code className={styles.shareUrl}>{familyShareUrl}</code>
            <CopyButton value={familyShareUrl} label="复制家庭免密分享链接" />
          </div>
        </BrickCard>
      ) : null}
    </div>
  );
}
