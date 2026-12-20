import {
  matchDietaryProfile,
  matchDislikes,
  type DietaryProfileInput,
} from './dislike.js';
import {
  MEAL_SLOTS,
  type HomeAdvice,
  type MenuDay,
} from './schema.js';

export interface ResolvedHomeGuide {
  source: 'ai' | 'fallback';
  headline: string;
  summary: string;
  tomorrowPreview?: string;
  shouldEat: string[];
  avoidOrLess: string[];
  servedDishes: string[];
}

export function collectServedDishes(day: MenuDay): string[] {
  const seen = new Set<string>();
  const dishes: string[] = [];
  for (const slot of MEAL_SLOTS) {
    const list = day.meals[slot];
    if (!list) {
      continue;
    }
    for (const item of list) {
      const name = item.name.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        dishes.push(name);
      }
    }
  }
  return dishes;
}

export function dayHasServedDishes(day: MenuDay): boolean {
  for (const slot of MEAL_SLOTS) {
    const list = day.meals[slot];
    if (list && list.length > 0) {
      return true;
    }
  }
  return false;
}

const FALLBACK_SHOULD_EAT_CANDIDATES = [
  '晚餐可优先补一份清淡绿叶蔬菜（如清炒油菜、菠菜）',
  '晚餐可搭配清蒸鱼虾或菌菇豆腐补充清淡蛋白',
  '放学垫肚子可搭配一小份应季温性水果或少量杂粮点心',
  '放学垫肚子可搭配一小杯原味酸奶或温牛奶',
] as const;

const ALLERGY_DERIVATIVE_MAP: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['牛奶', ['酸奶', '奶酪', '芝士', '黄油', '鲜奶', '纯奶', '炼乳']],
  ['奶', ['牛奶', '酸奶', '奶酪', '芝士', '黄油']],
  ['鸡蛋', ['蛋', '蛋花', '蒸蛋', '蛋糕', '蛋清', '蛋黄']],
  ['蛋', ['鸡蛋', '鹌鹑蛋', '鸭蛋', '蒸蛋', '蛋花']],
  ['虾', ['虾仁', '虾皮', '虾滑', '海虾', '河虾']],
  ['蟹', ['螃蟹', '蟹柳', '蟹黄']],
  ['鱼', ['鳕鱼', '鲈鱼', '三文鱼', '龙利鱼', '巴沙鱼', '鱼丸']],
  ['花生', ['花生酱', '花生碎', '坚果']],
  ['大豆', ['豆腐', '豆浆', '腐竹', '千张', '豆干']],
  ['小麦', ['面粉', '面条', '馒头', '包子', '面包', '饼干', '通心粉']],
];

export function expandAllergyKeywordsWithDerivatives(
  allergyKeywords: readonly string[],
): string[] {
  const result = new Set<string>();
  for (const raw of allergyKeywords) {
    const kw = raw.trim();
    if (!kw) continue;
    result.add(kw);
    for (const [trigger, derivatives] of ALLERGY_DERIVATIVE_MAP) {
      if (kw.includes(trigger) || trigger.includes(kw)) {
        for (const d of derivatives) {
          result.add(d);
        }
      }
    }
  }
  return Array.from(result);
}

function textMatchesDislikes(
  text: string,
  dislikeKeywords: readonly string[],
): boolean {
  if (dislikeKeywords.length === 0) {
    return false;
  }
  return matchDislikes(
    { name: text, allergyAlt: null },
    dislikeKeywords,
  ).hasMatch;
}

function normalizeDietaryInput(
  dietary: readonly string[] | DietaryProfileInput,
): {
  allergyKeywords: string[];
  dislikeKeywords: string[];
  likedKeywords: string[];
  expandedAvoidList: string[];
} {
  if (Array.isArray(dietary)) {
    const dislikes = [...dietary];
    return {
      allergyKeywords: [],
      dislikeKeywords: dislikes,
      likedKeywords: [],
      expandedAvoidList: dislikes,
    };
  }
  const profile = dietary as DietaryProfileInput;
  const allergies = [...(profile.allergyKeywords ?? [])];
  const dislikes = [...(profile.dislikeKeywords ?? [])];
  const liked = [...(profile.likedKeywords ?? [])];
  return {
    allergyKeywords: allergies,
    dislikeKeywords: dislikes,
    likedKeywords: liked,
    expandedAvoidList: [
      ...expandAllergyKeywordsWithDerivatives(allergies),
      ...dislikes,
    ],
  };
}

/**
 * Resolves a day's home nutrition guide: prefers AI-generated `HomeAdvice`
 * when present, and falls back deterministically to an in-school main-dish
 * recap so every served day has a stable 1-line entry pill and useful modal.
 */
