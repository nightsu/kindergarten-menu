import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import {
  MEAL_SLOTS,
  MenuWeekSchema,
  addDays,
  getIsoWeekday,
  isMondayDate,
  isValidCalendarDate,
  type MenuWeek,
} from '@kabu-menu/shared';
import { readTrimmedEnv, type ServerEnv } from '../middleware/security.js';

export type SupportedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ParseMenuImageInput {
  imageBytes: Uint8Array;
  mimeType: SupportedImageMimeType;
  targetWeekStart: string;
}

export interface ParsedMenuResult {
  week: MenuWeek;
  modelUsed: string;
  retried: boolean;
  usedFallback: boolean;
}

export interface VisionParserPort {
  isConfigured?(): boolean;
  parseMenuImage(input: ParseMenuImageInput): Promise<ParsedMenuResult>;
}

export interface VisionModelConfig {
  providerName: string;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface VisionParserConfig {
  primary: VisionModelConfig | null;
  fallback: VisionModelConfig | null;
  maxOutputTokens?: number;
}

export interface VisionCompletionRequest {
  modelConfig: VisionModelConfig;
  systemPrompt: string;
  userPrompt: string;
  imageBytes: Uint8Array;
  mimeType: SupportedImageMimeType;
  maxOutputTokens: number;
}

export type VisionTextGenerator = (
  req: VisionCompletionRequest,
) => Promise<string>;

export class VisionParserError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'VisionParserError';
    this.statusCode = statusCode;
  }
}

const DEFAULT_PRIMARY_BASE_URL = 'https://api.deepseek.com/v1';
const DEFAULT_PRIMARY_MODEL = 'deepseek-flash';
const DEFAULT_FALLBACK_BASE_URL = 'https://api.moonshot.cn/v1';
const DEFAULT_FALLBACK_MODEL = 'kimi-k3';
const DEFAULT_MAX_OUTPUT_TOKENS = 8192;

export function resolveVisionParserConfig(env: ServerEnv): VisionParserConfig {
  const primaryApiKey =
    readTrimmedEnv(env, 'AI_API_KEY') ?? readTrimmedEnv(env, 'DEEPSEEK_API_KEY');
  const primaryBaseUrl =
    readTrimmedEnv(env, 'AI_BASE_URL') ?? DEFAULT_PRIMARY_BASE_URL;
  const primaryModel =
    readTrimmedEnv(env, 'AI_MODEL') ?? DEFAULT_PRIMARY_MODEL;

  const fallbackApiKey =
    readTrimmedEnv(env, 'AI_FALLBACK_API_KEY') ??
    readTrimmedEnv(env, 'MOONSHOT_API_KEY');
  const fallbackBaseUrl =
    readTrimmedEnv(env, 'AI_FALLBACK_BASE_URL') ?? DEFAULT_FALLBACK_BASE_URL;
  const fallbackModel =
    readTrimmedEnv(env, 'AI_FALLBACK_MODEL') ?? DEFAULT_FALLBACK_MODEL;

  const rawMaxOutputTokens = readTrimmedEnv(env, 'AI_MAX_OUTPUT_TOKENS');
  let maxOutputTokens: number | undefined;
  if (rawMaxOutputTokens !== undefined) {
    const parsed = Number(rawMaxOutputTokens);
    if (Number.isInteger(parsed) && parsed > 0) {
      maxOutputTokens = parsed;
    }
  }

  return {
    primary: primaryApiKey
      ? {
          providerName: 'primaryVision',
          apiKey: primaryApiKey,
          baseUrl: primaryBaseUrl,
          model: primaryModel,
        }
      : null,
    fallback: fallbackApiKey
      ? {
          providerName: 'fallbackVision',
          apiKey: fallbackApiKey,
          baseUrl: fallbackBaseUrl,
          model: fallbackModel,
        }
      : null,
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
  };
}

function buildSystemPrompt(): string {
  return [
    '你是一个严谨的幼儿园周食谱图片结构化 OCR 解析助手。',
    '你必须只输出一个合法的 json 对象（不要输出任何额外说明或 markdown 代码块）。',
    '核心转录规则：',
    '1. 严格忠于原图逐字转录，绝对禁止脑补或补全被裁切/截断的文字。如果文字被截断（例如“(生津止咳，滋阴润”），请按可见文字如实保留，并把该菜品的 truncated 设为 true。',
    '2. 单元格内因排版折行的同一道菜或同一段标注必须合并为一条记录，不要拆分成两道菜。',
    '3. 括号内容必须按语义拆分，且 name 字段绝对不能保留任何中英文括号（()（））：',
    '   - 括号内是替代菜品名词短语（例如“（番茄炒肉丝）”“（白面馒头）”）-> 去掉括号后放入 allergyAlt；',
    '   - 括号内是功效、食疗、健康或园方说明（例如“（抗流感）”“（清热润肺，止咳化痰）”）-> 去掉括号后放入 note；',
    '   - 如果同时有替代菜品和功效说明，分别填入 allergyAlt 和 note。',
    '4. 未供应的餐次（表格中无该行或整格为空/斜杠）用 null 表示；存在菜品时用数组表示（每餐最多 12 道菜）。',
    '5. 支持弹性 1-7 天（节假日短周或周六/周日调休），只输出图片中实际存在的星期列。',
  ].join('\n');
}

