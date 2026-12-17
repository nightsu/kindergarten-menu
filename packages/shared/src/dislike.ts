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
