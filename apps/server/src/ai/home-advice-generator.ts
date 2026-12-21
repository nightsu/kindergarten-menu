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
  sanitizePushPlainText,
  sanitizePushPlainTextList,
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
  childNickname?: string;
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

export class EmptyAdviceOutputError extends Error {
  readonly alreadyRetriedWithoutJsonFormat = true;

  constructor(message: string) {
    super(message);
    this.name = 'EmptyAdviceOutputError';
  }
}

const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;
const COMPAT_FALLBACK_MAX_OUTPUT_TOKENS = 8192;
const ADVICE_GENERATION_TIMEOUT_MS = 90_000;
const DISLIKE_NEGATION_PREFIX_RE =
  /(?:不爱吃|不喜欢|不吃|不爱|避开|避免|少吃|忌|不选|不用)[^，；,;。、]{0,4}$/;
const CLAUSE_BREAK_RE = /[，；,;。、]/;
const BOILED_EGG_GROUP_TERMS = [
  '清水鸡蛋',
  '清水土鸡蛋',
  '清水鹌鹑蛋',
  '清水蛋',
  '水煮蛋',
  '水煮鸡蛋',
  '水煮土鸡蛋',
  '水煮鹌鹑蛋',
  '白煮蛋',
  '白水蛋',
] as const;
const BOILED_EGG_GROUP_SET = new Set<string>(BOILED_EGG_GROUP_TERMS);

