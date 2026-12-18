import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import { z } from 'zod';
import {
  HomeAdviceSchema,
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  dayHasServedDishes,
  expandAllergyKeywordsWithDerivatives,
  matchDislikes,
  type HomeAdvice,
  type MenuDay,
  type MenuWeek,
} from '@kabu-menu/shared';
import type { ServerEnv } from '../middleware/security.js';
import {
  resolveVisionParserConfig,
  type VisionModelConfig,
  type VisionParserConfig,
} from './vision-parser.js';

export interface PopulateWeekAdviceInput {
  week: MenuWeek;
  allergyKeywords?: readonly string[];
  dislikeKeywords: readonly string[];
}

export interface PopulateWeekAdviceResult {
  week: MenuWeek;
  modelUsed: string;
  retried: boolean;
  usedFallback: boolean;
}

export interface HomeAdviceGeneratorPort {
  isConfigured?(): boolean;
  populateWeekAdvice(
    input: PopulateWeekAdviceInput,
  ): Promise<PopulateWeekAdviceResult>;
}

export interface AdviceCompletionRequest {
  modelConfig: VisionModelConfig;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
}

export type AdviceTextGenerator = (
  req: AdviceCompletionRequest,
) => Promise<string>;

export class HomeAdviceGeneratorError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'HomeAdviceGeneratorError';
    this.statusCode = statusCode;
  }
}

const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

const AdviceResponseEnvelopeSchema = z.object({
  days: z.record(z.string(), HomeAdviceSchema.nullable()),
});

function buildSystemPrompt(): string {
  return [
    '你是一位温和、实用的中国 3-6 岁学龄前儿童家庭营养顾问。',
    '根据小朋友一周在幼儿园的每日食谱，为家长生成每天放学后的加餐与晚餐回家搭配建议（HomeAdvice）。',
    '你必须只输出一个合法的 json 对象（不要输出任何额外说明或 markdown 代码块）。',
    '核心要求：',
    '1. 🚨 过敏食材红线（allergyKeywords）：headline 与 shouldEat 中严格禁止推荐这些过敏食材以及任何同源衍生食材（例如牛奶→酸奶/奶酪/黄油；虾→虾皮/虾滑；花生→花生酱/坚果碎）。',
    '2. 🍍 不爱吃食材（dislikeKeywords）：headline 与 shouldEat 中严格禁止推荐包含这些不爱吃关键词的食材或菜品。',
    '3. 🍽️ 在园未吃饱补餐感知：如果当日在园主菜命中了过敏食材（且园方未提供安全替代菜）或命中了不爱吃食材，请在 summary 与 shouldEat 中温和提示宝宝在园可能没吃饱或跳过了该菜，并建议放学加餐与晚餐优先补充优质蛋白。',
    '4. 结合当日在园五餐实际供应的蛋白质来源、蔬菜颜色、烹调油盐与主食结构，给出接地气、普通中国家庭好做的建议。',
    '5. 每个有菜品的日期必须输出完整四字段：',
    '   - headline：单行精炼总结（不超过 36 字，不带前缀标签，例如“宜补清蒸鱼虾与绿叶菜 · 晚餐少吃红烧猪肉”）；',
    '   - summary：今日在园营养速览（1 句话，不超过 120 字，说明在园已覆盖的营养与偏少部分）；',
    '   - shouldEat：回家建议补充数组（2-3 条，每条不超过 60 字，包含 1-2 个晚餐菜品思路和 1 个放学加餐建议）；',
    '   - avoidOrLess：今晚尽量少吃/避重数组（1-3 条，每条不超过 60 字，基于当日园内已吃食材提醒避重或控油糖）。',
    '6. 仅使用“宝宝”“小朋友”等中性称呼，不要编造任何真实姓名或幼儿园名称。',
  ].join('\n');
}

function formatDayMealsForPrompt(day: MenuDay): string {
  const lines: string[] = [];
  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes || dishes.length === 0) {
      continue;
    }
    const text = dishes
      .map((d) => {
        const alt = d.allergyAlt ? `（过敏替代：${d.allergyAlt}）` : '';
        const note = d.note ? `[${d.note}]` : '';
        return `${d.name}${alt}${note}`;
      })
      .join('、');
    lines.push(`  - ${MEAL_SLOT_LABELS[slot]}：${text}`);
  }
  return `${day.date}（周${['一', '二', '三', '四', '五', '六', '日'][day.weekday - 1] ?? day.weekday}）:\n${lines.join('\n')}`;
}

