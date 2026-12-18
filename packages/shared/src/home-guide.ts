import { matchDislikes } from './dislike.js';
import {
  MEAL_SLOTS,
  type HomeAdvice,
  type MenuDay,
} from './schema.js';

export interface ResolvedHomeGuide {
  source: 'ai' | 'fallback';
  headline: string;
  summary: string;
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

/**
 * Resolves a day's home nutrition guide: prefers AI-generated `HomeAdvice`
 * when present, and falls back deterministically to an in-school main-dish
 * recap so every served day has a stable 1-line entry pill and useful modal.
 */
export function resolveDayHomeGuide(
  day: MenuDay,
  dislikeKeywords: readonly string[] = [],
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
      shouldEat: [...aiAdvice.shouldEat],
      avoidOrLess: [...aiAdvice.avoidOrLess],
      servedDishes,
    };
  }

  const mainMeals: string[] = [];
  for (const slot of ['lunch', 'dinner'] as const) {
    const list = day.meals[slot];
    if (list && list.length > 0) {
      for (const dish of list) {
        if (dish.name.trim()) {
          mainMeals.push(dish.name.trim());
        }
      }
    }
  }

  const keyDishes = (mainMeals.length > 0 ? mainMeals : servedDishes).slice(
    0,
    3,
  );
  const keyText = keyDishes.join('、');

  const safeShouldEat = FALLBACK_SHOULD_EAT_CANDIDATES.filter(
    (line) => !textMatchesDislikes(line, dislikeKeywords),
  ).slice(0, 2);

  return {
    source: 'fallback',
    headline: `在园已吃${keyText} · 晚餐可错峰搭配`,
    summary: `当日在园共供应 ${servedDishes.length} 道菜品，暂未生成 AI 营养解读，可先参考已吃主菜做晚餐避重搭配。`,
    shouldEat:
      safeShouldEat.length > 0
        ? safeShouldEat
        : ['晚餐建议以清淡当季时蔬与易消化食材错峰搭配'],
    avoidOrLess: [`尽量避免与在园主菜（${keyText}）重复烹饪同种食材`],
    servedDishes,
  };
}