function isNegatedDislikeMention(text: string, keyword: string): boolean {
  const lowerText = text.toLowerCase();
  const lowerKeyword = keyword.trim().toLowerCase();
  if (!lowerKeyword) {
    return false;
  }

  const terms = BOILED_EGG_GROUP_SET.has(lowerKeyword)
    ? BOILED_EGG_GROUP_TERMS
    : [lowerKeyword];

  let foundAny = false;
  for (const term of terms) {
    let searchFrom = 0;
    while (searchFrom < lowerText.length) {
      const idx = lowerText.indexOf(term, searchFrom);
      if (idx === -1) {
        break;
      }
      foundAny = true;
      const windowStart = Math.max(0, idx - 10);
      const rawBefore = text.slice(windowStart, idx);
      // Restrict to the same clause (after the last clause break before the keyword)
      let clauseBefore = rawBefore;
      for (let i = rawBefore.length - 1; i >= 0; i -= 1) {
        if (CLAUSE_BREAK_RE.test(rawBefore[i]!)) {
          clauseBefore = rawBefore.slice(i + 1);
          break;
        }
      }
      if (!DISLIKE_NEGATION_PREFIX_RE.test(clauseBefore)) {
        return false;
      }
      searchFrom = idx + term.length;
    }
  }

  return foundAny;
}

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
    '5. 每个有菜品的日期在 days 中必须输出完整五字段（所有文本字段禁止包含任何 emoji 表情符号、颜文字或“干饭开心日 / 干饭人 / 冲鸭”等网络口号）：',
    '   - headline：单行精炼总结（不超过 36 字，不带前缀标签与 emoji，例如“宜补清蒸鱼虾与绿叶菜 · 晚餐少吃红烧猪肉”）；',
    '   - summary：今日在园营养速览（1 句话，不超过 120 字，说明在园已覆盖的营养与偏少部分）；',
    '   - tomorrowPreview：家长视角的前一晚锁屏预告副标题（单行纯文本，不超过 55 字，最多 72 字；供系统在前一晚 20:00 推送该日食谱预告时使用，因此 days[D].tomorrowPreview **必须严格概括日期 D 当天本身的菜品看点，严禁跨天写次日 D+1 或周末的食谱**。例如：days["2026-12-22"].tomorrowPreview 只能写 12/22 周二当天的菜，绝不能写 12/23 周三的菜；周五的 tomorrowPreview 也必须写周五当天的菜，绝不能写“周末在家……”；内容优先点出当天小朋友爱吃的正餐硬菜、可能挑食没吃饱的正餐、以及当天全天碳水/主食偏多或肉菜充足等结构观察，例如“午餐有小满爱吃的板栗烧鸡块，全天粥包糕饭碳水偏多，明晚少做主食”）；',
    '   - shouldEat：回家建议补充数组（2-3 条，每条不超过 60 字，包含 1-2 个晚餐菜品思路和 1 个放学加餐建议）；',
    '   - avoidOrLess：今晚尽量少吃/避重数组（1-3 条，每条不超过 60 字，基于当日园内已吃食材提醒避重或控油糖）。',
    '6. 若输入提供了「小朋友昵称」，可在 tomorrowPreview 或 summary 中自然称呼（不必每句硬塞）；未提供时仅使用“小朋友”“宝宝”等中性称呼，绝不编造未提供的真实姓名或幼儿园名称。',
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
  childNickname?: string,
  validationFeedback?: string,
): string {
  const menuSummary = servedDays.map(formatDayMealsForPrompt).join('\n\n');
  const trimmedNickname = (childNickname ?? '').trim();
  const nicknameLine = trimmedNickname
    ? `小朋友昵称：${trimmedNickname}（可在 tomorrowPreview / summary 中自然称呼，不必每句硬塞）`
    : '未设置小朋友昵称（请自然省略称呼或使用“小朋友”）。';
  const likedLine =
    likedKeywords.length > 0
      ? `宝宝爱吃/偏爱做法（在 dishAlerts 中标出 likedHits；若园内正餐命中不爱吃/过敏，shouldEat 优先从中挑选不重复的安全菜品补餐）：${likedKeywords.join('、')}`
      : '家长未设置爱吃清单。';
  const allergiesLine =
    allergyKeywords.length > 0
      ? `宝宝过敏食材红线（绝对禁止在 headline 和 shouldEat 中推荐，且必须同时规避其同源衍生食材，如牛奶→酸奶/奶酪/黄油/芝士、虾→虾皮/虾滑、花生→花生酱/坚果碎；并在 dishAlerts 标出 allergyHits）：${allergyKeywords.join('、')}`
      : '家长未设置过敏食材。';
  const dislikesLine =
    dislikeKeywords.length > 0
      ? `宝宝不爱吃/挑食做法（禁止在 headline 和 shouldEat 中推荐；若在园主菜含此食材或做法，请提示放学与晚餐补餐，并在 dishAlerts 标出 dislikeHits）：${dislikeKeywords.join('、')}`
      : '家长未设置不爱吃食材。';

  const exampleDate = servedDays[0]?.date ?? '2026-12-14';
  const exampleDishKey = `${exampleDate}:breakfast:0`;
  const exampleNick = trimmedNickname || '小朋友';
  const exampleJson = JSON.stringify(
    {
      days: {
        [exampleDate]: {
          headline: '宜补清蒸鱼虾与绿叶菜 · 晚餐少吃红烧猪肉',
          summary:
            '今日在园主菜以猪肉和碳水为主，水产优质蛋白与深色绿叶菜偏少。',
          tomorrowPreview: `午餐有${exampleNick}爱吃的板栗烧鸡块，全天粥包糕饭碳水偏多，明晚少做主食`,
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
    '请根据以下在园每日食谱与三轨饮食档案，生成对应的回家营养搭配建议（days，含 tomorrowPreview）与稀疏菜品语义打标（dishAlerts）json 对象（所有文案禁止包含 emoji）：',
    nicknameLine,
    likedLine,
    dislikesLine,
    allergiesLine,
    '',
    '本周在园食谱（每道菜前方的 [YYYY-MM-DD:slot:index] 为 dishAlerts 使用的唯一 key）：',
    menuSummary,
    '',
    `输出 json 结构示例（days 的 key 必须严格对应上述全部 ${servedDays.length} 个日期：${servedDays.map((d) => d.date).join(', ')}；特别注意：每个日期 key 下的 tomorrowPreview 必须严格概括该 key 对应日期当天的菜品看点，切勿错写成次日 D+1 或周末；dishAlerts 仅需列出语义命中爱吃/不爱吃/过敏的菜品 key）：`,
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
  if (!trimmed) {
    return '';
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (fenced?.[1]) {
    const inner = fenced[1].trim();
    if (inner.startsWith('{') && inner.endsWith('}')) {
      return inner;
    }
    const innerFirst = inner.indexOf('{');
    const innerLast = inner.lastIndexOf('}');
    if (innerFirst !== -1 && innerLast > innerFirst) {
      return inner.slice(innerFirst, innerLast + 1).trim();
    }
    return inner;
  }
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return trimmed.slice(firstBrace, lastBrace + 1).trim();
    }
  }
  return trimmed;
}

function tryExtractValidJsonFromReasoning(
  reasoningText: string | undefined,
): string | null {
  if (!reasoningText) {
    return null;
  }
  const candidate = stripMarkdownFences(reasoningText);
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) {
    return null;
  }
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      'days' in parsed
    ) {
      return candidate;
    }
  } catch {
    // Reasoning text may contain non-JSON braces before the final object; scan backwards for a parseable `{ "days": ... }` block
    let endIdx = reasoningText.lastIndexOf('}');
    while (endIdx > 0) {
      const startIdx = reasoningText.lastIndexOf('{', endIdx);
      if (startIdx === -1) {
        break;
      }
      // Try progressively earlier `{` up to a bounded window
      let probeStart = startIdx;
      for (let hops = 0; hops < 24 && probeStart !== -1; hops += 1) {
        const slice = reasoningText.slice(probeStart, endIdx + 1).trim();
        if (slice.includes('"days"')) {
          try {
            const parsed = JSON.parse(slice) as unknown;
            if (
              typeof parsed === 'object' &&
              parsed !== null &&
              !Array.isArray(parsed) &&
              'days' in parsed
            ) {
              return slice;
            }
          } catch {
            // Keep scanning earlier `{`
          }
        }
        probeStart =
          probeStart > 0 ? reasoningText.lastIndexOf('{', probeStart - 1) : -1;
      }
      endIdx = reasoningText.lastIndexOf('}', endIdx - 1);
    }
  }
  return null;
}

function isMaxTokensLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const message =
    err instanceof Error
      ? err.message
      : typeof (err as { message?: unknown }).message === 'string'
        ? (err as { message: string }).message
        : String(err);
  const statusCode =
    typeof (err as { statusCode?: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : undefined;
  const responseBody =
    typeof (err as { responseBody?: unknown }).responseBody === 'string'
      ? (err as { responseBody: string }).responseBody
      : '';
  const combined = `${message} ${responseBody}`.toLowerCase();
  if (statusCode !== undefined && statusCode !== 400 && statusCode !== 422) {
    return false;
  }
  return (
    combined.includes('max_tokens') ||
    combined.includes('max_output_tokens') ||
    combined.includes('max_completion_tokens')
  );
}

function collectDayDishTokens(day: MenuDay): Set<string> {
  const tokens = new Set<string>();
  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes) {
      continue;
    }
    for (const dish of dishes) {
      const name = dish.name.trim();
      if (name.length >= 2) {
        tokens.add(name);
      }
      if (name.length >= 4) {
        tokens.add(name.slice(-3));
        tokens.add(name.slice(-2));
      } else if (name.length === 3) {
        tokens.add(name.slice(-2));
      }
    }
  }
  return tokens;
}

function dayHasSubstring(day: MenuDay, token: string): boolean {
  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes) {
      continue;
    }
    for (const dish of dishes) {
      if (dish.name.includes(token)) {
        return true;
      }
    }
  }
  return false;
}

const WEEKEND_PREVIEW_RE = /^周末|周末(?:在家|三餐|清淡|补|多|少|可|饮食)/;

