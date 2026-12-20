import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import { z } from 'zod';
import {
  DishConflictResolutionSchema,
  DishDietaryFlagsSchema,
  HomeAdviceSchema,
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  buildDietaryProfileKey,
  dayHasServedDishes,
  expandAllergyKeywordsWithDerivatives,
  matchDislikes,
  type DishConflictResolution,
  type DishDietaryFlags,
  type DishItem,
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
  likedKeywords?: readonly string[];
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

const DEFAULT_MAX_OUTPUT_TOKENS = 6144;
const ADVICE_GENERATION_TIMEOUT_MS = 60_000;

const DishAlertEntrySchema = z.object({
  likedHits: z.array(z.string().trim().min(1).max(36)).max(10).optional().default([]),
  dislikeHits: z.array(z.string().trim().min(1).max(36)).max(10).optional().default([]),
  allergyHits: z.array(z.string().trim().min(1).max(36)).max(10).optional().default([]),
  altLikedHits: z.array(z.string().trim().min(1).max(36)).max(10).optional().default([]),
  altDislikeHits: z.array(z.string().trim().min(1).max(36)).max(10).optional().default([]),
  altAllergyHits: z.array(z.string().trim().min(1).max(36)).max(10).optional().default([]),
  conflictResolution: DishConflictResolutionSchema.optional(),
});
type DishAlertEntry = z.infer<typeof DishAlertEntrySchema>;

const AdviceResponseEnvelopeSchema = z.object({
  days: z.record(z.string(), HomeAdviceSchema.nullable()),
  dishAlerts: z.record(z.string(), DishAlertEntrySchema).optional().default({}),
});

function buildSystemPrompt(): string {
  return [
    '你是一位温和、实用的中国 3-6 岁学龄前儿童家庭营养顾问，同时负责对园内每道菜品进行语义级饮食偏好打标。',
    '根据小朋友一周在幼儿园的每日食谱与家长填写的三轨饮食档案（爱吃 likedKeywords、不爱吃 dislikeKeywords、过敏红线 allergyKeywords），一次性完成两件事：',
    'A. 为每个开园日生成放学加餐与晚餐回家搭配建议（days）；',
    'B. 为语义上命中任意偏好或过敏的菜品输出精准的稀疏打标（dishAlerts）。',
    '你必须只输出一个合法的 json 对象（不要输出任何额外说明或 markdown 代码块）。',
    '核心要求：',
    '1. 🚨 过敏食材红线（allergyKeywords）：',
    '   - headline 与 shouldEat 中严格禁止推荐这些过敏食材以及任何同源衍生食材（例如牛奶→酸奶/奶酪/黄油/芝士/奶油；虾→虾皮/虾滑；花生→花生酱/坚果碎）。',
    '   - 在 dishAlerts 中识别所有过敏原及其同源衍生品（例如过敏「牛奶」时，鲜牛奶、酸奶、奶酪棒、芝士焗饭、奶油浓汤均须标出 allergyHits: ["牛奶"]）。',
    '   - 注意：dishAlerts 中的 allergyHits / dislikeHits / likedHits 数组元素必须原样填写家长对应的标签词（例如填 "牛奶" 而非自创 "乳制品"）。',
    '2. 😣 不爱吃/挑食做法（dislikeKeywords）：',
    '   - headline 与 shouldEat 中严格禁止推荐这些不爱吃食材或做法。',
    '   - 在 dishAlerts 中结合正反偏好精准区分烹饪做法、形态与同义词别名（如凤梨↔菠萝、番茄↔西红柿、龙眼↔桂圆、基围虾/虾仁↔虾；整颗水煮蛋类双向等价：水煮蛋 ↔ 清水蛋 / 清水鸡蛋 / 清水鹌鹑蛋 / 水煮鸡蛋 / 白煮蛋）：例如家长填「水煮蛋」或「清水蛋」不爱吃、「煎鸡蛋」爱吃时，遇到「清水鸡蛋 / 清水鹌鹑蛋 / 水煮土鸡蛋 / 白煮蛋」须标出对应 dislikeHits（原样填家长标签词）；遇到「番茄煎荷包蛋 / 香煎鸡蛋饼」须标 likedHits: ["煎鸡蛋"]；而「煎鸡蛋 / 荷包蛋 / 蒸水蛋 / 紫菜蛋花汤」绝不误判为水煮蛋/清水蛋。',
    '3. ❤️ 爱吃/偏爱做法（likedKeywords）：',
    '   - 当日园内正餐命中 allergyKeywords（无安全替代）或单纯 disliked / maybe_disliked（宝宝在园可能没吃好）时，shouldEat 优先从 likedKeywords 中挑选不与当日园内重复、营养互补的安全菜品作为放学加餐或晚餐补蛋白建议。',
    '   - 若某道正餐同时命中 likedKeywords 与 dislikeKeywords 且被判为 maybe_liked（例如「鹌鹑蛋红烧肉」，小朋友爱吃主菜红烧肉、可以挑出配菜鹌鹑蛋），不要把这道菜当成“在园没吃好/吃得偏少”，正常按营养互补给晚餐建议即可。',
    '   - 当日园内正餐已有宝宝 likedKeywords 硬菜（在园大概率干饭很香）时，summary 可温和提及，晚餐以清淡时蔬、杂粮与营养查漏补缺为主。',
    '4. 🏷️ 菜品打标与冲突裁决规则（dishAlerts）：',
    '   - 仅扫描菜名（主菜）与「过敏替代」（填入 altLikedHits / altDislikeHits / altAllergyHits），绝对忽略 [...] 中的园方食疗功效标注（note）。',
    '   - dishAlerts 采用稀疏字典：key 为菜品前方方括号中的唯一标识（如 "2026-12-18:breakfast:2"），仅需输出有命中的菜品；未命中任何标签的菜品无需列出。',
    '   - 🚨 过敏最高安全红线：若某道菜同时命中过敏与爱吃，只保留 allergyHits，严禁同时标 likedHits。',
    '   - ⚖️ 正负偏好冲突裁决（conflictResolution）：若某道未命中过敏的菜品同时命中 likedKeywords 与 dislikeKeywords，必须同时输出 likedHits 与 dislikeHits，并依据儿童进食的物理可分离性与味道浸染程度填写 conflictResolution：',
    '     • "maybe_liked"：配料成块易于挑出，或爱吃的主菜占主导可带飞进食（例如「鹌鹑蛋红烧肉」「胡萝卜片炒肉」「土豆炖牛腩」）；',
    '     • "maybe_disliked"：不爱吃的配料被切碎混拌难以挑净，或酱汁/酸甜气味完全浸染整道菜、或做法本身排斥（例如「香菜碎拌牛肉」「菠萝咕咾肉」「芹菜猪肉水饺」）。',
    '5. 每个有菜品的日期在 days 中必须输出完整四字段：',
    '   - headline：单行精炼总结（不超过 36 字，不带前缀标签，例如“宜补清蒸鱼虾与绿叶菜 · 晚餐少吃红烧猪肉”）；',
    '   - summary：今日在园营养速览（1 句话，不超过 120 字，说明在园已覆盖的营养与偏少部分）；',
    '   - shouldEat：回家建议补充数组（2-3 条，每条不超过 60 字，包含 1-2 个晚餐菜品思路和 1 个放学加餐建议）；',
    '   - avoidOrLess：今晚尽量少吃/避重数组（1-3 条，每条不超过 60 字，基于当日园内已吃食材提醒避重或控油糖）。',
    '6. 仅使用“宝宝”“小朋友”等中性称呼，不要编造任何真实姓名或幼儿园名称。',
  ].join('\n');
}

function makeDishKey(date: string, slot: (typeof MEAL_SLOTS)[number], index: number): string {
  return `${date}:${slot}:${index}`;
}

function formatDayMealsForPrompt(day: MenuDay): string {
  const lines: string[] = [];
  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes || dishes.length === 0) {
      continue;
    }
    const text = dishes
      .map((d, index) => {
        const key = makeDishKey(day.date, slot, index);
        const alt = d.allergyAlt ? `（过敏替代：${d.allergyAlt}）` : '';
        const note = d.note ? `[${d.note}]` : '';
        return `[${key}] ${d.name}${alt}${note}`;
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
  likedKeywords: readonly string[],
  validationFeedback?: string,
): string {
  const menuSummary = servedDays.map(formatDayMealsForPrompt).join('\n\n');
  const likedLine =
    likedKeywords.length > 0
      ? `❤️ 宝宝爱吃/偏爱做法（在 dishAlerts 中标出 likedHits；若园内正餐命中不爱吃/过敏，shouldEat 优先从中挑选不重复的安全菜品补餐）：${likedKeywords.join('、')}`
      : '家长未设置爱吃清单。';
  const allergiesLine =
    allergyKeywords.length > 0
      ? `🚨 宝宝过敏食材红线（绝对禁止在 headline 和 shouldEat 中推荐，且必须同时规避其同源衍生食材，如牛奶→酸奶/奶酪/黄油/芝士、虾→虾皮/虾滑、花生→花生酱/坚果碎；并在 dishAlerts 标出 allergyHits）：${allergyKeywords.join('、')}`
      : '家长未设置过敏食材。';
  const dislikesLine =
    dislikeKeywords.length > 0
      ? `😣 宝宝不爱吃/挑食做法（禁止在 headline 和 shouldEat 中推荐；若在园主菜含此食材或做法，请提示放学与晚餐补餐，并在 dishAlerts 标出 dislikeHits）：${dislikeKeywords.join('、')}`
      : '家长未设置不爱吃食材。';

  const exampleDate = servedDays[0]?.date ?? '2026-12-14';
  const exampleDishKey = `${exampleDate}:breakfast:0`;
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
      dishAlerts: {
        [exampleDishKey]: {
          likedHits: [],
          dislikeHits: [],
          allergyHits: [],
          altLikedHits: [],
          altDislikeHits: [],
          altAllergyHits: [],
        },
      },
    },
    null,
    2,
  );

  const parts = [
    '请根据以下在园每日食谱与三轨饮食档案，生成对应的回家营养搭配建议（days）与稀疏菜品语义打标（dishAlerts）json 对象：',
    likedLine,
    dislikesLine,
    allergiesLine,
    '',
    '本周在园食谱（每道菜前方的 [YYYY-MM-DD:slot:index] 为 dishAlerts 使用的唯一 key）：',
    menuSummary,
    '',
    `输出 json 结构示例（days 的 key 必须严格对应上述全部 ${servedDays.length} 个日期：${servedDays.map((d) => d.date).join(', ')}；dishAlerts 仅需列出语义命中爱吃/不爱吃/过敏的菜品 key）：`,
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
  likedKeywords: readonly string[],
):
  | {
      ok: true;
      byDate: Record<string, HomeAdvice>;
      dishAlerts: Record<string, DishAlertEntry>;
    }
  | { ok: false; feedback: string } {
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

  const hasAnyDietaryTrack =
    allergyKeywords.length > 0 ||
    dislikeKeywords.length > 0 ||
    likedKeywords.length > 0;
  if (
    hasAnyDietaryTrack &&
    (typeof parsedJson !== 'object' ||
      parsedJson === null ||
      !('dishAlerts' in parsedJson) ||
      typeof (parsedJson as Record<string, unknown>)['dishAlerts'] !== 'object' ||
      (parsedJson as Record<string, unknown>)['dishAlerts'] === null ||
      Array.isArray((parsedJson as Record<string, unknown>)['dishAlerts']))
  ) {
    return {
      ok: false,
      feedback:
        '家长已配置三轨饮食档案，输出 json 必须包含合法的 dishAlerts 对象字段（若本周无任何菜品命中可输出 "dishAlerts": {}）。',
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

  return { ok: true, byDate, dishAlerts: envelope.data.dishAlerts };
}

function filterToAllowedKeywords(
  hits: readonly string[],
  allowed: readonly string[],
  forbiddenTerms?: readonly string[],
): string[] {
  if (hits.length === 0 || allowed.length === 0) {
    return [];
  }
  const allowedLookup = new Map<string, string>();
  for (const raw of allowed) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (!allowedLookup.has(lower)) {
      allowedLookup.set(lower, trimmed);
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawHit of hits) {
    const trimmed = rawHit.trim();
    if (!trimmed) continue;
    const canonical = allowedLookup.get(trimmed.toLowerCase());
    if (!canonical) continue;
    if (
      forbiddenTerms &&
      forbiddenTerms.length > 0 &&
      matchDislikes({ name: canonical, allergyAlt: null }, forbiddenTerms)
        .hasMatch
    ) {
      continue;
    }
    const lower = canonical.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(canonical);
    }
  }
  return out;
}

function buildStampedDietaryFlags(
  dish: Pick<DishItem, 'name' | 'allergyAlt'>,
  alert: DishAlertEntry | undefined,
  profileHash: string,
  allergyKeywords: readonly string[],
  dislikeKeywords: readonly string[],
  likedKeywords: readonly string[],
  forbiddenForLiked: readonly string[],
): DishDietaryFlags {
  const allergyHits = filterToAllowedKeywords(
    alert?.allergyHits ?? [],
    allergyKeywords,
  );
  const altAllergyHits = filterToAllowedKeywords(
    alert?.altAllergyHits ?? [],
    allergyKeywords,
  );
  const dislikeHits = filterToAllowedKeywords(
    alert?.dislikeHits ?? [],
    dislikeKeywords,
  );
  const altDislikeHits = filterToAllowedKeywords(
    alert?.altDislikeHits ?? [],
    dislikeKeywords,
  );

  // Deterministic safety guard: allergy red-line ONLY — never stamp liked if dish hits an allergen or derivative
  const dishHitsAllergy =
    forbiddenForLiked.length > 0 &&
    matchDislikes({ name: dish.name, allergyAlt: null }, forbiddenForLiked)
      .hasMatch;

  const hasAllergy =
    dishHitsAllergy ||
    allergyHits.length > 0 ||
    altAllergyHits.length > 0;

  const likedHits = hasAllergy
    ? []
    : filterToAllowedKeywords(
        alert?.likedHits ?? [],
        likedKeywords,
        forbiddenForLiked,
      );
  const altLikedHits = hasAllergy
    ? []
    : filterToAllowedKeywords(
        alert?.altLikedHits ?? [],
        likedKeywords,
        forbiddenForLiked,
      );

  // Detect liked+dislike conflict on the main dish (AI hits or literal fallback, never allergyAlt-only dislikes)
  const hasLikedMatch =
    !hasAllergy &&
    (likedHits.length > 0 ||
      (likedKeywords.length > 0 &&
        matchDislikes({ name: dish.name, allergyAlt: null }, likedKeywords)
          .hasMatch));
  const hasMainDislikeMatch =
    dislikeHits.length > 0 ||
    (dislikeKeywords.length > 0 &&
      matchDislikes({ name: dish.name, allergyAlt: null }, dislikeKeywords)
        .hasMatch);

  let conflictResolution: DishConflictResolution | undefined;
  if (!hasAllergy && hasLikedMatch && hasMainDislikeMatch) {
    conflictResolution = alert?.conflictResolution ?? 'maybe_liked';
  }

  return DishDietaryFlagsSchema.parse({
    likedHits,
    dislikeHits,
    allergyHits,
    altLikedHits,
    altDislikeHits,
    altAllergyHits,
    ...(conflictResolution ? { conflictResolution } : {}),
    profileHash,
  });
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
    abortSignal: AbortSignal.timeout(ADVICE_GENERATION_TIMEOUT_MS),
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
    likedKeywords: readonly string[],
    validationFeedback?: string,
  ): Promise<
    | {
        ok: true;
        byDate: Record<string, HomeAdvice>;
        dishAlerts: Record<string, DishAlertEntry>;
      }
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
          likedKeywords,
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
        likedKeywords,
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

    const allergyKeywords = input.allergyKeywords ?? [];
    const dislikeKeywords = input.dislikeKeywords;
    const likedKeywords = input.likedKeywords ?? [];
    const profileHash = buildDietaryProfileKey({
      allergyKeywords,
      dislikeKeywords,
      likedKeywords,
    });

    const forbiddenForLiked =
      expandAllergyKeywordsWithDerivatives(allergyKeywords);

    const attachAdvice = (
      byDate: Record<string, HomeAdvice>,
      dishAlerts: Record<string, DishAlertEntry>,
    ): MenuWeek => ({
      ...input.week,
      days: input.week.days.map((day) => {
        if (!dayHasServedDishes(day)) {
          return { ...day, homeAdvice: null };
        }
        const meals = { ...day.meals };
        for (const slot of MEAL_SLOTS) {
          const dishes = day.meals[slot];
          if (!dishes) {
            continue;
          }
          meals[slot] = dishes.map((dish, idx) => {
            const key = makeDishKey(day.date, slot, idx);
            return {
              ...dish,
              dietaryFlags: buildStampedDietaryFlags(
                dish,
                dishAlerts[key],
                profileHash,
                allergyKeywords,
                dislikeKeywords,
                likedKeywords,
                forbiddenForLiked,
              ),
            };
          });
        }
        return {
          ...day,
          meals,
          homeAdvice: byDate[day.date] ?? null,
        };
      }),
    });

    let lastFeedback = '未知生成错误';

    if (primary) {
      const first = await this.runSingleAttempt(
        primary,
        servedDays,
        allergyKeywords,
        dislikeKeywords,
        likedKeywords,
      );
      if (first.ok) {
        return {
          week: attachAdvice(first.byDate, first.dishAlerts),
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
        dislikeKeywords,
        likedKeywords,
        first.feedback,
      );
      if (retry.ok) {
        return {
          week: attachAdvice(retry.byDate, retry.dishAlerts),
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
        dislikeKeywords,
        likedKeywords,
        primary ? lastFeedback : undefined,
      );
      if (fallbackAttempt.ok) {
        return {
          week: attachAdvice(fallbackAttempt.byDate, fallbackAttempt.dishAlerts),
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
