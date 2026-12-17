import { useState, type FormEvent } from 'react';
import { ActionButton } from '@/components/arc/action-button/action-button';
import { CopyButton } from '@/components/arc/copy-button/copy-button';
import { Input } from '@/components/arc/input/input';
import { NumberField } from '@/components/arc/number-field/number-field';
import { Switch } from '@/components/arc/switch/switch';
import { TagInput } from '@/components/arc/tag-input/tag-input';
import type { PublicSettings } from '@kabu-menu/shared';
import styles from './AdminSettingsPanel.module.css';

interface AdminSettingsPanelProps {
  settings: PublicSettings;
  familyPassEnabled: boolean;
  familyShareUrl: string | null;
  onSave: (settings: PublicSettings) => Promise<void>;
}

export function AdminSettingsPanel({
  settings,
  familyPassEnabled,
  familyShareUrl,
  onSave,
}: AdminSettingsPanelProps) {
  const [siteTitle, setSiteTitle] = useState(settings.siteTitle);
  const [hideSchoolName, setHideSchoolName] = useState(settings.hideSchoolName);
  const [cutoffHour, setCutoffHour] = useState(settings.cutoffHour);
  const [keywords, setKeywords] = useState<string[]>([
    ...settings.dislikeKeywords,
  ]);

  const performSave = async () => {
    const cleanedKeywords = Array.from(
      new Set(keywords.map((item) => item.trim()).filter(Boolean)),
    ).slice(0, 30);

    await onSave({
      siteTitle: siteTitle.trim() || '宝宝每日食谱',
      hideSchoolName,
      cutoffHour: Math.max(0, Math.min(23, Math.trunc(cutoffHour))),
      dislikeKeywords: cleanedKeywords,
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performSave();
  };

  return (
    <div className={styles.stack}>
      <form onSubmit={handleSubmit} className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>站点与忌口雷达设置</h2>
          <p className={styles.sectionDesc}>
            配置首页标题、放学智能切日时间与忌口高亮关键词
          </p>
        </div>

        <Input
          label="站点标题"
          maxLength={40}
          required
          value={siteTitle}
          onChange={(e) => setSiteTitle(e.target.value)}
          description="展示在首页顶部与手机桌面图标标题（1 至 40 字）"
        />

        <div className={styles.settingRow}>
          <div className={styles.settingCopy}>
            <p id="hide-school-title" className={styles.settingLabel}>
              公开页面隐藏幼儿园名称
            </p>
            <p id="hide-school-desc" className={styles.settingHint}>
              开启后，首页与公开接口会自动脱敏幼儿园名称，保护隐私
            </p>
          </div>
          <Switch
            aria-labelledby="hide-school-title"
            aria-describedby="hide-school-desc"
            checked={hideSchoolName}
            onCheckedChange={setHideSchoolName}
          />
        </div>

        <NumberField
          label="放学切日整点"
          value={cutoffHour}
          onValueChange={setCutoffHour}
          min={0}
          max={23}
          suffix=":00"
          limitHint={false}
          description="到达该北京时间整点后，首页自动切换到明日食谱预告"
        />

        <TagInput
          label="忌口雷达关键词"
          value={keywords}
          onValueChange={(next) => setKeywords(next.slice(0, 30))}
          placeholder="输入关键词后按回车添加，例如：菠萝"
          description="自动扫描菜名与过敏替代菜（忽略园方健康标注），最多 30 个关键词"
        />

        <div className={styles.footerActions}>
          <ActionButton
            label="保存站点设置"
            pendingLabel="正在保存"
            successLabel="已保存设置"
            onAction={performSave}
          />
        </div>
      </form>

      {familyPassEnabled && familyShareUrl ? (
        <section
          aria-labelledby="family-pass-heading"
          className={styles.section}
        >
          <div>
            <h2 id="family-pass-heading" className={styles.sectionTitle}>
              家庭免密分享链接
            </h2>
            <p className={styles.sectionDesc}>
              家人点开一次此链接即可自动写入 365 天免密通行证并隐藏口令参数，长辈无需手动输密码
            </p>
          </div>

          <div className={styles.shareBox}>
            <code className={styles.shareUrl}>{familyShareUrl}</code>
            <CopyButton value={familyShareUrl} label="复制家庭免密分享链接" />
          </div>
        </section>
      ) : null}
    </div>
  );
}
