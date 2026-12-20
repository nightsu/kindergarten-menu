import type { DishItem } from './schema.js';

export interface DislikeMatchResult {
  hasMatch: boolean;
  matchedKeywords: string[];
  matchedInName: boolean;
  matchedInAlt: boolean;
}

const BOILED_EGG_KEYWORDS = new Set([
  '水煮蛋',
  '清水蛋',
  '白煮蛋',
  '水煮鸡蛋',
  '清水鸡蛋',
  '水煮土鸡蛋',
  '清水土鸡蛋',
  '水煮鹌鹑蛋',
  '清水鹌鹑蛋',
  '白水蛋',
]);

const BOILED_EGG_DISH_TERMS = [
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

const NON_BOILED_EGG_EXCLUSIONS = ['蛋花汤', '水蒸蛋', '蒸水蛋', '蒸蛋'] as const;

function expandKeywordMatchTerms(lowerKeyword: string): readonly string[] {
  if (BOILED_EGG_KEYWORDS.has(lowerKeyword)) {
    return [lowerKeyword, ...BOILED_EGG_DISH_TERMS];
  }
  return [lowerKeyword];
}

function textMatchesAnyTerm(
  textLower: string,
  terms: readonly string[],
  isBoiledEggGroup: boolean,
): boolean {
  if (textLower.length === 0) {
    return false;
  }
  if (
    isBoiledEggGroup &&
    NON_BOILED_EGG_EXCLUSIONS.some((excl) => textLower.includes(excl))
  ) {
    return false;
  }
  for (const term of terms) {
    if (textLower.includes(term)) {
      return true;
    }
  }
  return false;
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

    const isBoiledEggGroup = BOILED_EGG_KEYWORDS.has(lower);
    const terms = expandKeywordMatchTerms(lower);
    const inName = textMatchesAnyTerm(nameLower, terms, isBoiledEggGroup);
    const inAlt = textMatchesAnyTerm(altLower, terms, isBoiledEggGroup);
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
  likedKeywords?: readonly string[];
}

export type DietaryVerdict =
  | 'allergy'
  | 'liked'
  | 'maybe_liked'
  | 'maybe_disliked'
  | 'disliked'
  | 'neutral';

export interface DietaryMatchResult {
  allergy: DislikeMatchResult;
  dislike: DislikeMatchResult;
  liked: DislikeMatchResult;
  /** 5-tier combined verdict (plus 'neutral'). */
  verdict: DietaryVerdict;
  /** True when verdict is a negative alert ('allergy' | 'disliked' | 'maybe_disliked'). Kept for backward compatibility. */
  hasAnyMatch: boolean;
  /** Explicit alias for negative alerts (verdict is 'allergy' | 'disliked' | 'maybe_disliked'). */
  hasAlertMatch: boolean;
}

const EMPTY_MATCH: DislikeMatchResult = {
  hasMatch: false,
  matchedKeywords: [],
  matchedInName: false,
  matchedInAlt: false,
};

function normalizeProfileList(keywords: readonly string[] | undefined): string[] {
  if (!keywords || keywords.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of keywords) {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  normalized.sort();
  return normalized;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Produces a deterministic, compact signature (<= 128 chars) of the 3-track
 * dietary profile so AI-generated DishItem.dietaryFlags are invalidated
 * immediately whenever parents add, remove, or edit dietary tags.
 */
export function buildDietaryProfileKey(profile: DietaryProfileInput): string {
  const allergy = normalizeProfileList(profile.allergyKeywords);
  const dislike = normalizeProfileList(profile.dislikeKeywords);
  const liked = normalizeProfileList(profile.likedKeywords);
  const canonical = JSON.stringify([allergy, dislike, liked]);
  if (canonical.length <= 120) {
    return `v2:${canonical}`;
  }
  return `v2:${fnv1aHex(canonical)}:${fnv1aHex(canonical.split('').reverse().join(''))}:${canonical.length}`;
}

function buildCanonicalKeywordLookup(
  keywords: readonly string[],
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const raw of keywords) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (!map.has(lower)) {
      map.set(lower, trimmed);
    }
  }
  return map;
}

function mergeAiAndLiteralTrack(
  aiNameHits: readonly string[],
  aiAltHits: readonly string[],
  literal: DislikeMatchResult,
  allowedKeywords: ReadonlyMap<string, string>,
  excludeLowerSet?: ReadonlySet<string>,
): DislikeMatchResult {
  const seen = new Set<string>();
  const matchedKeywords: string[] = [];
  let matchedInName = false;
  let matchedInAlt = false;

  const addHit = (raw: string, source: 'name' | 'alt') => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return;
    }
    const lower = trimmed.toLowerCase();
    const canonical = allowedKeywords.get(lower);
    if (!canonical || excludeLowerSet?.has(lower)) {
      return;
    }
    if (!seen.has(lower)) {
      seen.add(lower);
      matchedKeywords.push(canonical);
    }
    if (source === 'name') {
      matchedInName = true;
    } else {
      matchedInAlt = true;
    }
  };

  for (const hit of aiNameHits) {
    addHit(hit, 'name');
  }
  for (const hit of aiAltHits) {
    addHit(hit, 'alt');
  }
  for (const kw of literal.matchedKeywords) {
    const lower = kw.toLowerCase();
    if (excludeLowerSet?.has(lower)) {
      continue;
    }
    if (!seen.has(lower)) {
      seen.add(lower);
      matchedKeywords.push(kw);
    }
    if (literal.matchedInName) {
      matchedInName = true;
    }
    if (literal.matchedInAlt) {
      matchedInAlt = true;
    }
  }

  return {
    hasMatch: matchedKeywords.length > 0,
    matchedKeywords,
    matchedInName,
    matchedInAlt,
  };
}

