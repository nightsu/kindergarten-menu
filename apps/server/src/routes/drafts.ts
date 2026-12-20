import { Hono, type Context } from 'hono';
import {
  MEAL_SLOTS,
  MenuWeekSchema,
  addDays,
  dayHasServedDishes,
  getLogicalAdminTargetMonday,
  inferMondayFromHeaderDateText,
  isMondayDate,
  isValidCalendarDate,
  reanchorMenuWeekToMonday,
  type AdminDraftsListResponse,
  type AdminWeekResponse,
  type MenuDay,
  type MenuDraftResponse,
  type MenuWeek,
} from '@kabu-menu/shared';
import type { BackgroundAdviceRunner } from '../ai/background-advice-runner.js';
import type { HomeAdviceGeneratorPort } from '../ai/home-advice-generator.js';
import {
  VisionParserError,
  type VisionParserPort,
} from '../ai/vision-parser.js';
import type { AdminWeeklyMenuRow, MenuDatabase } from '../db.js';
import {
  DraftStore,
  MAX_IMAGE_UPLOAD_BYTES,
  type DraftRecord,
} from '../drafts/draft-store.js';
import { PendingUploadStore } from '../drafts/pending-upload-store.js';
import {
  detectImageMagicBytes,
  extractPublishPayload,
  readBoundedRequestBuffer,
  respondWithPublishedWeek,
  sendSandboxedImage,
} from '../media.js';
import { extractClientIp } from '../middleware/security.js';
import type { PushEngine } from '../push/engine.js';

export interface DraftRoutesDeps {
  db: MenuDatabase;
  draftStore: DraftStore;
  visionParser: VisionParserPort;
  homeAdviceGenerator: HomeAdviceGeneratorPort;
  backgroundAdviceRunner: BackgroundAdviceRunner;
  pushEngine: PushEngine;
  clock: () => number;
  trustProxy: boolean;
  toAdminWeekResponse: (row: AdminWeeklyMenuRow) => AdminWeekResponse;
}

function createEmptyManualFallbackWeek(weekStart: string): MenuWeek {
  const days: MenuDay[] = [];
  for (let i = 0; i < 5; i += 1) {
    const date = addDays(weekStart, i);
    const meals = {} as MenuDay['meals'];
    for (const slot of MEAL_SLOTS) {
      meals[slot] = [];
    }
    days.push({
      date,
      weekday: i + 1,
      meals,
    });
  }
  return {
    schemaVersion: 1,
    weekStart,
    weekEnd: addDays(weekStart, 4),
    headerDateText: null,
    schoolName: null,
    days,
  };
}

