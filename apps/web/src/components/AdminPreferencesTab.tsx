import { BellRing, Send } from 'lucide-react';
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
import { TagInput } from '@/components/arc/tag-input/tag-input';
import { TimePicker } from '@/components/arc/time-picker/time-picker';
import type {
  PublicSettings,
  PushChannelStatus,
  PushDeliveryLogEntry,
  PushDispatchResponse,
  PushSettings,
} from '@kabu-menu/shared';
import styles from './AdminPreferencesTab.module.css';

export interface AdminPreferencesTabProps {
  settings: PublicSettings;
  pushSettings: PushSettings;
  channelStatus: PushChannelStatus;
  recentLogs: PushDeliveryLogEntry[];
  familyPassEnabled: boolean;
  familyShareUrl: string | null;
  testing: boolean;
  lastTestResult: PushDispatchResponse | null;
  onSaveSettings: (settings: PublicSettings) => Promise<void>;
  onSavePushSettings: (settings: PushSettings) => Promise<void>;
  onSendTestPush: () => Promise<void>;
}

const TRIGGER_LABELS: Record<PushDeliveryLogEntry['triggerType'], string> = {
  daily_preview: '晚间明日预告',
  morning_today: '上午食谱与备餐',
  missing_upload_reminder: '周日缺菜单提醒',
  manual_test: '手动测试',
  publish_immediate: '发布后立即推送',
};

const CHANNEL_LABELS: Record<PushDeliveryLogEntry['channel'], string> = {
  bark: 'Bark (iPhone)',
  wxpusher: 'WxPusher',
};

