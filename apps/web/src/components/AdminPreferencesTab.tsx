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
import {
  buildDietaryProfileKey,
  type PublicSettings,
  type PushChannelStatus,
  type PushDeliveryLogEntry,
  type PushDispatchResponse,
  type PushSettings,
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
  onSaveSettings: (
    settings: PublicSettings,
    options?: { hadDietaryChanges?: boolean },
  ) => Promise<void>;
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
  const [likedKeywords, setLikedKeywords] = useState<string[]>([
    ...settings.likedKeywords,
  ]);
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
    setLikedKeywords([...settings.likedKeywords]);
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
      const trimmed = raw.trim().slice(0, 36);
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (excludeLowerSet?.has(lower) || seen.has(lower)) continue;
      seen.add(lower);
      out.push(trimmed);
      if (out.length >= 30) break;
    }
    return out;
  };

  const cleanDraftProfile = () => {
    const cleanAllergies = sanitizeKeywordList(allergyKeywords);
    const allergySet = new Set(cleanAllergies.map((k) => k.toLowerCase()));
    const cleanDislikes = sanitizeKeywordList(dislikeKeywords, allergySet);
    const negativeSet = new Set([
      ...allergySet,
      ...cleanDislikes.map((k) => k.toLowerCase()),
    ]);
    const cleanLiked = sanitizeKeywordList(likedKeywords, negativeSet);
    return { cleanAllergies, cleanDislikes, cleanLiked };
  };

  const hasDietaryChanges = (() => {
    const { cleanAllergies, cleanDislikes, cleanLiked } = cleanDraftProfile();
    return (
      buildDietaryProfileKey({
        allergyKeywords: cleanAllergies,
        dislikeKeywords: cleanDislikes,
        likedKeywords: cleanLiked,
      }) !== buildDietaryProfileKey(settings)
    );
  })();

  const performSaveSettings = async () => {
    const { cleanAllergies, cleanDislikes, cleanLiked } = cleanDraftProfile();
    const hadDietaryChanges = hasDietaryChanges;

    await onSaveSettings(
      {
        siteTitle: siteTitle.trim() || '宝宝每日食谱',
        hideSchoolName,
        cutoffHour: Math.max(0, Math.min(23, Math.trunc(cutoffHour))),
        likedKeywords: cleanLiked,
        allergyKeywords: cleanAllergies,
        dislikeKeywords: cleanDislikes,
      },
      { hadDietaryChanges },
    );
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
      {/* Card 1: Three-Track Dietary Profile & Site Preferences */}
      <form onSubmit={handleSettingsSubmit} className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>宝宝饮食档案 &amp; 站点偏好</h2>
          <p className={styles.sectionDesc}>
            配置爱吃做法、不爱吃做法与过敏红线，保存后自动同步 AI 食谱标签、推送提醒与回家营养建议
          </p>
        </div>

        <TagInput
          label="❤️ 爱吃 / 偏爱做法"
          value={likedKeywords}
          onValueChange={(next) =>
            setLikedKeywords(
              next.map((item) => item.trim().slice(0, 36)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入后按回车，例如：煎鸡蛋、清蒸虾、通心粉"
          description="首页展示红心「爱吃」标签；在园没吃好时 AI 晚餐建议会优先从中挑选搭配"
        />

        <TagInput
          label="😣 不爱吃 / 挑食做法"
          value={dislikeKeywords}
          onValueChange={(next) =>
            setDislikeKeywords(
              next.map((item) => item.trim().slice(0, 36)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入后按回车，例如：清水蛋、菠萝、肥肉"
          description="支持具体做法（如填「清水蛋」会由 AI 标出清水鹌鹑蛋/白煮蛋，不误伤煎鸡蛋；若菜名直接包含该词也会兜底标出）"
        />

        <TagInput
          label="🚨 过敏食材（安全红线）"
          value={allergyKeywords}
          onValueChange={(next) =>
            setAllergyKeywords(
              next.map((item) => item.trim().slice(0, 36)).filter(Boolean).slice(0, 30),
            )
          }
          placeholder="输入后按回车，例如：芒果、牛奶（无则留空）"
          description="首页红标强预警；AI 自动识别同源衍生品（如牛奶→奶油/芝士/酸奶）并严格规避"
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
            label={hasDietaryChanges ? '保存并同步 AI 食谱分析' : '保存设置'}
            pendingLabel={
              hasDietaryChanges
                ? '正在重新分析本周菜品喜好与回家建议…'
                : '正在保存…'
            }
            successLabel={
              hasDietaryChanges ? '已保存并同步食谱' : '已保存设置'
            }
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