function buildUserPrompt(
  targetWeekStart: string,
  validationFeedback?: string,
): string {
  const dayMapLines = [0, 1, 2, 3, 4, 5, 6]
    .map((offset) => {
      const date = addDays(targetWeekStart, offset);
      const weekday = offset + 1;
      const cn = ['一', '二', '三', '四', '五', '六', '日'][offset];
      return `星期${cn} -> date: "${date}", weekday: ${weekday}`;
    })
    .join('\n');

  const exampleJson = JSON.stringify(
    {
      schemaVersion: 1,
      weekStart: targetWeekStart,
      weekEnd: addDays(targetWeekStart, 4),
      headerDateText: '2026. 12. 14-2026. 12. 18',
      schoolName: '阳光幼儿园',
      days: [
        {
          date: targetWeekStart,
          weekday: 1,
          meals: {
            breakfast: [
              {
                name: '小米南瓜粥',
                allergyAlt: null,
                note: '健脾养胃',
                truncated: false,
              },
            ],
            morning_snack: [
              { name: '香蕉', allergyAlt: null, note: null, truncated: false },
            ],
            lunch: [
              {
                name: '菠萝咕咾肉',
                allergyAlt: '番茄炒肉丝',
                note: null,
                truncated: false,
              },
            ],
            afternoon_snack: [
              {
                name: '雪梨银耳汤',
                allergyAlt: null,
                note: '生津止咳，滋阴润',
                truncated: true,
              },
            ],
            dinner: null,
          },
        },
      ],
    },
    null,
    2,
  );

  const parts = [
    `请识别这张幼儿园周食谱图片，并输出符合以下结构的 json 对象。`,
    `管理员指定的目标周周一为 ${targetWeekStart}。请按下列映射将图片中的星期列映射到日历日期（只包含图片里实际出现的日期列，按日期递增排列）：`,
    dayMapLines,
    '同时，请把图片表头印刷的原始日期文字逐字提取到 headerDateText（若无则为 null），用于人工交叉核对。',
    '输出 json 示例（字段名必须完全一致）：',
    exampleJson,
  ];

  if (validationFeedback) {
    parts.push(
      '',
      '上一次输出的 json 未通过结构校验，请修正以下问题后重新输出完整合法的 json：',
      validationFeedback,
    );
  }

  return parts.join('\n');
}

function stripMarkdownFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

function normalizeCandidatePayload(
  raw: unknown,
  targetWeekStart: string,
): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return raw;
  }
  const obj = { ...(raw as Record<string, unknown>) };
  obj['schemaVersion'] = 1;
  obj['weekStart'] = targetWeekStart;

  if (Array.isArray(obj['days'])) {
    const normalizedDays = obj['days']
      .map((entry) => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          return entry;
        }
        const day = { ...(entry as Record<string, unknown>) };
        const rawWeekday = day['weekday'];
        const rawDate = day['date'];

        if (
          typeof rawWeekday === 'number' &&
          Number.isInteger(rawWeekday) &&
          rawWeekday >= 1 &&
          rawWeekday <= 7
        ) {
          day['date'] = addDays(targetWeekStart, rawWeekday - 1);
        } else if (typeof rawDate === 'string' && isValidCalendarDate(rawDate)) {
          const derivedWeekday = getIsoWeekday(rawDate);
          day['weekday'] = derivedWeekday;
          day['date'] = addDays(targetWeekStart, derivedWeekday - 1);
        }

        if (
          typeof day['meals'] === 'object' &&
          day['meals'] !== null &&
          !Array.isArray(day['meals'])
        ) {
          const meals = { ...(day['meals'] as Record<string, unknown>) };
          for (const slot of MEAL_SLOTS) {
            if (!(slot in meals) || meals[slot] === undefined) {
              meals[slot] = null;
            }
          }
          day['meals'] = meals;
        }

        return day;
      })
      .sort((a, b) => {
        const dateA =
          typeof a === 'object' && a !== null && 'date' in a
            ? String((a as { date: unknown }).date)
            : '';
        const dateB =
          typeof b === 'object' && b !== null && 'date' in b
            ? String((b as { date: unknown }).date)
            : '';
        return dateA.localeCompare(dateB);
      });

    obj['days'] = normalizedDays;
    const lastDay = normalizedDays[normalizedDays.length - 1];
    if (
      typeof lastDay === 'object' &&
      lastDay !== null &&
      'date' in lastDay &&
      typeof (lastDay as { date: unknown }).date === 'string'
    ) {
      obj['weekEnd'] = (lastDay as { date: string }).date;
    }
  }

  if (!('headerDateText' in obj)) {
    obj['headerDateText'] = null;
  }
  if (!('schoolName' in obj)) {
    obj['schoolName'] = null;
  }

  return obj;
}

