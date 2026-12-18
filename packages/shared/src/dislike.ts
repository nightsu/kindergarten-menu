import type { DishItem } from './schema.js';

export interface DislikeMatchResult {
  hasMatch: boolean;
  matchedKeywords: string[];
  matchedInName: boolean;
  matchedInAlt: boolean;
}

/**
 * DislikeRadar: scans ONLY DishItem.name and DishItem.allergyAlt
 * against avoidance keywords (case-insensitive, trimmed, deduplicated),
 * strictly ignoring DishItem.note.
 */
export function matchDislikes(
  dish: Pick<DishItem, 'name' | 'allergyAlt'>,
  keywords: readonly string[],
): DislikeMatchResult {
  const nameLower = dish.name.toLowerCase();
  const altLower = dish.allergyAlt ? dish.allergyAlt.toLowerCase() : '';

  const seenLower = new Set<string>();
  const matchedKeywords: string[] = [];
  let matchedInName = false;
  let matchedInAlt = false;

  for (const rawKeyword of keywords) {
    const trimmed = rawKeyword.trim();
    if (!trimmed) {
      continue;
    }
    const lower = trimmed.toLowerCase();
    if (seenLower.has(lower)) {
      continue;
    }
    seenLower.add(lower);

    const inName = nameLower.includes(lower);
    const inAlt = altLower.length > 0 && altLower.includes(lower);
    if (inName || inAlt) {
      matchedKeywords.push(trimmed);
      if (inName) {
        matchedInName = true;
      }
      if (inAlt) {
        matchedInAlt = true;
      }
    }
  }

  return {
    hasMatch: matchedKeywords.length > 0,
    matchedKeywords,
    matchedInName,
    matchedInAlt,
  };
}

export interface DietaryProfileInput {
  allergyKeywords?: readonly string[];
  dislikeKeywords?: readonly string[];
}

export interface DietaryMatchResult {
  allergy: DislikeMatchResult;
  dislike: DislikeMatchResult;
  hasAnyMatch: boolean;
}

/**
 * Dual-track dietary matcher: scans ONLY DishItem.name and DishItem.allergyAlt
 * (strictly ignoring DishItem.note). Allergy keywords take precedence over
 * dislike keywords if the same term appears in both lists.
 */
export function matchDietaryProfile(
  dish: Pick<DishItem, 'name' | 'allergyAlt'>,
  profile: DietaryProfileInput,
): DietaryMatchResult {
  const allergyKeywords = profile.allergyKeywords ?? [];
  const dislikeKeywords = profile.dislikeKeywords ?? [];

  const allergy = matchDislikes(dish, allergyKeywords);
  const allergyMatchedLower = new Set(
    allergy.matchedKeywords.map((kw) => kw.toLowerCase()),
  );
  const filteredDislikeKeywords =
    allergyMatchedLower.size > 0
      ? dislikeKeywords.filter(
          (kw) => !allergyMatchedLower.has(kw.trim().toLowerCase()),
        )
      : dislikeKeywords;
  const dislike = matchDislikes(dish, filteredDislikeKeywords);

  return {
    allergy,
    dislike,
    hasAnyMatch: allergy.hasMatch || dislike.hasMatch,
  };
}
