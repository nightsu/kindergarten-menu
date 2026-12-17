import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  computeDraftWarnings,
  getMondayOfWeek,
  type AdminDraftsListResponse,
  type AdminWeekResponse,
  type DraftWarning,
  type MenuDraftResponse,
  type MenuWeek,
} from '@kabu-menu/shared';
import { AdminWeekEditor } from './AdminWeekEditor.js';
import { ImageLightbox } from './ImageLightbox.js';
import {
  formatFileSizeKb,
  prepareMenuImageForUpload,
  type PreparedMenuImage,
} from '../lib/image-prep.js';

interface AdminDraftsPanelProps {
  initialMonday: string;
  drafts: MenuDraftResponse[];
  dailyQuota: AdminDraftsListResponse['dailyQuota'] | null;
  publishedWeeks: AdminWeekResponse[];
  uploading: boolean;
  publishingDraftId: string | null;
  deletingDraftId: string | null;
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
}

function warningBadgeMeta(warning: DraftWarning): {
  label: string;
  className: string;
} {
  switch (warning.type) {
    case 'date_mismatch':
      return {
        label: '⚠️ 日期可能不符',
        className: 'border-alertborder bg-alertbg text-accent',
      };
    case 'truncated_text':
      return {
        label: '⚠️ 疑似截断',
        className: 'border-alertborder bg-alertbg text-accent',
      };
    case 'duplicate_dish':
      return {
        label: '💡 同日重复菜品',
        className: 'border-line bg-warmbg text-warmtext',
      };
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
  uploading,
  publishingDraftId,
  deletingDraftId,
  onUploadAndParse,
  onPublishDraft,
  onDeleteDraft,
}: AdminDraftsPanelProps) {
  const [targetWeekStart, setTargetWeekStart] = useState(initialMonday);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [lastPrep, setLastPrep] = useState<PreparedMenuImage | null>(null);
  const [dragOver, setDragOver] = useState(false);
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeDraft =
    drafts.find((d) => d.id === selectedDraftId) ?? drafts[0] ?? null;

  const activeWarnings = activeDraft
    ? computeDraftWarnings(
        liveReviewState && liveReviewState.draftId === activeDraft.id
          ? liveReviewState.week
          : activeDraft.week,
      )
    : [];

  const handleFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setPrepError(null);
    setLastPrep(null);

    let prepared: PreparedMenuImage;
    try {
      prepared = await prepareMenuImageForUpload(file);
      setLastPrep(prepared);
    } catch (err) {
      setPrepError(
        err instanceof Error ? err.message : '图片预处理失败，请换一张图片重试',
      );
      return;
    }

    const created = await onUploadAndParse({
      blob: prepared.blob,
      filename: prepared.filename,
      weekStart: targetWeekStart,
    });
    if (created) {
      setSelectedDraftId(created.id);
      setLiveReviewState({ draftId: created.id, week: created.week });
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    void handleFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    void handleFile(file);
  };

  return (
    <div className="space-y-4">
      {/* Upload Card */}
      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[16px] font-bold text-ink">
              📸 AI 识别食谱图（草稿箱）
            </h2>
            <p className="text-[12px] text-muted">
              上传食谱原图后自动客户端压缩与 EXIF 纠偏，AI 识别结果进入草稿箱供人工核对后再发布
            </p>
          </div>
          {dailyQuota ? (
            <span className="rounded-full border border-line bg-paper px-2.5 py-1 font-mono text-[12px] text-muted">
              今日识别配额 {dailyQuota.used}/{dailyQuota.limit}
            </span>
          ) : null}
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label
            htmlFor="draft-target-monday"
            className="text-[13px] font-semibold text-ink"
          >
            目标周（周一）：
          </label>
          <input
            id="draft-target-monday"
            type="date"
            value={targetWeekStart}
            onChange={(e) => {
              if (e.target.value) {
                setTargetWeekStart(getMondayOfWeek(e.target.value));
              }
            }}
            className="rounded-lg border border-line bg-paper px-2.5 py-1.5 font-mono text-[14px] text-ink outline-none focus:border-accent"
          />
          <span className="text-[12px] text-muted">
            已自动定位到本周/下周周一，支持 iOS 快捷指令上传的草稿同步审阅
          </span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
            dragOver
              ? 'border-accent bg-warmbg'
              : 'border-line bg-paper'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            onChange={handleFileChange}
            disabled={uploading}
            className="hidden"
          />
          <p className="mb-2 text-[14px] font-medium text-ink">
            {uploading
              ? '正在调用 AI 视觉识别食谱，请耐心等待约 5–20 秒…'
              : '选择或拖放幼儿园周食谱图片（JPG / PNG / WebP）'}
          </p>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-xl bg-accent px-4 py-2 text-[14px] font-semibold text-white transition-opacity disabled:opacity-50"
          >
            {uploading ? 'AI 识别中…' : '选择图片并开始识别'}
          </button>

          {lastPrep ? (
            <p className="mt-2.5 font-mono text-[12px] text-muted">
              已预处理：{lastPrep.originalWidth}×{lastPrep.originalHeight} (
              {formatFileSizeKb(lastPrep.originalBytes)}) →{' '}
              {lastPrep.preparedWidth}×{lastPrep.preparedHeight} JPEG (
              {formatFileSizeKb(lastPrep.preparedBytes)})
              {lastPrep.wasDownscaled ? ' · 已按长边 ≤2048px 缩放并清除 EXIF' : ' · 已重编码并清除 EXIF'}
            </p>
          ) : null}

          {prepError ? (
            <p className="mt-2.5 rounded-lg border border-alertborder bg-alertbg px-3 py-1.5 text-[13px] font-medium text-accent">
              {prepError}
            </p>
          ) : null}
        </div>
      </section>

      {/* Pending Drafts List */}
      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[15px] font-bold text-ink">
            待审阅草稿（{drafts.length}）
          </h3>
          <span className="text-[12px] text-muted">草稿保留 7 天自动清理</span>
        </div>

        {drafts.length === 0 ? (
          <p className="rounded-xl border border-line bg-paper px-4 py-5 text-center text-[13px] text-muted">
            暂无待审阅草稿。上传一张食谱图，或通过 iOS 快捷指令发送图片到这里。
          </p>
        ) : (
          <div className="space-y-2">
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
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                    isSelected
                      ? 'border-accent bg-warmbg/60'
                      : 'border-line bg-paper'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    {item.imageUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxImage({
                            url: item.imageUrl ?? '',
                            title: `草稿原图 · ${item.targetWeekStart}`,
                          })
                        }
                        className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-line bg-card"
                        title="点击放大查看原图"
                      >
                        <img
                          src={item.imageUrl}
                          alt={`草稿 ${item.targetWeekStart}`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ) : null}

                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[14px] font-bold text-ink">
                          {item.targetWeekStart} 周
                        </span>
                        <span className="rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[11px] text-muted">
                          {item.modelUsed}
                        </span>
                        <span className="text-[11px] text-muted">
                          {formatCreatedAt(item.createdAt)}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {dateMismatchCount > 0 ? (
                          <span className="rounded-full border border-alertborder bg-alertbg px-2 py-0.5 text-[11px] font-semibold text-accent">
                            ⚠️ 日期可能不符
                          </span>
                        ) : null}
                        {truncatedCount > 0 ? (
                          <span className="rounded-full border border-alertborder bg-alertbg px-2 py-0.5 text-[11px] font-semibold text-accent">
                            ⚠️ 疑似截断 ({truncatedCount})
                          </span>
                        ) : null}
                        {duplicateCount > 0 ? (
                          <span className="rounded-full border border-line bg-warmbg px-2 py-0.5 text-[11px] font-medium text-warmtext">
                            💡 同日重复菜品 ({duplicateCount})
                          </span>
                        ) : null}
                        {item.warnings.length === 0 ? (
                          <span className="text-[11px] text-muted">
                            未检出明显异常，建议快速对照原图后发布
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDraftId(item.id);
                        setLiveReviewState({ draftId: item.id, week: item.week });
                      }}
                      className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold ${
                        isSelected
                          ? 'bg-accent text-white'
                          : 'border border-line bg-card text-ink hover:border-accent'
                      }`}
                    >
                      {isSelected ? '正在核对' : '打开核对'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingDraftId === item.id}
                      onClick={() => void onDeleteDraft(item.id)}
                      className="rounded-lg border border-line bg-card px-2.5 py-1.5 text-[12px] text-muted hover:border-accent hover:text-accent disabled:opacity-50"
                    >
                      {deletingDraftId === item.id ? '删除中…' : '丢弃'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Draft Review & Inline Editor */}
      {activeDraft ? (
        <section className="space-y-3">
          <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-bold text-ink">
                  草稿人工核对 · {activeDraft.targetWeekStart}
                </h3>
                <p className="text-[12px] text-muted">
                  可逐格修改菜名、过敏替代、园方标注与截断标记；确认后将自动转存原图并发布到首页
                </p>
              </div>
              {activeDraft.imageUrl ? (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({
                      url: activeDraft.imageUrl ?? '',
                      title: `草稿原图对照 · ${activeDraft.targetWeekStart}`,
                    })
                  }
                  className="rounded-xl border border-accent bg-warmbg px-3 py-1.5 text-[13px] font-semibold text-warmtext hover:bg-accent hover:text-white"
                >
                  🔍 放大对照原图
                </button>
              ) : null}
            </div>

            {activeWarnings.length > 0 ? (
              <div className="mt-3 space-y-1.5">
                {activeWarnings.map((warning, idx) => {
                  const meta = warningBadgeMeta(warning);
                  return (
                    <div
                      key={`${warning.type}-${warning.date ?? ''}-${idx}`}
                      className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] ${meta.className}`}
                    >
                      <span className="font-semibold">{meta.label}</span>
                      <span>{warning.message}</span>
                    </div>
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
            saving={publishingDraftId === activeDraft.id}
            rollingBack={false}
            hideWeekSwitcher
            submitLabel="确认无误并发布"
            onDraftChange={(nextWeek) =>
              setLiveReviewState({ draftId: activeDraft.id, week: nextWeek })
            }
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
