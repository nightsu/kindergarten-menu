import { inferDishCategory, type DishCategory } from './dish-category.js';
import {
  matchDietaryProfile,
  type DietaryProfileInput,
} from './dislike.js';
import {
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  type DishItem,
  type MealSlot,
  type MenuDay,
} from './schema.js';

const MAX_SUBTITLE_LENGTH = 68;

const BANNED_SLOGAN_PATTERNS: readonly RegExp[] = [
  /[（(]\s*干饭开心日\s*[）)]/g,
  /干饭开心日/g,
  /干饭人/g,
  /炫饭/g,
  /冲鸭/g,
];

// Match Extended_Pictographic plus variation selectors, ZWJ, keycap combining marks, and dingbats/misc symbols
const EMOJI_AND_PICTOGRAPH_RE =
  /(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u2600-\u27BF])(?:\uFE0F|\uFE0E|\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u2600-\u27BF]))*/gu;

const VARIATION_AND_ZWJ_RE = /[\uFE0E\uFE0F\u200D]/g;

export interface SanitizePushPlainTextOptions {
  preserveWarningSign?: boolean;
}

/**
 * Strips decorative emojis, variation selectors, and banned internet slogans
 * from push text, returning clean parent-facing Chinese prose.
 */
export function sanitizePushPlainText(
  text: string,
  options?: SanitizePushPlainTextOptions,
): string {
  const preserveWarning = options?.preserveWarningSign === true;
  const WARNING_TOKEN = '__KEEP_WARNING_SIGN__';

  let out = preserveWarning
    ? text.replaceAll('⚠️', WARNING_TOKEN).replaceAll('⚠', WARNING_TOKEN)
    : text;

  out = out.replace(EMOJI_AND_PICTOGRAPH_RE, '');
  out = out.replace(VARIATION_AND_ZWJ_RE, '');

  for (const pattern of BANNED_SLOGAN_PATTERNS) {
    out = out.replace(pattern, '');
  }

  if (preserveWarning) {
    out = out.replaceAll(WARNING_TOKEN, '⚠️');
  }

  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s*([，；。、：])\s*/g, '$1')
    .trim();
}

export function sanitizePushPlainTextList(items: readonly string[]): string[] {
  return items
    .map((item) => sanitizePushPlainText(item))
    .filter((item) => item.length > 0);
}

function truncateClause(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

interface AnalyzedDish {
  slot: MealSlot;
  dish: DishItem;
  category: DishCategory;
  verdict: ReturnType<typeof matchDietaryProfile>['verdict'];
  allergyKeywords: string[];
  hasSafeAllergyAlt: boolean;
}

function analyzeDayDishes(
  day: MenuDay,
  profile: DietaryProfileInput,
): AnalyzedDish[] {
  const entries: AnalyzedDish[] = [];
  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes || dishes.length === 0) {
      continue;
    }
    for (const dish of dishes) {
      const match = matchDietaryProfile(dish, profile);
      const hasSafeAllergyAlt =
        Boolean(dish.allergyAlt) &&
        !match.allergy.matchedInAlt &&
        !match.dislike.matchedInAlt;
      entries.push({
        slot,
        dish,
        category: inferDishCategory(dish.name, slot),
        verdict: match.verdict,
        allergyKeywords: match.allergy.matchedKeywords,
        hasSafeAllergyAlt,
      });
    }
  }
  return entries;
}

function buildAllergyClause(entries: readonly AnalyzedDish[]): string | null {
  const allergyHit = entries.find((item) => item.verdict === 'allergy');
  if (!allergyHit) {
    return null;
  }
  const slotLabel = MEAL_SLOT_LABELS[allergyHit.slot];
  if (allergyHit.dish.allergyAlt && allergyHit.hasSafeAllergyAlt) {
    return `${slotLabel}${allergyHit.dish.name}（可换${allergyHit.dish.allergyAlt}）请提醒老师`;
  }
  const kwText = allergyHit.allergyKeywords.slice(0, 2).join('、');
  if (kwText) {
    return `${slotLabel}含过敏原${kwText}请留意换餐`;
  }
  return `${slotLabel}${allergyHit.dish.name}含过敏原请提醒老师`;
}

function isMainMeal(slot: MealSlot): boolean {
  return slot === 'lunch' || slot === 'dinner' || slot === 'breakfast';
}

function isPrimaryMeal(slot: MealSlot): boolean {
  return slot === 'lunch' || slot === 'dinner';
}

function pickBestLikedDish(entries: readonly AnalyzedDish[]): AnalyzedDish | null {
  const likedMain = entries.filter(
    (item) => isMainMeal(item.slot) && item.verdict === 'liked',
  );
  if (likedMain.length > 0) {
    const proteinFirst = likedMain.find(
      (item) =>
        isPrimaryMeal(item.slot) &&
        (item.category === 'meat' || item.category === 'seafood'),
    );
    if (proteinFirst) return proteinFirst;

    const anyLunchOrDinner = likedMain.find((item) => isPrimaryMeal(item.slot));
    if (anyLunchOrDinner) return anyLunchOrDinner;

    return likedMain[0] ?? null;
  }

  const likedSnack = entries.find((item) => item.verdict === 'liked');
  return likedSnack ?? null;
}

function pickPrimaryDislikedDish(
  entries: readonly AnalyzedDish[],
): AnalyzedDish | null {
  const dislikedPrimary = entries.filter(
    (item) =>
      isPrimaryMeal(item.slot) &&
      (item.verdict === 'disliked' || item.verdict === 'maybe_disliked'),
  );
  if (dislikedPrimary.length === 0) {
    return null;
  }
  const proteinDislike = dislikedPrimary.find(
    (item) => item.category === 'meat' || item.category === 'seafood',
  );
  return proteinDislike ?? dislikedPrimary[0] ?? null;
}