/**
 * Three-track hybrid dietary matcher with 5-tier verdict resolution:
 * - Scans ONLY DishItem.name and DishItem.allergyAlt (strictly ignoring DishItem.note).
 * - Uses AI semantic DishItem.dietaryFlags when its profileHash matches the current
 *   3-track profile, combined with literal substring safety-net matching.
 * - Falls back cleanly to literal matching when dietaryFlags are absent or stale.
 * - Enforces allergy red-line: allergy always suppresses liked and produces verdict 'allergy'.
 * - When !allergy.hasMatch, liked and dislike are evaluated independently; conflicts resolve
 *   via fresh AI `conflictResolution` ('maybe_liked' | 'maybe_disliked'), defaulting to 'maybe_liked'.
 */
export function matchDietaryProfile(
  dish: Pick<DishItem, 'name' | 'allergyAlt' | 'dietaryFlags'>,
  profile: DietaryProfileInput,
): DietaryMatchResult {
  const allergyKeywords = profile.allergyKeywords ?? [];
  const dislikeKeywords = profile.dislikeKeywords ?? [];
  const likedKeywords = profile.likedKeywords ?? [];

  const flags = dish.dietaryFlags ?? null;
  const profileKey = buildDietaryProfileKey(profile);
  const flagsAreFresh =
    flags !== null &&
    typeof flags.profileHash === 'string' &&
    flags.profileHash === profileKey;

  // 1. Allergy track (highest precedence — safety red-line)
  const allowedAllergy = buildCanonicalKeywordLookup(allergyKeywords);
  const literalAllergy =
    allergyKeywords.length > 0
      ? matchDislikes(dish, allergyKeywords)
      : EMPTY_MATCH;
  const allergy =
    allergyKeywords.length === 0
      ? EMPTY_MATCH
      : flagsAreFresh
        ? mergeAiAndLiteralTrack(
            flags.allergyHits,
            flags.altAllergyHits,
            literalAllergy,
            allowedAllergy,
          )
        : literalAllergy;

  const allergyMatchedLower = new Set(
    allergy.matchedKeywords.map((kw) => kw.toLowerCase()),
  );

  // 2. Dislike track (allergy keywords excluded from dislike if duplicated)
  const filteredDislikeKeywords =
    allergyMatchedLower.size > 0
      ? dislikeKeywords.filter(
          (kw) => !allergyMatchedLower.has(kw.trim().toLowerCase()),
        )
      : dislikeKeywords;
  const allowedDislike = buildCanonicalKeywordLookup(filteredDislikeKeywords);
  const literalDislike =
    filteredDislikeKeywords.length > 0
      ? matchDislikes(dish, filteredDislikeKeywords)
      : EMPTY_MATCH;
  const dislike =
    dislikeKeywords.length === 0
      ? EMPTY_MATCH
      : flagsAreFresh
        ? mergeAiAndLiteralTrack(
            flags.dislikeHits,
            flags.altDislikeHits,
            literalDislike,
            allowedDislike,
            allergyMatchedLower,
          )
        : literalDislike;

  // 3. Liked track (scans ONLY main dish name, never allergyAlt; suppressed ONLY on allergy hit)
  let liked: DislikeMatchResult = EMPTY_MATCH;
  if (likedKeywords.length > 0 && !allergy.hasMatch) {
    const allowedLiked = buildCanonicalKeywordLookup(likedKeywords);
    const literalLiked = matchDislikes(
      { name: dish.name, allergyAlt: null },
      likedKeywords,
    );
    liked = flagsAreFresh
      ? mergeAiAndLiteralTrack(
          flags.likedHits,
          [],
          literalLiked,
          allowedLiked,
          allergyMatchedLower,
        )
      : mergeAiAndLiteralTrack(
          [],
          [],
          literalLiked,
          allowedLiked,
          allergyMatchedLower,
        );
  }

  let verdict: DietaryVerdict;
  if (allergy.hasMatch) {
    verdict = 'allergy';
  } else if (liked.hasMatch && !dislike.matchedInName) {
    verdict = 'liked';
  } else if (liked.hasMatch && dislike.matchedInName) {
    verdict =
      flagsAreFresh &&
      (flags?.conflictResolution === 'maybe_liked' ||
        flags?.conflictResolution === 'maybe_disliked')
        ? flags.conflictResolution
        : 'maybe_liked';
  } else if (dislike.hasMatch) {
    verdict = 'disliked';
  } else {
    verdict = 'neutral';
  }

  const hasAlertMatch =
    verdict === 'allergy' ||
    verdict === 'disliked' ||
    verdict === 'maybe_disliked';

  return {
    allergy,
    dislike,
    liked,
    verdict,
    hasAnyMatch: hasAlertMatch,
    hasAlertMatch,
  };
}
