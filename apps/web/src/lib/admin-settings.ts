import type { PublicSettings } from '@kabu-menu/shared';

export interface AdminDietaryProfile {
  likedKeywords: string[];
  dislikeKeywords: string[];
  allergyKeywords: string[];
}

export interface AdminSiteSettings {
  siteTitle: string;
  childNickname: string;
  cutoffHour: number;
  hideSchoolName: boolean;
}

function sanitizeKeywordList(
  items: readonly string[],
  excludeLowerSet?: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim().slice(0, 36);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (excludeLowerSet?.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    out.push(trimmed);
    if (out.length >= 30) break;
  }
  return out;
}

export function sanitizeDietaryProfile(
  profile: AdminDietaryProfile,
): AdminDietaryProfile {
  const allergyKeywords = sanitizeKeywordList(profile.allergyKeywords);
  const allergySet = new Set(allergyKeywords.map((k) => k.toLowerCase()));
  const dislikeKeywords = sanitizeKeywordList(
    profile.dislikeKeywords,
    allergySet,
  );
  const negativeSet = new Set([
    ...allergySet,
    ...dislikeKeywords.map((k) => k.toLowerCase()),
  ]);
  const likedKeywords = sanitizeKeywordList(profile.likedKeywords, negativeSet);
  return { allergyKeywords, dislikeKeywords, likedKeywords };
}

export function mergeDietaryProfileIntoSettings(
  current: PublicSettings,
  profile: AdminDietaryProfile,
): PublicSettings {
  const cleaned = sanitizeDietaryProfile(profile);
  return {
    ...current,
    likedKeywords: cleaned.likedKeywords,
    dislikeKeywords: cleaned.dislikeKeywords,
    allergyKeywords: cleaned.allergyKeywords,
  };
}

export function mergeSiteSettingsIntoSettings(
  current: PublicSettings,
  site: AdminSiteSettings,
): PublicSettings {
  return {
    ...current,
    siteTitle: site.siteTitle.trim() || '宝宝每日食谱',
    childNickname: site.childNickname.trim().slice(0, 16),
    hideSchoolName: site.hideSchoolName,
    cutoffHour: Math.max(0, Math.min(23, Math.trunc(site.cutoffHour))),
  };
}