function buildMacroClause(entries: readonly AnalyzedDish[]): string | null {
  const counts: Record<DishCategory, number> = {
    staple: 0,
    meat: 0,
    seafood: 0,
    egg_soy: 0,
    veggie: 0,
    soup: 0,
    fruit: 0,
    drink: 0,
  };
  for (const item of entries) {
    counts[item.category] += 1;
  }

  const solidCount =
    counts.staple +
    counts.meat +
    counts.seafood +
    counts.egg_soy +
    counts.veggie +
    counts.fruit;

  if (
    counts.staple >= 3 ||
    (counts.staple >= 2 && solidCount > 0 && counts.staple / solidCount >= 0.45)
  ) {
    return '全天碳水偏多，明晚少做主食';
  }

  if (counts.meat + counts.seafood >= 2 && counts.veggie === 0) {
    return '肉菜较足但缺蔬菜，明晚补点绿叶菜';
  }

  if (counts.meat >= 2 && counts.seafood === 0) {
    return '肉菜管够，明晚清淡搭配即可';
  }

  return null;
}

function buildNeutralProteinSummary(entries: readonly AnalyzedDish[]): string {
  const mainProteins = entries
    .filter(
      (item) =>
        isPrimaryMeal(item.slot) &&
        (item.category === 'meat' ||
          item.category === 'seafood' ||
          item.category === 'egg_soy'),
    )
    .map((item) => item.dish.name);

  const uniqueProteins = Array.from(new Set(mainProteins)).slice(0, 2);
  if (uniqueProteins.length === 2) {
    return `正餐有${uniqueProteins[0]}与${uniqueProteins[1]}，荤素较均衡`;
  }
  if (uniqueProteins.length === 1) {
    return `正餐主菜为${uniqueProteins[0]}，明晚可搭配时蔬与水产`;
  }
  const fallbackDishes = entries
    .filter((item) => isPrimaryMeal(item.slot))
    .map((item) => item.dish.name)
    .slice(0, 2);
  if (fallbackDishes.length > 0) {
    return `正餐供应${fallbackDishes.join('、')}，明晚注意荤素搭配`;
  }
  return '明日在园餐食已排好，明晚可清淡搭配';
}

/**
 * Pure zero-I/O deterministic parent-perspective preview analyzer for a day's menu.
 * Used as fallback when AI `tomorrowPreview` is absent or when an allergy reminder
 * must be guaranteed on the lock screen.
 */
export function buildDeterministicTomorrowPreview(
  day: MenuDay,
  profile: DietaryProfileInput,
  childNickname?: string,
): string {
  const entries = analyzeDayDishes(day, profile);
  if (entries.length === 0) {
    return '明日暂无具体菜品记录';
  }

  const nick = (childNickname ?? '').trim();
  const clauses: string[] = [];

  const allergyClause = buildAllergyClause(entries);
  if (allergyClause) {
    clauses.push(allergyClause);
  }

  const likedDish = pickBestLikedDish(entries);
  const dislikedDish = pickPrimaryDislikedDish(entries);

  if (likedDish) {
    const slotLabel = MEAL_SLOT_LABELS[likedDish.slot];
    const subject = nick || '小朋友';
    clauses.push(`${slotLabel}有${subject}爱吃的${likedDish.dish.name}`);
  }

  if (dislikedDish && clauses.length < 2) {
    const slotLabel = MEAL_SLOT_LABELS[dislikedDish.slot];
    clauses.push(
      `${slotLabel}${dislikedDish.dish.name}可能不爱吃，放学留意垫肚子`,
    );
  }

  const macroClause = buildMacroClause(entries);
  if (macroClause && clauses.length < 2) {
    clauses.push(macroClause);
  }

  if (clauses.length === 0) {
    clauses.push(buildNeutralProteinSummary(entries));
  }

  const joined = sanitizePushPlainText(clauses.join('；'));
  return truncateClause(joined, MAX_SUBTITLE_LENGTH);
}

/**
 * Resolves the concise 1-line Bark subtitle for tomorrow's menu preview:
 * prefers sanitized AI `tomorrowPreview`, while guaranteeing allergy safety
 * visibility and deterministic fallback for legacy weeks.
 */
export function resolveTomorrowPreviewSubtitle(
  day: MenuDay,
  profile: DietaryProfileInput,
  childNickname?: string,
): string {
  const entries = analyzeDayDishes(day, profile);
  const allergyEntries = entries.filter((item) => item.verdict === 'allergy');
  const rawAiPreview = day.homeAdvice?.tomorrowPreview;
  const cleanedAi = rawAiPreview ? sanitizePushPlainText(rawAiPreview) : '';

  if (cleanedAi.length > 0) {
    if (allergyEntries.length > 0) {
      const matchedTerms = new Set<string>();
      for (const item of allergyEntries) {
        matchedTerms.add(item.dish.name.toLowerCase());
        for (const kw of item.allergyKeywords) {
          matchedTerms.add(kw.toLowerCase());
        }
      }
      const lowerAi = cleanedAi.toLowerCase();
      const mentionsAllergy =
        /过敏|换餐|更换|替代|可换|改吃/.test(lowerAi) ||
        Array.from(matchedTerms).some((term) => term.length > 0 && lowerAi.includes(term));

      if (!mentionsAllergy) {
        const allergyClause = buildAllergyClause(entries);
        if (allergyClause) {
          return truncateClause(
            `${allergyClause}；${cleanedAi}`,
            MAX_SUBTITLE_LENGTH,
          );
        }
      }
    }
    return truncateClause(cleanedAi, MAX_SUBTITLE_LENGTH);
  }

  return buildDeterministicTomorrowPreview(day, profile, childNickname);
}