function detectShiftedTomorrowPreviewViolations(
  servedDays: readonly MenuDay[],
  byDate: Record<string, HomeAdvice>,
): string[] {
  const violations: string[] = [];

  for (let i = 0; i < servedDays.length; i += 1) {
    const day = servedDays[i]!;
    const preview = byDate[day.date]?.tomorrowPreview;
    if (!preview) {
      continue;
    }

    if (day.weekday <= 5 && WEEKEND_PREVIEW_RE.test(preview)) {
      violations.push(
        `${day.date}（周${['一', '二', '三', '四', '五', '六', '日'][day.weekday - 1]}）的 tomorrowPreview 误写成了周末建议，必须改为概括 ${day.date} 当天在园食谱的看点`,
      );
      continue;
    }

    const nextDay = servedDays[i + 1];
    if (!nextDay) {
      continue;
    }

    const ownTokens = collectDayDishTokens(day);
    let ownHit = false;
    for (const token of ownTokens) {
      if (preview.includes(token)) {
        ownHit = true;
        break;
      }
    }
    if (ownHit) {
      continue;
    }

    const nextTokens = collectDayDishTokens(nextDay);
    const leakedNextTokens: string[] = [];
    for (const token of nextTokens) {
      if (
        token.length >= 2 &&
        preview.includes(token) &&
        !dayHasSubstring(day, token)
      ) {
        leakedNextTokens.push(token);
      }
    }

    if (leakedNextTokens.length > 0) {
      violations.push(
        `${day.date} 的 tomorrowPreview 误写了次日 ${nextDay.date} 的菜品（${leakedNextTokens.slice(0, 3).join('、')}），请改为概括 ${day.date} 当天本身的菜品看点`,
      );
    }
  }

  return violations;
}