export function createDraftRoutes(deps: DraftRoutesDeps) {
  const pendingUploads = new PendingUploadStore();

  function toEnrichedDraftResponse(record: DraftRecord): MenuDraftResponse {
    const base = deps.draftStore.toResponse(record);
    const state = deps.backgroundAdviceRunner.getDraftState(record.id);
    if (state.status !== 'idle') {
      return {
        ...base,
        adviceStatus: state.status,
        adviceError: state.error,
      };
    }
    return base;
  }

  async function extractValidatedUpload(
    c: Context,
    nowMs: number,
  ): Promise<
    | {
        ok: true;
        imageBytes: Uint8Array;
        detected: {
          ext: 'jpg' | 'png' | 'webp';
          mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
        };
        targetWeekStart: string;
        hasExplicitWeekStart: boolean;
        asyncAdvice: boolean;
      }
    | { ok: false; response: Response }
  > {
    const contentType = c.req.header('content-type') ?? '';
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      return {
        ok: false,
        response: c.json(
          { error: '请使用 multipart/form-data 上传食谱图片' },
          400,
        ),
      };
    }

    if (deps.visionParser.isConfigured && !deps.visionParser.isConfigured()) {
      return {
        ok: false,
        response: c.json(
          {
            error:
              'AI 视觉模型未配置：请设置 AI_API_KEY（或 DEEPSEEK_API_KEY）',
          },
          503,
        ),
      };
    }

    // Enforce daily AI parse quota BEFORE buffering or parsing the multipart upload body
    const earlyQuota = deps.draftStore.canConsumeParseQuota(nowMs);
    if (!earlyQuota.allowed) {
      return {
        ok: false,
        response: c.json(
          {
            error: `今日 AI 识别配额已用尽（${earlyQuota.quota.used}/${earlyQuota.quota.limit}），请明日再试或改用手动录入`,
            dailyQuota: earlyQuota.quota,
          },
          429,
        ),
      };
    }

    // Allow a small envelope overhead above the 10MB image cap for multipart boundaries & fields
    const maxMultipartBytes = MAX_IMAGE_UPLOAD_BYTES + 256 * 1024;
    const bounded = await readBoundedRequestBuffer(c, maxMultipartBytes);
    if (!bounded.ok) {
      return {
        ok: false,
        response: c.json(
          { error: '上传文件过大，单张图片不能超过 10MB' },
          413,
        ),
      };
    }

    let formData: FormData;
    try {
      const syntheticReq = new Request(c.req.url, {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: Buffer.from(bounded.bytes),
      });
      formData = await syntheticReq.formData();
    } catch {
      return {
        ok: false,
        response: c.json({ error: '无法解析 multipart 表单数据' }, 400),
      };
    }

    const rawFile = formData.get('file') ?? formData.get('image');
    if (!(rawFile instanceof Blob)) {
      return {
        ok: false,
        response: c.json(
          { error: '请上传图片文件（表单字段名：file 或 image）' },
          400,
        ),
      };
    }

    if (rawFile.size === 0) {
      return {
        ok: false,
        response: c.json({ error: '上传的图片文件为空' }, 400),
      };
    }

    if (rawFile.size > MAX_IMAGE_UPLOAD_BYTES) {
      return {
        ok: false,
        response: c.json(
          { error: '上传文件过大，单张图片不能超过 10MB' },
          413,
        ),
      };
    }

    const imageBytes = new Uint8Array(await rawFile.arrayBuffer());
    const detected = detectImageMagicBytes(imageBytes);
    if (!detected) {
      return {
        ok: false,
        response: c.json(
          {
            error:
              '不支持的文件格式：仅支持真实 JPEG / PNG / WebP 图片（已拒绝非图片或伪造扩展名文件）',
          },
          400,
        ),
      };
    }

    const rawWeekStart = formData.get('weekStart');
    const hasExplicitWeekStart =
      typeof rawWeekStart === 'string' && rawWeekStart.trim().length > 0;
    let targetWeekStart: string;
    if (hasExplicitWeekStart) {
      const candidate = rawWeekStart.trim();
      if (!isValidCalendarDate(candidate) || !isMondayDate(candidate)) {
        return {
          ok: false,
          response: c.json(
            { error: 'weekStart 必须是有效的周一日期 (YYYY-MM-DD)' },
            400,
          ),
        };
      }
      targetWeekStart = candidate;
    } else {
      targetWeekStart = getLogicalAdminTargetMonday(nowMs);
    }

    const queryAsync = c.req.query('asyncAdvice');
    const formAsync = formData.get('asyncAdvice');
    const asyncAdvice = queryAsync === '1' || formAsync === '1';

    return {
      ok: true,
      imageBytes,
      detected,
      targetWeekStart,
      hasExplicitWeekStart,
      asyncAdvice,
    };
  }

  async function executeVisionParseToDraft(
    c: Context,
    params: {
      imageBytes: Uint8Array;
      detected: {
        ext: 'jpg' | 'png' | 'webp';
        mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      };
      targetWeekStart: string;
      hasExplicitWeekStart: boolean;
      asyncAdvice: boolean;
      nowMs: number;
    },
  ) {
    const {
      imageBytes,
      detected,
      targetWeekStart,
      hasExplicitWeekStart,
      asyncAdvice,
      nowMs,
    } = params;

    if (deps.visionParser.isConfigured && !deps.visionParser.isConfigured()) {
      return c.json(
        {
          error:
            'AI 视觉模型未配置：请设置 AI_API_KEY（或 DEEPSEEK_API_KEY）',
        },
        503,
      );
    }

    const quotaCheck = deps.draftStore.canConsumeParseQuota(nowMs);
    if (!quotaCheck.allowed) {
      return c.json(
        {
          error: `今日 AI 识别配额已用尽（${quotaCheck.quota.used}/${quotaCheck.quota.limit}），请明日再试或改用手动录入`,
          dailyQuota: quotaCheck.quota,
        },
        429,
      );
    }

    // Consume quota once we confirm AI is configured and commit to calling the vision provider
    deps.draftStore.incrementParseQuota(nowMs);

    try {
      const parsed = await deps.visionParser.parseMenuImage({
        imageBytes,
        mimeType: detected.mimeType,
        targetWeekStart,
      });

      let parsedWeek: MenuWeek = parsed.week;
      let effectiveTargetWeekStart = targetWeekStart;

      if (!hasExplicitWeekStart) {
        const inferredMonday = inferMondayFromHeaderDateText(
          parsed.week.headerDateText,
          nowMs,
        );
        if (inferredMonday && inferredMonday !== parsed.week.weekStart) {
          parsedWeek = reanchorMenuWeekToMonday(parsed.week, inferredMonday);
          effectiveTargetWeekStart = inferredMonday;
        } else if (inferredMonday) {
          effectiveTargetWeekStart = inferredMonday;
        }
      }

      if (asyncAdvice) {
        const draft = deps.draftStore.createDraft({
          targetWeekStart: effectiveTargetWeekStart,
          week: parsedWeek,
          imageBytes,
          imageExt: detected.ext,
          modelUsed: parsed.modelUsed,
          nowMs,
        });

        deps.backgroundAdviceRunner.enqueueDraftEnrichment(
          draft.id,
          parsedWeek,
          extractClientIp(c, deps.trustProxy),
        );

        return c.json(
          {
            draft: toEnrichedDraftResponse(draft),
            dailyQuota: deps.draftStore.getDailyQuota(nowMs),
          },
          201,
        );
      }

      let finalWeek: MenuWeek = parsedWeek;
      let adviceWarning: string | undefined;

      const adviceConfigured =
        !deps.homeAdviceGenerator.isConfigured ||
        deps.homeAdviceGenerator.isConfigured();
      if (adviceConfigured) {
        try {
          const publicSettings = deps.db.getPublicSettings();
          const enriched = await deps.homeAdviceGenerator.populateWeekAdvice({
            week: parsedWeek,
            allergyKeywords: publicSettings.allergyKeywords,
            dislikeKeywords: publicSettings.dislikeKeywords,
            likedKeywords: publicSettings.likedKeywords,
            childNickname: publicSettings.childNickname,
          });
          finalWeek = enriched.week;
        } catch (adviceErr) {
          console.warn(
            '[drafts/parse] HomeAdvice step-2 degraded gracefully:',
            adviceErr instanceof Error ? adviceErr.message : adviceErr,
          );
          adviceWarning =
            '食谱文字已识别完成，但回家营养建议暂未生成，可在下方预览区点击「重算回家建议」补齐。';
        }
      }

      const draft = deps.draftStore.createDraft({
        targetWeekStart: effectiveTargetWeekStart,
        week: finalWeek,
        imageBytes,
        imageExt: detected.ext,
        modelUsed: parsed.modelUsed,
        nowMs,
      });

      return c.json(
        {
          draft: toEnrichedDraftResponse(draft),
          dailyQuota: deps.draftStore.getDailyQuota(nowMs),
          ...(adviceWarning ? { adviceWarning } : {}),
        },
        201,
      );
    } catch (err) {
      if (err instanceof VisionParserError && err.statusCode === 400) {
        return c.json({ error: err.message }, 400);
      }
      if (err instanceof VisionParserError && err.statusCode === 503) {
        return c.json({ error: err.message }, 503);
      }

      // Preserve uploaded image in a manual-fallback MenuDraft so the user never loses their upload on AI failure
      const fallbackDraft = deps.draftStore.createDraft({
        targetWeekStart,
        week: createEmptyManualFallbackWeek(targetWeekStart),
        imageBytes,
        imageExt: detected.ext,
        modelUsed: 'manual-fallback',
        nowMs,
      });

      const detail =
        err instanceof VisionParserError
          ? err.message
          : err instanceof Error
            ? `AI 食谱识别失败：${err.message}`
            : 'AI 食谱识别失败';

      return c.json(
        {
          error: `${detail}（已为你保留上传原图并生成空白草稿，可直接对照原图手动录入）`,
          draft: toEnrichedDraftResponse(fallbackDraft),
          dailyQuota: deps.draftStore.getDailyQuota(nowMs),
        },
        502,
      );
    }
  }

  return new Hono()
    .get('/api/admin/drafts', (c) => {
      const nowMs = deps.clock();
      const records = deps.draftStore.listDrafts(nowMs);
      deps.backgroundAdviceRunner.pruneStaleDraftStates(
        new Set(records.map((r) => r.id)),
      );
      const drafts = records.map((record) => toEnrichedDraftResponse(record));
      const response: AdminDraftsListResponse = {
        drafts,
        dailyQuota: deps.draftStore.getDailyQuota(nowMs),
      };
      return c.json(response, 200);
    })
    .post('/api/admin/drafts/upload', async (c) => {
      const nowMs = deps.clock();
      deps.draftStore.purgeExpiredDrafts(nowMs);
      pendingUploads.prune(nowMs);

      const extracted = await extractValidatedUpload(c, nowMs);
      if (!extracted.ok) {
        return extracted.response;
      }

      const uploadId = pendingUploads.stage(
        {
          bytes: extracted.imageBytes,
          ext: extracted.detected.ext,
          mimeType: extracted.detected.mimeType,
          targetWeekStart: extracted.targetWeekStart,
          hasExplicitWeekStart: extracted.hasExplicitWeekStart,
        },
        nowMs,
      );

      return c.json(
        {
          uploadId,
          targetWeekStart: extracted.targetWeekStart,
          dailyQuota: deps.draftStore.getDailyQuota(nowMs),
        },
        201,
      );
    })
    .post('/api/admin/drafts/uploads/:uploadId/parse', async (c) => {
      const nowMs = deps.clock();
      deps.draftStore.purgeExpiredDrafts(nowMs);

      const uploadId = c.req.param('uploadId');
      const pending = pendingUploads.take(uploadId, nowMs);
      if (!pending) {
        return c.json(
          { error: '上传缓存已失效或不存在，请重新选择图片上传' },
          404,
        );
      }

      const asyncAdvice = c.req.query('asyncAdvice') !== '0';

      return executeVisionParseToDraft(c, {
        imageBytes: pending.bytes,
        detected: { ext: pending.ext, mimeType: pending.mimeType },
        targetWeekStart: pending.targetWeekStart,
        hasExplicitWeekStart: pending.hasExplicitWeekStart,
        asyncAdvice,
        nowMs,
      });
    })
    .post('/api/admin/drafts/parse', async (c) => {
      const nowMs = deps.clock();
      deps.draftStore.purgeExpiredDrafts(nowMs);

      const extracted = await extractValidatedUpload(c, nowMs);
      if (!extracted.ok) {
        return extracted.response;
      }

      return executeVisionParseToDraft(c, {
        imageBytes: extracted.imageBytes,
        detected: extracted.detected,
        targetWeekStart: extracted.targetWeekStart,
        hasExplicitWeekStart: extracted.hasExplicitWeekStart,
        asyncAdvice: extracted.asyncAdvice,
        nowMs,
      });
    })
    .get('/api/admin/drafts/:id/image', (c) => {
      const id = c.req.param('id');
      const draft = deps.draftStore.getDraft(id, deps.clock());
      if (!draft) {
        return c.json({ error: 'Draft not found' }, 404);
      }
      const imagePath = deps.draftStore.getDraftImagePath(draft);
      if (!imagePath) {
        return c.json({ error: 'Draft image not found' }, 404);
      }
      return sendSandboxedImage(c, imagePath, 'private, no-store');
    })
    .delete('/api/admin/drafts/:id', (c) => {
      const id = c.req.param('id');
      deps.backgroundAdviceRunner.clearDraftState(id);
      const deleted = deps.draftStore.deleteDraft(id, deps.clock());
      if (!deleted) {
        return c.json({ error: 'Draft not found' }, 404);
      }
      return c.json({ ok: true }, 200);
    })
    .post('/api/admin/drafts/:id/publish', async (c) => {
      const id = c.req.param('id');

      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const { pushImmediately, weekCandidate } = extractPublishPayload(rawBody);
      const parsed = MenuWeekSchema.safeParse(weekCandidate);
      if (!parsed.success) {
        return c.json(
          {
            error: '食谱数据校验失败',
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
          400,
        );
      }

      const normalizedWeek: MenuWeek = {
        ...parsed.data,
        days: parsed.data.days.map((day) =>
          dayHasServedDishes(day) ? day : { ...day, homeAdvice: null },
        ),
      };

      const saved = deps.draftStore.publishDraft(id, normalizedWeek, deps.clock());
      if (!saved) {
        return c.json({ error: '草稿不存在或已过期' }, 404);
      }

      deps.backgroundAdviceRunner.clearDraftState(id);
      deps.backgroundAdviceRunner.enqueuePublishedWeekAutoHeal(
        saved,
        extractClientIp(c, deps.trustProxy),
      );

      return respondWithPublishedWeek(
        c,
        deps.toAdminWeekResponse(saved),
        pushImmediately,
        deps.pushEngine,
      );
    });
}