export function AdminPreferencesTab({
  settings,
  pushSettings,
  channelStatus,
  recentLogs,
  familyPassEnabled,
  familyShareUrl,
  testing,
  lastTestResult,
  onSaveSettings,
  onSavePushSettings,
  onSendTestPush,
}: AdminPreferencesTabProps) {
  // Dietary & site settings
  const [allergyKeywords, setAllergyKeywords] = useState<string[]>([
    ...settings.allergyKeywords,
  ]);
  const [dislikeKeywords, setDislikeKeywords] = useState<string[]>([
    ...settings.dislikeKeywords,
  ]);
  const [siteTitle, setSiteTitle] = useState(settings.siteTitle);
  const [cutoffHour, setCutoffHour] = useState(settings.cutoffHour);
  const [hideSchoolName, setHideSchoolName] = useState(settings.hideSchoolName);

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
    setAllergyKeywords([...settings.allergyKeywords]);
    setDislikeKeywords([...settings.dislikeKeywords]);
    setSiteTitle(settings.siteTitle);
    setCutoffHour(settings.cutoffHour);
    setHideSchoolName(settings.hideSchoolName);
  }, [settings]);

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
  }, [pushSettings]);

  const sanitizeKeywordList = (
    items: readonly string[],
    excludeLowerSet?: ReadonlySet<string>,
  ): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items) {
      const trimmed = raw.trim().slice(0, 20);
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (excludeLowerSet?.has(lower) || seen.has(lower)) continue;
      seen.add(lower);
      out.push(trimmed);
      if (out.length >= 30) break;
    }
    return out;
  };

  const performSaveSettings = async () => {
    const cleanAllergies = sanitizeKeywordList(allergyKeywords);
    const allergySet = new Set(cleanAllergies.map((k) => k.toLowerCase()));
    const cleanDislikes = sanitizeKeywordList(dislikeKeywords, allergySet);

    await onSaveSettings({
      siteTitle: siteTitle.trim() || '宝宝每日食谱',
      hideSchoolName,
      cutoffHour: Math.max(0, Math.min(23, Math.trunc(cutoffHour))),
      allergyKeywords: cleanAllergies,
      dislikeKeywords: cleanDislikes,
    });
  };

  const handleSettingsSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performSaveSettings();
  };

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

  const testTone = lastTestResult
    ? lastTestResult.results.some((r) => !r.ok && !r.skipped)
      ? 'danger'
      : 'success'
    : 'info';

  return (
    <div className={styles.stack}>
      {/* Card 1: Dual-track Dietary Profile & Site Preferences */}
      <form onSubmit={handleSettingsSubmit} className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>宝宝饮食档案 &amp; 站点偏好</h2>
          <p className={styles.sectionDesc}>
            区分严格规避的过敏食材与日常不爱吃食材，同步作用于首页预警、推送提醒与 AI 回家建议
          </p>
        </div>

        <TagInput
          label="过敏食材（严格规避）"
          value={allergyKeywords}
          onValueChange={(next) =>
            setAllergyKeywords(
              next.map((item) => item.trim().slice(0, 20)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入过敏食材后按回车添加，例如：芒果、虾"
          description="首页红标预警，AI 回家建议将严格规避该食材及同源衍生品（无则留空，单条最多 20 字）"
        />

        <TagInput
          label="不爱吃 / 挑食食材"
          value={dislikeKeywords}
          onValueChange={(next) =>
            setDislikeKeywords(
              next.map((item) => item.trim().slice(0, 20)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入关键词后按回车添加，例如：菠萝"
          description="首页琥珀色提醒，AI 回家建议将避开推荐，并在园内出现时提示补餐（单条最多 20 字）"
        />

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
            label="保存设置"
            pendingLabel="正在保存"
            successLabel="已保存设置"
            onAction={performSaveSettings}
          />
        </div>
      </form>

      {/* Card 2: Family Pass Share Link */}
      {familyPassEnabled && familyShareUrl ? (
        <section
          aria-labelledby="family-share-heading"
          className={styles.section}
        >
          <div>
            <h2 id="family-share-heading" className={styles.sectionTitle}>
              家庭免密分享链接
            </h2>
            <p className={styles.sectionDesc}>
              家人点开一次即可写入 365 天免密通行证并自动隐藏口令参数
            </p>
          </div>
          <div className={styles.shareBox}>
            <code className={styles.shareUrl}>{familyShareUrl}</code>
            <CopyButton value={familyShareUrl} label="复制家庭免密分享链接" />
          </div>
        </section>
      ) : null}

      {/* Card 3: Dual-Window Push Schedule */}
      <form onSubmit={handlePushSubmit} className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>每日双时段推送 (北京时间)</h2>
          <p className={styles.sectionDesc}>
            两个时段可独立开关与自定义时间，周末及未开园日自动静默不打扰
          </p>
        </div>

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
                  当天上午食谱与回家备餐建议
                </p>
                <p id="sw-morning-push-desc" className={styles.rowDesc}>
                  开园日早上推送当日食谱与今晚买菜补充建议；周末自动静默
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
              label="上午推送时间"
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

          <div className={styles.row}>
            <div className={styles.rowCopy}>
              <p id="sw-sunday" className={styles.rowTitle}>
                周日缺菜单管理员提醒 ({sundayReminderTime})
              </p>
              <p className={styles.rowDesc}>
                周日晚若未上传下周食谱，仅发给 BARK_ADMIN_KEYS 提醒管理员
              </p>
            </div>
            <Switch
              aria-labelledby="sw-sunday"
              checked={sundayReminderEnabled}
              onCheckedChange={setSundayReminderEnabled}
            />
          </div>

          {sundayReminderEnabled ? (
            <div className={styles.row}>
              <TimePicker
                label="周日缺菜单提醒时间"
                value={sundayReminderTime}
                onChange={setSundayReminderTime}
                minuteStep={15}
                format="24h"
              />
            </div>
          ) : null}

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
      </form>

      {/* Card 4: Channel Readiness & Recent Logs */}
      <section aria-labelledby="push-status-heading" className={styles.section}>
        <div>
          <h2 id="push-status-heading" className={styles.sectionTitle}>
            通道就绪状态与最近推送记录
          </h2>
          <p className={styles.sectionDesc}>
            通道凭据从服务器 .env 读取并脱敏展示，保留最近 10 条投递记录
          </p>
        </div>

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
      </section>
    </div>
  );
}