function parseAndValidateAdvice(
  rawText: string,
  servedDays: readonly MenuDay[],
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
  const servedDates = servedDays.map((d) => d.date);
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
  const emptyAfterSanitize: string[] = [];
  for (const date of servedDates) {
    const entry = envelope.data.days[date];
    if (!entry) {
      missing.push(date);
    } else {
      const cleanHeadline = sanitizePushPlainText(entry.headline);
      const cleanSummary = sanitizePushPlainText(entry.summary);
      const cleanPreview = entry.tomorrowPreview
        ? sanitizePushPlainText(entry.tomorrowPreview)
        : '';
      const cleanShouldEat = sanitizePushPlainTextList(entry.shouldEat);
      const cleanAvoid = sanitizePushPlainTextList(entry.avoidOrLess);

      if (
        !cleanHeadline ||
        !cleanSummary ||
        cleanShouldEat.length === 0 ||
        cleanAvoid.length === 0
      ) {
        emptyAfterSanitize.push(date);
        continue;
      }

      byDate[date] = {
        headline: cleanHeadline,
        summary: cleanSummary,
        ...(cleanPreview ? { tomorrowPreview: cleanPreview.slice(0, 72) } : {}),
        shouldEat: cleanShouldEat,
        avoidOrLess: cleanAvoid,
      };
    }
  }

  if (emptyAfterSanitize.length > 0) {
    return {
      ok: false,
      feedback: `以下日期的营养建议字段在去除表情符号与网络口号后为空，请输出平实纯中文内容：${emptyAfterSanitize.join(', ')}`,
    };
  }

  if (missing.length > 0) {
    return {
      ok: false,
      feedback: `缺少以下日期的回家建议：${missing.join(', ')}`,
    };
  }

  const shiftedPreviewViolations = detectShiftedTomorrowPreviewViolations(
    servedDays,
    byDate,
  );
  if (shiftedPreviewViolations.length > 0) {
    return {
      ok: false,
      feedback: `tomorrowPreview 出现跨天错位（days[D].tomorrowPreview 必须严格概括日期 D 当天本身的菜品，严禁写次日 D+1 或周末）：${shiftedPreviewViolations.slice(0, 4).join('；')}`,
    };
  }

  // Enforce dietary exclusion on positive recommendation fields (`shouldEat`).
  // Note: `headline` may legitimately say "少吃菠萝", so only check `shouldEat`
  // (plus `headline` segments before "少吃/忌/避").
  // Allergens + derivatives are a strict hard safety red-line.
  // Non-allergy `dislikeKeywords` allow contrast/negation mentions (e.g. "既然不爱吃清水蛋，换成虾仁蒸水蛋")
  // and filter a single offending `shouldEat` bullet when safe bullets remain, avoiding whole-week wipeout.
  const allergyTerms = expandAllergyKeywordsWithDerivatives(allergyKeywords);
  if (allergyTerms.length > 0 || dislikeKeywords.length > 0) {
    const violations: string[] = [];
    for (const date of servedDates) {
      const entry = byDate[date]!;

      if (allergyTerms.length > 0) {
        for (const item of entry.shouldEat) {
          const hit = matchDislikes({ name: item, allergyAlt: null }, allergyTerms);
          if (hit.hasMatch) {
            violations.push(
              `${date} shouldEat 误推荐了需规避食材「${hit.matchedKeywords.join('、')}」（原文：${item}）`,
            );
          }
        }
        const positiveHeadline = entry.headline.split(/少吃|避开|避免|忌/)[0] ?? '';
        const headlineHit = matchDislikes(
          { name: positiveHeadline, allergyAlt: null },
          allergyTerms,
        );
        if (headlineHit.hasMatch) {
          violations.push(
            `${date} headline 宜补部分误含需规避食材「${headlineHit.matchedKeywords.join('、')}」`,
          );
        }
      }

      if (dislikeKeywords.length > 0) {
        const offendingShouldEat: Array<{ item: string; matched: string[] }> = [];
        const safeShouldEat: string[] = [];
        for (const item of entry.shouldEat) {
          const hit = matchDislikes(
            { name: item, allergyAlt: null },
            dislikeKeywords,
          );
          const allNegated =
            hit.hasMatch &&
            hit.matchedKeywords.every((kw) => isNegatedDislikeMention(item, kw));
          if (hit.hasMatch && !allNegated) {
            offendingShouldEat.push({ item, matched: hit.matchedKeywords });
          } else {
            safeShouldEat.push(item);
          }
        }

        if (offendingShouldEat.length > 0) {
          if (safeShouldEat.length >= 1) {
            byDate[date] = {
              ...entry,
              shouldEat: safeShouldEat,
            };
          } else {
            for (const bad of offendingShouldEat) {
              violations.push(
                `${date} shouldEat 误推荐了需规避食材「${bad.matched.join('、')}」（原文：${bad.item}）`,
              );
            }
          }
        }

        const positiveHeadline = entry.headline.split(/少吃|避开|避免|忌/)[0] ?? '';
        const headlineHit = matchDislikes(
          { name: positiveHeadline, allergyAlt: null },
          dislikeKeywords,
        );
        if (headlineHit.hasMatch) {
          violations.push(
            `${date} headline 宜补部分误含需规避食材「${headlineHit.matchedKeywords.join('、')}」`,
          );
        }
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

export interface AdviceSdkGenerateResult {
  text: string;
  finishReason?: string;
  reasoningText?: string;
}

export type AdviceSdkGenerateFn = (params: {
  model: ReturnType<ReturnType<typeof createOpenAICompatible>['chatModel']>;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  temperature: number;
  abortSignal: AbortSignal;
  providerOptions?: Record<string, Record<string, unknown>>;
}) => Promise<AdviceSdkGenerateResult>;

export function createDefaultAdviceTextGenerator(
  sdkGenerateText: AdviceSdkGenerateFn = generateText as unknown as AdviceSdkGenerateFn,
): AdviceTextGenerator {
  return async (req) => {
    const provider = createOpenAICompatible({
      name: req.modelConfig.providerName,
      apiKey: req.modelConfig.apiKey,
      baseURL: req.modelConfig.baseUrl,
    });
    const model = provider.chatModel(req.modelConfig.model);

    const invoke = async (options: {
      maxOutputTokens?: number;
      useJsonObjectFormat: boolean;
    }): Promise<AdviceSdkGenerateResult> => {
      return sdkGenerateText({
        model,
        system: req.systemPrompt,
        prompt: req.userPrompt,
        ...(options.maxOutputTokens !== undefined
          ? { maxOutputTokens: options.maxOutputTokens }
          : {}),
        temperature: 0.3,
        abortSignal: AbortSignal.timeout(ADVICE_GENERATION_TIMEOUT_MS),
        ...(options.useJsonObjectFormat
          ? {
              providerOptions: {
                [req.modelConfig.providerName]: {
                  response_format: { type: 'json_object' },
                },
              },
            }
          : {}),
      });
    };

    let effectiveMaxTokens: number | undefined = req.maxOutputTokens;
    let firstResult: AdviceSdkGenerateResult;
    try {
      firstResult = await invoke({
        maxOutputTokens: effectiveMaxTokens,
        useJsonObjectFormat: true,
      });
    } catch (err) {
      if (
        effectiveMaxTokens > COMPAT_FALLBACK_MAX_OUTPUT_TOKENS &&
        isMaxTokensLimitError(err)
      ) {
        effectiveMaxTokens = COMPAT_FALLBACK_MAX_OUTPUT_TOKENS;
        firstResult = await invoke({
          maxOutputTokens: effectiveMaxTokens,
          useJsonObjectFormat: true,
        });
      } else {
        throw err;
      }
    }

    if (firstResult.text.trim().length > 0) {
      return firstResult.text;
    }

    // Some reasoning models emit the final JSON inside reasoning_content when truncated or misrouted
    const recoveredFromFirstReasoning = tryExtractValidJsonFromReasoning(
      firstResult.reasoningText,
    );
    if (recoveredFromFirstReasoning) {
      return recoveredFromFirstReasoning;
    }

    // Some OpenAI-compatible reasoning models return empty content when `response_format: json_object`
    // is combined with thinking mode. Retry once without `response_format` while preserving the effective token cap.
    const fallbackResult = await invoke({
      maxOutputTokens: effectiveMaxTokens,
      useJsonObjectFormat: false,
    });

    if (fallbackResult.text.trim().length > 0) {
      return fallbackResult.text;
    }

    const recoveredFromFallbackReasoning = tryExtractValidJsonFromReasoning(
      fallbackResult.reasoningText,
    );
    if (recoveredFromFallbackReasoning) {
      return recoveredFromFallbackReasoning;
    }

    const finishReason =
      fallbackResult.finishReason ?? firstResult.finishReason ?? 'unknown';
    throw new EmptyAdviceOutputError(
      `模型返回了空正文（finishReason=${finishReason}），可能被推理过程耗尽输出预算`,
    );
  };
}

export const defaultAdviceTextGenerator: AdviceTextGenerator =
  createDefaultAdviceTextGenerator();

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
    childNickname?: string,
    validationFeedback?: string,
  ): Promise<
    | {
        ok: true;
        byDate: Record<string, HomeAdvice>;
        dishAlerts: Record<string, DishAlertEntry>;
      }
    | {
        ok: false;
        feedback: string;
        retryableWithValidationFeedback: boolean;
      }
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
          childNickname,
          validationFeedback,
        ),
        maxOutputTokens:
          this.config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      });
      const validated = parseAndValidateAdvice(
        rawText,
        servedDays,
        allergyKeywords,
        dislikeKeywords,
        likedKeywords,
      );
      return validated.ok
        ? validated
        : { ...validated, retryableWithValidationFeedback: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        feedback: `模型调用异常：${message}`,
        retryableWithValidationFeedback: false,
      };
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
    const childNickname = input.childNickname;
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
        childNickname,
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

      if (first.retryableWithValidationFeedback) {
        const retry = await this.runSingleAttempt(
          primary,
          servedDays,
          allergyKeywords,
          dislikeKeywords,
          likedKeywords,
          childNickname,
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
    }

    if (fallback) {
      const fallbackAttempt = await this.runSingleAttempt(
        fallback,
        servedDays,
        allergyKeywords,
        dislikeKeywords,
        likedKeywords,
        childNickname,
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
