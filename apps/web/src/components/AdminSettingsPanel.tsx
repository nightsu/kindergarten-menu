import { useState, type FormEvent } from 'react';
import type { PublicSettings } from '@kabu-menu/shared';

interface AdminSettingsPanelProps {
  settings: PublicSettings;
  familyPassEnabled: boolean;
  familyShareUrl: string | null;
  saving: boolean;
  onSave: (settings: PublicSettings) => Promise<void>;
}

export function AdminSettingsPanel({
  settings,
  familyPassEnabled,
  familyShareUrl,
  saving,
  onSave,
}: AdminSettingsPanelProps) {
  const [siteTitle, setSiteTitle] = useState(settings.siteTitle);
  const [hideSchoolName, setHideSchoolName] = useState(settings.hideSchoolName);
  const [cutoffHour, setCutoffHour] = useState(settings.cutoffHour);
  const [keywordsText, setKeywordsText] = useState(
    settings.dislikeKeywords.join('、'),
  );
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const keywords = Array.from(
      new Set(
        keywordsText
          .split(/[,，、\s]+/)
          .map((item) => item.trim())
          .filter((item) => item.length > 0),
      ),
    ).slice(0, 30);

    await onSave({
      siteTitle: siteTitle.trim(),
      hideSchoolName,
      cutoffHour: Math.max(0, Math.min(23, Math.trunc(cutoffHour))),
      dislikeKeywords: keywords,
    });
  };

  const handleCopyShareLink = async () => {
    if (!familyShareUrl) {
      return;
    }
    try {
      await navigator.clipboard.writeText(familyShareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt('请长按复制家庭免密分享链接：', familyShareUrl);
    }
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 rounded-2xl border border-line bg-card p-4 shadow-sm"
      >
        <h2 className="text-[16px] font-bold text-ink">站点与忌口雷达设置</h2>

        <div>
          <label
            htmlFor="settings-site-title"
            className="mb-1 block text-[13px] font-medium text-ink"
          >
            站点标题（1–40 字）
          </label>
          <input
            id="settings-site-title"
            type="text"
            maxLength={40}
            required
            value={siteTitle}
            onChange={(e) => setSiteTitle(e.target.value)}
            className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-[15px] text-ink outline-none focus:border-accent"
          />
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3.5 py-2.5">
          <div>
            <p className="text-[14px] font-semibold text-ink">
              公开页面隐藏幼儿园名称
            </p>
            <p className="text-[12px] text-muted">
              开启后，首页与公开 API 将自动脱敏 schoolName（推荐开启）
            </p>
          </div>
          <input
            type="checkbox"
            checked={hideSchoolName}
            onChange={(e) => setHideSchoolName(e.target.checked)}
            className="h-5 w-5 accent-accent"
          />
        </div>

        <div>
          <label
            htmlFor="settings-cutoff-hour"
            className="mb-1 block text-[13px] font-medium text-ink"
          >
            放学自动切换明日食谱时间（Asia/Shanghai 整点，0–23）
          </label>
          <input
            id="settings-cutoff-hour"
            type="number"
            min={0}
            max={23}
            value={cutoffHour}
            onChange={(e) => setCutoffHour(Number(e.target.value))}
            className="w-28 rounded-xl border border-line bg-paper px-3 py-2 font-mono text-[15px] text-ink outline-none focus:border-accent"
          />
          <span className="ml-2 text-[13px] text-muted">:00 自动切至明日预告</span>
        </div>

        <div>
          <label
            htmlFor="settings-dislike-keywords"
            className="mb-1 block text-[13px] font-medium text-ink"
          >
            忌口雷达关键词（用逗号、顿号或空格分隔，最多 30 个）
          </label>
          <input
            id="settings-dislike-keywords"
            type="text"
            value={keywordsText}
            onChange={(e) => setKeywordsText(e.target.value)}
            placeholder="菠萝、凤梨"
            className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-[14px] text-ink outline-none focus:border-accent"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-xl bg-accent px-4 py-2.5 text-[15px] font-semibold text-white transition-opacity disabled:opacity-50 sm:w-auto"
        >
          {saving ? '保存中…' : '保存站点设置'}
        </button>
      </form>

      {familyPassEnabled && familyShareUrl ? (
        <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
          <h2 className="text-[16px] font-bold text-ink">
            家庭免密分享（FamilyPass）
          </h2>
          <p className="mt-1 text-[13px] text-muted">
            家人点击一次此链接即可自动写入 365 天免密 Cookie 并清理网址参数，老人无需输入口令。
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              readOnly
              value={familyShareUrl}
              className="flex-1 rounded-xl border border-line bg-paper px-3 py-2 font-mono text-[12px] text-ink"
            />
            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className="shrink-0 rounded-xl bg-warmbg px-4 py-2 text-[14px] font-semibold text-warmtext hover:bg-orange hover:text-white"
            >
              {copied ? '已复制链接 ✓' : '复制家庭免密分享链接'}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