function parseAndValidateOutput(
  rawText: string,
  targetWeekStart: string,
): { ok: true; week: MenuWeek } | { ok: false; feedback: string } {
  const cleaned = stripMarkdownFences(rawText);
  if (!cleaned) {
    return {
      ok: false,
      feedback: '模型返回了空字符串，请直接输出完整的 json 对象。',
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch (err) {
    return {
      ok: false,
      feedback: `JSON.parse 失败：${err instanceof Error ? err.message : '无效 JSON 语法'}`,
    };
  }

  const normalized = normalizeCandidatePayload(parsedJson, targetWeekStart);
  const result = MenuWeekSchema.safeParse(normalized);
  if (!result.success) {
    const issueSummary = result.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    return { ok: false, feedback: `Zod 校验失败：${issueSummary}` };
  }

  return { ok: true, week: result.data };
}

export const defaultVisionTextGenerator: VisionTextGenerator = async (req) => {
  const provider = createOpenAICompatible({
    name: req.modelConfig.providerName,
    apiKey: req.modelConfig.apiKey,
    baseURL: req.modelConfig.baseUrl,
  });

  const result = await generateText({
    model: provider.chatModel(req.modelConfig.model),
    system: req.systemPrompt,
    maxOutputTokens: req.maxOutputTokens,
    temperature: 0.1,
    providerOptions: {
      [req.modelConfig.providerName]: {
        response_format: { type: 'json_object' },
      },
    },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: req.userPrompt },
          {
            type: 'file',
            data: req.imageBytes,
            mediaType: req.mimeType,
          },
        ],
      },
    ],
  });

  return result.text;
};

export class OpenAICompatibleVisionParser implements VisionParserPort {
  private readonly config: VisionParserConfig;
  private readonly generate: VisionTextGenerator;

  constructor(
    config: VisionParserConfig,
    generate: VisionTextGenerator = defaultVisionTextGenerator,
  ) {
    this.config = config;
    this.generate = generate;
  }

  private async runSingleAttempt(
    modelConfig: VisionModelConfig,
    input: ParseMenuImageInput,
    validationFeedback?: string,
  ): Promise<{ ok: true; week: MenuWeek } | { ok: false; feedback: string }> {
    try {
      const rawText = await this.generate({
        modelConfig,
        systemPrompt: buildSystemPrompt(),
        userPrompt: buildUserPrompt(input.targetWeekStart, validationFeedback),
        imageBytes: input.imageBytes,
        mimeType: input.mimeType,
        maxOutputTokens: this.config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      });
      return parseAndValidateOutput(rawText, input.targetWeekStart);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, feedback: `模型调用异常：${message}` };
    }
  }

  isConfigured(): boolean {
    return Boolean(this.config.primary || this.config.fallback);
  }

  async parseMenuImage(input: ParseMenuImageInput): Promise<ParsedMenuResult> {
    if (!isMondayDate(input.targetWeekStart)) {
      throw new VisionParserError(
        `targetWeekStart (${input.targetWeekStart}) 必须是周一日期`,
        400,
      );
    }

    const primary = this.config.primary;
    const fallback = this.config.fallback;

    if (!primary && !fallback) {
      throw new VisionParserError(
        'AI 视觉模型未配置：请设置 AI_API_KEY（或 DEEPSEEK_API_KEY）',
        503,
      );
    }

    let lastFeedback = '未知解析错误';

    if (primary) {
      const first = await this.runSingleAttempt(primary, input);
      if (first.ok) {
        return {
          week: first.week,
          modelUsed: primary.model,
          retried: false,
          usedFallback: false,
        };
      }
      lastFeedback = first.feedback;

      // Retry ONCE on primary with specific Zod/parse feedback
      const retry = await this.runSingleAttempt(primary, input, first.feedback);
      if (retry.ok) {
        return {
          week: retry.week,
          modelUsed: primary.model,
          retried: true,
          usedFallback: false,
        };
      }
      lastFeedback = retry.feedback;
    }

    if (fallback) {
      const fallbackAttempt = await this.runSingleAttempt(
        fallback,
        input,
        primary ? lastFeedback : undefined,
      );
      if (fallbackAttempt.ok) {
        return {
          week: fallbackAttempt.week,
          modelUsed: fallback.model,
          retried: Boolean(primary),
          usedFallback: Boolean(primary),
        };
      }
      lastFeedback = fallbackAttempt.feedback;
    }

    throw new VisionParserError(`AI 食谱识别失败：${lastFeedback}`, 502);
  }
}

export function createVisionParserFromEnv(env: ServerEnv): VisionParserPort {
  return new OpenAICompatibleVisionParser(resolveVisionParserConfig(env));
}