export function resolveDayHomeGuide(
  day: MenuDay,
  dietaryKeywords: readonly string[] | DietaryProfileInput = [],
): ResolvedHomeGuide | null {
  const servedDishes = collectServedDishes(day);
  if (servedDishes.length === 0) {
    return null;
  }

  const aiAdvice: HomeAdvice | null | undefined = day.homeAdvice;
  if (aiAdvice) {
    return {
      source: 'ai',
      headline: aiAdvice.headline,
      summary: aiAdvice.summary,
      ...(aiAdvice.tomorrowPreview
        ? { tomorrowPreview: aiAdvice.tomorrowPreview }
        : {}),
      shouldEat: [...aiAdvice.shouldEat],
      avoidOrLess: [...aiAdvice.avoidOrLess],
      servedDishes,
    };
  }

  const { allergyKeywords, dislikeKeywords, likedKeywords, expandedAvoidList } =
    normalizeDietaryInput(dietaryKeywords);

  const mainMeals: string[] = [];
  const mainHitAllergies = new Set<string>();
  const mainHitDislikes = new Set<string>();

  for (const slot of ['breakfast', 'lunch', 'afternoon_snack', 'dinner'] as const) {
    const list = day.meals[slot];
    if (!list || list.length === 0) {
      continue;
    }
    for (const dish of list) {
      if ((slot === 'lunch' || slot === 'dinner') && dish.name.trim()) {
        mainMeals.push(dish.name.trim());
      }
      if (
        allergyKeywords.length > 0 ||
        dislikeKeywords.length > 0 ||
        likedKeywords.length > 0
      ) {
        const match = matchDietaryProfile(dish, {
          allergyKeywords,
          dislikeKeywords,
          likedKeywords,
        });
        const hasSafeAlt =
          Boolean(dish.allergyAlt) &&
          !match.allergy.matchedInAlt &&
          !match.dislike.matchedInAlt;
        if (match.allergy.matchedInName && !hasSafeAlt) {
          for (const kw of match.allergy.matchedKeywords) {
            mainHitAllergies.add(kw);
          }
        }
        if (
          (slot === 'lunch' || slot === 'dinner') &&
          (match.verdict === 'disliked' || match.verdict === 'maybe_disliked') &&
          match.dislike.matchedInName
        ) {
          for (const kw of match.dislike.matchedKeywords) {
            mainHitDislikes.add(kw);
          }
        }
      }
    }
  }

  const keyDishes = (mainMeals.length > 0 ? mainMeals : servedDishes).slice(
    0,
    3,
  );
  const keyText = keyDishes.join('、');

  const safeCandidates = FALLBACK_SHOULD_EAT_CANDIDATES.filter(
    (line) => !textMatchesDislikes(line, expandedAvoidList),
  );
  const safeLikedSample = likedKeywords
    .filter((kw) => !textMatchesDislikes(kw, expandedAvoidList))
    .slice(0, 2)
    .join('、');

  const shouldEat: string[] = [];
  let summary = `当日在园共供应 ${servedDishes.length} 道菜品，暂未生成 AI 营养解读，可先参考已吃主菜做晚餐避重搭配。`;

  if (mainHitAllergies.size > 0) {
    const hitText = Array.from(mainHitAllergies).join('、');
    summary = `当日在园餐食含过敏预警食材「${hitText}」，宝宝在园可能少吃或换餐，放学建议及时垫肚子并在晚餐补足优质蛋白。`;
    shouldEat.push(
      safeLikedSample
        ? `放学可先安全垫肚子，晚餐可优先安排宝宝爱吃的「${safeLikedSample}」补足营养`
        : '放学后可先准备易消化安全加餐垫肚子，晚餐注意补足避开过敏原的优质蛋白',
    );
  } else if (mainHitDislikes.size > 0) {
    const hitText = Array.from(mainHitDislikes).join('、');
    summary = `当日在园正餐含宝宝不爱吃的「${hitText}」，在园可能吃得偏少，放学建议适当加餐并在晚餐补充蛋白质。`;
    shouldEat.push(
      safeLikedSample
        ? `放学可适当加餐垫饥，晚餐可优先安排宝宝爱吃的「${safeLikedSample}」补足营养`
        : '放学可适当加餐垫饥，晚餐补充宝宝爱吃的优质蛋白菜肴',
    );
  }

  for (const item of safeCandidates) {
    if (shouldEat.length >= 3) break;
    shouldEat.push(item);
  }
  if (shouldEat.length === 0) {
    shouldEat.push('晚餐建议以清淡当季时蔬与易消化食材错峰搭配');
  }

  return {
    source: 'fallback',
    headline: `在园已吃${keyText} · 晚餐可错峰搭配`,
    summary,
    shouldEat,
    avoidOrLess: [`尽量避免与在园主菜（${keyText}）重复烹饪同种食材`],
    servedDishes,
  };
}
