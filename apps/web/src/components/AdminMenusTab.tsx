import {
  Calendar,
  Check,
  Image as ImageIcon,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { DatePicker } from '@/components/ui/date-picker';
import { EmptyState } from '@/components/ui/empty-state';
import {
  FileDropzone,
  type FileDropzoneItem,
} from '@/components/ui/file-dropzone';
import { UsageMeter } from '@/components/ui/usage-meter';
import {
  MEAL_SLOTS,
  computeDraftWarnings,
  diffDays,
  getMondayOfWeek,
  getShanghaiDateTime,
  reanchorMenuWeekToMonday,
  type AdminDraftsListResponse,
  type AdminWeekResponse,
  type DietaryProfileInput,
  type DraftWarning,
  type MenuDraftResponse,
  type MenuWeek,
} from '@kabu-menu/shared';
import { formatWeekRange as formatDateWeekRange } from '../lib/url.js';
import {
  calendarDateToLocalDate,
  localDateToCalendarDate,
} from '../lib/date-picker-adapter.js';
import {
  formatFileSizeKb,
  prepareMenuImageForUpload,
  type PreparedMenuImage,
} from '../lib/image-prep.js';
import styles from './AdminMenusTab.module.css';
import { AdminWeekPreview } from './AdminWeekPreview.js';
import { BrickCard } from './BrickCard.js';
import { ImageLightbox } from './ImageLightbox.js';

export interface AdminMenusTabProps {
  serverTime: number;
  drafts: MenuDraftResponse[];
  dailyQuota: AdminDraftsListResponse['dailyQuota'] | null;
  publishedWeeks: AdminWeekResponse[];
  dietaryProfile?: DietaryProfileInput;
  onUploadImage?: (params: {
    blob: Blob;
    filename: string;
    onProgress: (percent: number) => void;
    signal: AbortSignal;
  }) => Promise<string | null>;
  onParseUploadedImage?: (uploadId: string) => Promise<MenuDraftResponse | null>;
  onUploadAndParse: (params: {
    blob: Blob;
    filename: string;
  }) => Promise<MenuDraftResponse | null>;
  onPublishDraft: (
    draftId: string,
    week: MenuWeek,
    options: { pushImmediately: boolean },
  ) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
  onGenerateAdvice: (
    week: MenuWeek,
  ) => Promise<{ week: MenuWeek; modelUsed: string }>;
  onRegeneratePublishedAdvice?: (weekStart: string) => Promise<void>;
  onSavePublishedWeek: (
    week: MenuWeek,
    noticeTitle?: string,
    noticeText?: string,
  ) => Promise<void>;
  onDeletePublishedWeek: (weekStart: string) => Promise<void>;
}

function formatWeekRange(week: MenuWeek): string {
  return formatDateWeekRange(week.weekStart, week.weekEnd);
}

function getRelativeWeekTag(
  weekStart: string,
  currentMonday: string,
): { label: string; tone: 'info' | 'success' | 'neutral' } | null {
  const delta = diffDays(currentMonday, weekStart);
  if (delta === 0) return { label: '本周', tone: 'success' };
  if (delta === 7) return { label: '下周', tone: 'info' };
  if (delta === -7) return { label: '上周', tone: 'neutral' };
  return null;
}

function warningMeta(warning: DraftWarning): {
  tone: 'warning' | 'info';
  title: string;
} {
  switch (warning.type) {
    case 'date_mismatch':
      return { tone: 'warning', title: '原图日期与目标周可能不符' };
    case 'truncated_text':
      return { tone: 'warning', title: '检测到疑似截断文字' };
    case 'duplicate_dish':
      return { tone: 'info', title: '同日不同餐次出现同名菜品' };
  }
}

/**
 * Merges newly arrived background AI homeAdvice & dietaryFlags from a polled server draft
 * into a locally-edited draft WITHOUT clobbering any day/dish the admin modified locally.
 */
export function mergePolledAdviceIntoLocalDraft(
  localWeek: MenuWeek,
  serverWeek: MenuWeek,
): MenuWeek {
  let changed = false;
  const serverDayByDate = new Map(serverWeek.days.map((d) => [d.date, d]));

  const nextDays = localWeek.days.map((localDay) => {
    const serverDay = serverDayByDate.get(localDay.date);
    if (!serverDay) {
      return localDay;
    }

    // Check whether all dish names & allergyAlts match between local and server for this day
    let dayDishesUnmodified = true;
    const nextMeals = { ...localDay.meals };
    let mealsChanged = false;

    for (const slot of MEAL_SLOTS) {
      const localList = localDay.meals[slot];
      const serverList = serverDay.meals[slot];
      if ((localList?.length ?? 0) !== (serverList?.length ?? 0)) {
        dayDishesUnmodified = false;
        continue;
      }
      if (!localList || !serverList) {
        continue;
      }
      let slotChanged = false;
      const mergedList = localList.map((localDish, idx) => {
        const serverDish = serverList[idx];
        if (
          !serverDish ||
          localDish.name !== serverDish.name ||
          (localDish.allergyAlt ?? null) !== (serverDish.allergyAlt ?? null)
        ) {
          dayDishesUnmodified = false;
          return localDish;
        }
        if (!localDish.dietaryFlags && serverDish.dietaryFlags) {
          slotChanged = true;
          return { ...localDish, dietaryFlags: serverDish.dietaryFlags };
        }
        return localDish;
      });
      if (slotChanged) {
        nextMeals[slot] = mergedList;
        mealsChanged = true;
      }
    }

    const shouldAdoptAdvice =
      dayDishesUnmodified && !localDay.homeAdvice && Boolean(serverDay.homeAdvice);

    if (!mealsChanged && !shouldAdoptAdvice) {
      return localDay;
    }
    changed = true;
    return {
      ...localDay,
      meals: mealsChanged ? nextMeals : localDay.meals,
      homeAdvice: shouldAdoptAdvice ? serverDay.homeAdvice : localDay.homeAdvice,
    };
  });

  return changed ? { ...localWeek, days: nextDays } : localWeek;
}

export function AdminMenusTab({
  serverTime,
  drafts,
  dailyQuota,
  publishedWeeks,
  dietaryProfile,
  onUploadImage,
  onParseUploadedImage,
  onUploadAndParse,
  onPublishDraft,
  onDeleteDraft,
  onGenerateAdvice,
  onRegeneratePublishedAdvice,
  onSavePublishedWeek,
  onDeletePublishedWeek,
}: AdminMenusTabProps) {
  const currentMonday = useMemo(() => {
    const shanghai = getShanghaiDateTime(serverTime);
    return getMondayOfWeek(shanghai.dateStr);
  }, [serverTime]);

  const [lastPrep, setLastPrep] = useState<PreparedMenuImage | null>(null);
  const [ocrStage, setOcrStage] = useState<'idle' | 'parsing'>('idle');
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(
    () => drafts[0]?.id ?? null,
  );
  const [draftEdits, setDraftEdits] = useState<Record<string, MenuWeek>>({});

  // Merge newly polled background AI advice/dietaryFlags into any locally edited drafts safely
  useEffect(() => {
    setDraftEdits((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let anyUpdated = false;
      const next: Record<string, MenuWeek> = { ...prev };
      for (const draft of drafts) {
        const local = prev[draft.id];
        if (!local) continue;
        const merged = mergePolledAdviceIntoLocalDraft(local, draft.week);
        if (merged !== local) {
          next[draft.id] = merged;
          anyUpdated = true;
        }
      }
      return anyUpdated ? next : prev;
    });
  }, [drafts]);
  const [showDateAdjust, setShowDateAdjust] = useState(false);
  const [pushImmediately, setPushImmediately] = useState(false);
  const [publishingDraft, setPublishingDraft] = useState(false);
  const [generatingDraftAdvice, setGeneratingDraftAdvice] = useState(false);
  const [draftAdviceInlineError, setDraftAdviceInlineError] = useState<
    Record<string, string>
  >({});

  // Published week selection: default to current week ([本周]) if published, else newest week
  const [selectedPublishedStart, setSelectedPublishedStart] = useState<
    string | null
  >(() => {
    const hasCurrent = publishedWeeks.some(
      (w) => w.week.weekStart === currentMonday,
    );
    if (hasCurrent) return currentMonday;
    return publishedWeeks[publishedWeeks.length - 1]?.week.weekStart ?? null;
  });
  const [regeneratingPublished, setRegeneratingPublished] = useState(false);
  const [publishedAdviceInlineError, setPublishedAdviceInlineError] = useState<
    Record<string, string>
  >({});
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    title: string;
  } | null>(null);

  const activeDraft =
    drafts.find((d) => d.id === selectedDraftId) ?? drafts[0] ?? null;
  const activeDraftWeek = activeDraft
    ? (draftEdits[activeDraft.id] ?? activeDraft.week)
    : null;
  const activeDraftWarnings = useMemo(
    () => (activeDraftWeek ? computeDraftWarnings(activeDraftWeek) : []),
    [activeDraftWeek],
  );
  const draftOverwritesExisting = activeDraftWeek
    ? publishedWeeks.some(
        (w) => w.week.weekStart === activeDraftWeek.weekStart,
      )
    : false;

  const sortedPublishedWeeks = useMemo(
    () =>
      [...publishedWeeks].sort((a, b) =>
        b.week.weekStart.localeCompare(a.week.weekStart),
      ),
    [publishedWeeks],
  );

  const activePublished =
    publishedWeeks.find((w) => w.week.weekStart === selectedPublishedStart) ??
    publishedWeeks.find((w) => w.week.weekStart === currentMonday) ??
    sortedPublishedWeeks[0] ??
    null;

  const handleDropzoneUpload = async (
    item: FileDropzoneItem,
    {
      onProgress,
      signal,
    }: { onProgress: (percent: number) => void; signal: AbortSignal },
  ): Promise<void> => {
    if (!item.file) {
      throw new Error('未读取到图片文件');
    }
    onProgress(10);
    const prepared = await prepareMenuImageForUpload(item.file);
    setLastPrep(prepared);

    if (onUploadImage && onParseUploadedImage) {
      onProgress(20);
      const uploadId = await onUploadImage({
        blob: prepared.blob,
        filename: prepared.filename,
        signal,
        onProgress: (pct) => {
          onProgress(20 + Math.round(pct * 0.8));
        },
      });
      if (!uploadId) {
        throw new Error('图片上传未完成，请查看上方提示后重试');
      }
      onProgress(100);

      // FileDropzone resolves to "Uploaded ✓" immediately; kick off Vision OCR in its own stage card
      setOcrStage('parsing');
      void onParseUploadedImage(uploadId)
        .then((created) => {
          if (created) {
            setSelectedDraftId(created.id);
            setShowDateAdjust(false);
          }
        })
        .finally(() => {
          setOcrStage('idle');
        });
      return;
    }

    onProgress(40);
    const created = await onUploadAndParse({
      blob: prepared.blob,
      filename: prepared.filename,
    });

    if (!created) {
      throw new Error('AI 视觉识别未完成，请查看上方提示后重试');
    }
    onProgress(100);
    setSelectedDraftId(created.id);
    setShowDateAdjust(false);
  };

  const handlePublishActiveDraft = async () => {
    if (!activeDraft || !activeDraftWeek) {
      return;
    }
    const publishedDraftId = activeDraft.id;
    setPublishingDraft(true);
    try {
      await onPublishDraft(publishedDraftId, activeDraftWeek, {
        pushImmediately,
      });
      setDraftEdits((prev) => {
        const next = { ...prev };
        delete next[publishedDraftId];
        return next;
      });
      setSelectedPublishedStart(activeDraftWeek.weekStart);
      setPushImmediately(false);
      setShowDateAdjust(false);
    } catch {
      // Parent AdminPage surfaces error notice
    } finally {
      setPublishingDraft(false);
    }
  };

  const handleRegenerateDraftAdvice = async () => {
    if (!activeDraft || !activeDraftWeek) {
      return;
    }
    const draftId = activeDraft.id;
    setGeneratingDraftAdvice(true);
    setDraftAdviceInlineError((prev) => {
      if (!(draftId in prev)) return prev;
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
    try {
      const result = await onGenerateAdvice(activeDraftWeek);
      setDraftEdits((prev) => ({
        ...prev,
        [draftId]: result.week,
      }));
    } catch (err) {
      setDraftAdviceInlineError((prev) => ({
        ...prev,
        [draftId]:
          err instanceof Error ? err.message : '回家营养建议生成失败，请稍后重试',
      }));
    } finally {
      setGeneratingDraftAdvice(false);
    }
  };

  const handleRegeneratePublishedAdvice = async () => {
    if (!activePublished) {
      return;
    }
    const weekStart = activePublished.week.weekStart;
    setRegeneratingPublished(true);
    setPublishedAdviceInlineError((prev) => {
      if (!(weekStart in prev)) return prev;
      const next = { ...prev };
      delete next[weekStart];
      return next;
    });
    try {
      if (onRegeneratePublishedAdvice) {
        await onRegeneratePublishedAdvice(weekStart);
      } else {
        const result = await onGenerateAdvice(activePublished.week);
        await onSavePublishedWeek(
          result.week,
          '回家营养建议已更新',
          `已生成并更新本周 AI 回家营养建议（${result.modelUsed}）。`,
        );
      }
    } catch (err) {
      setPublishedAdviceInlineError((prev) => ({
        ...prev,
        [weekStart]:
          err instanceof Error ? err.message : '回家营养建议生成失败，请稍后重试',
      }));
    } finally {
      setRegeneratingPublished(false);
    }
  };

  return (
    <div className={styles.stack}>
      {/* Zone A: Zero-Date-Picker AI Upload */}
      <BrickCard
        as="section"
        tone="yellow"
        studs={4}
        aria-labelledby="upload-zone-heading"
        bodyClassName={styles.cardBody}
        header={
          <div className={styles.brickHeader}>
            <h2 id="upload-zone-heading" className={styles.brickTitle}>
              上传食谱图一键识别
            </h2>
            <span className={styles.brickMeta}>AI 自动识别归属周</span>
          </div>
        }
      >
        <div className={styles.sectionHeader}>
          <p className={styles.sectionDesc}>
            无需手动选日期 — AI 自动识别图片归属周、五餐菜品与回家营养建议
          </p>
          {dailyQuota ? (
            <div className={styles.quotaWrap}>
              <UsageMeter
                label="今日 AI 识图配额"
                unit=" 次"
                decimals={0}
                freeLabel="剩余"
                overLabel="超出"
                limit={dailyQuota.limit}
                segments={[
                  {
                    id: 'used',
                    label: '已用',
                    value: dailyQuota.used,
                  },
                ]}
              />
            </div>
          ) : null}
        </div>

        <FileDropzone
          accept="image/jpeg,image/png,image/webp,image/*"
          multiple={false}
          maxFiles={3}
          maxSize={10 * 1024 * 1024}
          compactAt={1}
          label="拖放、点击选图或粘贴老师发的周食谱图"
          description="支持 JPG、PNG、WebP，单张最大 10 MB，客户端自动压缩并清除拍摄隐私"
          dropLabel="松开即可开始 AI 识别"
          note="识别约需 10–25 秒，完成后在下方预览确认即可发布"
          onUpload={handleDropzoneUpload}
        />

        {ocrStage === 'parsing' ? (
          <div className={styles.stageCard} role="status" aria-live="polite">
            <span>🔍 原图已上传，AI 正在识别五餐食谱文字…（约需 8–15 秒）</span>
          </div>
        ) : null}

        {lastPrep ? (
          <p className={styles.prepNote}>
            已预处理：{lastPrep.originalWidth}×{lastPrep.originalHeight} (
            {formatFileSizeKb(lastPrep.originalBytes)}) →{' '}
            {lastPrep.preparedWidth}×{lastPrep.preparedHeight} JPEG (
            {formatFileSizeKb(lastPrep.preparedBytes)})
          </p>
        ) : null}
      </BrickCard>

      {/* Zone B: Pending Draft Confirmation Card (shown ONLY when drafts exist) */}
      {activeDraft && activeDraftWeek ? (
        <BrickCard
          as="section"
          tone="red"
          studs={4}
          aria-labelledby="pending-draft-heading"
          bodyClassName={styles.cardBody}
          header={
            <div className={styles.brickHeader}>
              <h2 id="pending-draft-heading" className={styles.brickTitle}>
                待确认发布：{formatWeekRange(activeDraftWeek)}
              </h2>
              <span className={styles.brickMeta}>{activeDraft.modelUsed}</span>
            </div>
          }
        >
          <div className={styles.sectionHeader}>
            <div className={styles.draftHeadingBlock}>
              <div className={styles.titleLine}>
                {(() => {
                  const rel = getRelativeWeekTag(
                    activeDraftWeek.weekStart,
                    currentMonday,
                  );
                  return rel ? (
                    <Badge size="sm" tone={rel.tone} pill>
                      {rel.label}
                    </Badge>
                  ) : null;
                })()}
                {draftOverwritesExisting ? (
                  <Badge size="sm" tone="warning" pill>
                    已存在，发布将覆盖更新
                  </Badge>
                ) : null}
              </div>
              <p className={styles.sectionDesc}>
                识别模型：{activeDraft.modelUsed}
                {activeDraftWeek.headerDateText
                  ? ` · 原图表头：${activeDraftWeek.headerDateText}`
                  : ''}
              </p>
            </div>

            <div className={styles.toolbarActions}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowDateAdjust((v) => !v)}
              >
                <Calendar
                  size={14}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className={styles.buttonIcon}
                />
                {showDateAdjust ? '收起改期' : '归属周不对？点此改期'}
              </Button>
              {activeDraft.imageUrl ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setLightboxImage({
                      url: activeDraft.imageUrl ?? '',
                      title: `草稿原图 (${activeDraftWeek.weekStart})`,
                    })
                  }
                >
                  <ImageIcon
                    size={14}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className={styles.buttonIcon}
                  />
                  查看原图
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={generatingDraftAdvice}
                onClick={() => void handleRegenerateDraftAdvice()}
              >
                <Sparkles
                  size={14}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className={styles.buttonIcon}
                />
                重算回家建议
              </Button>
              <ConfirmButton
                tone="danger"
                label="丢弃草稿"
                icon={<Trash2 size={14} strokeWidth={1.75} />}
                prompt="确认丢弃草稿？"
                confirmLabel="丢弃"
                cancelLabel="保留"
                pendingLabel="删除中"
                doneLabel="已丢弃"
                onConfirm={() => onDeleteDraft(activeDraft.id)}
              />
            </div>
          </div>

          {drafts.length > 1 ? (
            <div className={styles.weekPills} role="group" aria-label="切换待确认草稿">
              {drafts.map((item) => {
                const isSelected = item.id === activeDraft.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={[
                      styles.weekPill,
                      isSelected ? styles.weekPillActive : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => {
                      setSelectedDraftId(item.id);
                      setShowDateAdjust(false);
                    }}
                  >
                    <span>{formatWeekRange(item.week)}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {showDateAdjust ? (
            <div className={styles.dateAdjustBox}>
              <DatePicker
                label="重新指定归属周一"
                locale="zh-CN"
                showToday
                value={calendarDateToLocalDate(activeDraftWeek.weekStart)}
                onChange={(picked) => {
                  if (!picked) return;
                  const newMonday = getMondayOfWeek(
                    localDateToCalendarDate(picked),
                  );
                  setDraftEdits((prev) => ({
                    ...prev,
                    [activeDraft.id]: reanchorMenuWeekToMonday(
                      activeDraftWeek,
                      newMonday,
                    ),
                  }));
                }}
                description="选中任意日期将自动对齐至该周周一，并同步重排本周每一天的日期"
              />
            </div>
          ) : null}

          {activeDraftWarnings.length > 0 ? (
            <div className={styles.warningsStack}>
              {activeDraftWarnings.map((warning, idx) => {
                const meta = warningMeta(warning);
                return (
                  <Alert
                    key={`${warning.type}-${warning.date ?? ''}-${idx}`}
                    tone={meta.tone}
                    title={meta.title}
                  >
                    {warning.message}
                  </Alert>
                );
              })}
            </div>
          ) : null}

          {(() => {
            const effectiveDraftAdviceStatus = generatingDraftAdvice
              ? 'running'
              : draftAdviceInlineError[activeDraft.id]
                ? 'failed'
                : activeDraft.adviceStatus;
            const effectiveDraftAdviceError =
              draftAdviceInlineError[activeDraft.id] ?? activeDraft.adviceError;
            return (
              <>
                {effectiveDraftAdviceStatus === 'running' ? (
                  <Alert tone="info" title="AI 正在重算回家营养建议…">
                    正在根据当前菜品与三轨饮食档案生成营养搭配与喜好分析，完成后将自动更新下方预览。
                  </Alert>
                ) : effectiveDraftAdviceStatus === 'failed' ? (
                  <Alert tone="danger" title="AI 回家营养建议生成未完成">
                    {effectiveDraftAdviceError || '模型响应异常，请稍后重试'}
                  </Alert>
                ) : null}

                <AdminWeekPreview
                  key={`${activeDraft.id}-${activeDraftWeek.weekStart}`}
                  week={activeDraftWeek}
                  dietaryProfile={dietaryProfile}
                  adviceStatus={effectiveDraftAdviceStatus}
                  adviceError={effectiveDraftAdviceError}
                  saveDishLabel="更新预览"
                  onUpdateWeek={(nextWeek) => {
                    setDraftEdits((prev) => ({
                      ...prev,
                      [activeDraft.id]: nextWeek,
                    }));
                  }}
                />
              </>
            );
          })()}

          <div className={styles.publishBar}>
            <Checkbox
              checked={pushImmediately}
              onCheckedChange={(checked) =>
                setPushImmediately(checked === true)
              }
              label="发布后立即推送明日预告通知"
            />
            <Button
              type="button"
              size="lg"
              loading={publishingDraft}
              onClick={() => void handlePublishActiveDraft()}
            >
              <Check
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className={styles.buttonIcon}
              />
              确认无误并发布
            </Button>
          </div>
        </BrickCard>
      ) : null}

      {/* Zone C: Published Weeks Clean List & Preview */}
      <BrickCard
        as="section"
        tone="green"
        studs={4}
        aria-labelledby="published-weeks-heading"
        bodyClassName={styles.cardBody}
        header={
          <div className={styles.brickHeader}>
            <h2 id="published-weeks-heading" className={styles.brickTitle}>
              已发布周食谱 ({publishedWeeks.length})
            </h2>
            <span className={styles.brickMeta}>点选周次即可预览微调</span>
          </div>
        }
      >
        <p className={styles.sectionDesc}>
          点选任意周次即可预览菜品、点击单道菜右侧铅笔微调错字，或一键重算回家营养建议
        </p>

        {sortedPublishedWeeks.length === 0 || !activePublished ? (
          <EmptyState
            icon={<Sparkles size={22} strokeWidth={1.75} />}
            title="暂无已发布周食谱"
            description="在上方上传一张幼儿园周食谱图片，AI 识别后点击「确认无误并发布」即可上线。"
          />
        ) : (
          <>
            <div className={styles.weekPills} role="group" aria-label="选择已发布周食谱">
              {sortedPublishedWeeks.map((row) => {
                const isSelected =
                  row.week.weekStart === activePublished.week.weekStart;
                const rel = getRelativeWeekTag(
                  row.week.weekStart,
                  currentMonday,
                );
                return (
                  <button
                    key={row.week.weekStart}
                    type="button"
                    aria-pressed={isSelected}
                    className={[
                      styles.weekPill,
                      isSelected ? styles.weekPillActive : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => setSelectedPublishedStart(row.week.weekStart)}
                  >
                    <span>{formatWeekRange(row.week)}</span>
                    {rel ? (
                      <Badge size="sm" tone={rel.tone} pill>
                        {rel.label}
                      </Badge>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className={styles.publishedToolbar}>
              <div className={styles.publishedMeta}>
                <span className={styles.publishedTitle}>
                  {formatWeekRange(activePublished.week)}
                </span>
                <Badge size="sm" tone="neutral">
                  v{activePublished.revision}
                </Badge>
              </div>
              <div className={styles.toolbarActions}>
                {activePublished.imageUrl ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setLightboxImage({
                        url: activePublished.imageUrl ?? '',
                        title: `食谱原图 (${activePublished.week.weekStart})`,
                      })
                    }
                  >
                    <ImageIcon
                      size={14}
                      strokeWidth={1.75}
                      aria-hidden="true"
                      className={styles.buttonIcon}
                    />
                    查看原图
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={
                    regeneratingPublished ||
                    activePublished.adviceStatus === 'running'
                  }
                  onClick={() => void handleRegeneratePublishedAdvice()}
                >
                  <Sparkles
                    size={14}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className={styles.buttonIcon}
                  />
                  重算回家建议
                </Button>
                <ConfirmButton
                  tone="danger"
                  label="删除该周"
                  icon={<Trash2 size={14} strokeWidth={1.75} />}
                  prompt={`删除 ${formatWeekRange(activePublished.week)}？`}
                  confirmLabel="删除"
                  cancelLabel="取消"
                  pendingLabel="删除中"
                  doneLabel="已删除"
                  onConfirm={async () => {
                    const deletedWeekStart = activePublished.week.weekStart;
                    await onDeletePublishedWeek(deletedWeekStart);
                    setSelectedPublishedStart((prev) =>
                      prev === deletedWeekStart ? null : prev,
                    );
                  }}
                />
              </div>
            </div>

            {(() => {
              const publishedWeekStart = activePublished.week.weekStart;
              const inlineError = publishedAdviceInlineError[publishedWeekStart];
              const effectivePublishedAdviceStatus = regeneratingPublished
                ? 'running'
                : inlineError
                  ? 'failed'
                  : activePublished.adviceStatus;
              const effectivePublishedAdviceError =
                inlineError ?? activePublished.adviceError;
              return (
                <>
                  {effectivePublishedAdviceStatus === 'running' ? (
                    <Alert tone="info" title="AI 正在后台重算回家营养建议…">
                      已提交本周 AI 回家营养建议与菜品喜好分析，完成后将自动刷新下方内容。
                    </Alert>
                  ) : effectivePublishedAdviceStatus === 'failed' ? (
                    <Alert tone="danger" title="AI 回家营养建议生成未完成">
                      {effectivePublishedAdviceError ||
                        '模型响应异常，请稍后重试'}
                    </Alert>
                  ) : null}

                  <AdminWeekPreview
                    key={publishedWeekStart}
                    week={activePublished.week}
                    dietaryProfile={dietaryProfile}
                    adviceStatus={effectivePublishedAdviceStatus}
                    adviceError={effectivePublishedAdviceError}
                    saveDishLabel="保存修改"
                    onUpdateWeek={(nextWeek) =>
                      onSavePublishedWeek(
                        nextWeek,
                        '菜品已更新',
                        `已保存 ${formatWeekRange(nextWeek)} 的单道菜品微调。`,
                      )
                    }
                  />
                </>
              );
            })()}
          </>
        )}
      </BrickCard>

      {lightboxImage ? (
        <ImageLightbox
          imageUrl={lightboxImage.url}
          title={lightboxImage.title}
          onClose={() => setLightboxImage(null)}
        />
      ) : null}
    </div>
  );
}
