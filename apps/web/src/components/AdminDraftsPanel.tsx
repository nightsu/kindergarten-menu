import { Image as ImageIcon, Sparkles, Trash2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { ConfirmMorph } from '@/components/arc/confirm-morph/confirm-morph';
import { DatePicker } from '@/components/arc/date-picker/date-picker';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import {
  FileDropzone,
  type FileDropzoneItem,
} from '@/components/arc/file-dropzone/file-dropzone';
import { UsageMeter } from '@/components/arc/usage-meter/usage-meter';
import {
  computeDraftWarnings,
  getMondayOfWeek,
  type AdminDraftsListResponse,
  type AdminWeekResponse,
  type DraftWarning,
  type MenuDraftResponse,
  type MenuWeek,
} from '@kabu-menu/shared';
import {
  calendarDateToLocalDate,
  localDateToCalendarDate,
} from '../lib/date-picker-adapter.js';
import {
  formatFileSizeKb,
  prepareMenuImageForUpload,
  type PreparedMenuImage,
} from '../lib/image-prep.js';
import styles from './AdminDraftsPanel.module.css';
import { AdminWeekEditor } from './AdminWeekEditor.js';
import { ImageLightbox } from './ImageLightbox.js';

interface AdminDraftsPanelProps {
  initialMonday: string;
  drafts: MenuDraftResponse[];
  dailyQuota: AdminDraftsListResponse['dailyQuota'] | null;
  publishedWeeks: AdminWeekResponse[];
  onUploadAndParse: (params: {
    blob: Blob;
    filename: string;
    weekStart: string;
  }) => Promise<MenuDraftResponse | null>;
  onPublishDraft: (
    draftId: string,
    week: MenuWeek,
    options: { pushImmediately: boolean },
  ) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
  onGenerateAdvice?: (
    week: MenuWeek,
  ) => Promise<{ week: MenuWeek; modelUsed: string }>;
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

function formatCreatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminDraftsPanel({
  initialMonday,
  drafts,
  dailyQuota,
  publishedWeeks,
  onUploadAndParse,
  onPublishDraft,
  onDeleteDraft,
  onGenerateAdvice,
}: AdminDraftsPanelProps) {
  const [targetWeekStart, setTargetWeekStart] = useState(initialMonday);
  const [lastPrep, setLastPrep] = useState<PreparedMenuImage | null>(null);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(
    () => drafts[0]?.id ?? null,
  );
  const [liveReviewState, setLiveReviewState] = useState<{
    draftId: string;
    week: MenuWeek;
  } | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    title: string;
  } | null>(null);

  const activeDraft =
    drafts.find((d) => d.id === selectedDraftId) ?? drafts[0] ?? null;

  const activeDraftId = activeDraft?.id ?? null;

  const handleReviewWeekChange = useCallback(
    (nextWeek: MenuWeek) => {
      if (!activeDraftId) {
        return;
      }
      setLiveReviewState((prev) => {
        if (prev?.draftId === activeDraftId && prev.week === nextWeek) {
          return prev;
        }
        return { draftId: activeDraftId, week: nextWeek };
      });
    },
    [activeDraftId],
  );

  const activeWarnings = activeDraft
    ? computeDraftWarnings(
        liveReviewState && liveReviewState.draftId === activeDraft.id
          ? liveReviewState.week
          : activeDraft.week,
      )
    : [];

  const handleDropzoneUpload = async (
    item: FileDropzoneItem,
    { onProgress }: { onProgress: (percent: number) => void; signal: AbortSignal },
  ): Promise<void> => {
    if (!item.file) {
      throw new Error('未读取到图片文件');
    }
    onProgress(15);
    const prepared = await prepareMenuImageForUpload(item.file);
    setLastPrep(prepared);
    onProgress(40);

    const created = await onUploadAndParse({
      blob: prepared.blob,
      filename: prepared.filename,
      weekStart: targetWeekStart,
    });

    if (!created) {
      throw new Error('AI 视觉识别未完成，请查看上方提示后重试');
    }
    onProgress(100);
    setSelectedDraftId(created.id);
    setLiveReviewState({ draftId: created.id, week: created.week });
  };

  return (
    <div className={styles.stack}>
      <section aria-labelledby="ai-upload-heading" className={styles.section}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 id="ai-upload-heading" className={styles.sectionTitle}>
              上传食谱图生成草稿
            </h2>
            <p className={styles.sectionDesc}>
              客户端自动修正手机照片方向并压缩，多模态模型识别后进入草稿箱供人工核对发布
            </p>
          </div>
        </div>

        <div className={styles.uploadRow}>
          <DatePicker
            label="识别归属目标周 (自动对齐周一)"
            locale="zh-CN"
            showToday
            value={calendarDateToLocalDate(targetWeekStart)}
            onChange={(picked) => {
              if (picked) {
                setTargetWeekStart(
                  getMondayOfWeek(localDateToCalendarDate(picked)),
                );
              }
            }}
            description="识别完成后，也可在下方草稿核对区一键重调目标周一"
          />

          {dailyQuota ? (
            <UsageMeter
              label="今日 AI 视觉识别配额"
              unit=" 次"
              decimals={0}
              freeLabel="今日剩余"
              overLabel="超出上限"
              limit={dailyQuota.limit}
              segments={[
                {
                  id: 'used',
                  label: '今日已用',
                  value: dailyQuota.used,
                },
              ]}
            />
          ) : null}
        </div>

        <FileDropzone
          accept="image/jpeg,image/png,image/webp,image/*"
          multiple={false}
          maxFiles={3}
          maxSize={10 * 1024 * 1024}
          compactAt={1}
          label="拖放或点击选择幼儿园周食谱图片"
          description="支持 JPG、PNG、WebP 或直接粘贴截图，单张最大 10 MB"
          dropLabel="松开即可开始识别本周食谱"
          note="识别约需 10 至 25 秒，完成后自动打开下方草稿审校"
          onUpload={handleDropzoneUpload}
        />

        {lastPrep ? (
          <p className={styles.prepNote}>
            最近一次图片预处理：{lastPrep.originalWidth}×{lastPrep.originalHeight} (
            {formatFileSizeKb(lastPrep.originalBytes)}) 转为{' '}
            {lastPrep.preparedWidth}×{lastPrep.preparedHeight} JPEG (
            {formatFileSizeKb(lastPrep.preparedBytes)})，已清除拍摄元数据
          </p>
        ) : null}
      </section>

      <section aria-labelledby="pending-drafts-heading" className={styles.section}>
        <div className={styles.sectionHeader}>
          <div>
            <h3 id="pending-drafts-heading" className={styles.sectionTitle}>
              待审阅草稿 ({drafts.length})
            </h3>
            <p className={styles.sectionDesc}>
              包含网页上传与 iOS 快捷指令传入的草稿，保留 7 天自动清理
            </p>
          </div>
        </div>

        {drafts.length === 0 ? (
          <EmptyState
            icon={<Sparkles size={22} strokeWidth={1.75} />}
            title="暂无待审阅草稿"
            description="在上方选择一张老师发布的周食谱图片，几秒后即可在这里对照原图核对发布。"
          />
        ) : (
          <div className={styles.draftList}>
            {drafts.map((item) => {
              const isSelected = activeDraft?.id === item.id;
              const dateMismatchCount = item.warnings.filter(
                (w) => w.type === 'date_mismatch',
              ).length;
              const truncatedCount = item.warnings.filter(
                (w) => w.type === 'truncated_text',
              ).length;
              const duplicateCount = item.warnings.filter(
                (w) => w.type === 'duplicate_dish',
              ).length;

              return (
                <div
                  key={item.id}
                  className={[
                    styles.draftItem,
                    isSelected ? styles.draftItemActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div className={styles.draftLeft}>
                    {item.imageUrl ? (
                      <button
                        type="button"
                        aria-label={`放大查看 ${item.targetWeekStart} 草稿原图`}
                        onClick={() =>
                          setLightboxImage({
                            url: item.imageUrl ?? '',
                            title: `草稿原图 (${item.targetWeekStart})`,
                          })
                        }
                        className={styles.thumbButton}
                      >
                        <img
                          src={item.imageUrl}
                          alt={`草稿 ${item.targetWeekStart}`}
                          className={styles.thumbImage}
                        />
                      </button>
                    ) : null}

                    <div className={styles.draftInfo}>
                      <div className={styles.draftTitleRow}>
                        <span className={styles.draftWeek}>
                          {item.targetWeekStart} 周
                        </span>
                        <Badge size="sm" tone="neutral">
                          {item.modelUsed}
                        </Badge>
                        <span className={styles.draftTime}>
                          {formatCreatedAt(item.createdAt)}
                        </span>
                      </div>

                      <div className={styles.draftBadges}>
                        {dateMismatchCount > 0 ? (
                          <Badge size="sm" tone="warning" pill>
                            日期可能不符
                          </Badge>
                        ) : null}
                        {truncatedCount > 0 ? (
                          <Badge size="sm" tone="warning" pill>
                            {`疑似截断 ${truncatedCount}`}
                          </Badge>
                        ) : null}
                        {duplicateCount > 0 ? (
                          <Badge size="sm" tone="info" pill>
                            {`同日同名菜 ${duplicateCount}`}
                          </Badge>
                        ) : null}
                        {item.warnings.length === 0 ? (
                          <Badge size="sm" tone="success" pill>
                            结构校验通过
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className={styles.draftActions}>
                    <Button
                      type="button"
                      size="sm"
                      variant={isSelected ? 'primary' : 'secondary'}
                      onClick={() => {
                        setSelectedDraftId(item.id);
                        setLiveReviewState({
                          draftId: item.id,
                          week: item.week,
                        });
                      }}
                    >
                      {isSelected ? '正在核对' : '打开核对'}
                    </Button>
                    <ConfirmMorph
                      tone="danger"
                      label="丢弃草稿"
                      icon={<Trash2 size={14} strokeWidth={1.75} />}
                      prompt="确认丢弃这份草稿吗？"
                      confirmLabel="确认丢弃"
                      cancelLabel="保留"
                      pendingLabel="正在删除"
                      doneLabel="已丢弃"
                      onConfirm={() => onDeleteDraft(item.id)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {activeDraft ? (
        <section aria-label="草稿人工核对与发布" className={styles.reviewStack}>
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <div>
                <h3 className={styles.sectionTitle}>
                  草稿人工核对 ({activeDraft.targetWeekStart})
                </h3>
                <p className={styles.sectionDesc}>
                  可逐格修改菜名、过敏替代与园方标注，确认无误后将自动转存原图并正式发布
                </p>
              </div>
              {activeDraft.imageUrl ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setLightboxImage({
                      url: activeDraft.imageUrl ?? '',
                      title: `草稿原图对照 (${activeDraft.targetWeekStart})`,
                    })
                  }
                >
                  <ImageIcon
                    size={15}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className={styles.buttonIcon}
                  />
                  放大对照原图
                </Button>
              ) : null}
            </div>

            {activeWarnings.length > 0 ? (
              <div className={styles.warningsStack}>
                {activeWarnings.map((warning, idx) => {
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
          </div>

          <AdminWeekEditor
            key={activeDraft.id}
            initialMonday={activeDraft.targetWeekStart}
            initialWeek={activeDraft.week}
            publishedWeeks={publishedWeeks}
            hideWeekSwitcher
            submitLabel="确认无误并发布"
            onDraftChange={handleReviewWeekChange}
            onGenerateAdvice={onGenerateAdvice}
            onSave={(editedWeek, options) =>
              onPublishDraft(activeDraft.id, editedWeek, options)
            }
          />
        </section>
      ) : null}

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