function buildUserPrompt(
  servedDays: readonly MenuDay[],
  allergyKeywords: readonly string[],
  dislikeKeywords: readonly string[],
  validationFeedback?: string,
): string {
  const menuSummary = servedDays.map(formatDayMealsForPrompt).join('\n\n');
  const allergiesLine =
    allergyKeywords.length > 0
      ? `🚨 宝宝过敏食材红线（绝对禁止在 headline 和 shouldEat 中推荐，且必须同时规避其同源衍生食材，如牛奶→酸奶/奶酪/黄油、虾→虾皮/虾滑、花生→花生酱/坚果碎）：${allergyKeywords.join('、')}`
      : '家长未设置过敏食材。';
  const dislikesLine =
    dislikeKeywords.length > 0
      ? `🍍 宝宝不爱吃/挑食食材（禁止在 headline 和 shouldEat 中推荐；若在园主菜含此食材，请提示放学与晚餐补餐）：${dislikeKeywords.join('、')}`
      : '家长未设置不爱吃食材。';

  const exampleDate = servedDays[0]?.date ?? '2026-12-14';
  const exampleJson = JSON.stringify(
    {
      days: {
        [exampleDate]: {
          headline: '宜补清蒸鱼虾与绿叶菜 · 晚餐少吃红烧猪肉',
          summary:
            '今日在园主菜以猪肉和碳水为主，水产优质蛋白与深色绿叶菜偏少。',
          shouldEat: [
            '清蒸鲈鱼或白灼虾（补优质水产蛋白与 DHA）',
            '蒜蓉西兰花或清炒菠菜（补深色绿叶菜维 C）',
            '放学垫肚子可选一小杯原味酸奶或蓝莓',
          ],
          avoidOrLess: [
            '晚餐尽量避开红烧肉或油炸猪肉类，减少与园内主菜重复',
            '下午点心偏甜，睡前少吃高糖零食',
          ],
        },
      },
    },
    null,
    2,
  );

  const parts = [
    '请根据以下在园每日食谱，为每个日期生成对应的回家营养搭配建议 json 对象：',
    allergiesLine,
    dislikesLine,
    '',
    '本周在园食谱：',
    menuSummary,
    '',
    `输出 json 结构示例（days 的 key 必须严格对应上述全部 ${servedDays.length} 个日期：${servedDays.map((d) => d.date).join(', ')}）：`,
    exampleJson,
  ];

  if (validationFeedback) {
    parts.push(
      '',
      '上一次输出的 json 未通过校验，请修正以下问题后重新输出完整合法的 json：',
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

function parseAndValidateAdvice(
  rawText: string,
  servedDates: readonly string[],
  allergyKeywords: readonly string[],
  dislikeKeywords: readonly string[],
): { ok: true; byDate: Record<string, HomeAdvice> } | { ok: false; feedback: string } {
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

  const envelope = AdviceResponseEnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) {
    const issueSummary = envelope.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    return { ok: false, feedback: `Zod 校验失败：${issueSummary}` };
  }

  const byDate: Record<string, HomeAdvice> = {};
  const missing: string[] = [];
  for (const date of servedDates) {
    const entry = envelope.data.days[date];
    if (!entry) {
      missing.push(date);
    } else {
      byDate[date] = entry;
    }
  }

  if (missing.length > 0) {
    return {
      ok: false,
      feedback: `缺少以下日期的回家建议：${missing.join(', ')}`,
    };
  }

  // Enforce dietary exclusion on positive recommendation fields (`shouldEat`).
  // Note: `headline` may legitimately say "少吃菠萝", so only check `shouldEat`
  // (plus `headline` segments before "少吃/忌/避").
  const forbiddenTerms = [
    ...expandAllergyKeywordsWithDerivatives(allergyKeywords),
    ...dislikeKeywords,
  ];
  if (forbiddenTerms.length > 0) {
    const violations: string[] = [];
    for (const date of servedDates) {
      const entry = byDate[date]!;
      for (const item of entry.shouldEat) {
        const hit = matchDislikes({ name: item, allergyAlt: null }, forbiddenTerms);
        if (hit.hasMatch) {
          violations.push(
            `${date} shouldEat 误推荐了需规避食材「${hit.matchedKeywords.join('、')}」（原文：${item}）`,
          );
        }
      }
      const positiveHeadline = entry.headline.split(/少吃|避开|避免|忌/)[0] ?? '';
      const headlineHit = matchDislikes(
        { name: positiveHeadline, allergyAlt: null },
        forbiddenTerms,
      );
      if (headlineHit.hasMatch) {
        violations.push(
          `${date} headline 宜补部分误含需规避食材「${headlineHit.matchedKeywords.join('、')}」`,
        );
      }
    }
    if (violations.length > 0) {
      return {
        ok: false,
        feedback: `违反过敏/忌口规避红线，请更换为安全替代菜品：${violations.slice(0, 4).join('；')}`,
      };
    }
  }

  return { ok: true, byDate };
}

export const defaultAdviceTextGenerator: AdviceTextGenerator = async (req) => {
  const provider = createOpenAICompatible({
    name: req.modelConfig.providerName,
    apiKey: req.modelConfig.apiKey,
    baseURL: req.modelConfig.baseUrl,
  });

  const result = await generateText({
    model: provider.chatModel(req.modelConfig.model),
    system: req.systemPrompt,
    prompt: req.userPrompt,
    maxOutputTokens: req.maxOutputTokens,
    temperature: 0.3,
    providerOptions: {
      [req.modelConfig.providerName]: {
        response_format: { type: 'json_object' },
      },
    },
  });

  return result.text;
};

export class OpenAICompatibleHomeAdviceGenerator
  implements HomeAdviceGeneratorPort
{
  private readonly config: VisionParserConfig;
  private readonly generate: AdviceTextGenerator;

  constructor(
    config: VisionParserConfig,
    generate: AdviceTextGenerator = defaultAdviceTextGenerator,
  ) {
    this.config = config;
    this.generate = generate;
  }

  isConfigured(): boolean {
    return Boolean(this.config.primary || this.config.fallback);
  }

  private async runSingleAttempt(
    modelConfig: VisionModelConfig,
    servedDays: readonly MenuDay[],
    allergyKeywords: readonly string[],
    dislikeKeywords: readonly string[],
    validationFeedback?: string,
  ): Promise<
    | { ok: true; byDate: Record<string, HomeAdvice> }
    | { ok: false; feedback: string }
  > {
    try {
      const rawText = await this.generate({
        modelConfig,
        systemPrompt: buildSystemPrompt(),
        userPrompt: buildUserPrompt(
          servedDays,
          allergyKeywords,
          dislikeKeywords,
          validationFeedback,
        ),
        maxOutputTokens:
          this.config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      });
      return parseAndValidateAdvice(
        rawText,
        servedDays.map((d) => d.date),
        allergyKeywords,
        dislikeKeywords,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, feedback: `模型调用异常：${message}` };
    }
  }

  async populateWeekAdvice(
    input: PopulateWeekAdviceInput,
  ): Promise<PopulateWeekAdviceResult> {
    const servedDays = input.week.days.filter(dayHasServedDishes);
    if (servedDays.length === 0) {
      return {
        week: {
          ...input.week,
          days: input.week.days.map((day) => ({ ...day, homeAdvice: null })),
        },
        modelUsed: 'none',
        retried: false,
        usedFallback: false,
      };
    }

    const primary = this.config.primary;
    const fallback = this.config.fallback;

    if (!primary && !fallback) {
      throw new HomeAdviceGeneratorError(
        'AI 模型未配置：请设置 AI_API_KEY（或 DEEPSEEK_API_KEY）',
        503,
      );
    }

    const attachAdvice = (byDate: Record<string, HomeAdvice>): MenuWeek => ({
      ...input.week,
      days: input.week.days.map((day) => ({
        ...day,
        homeAdvice: dayHasServedDishes(day) ? (byDate[day.date] ?? null) : null,
      })),
    });

    const allergyKeywords = input.allergyKeywords ?? [];
    let lastFeedback = '未知生成错误';

    if (primary) {
      const first = await this.runSingleAttempt(
        primary,
        servedDays,
        allergyKeywords,
        input.dislikeKeywords,
      );
      if (first.ok) {
        return {
          week: attachAdvice(first.byDate),
          modelUsed: primary.model,
          retried: false,
          usedFallback: false,
        };
      }
      lastFeedback = first.feedback;

      const retry = await this.runSingleAttempt(
        primary,
        servedDays,
        allergyKeywords,
        input.dislikeKeywords,
        first.feedback,
      );
      if (retry.ok) {
        return {
          week: attachAdvice(retry.byDate),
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
        servedDays,
        allergyKeywords,
        input.dislikeKeywords,
        primary ? lastFeedback : undefined,
      );
      if (fallbackAttempt.ok) {
        return {
          week: attachAdvice(fallbackAttempt.byDate),
          modelUsed: fallback.model,
          retried: Boolean(primary),
          usedFallback: Boolean(primary),
        };
      }
      lastFeedback = fallbackAttempt.feedback;
    }

    throw new HomeAdviceGeneratorError(
      `回家营养建议生成失败：${lastFeedback}`,
      502,
    );
  }
}

export function createHomeAdviceGeneratorFromEnv(
  env: ServerEnv,
): HomeAdviceGeneratorPort {
  return new OpenAICompatibleHomeAdviceGenerator(
    resolveVisionParserConfig(env),
  );
}
