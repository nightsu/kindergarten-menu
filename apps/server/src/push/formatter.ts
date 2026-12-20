import {
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  matchDietaryProfile,
  resolveDayHomeGuide,
  resolveTomorrowPreviewSubtitle,
  sanitizePushPlainText,
  sanitizePushPlainTextList,
  type DietaryProfileInput,
  type DishItem,
  type MealSlot,
  type MenuDay,
  type MenuWeek,
  type PublicSettings,
} from '@kabu-menu/shared';

const WEEKDAY_CN = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const SHORT_SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: '早',
  morning_snack: '早点',
  lunch: '午',
  afternoon_snack: '午点',
  dinner: '晚',
};

function formatWeekdayCn(weekday: number): string {
  return WEEKDAY_CN[weekday - 1] ?? `周${weekday}`;
}

function formatMonthDay(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${parts[1]}/${parts[2]}`;
}

export interface FormattedPushMessage {
  title: string;
  subtitle?: string;
  barkBody: string;
  deepLinkUrl: string | undefined;
  matchedAllergies: string[];
  matchedDislikes: string[];
  matchedLiked: string[];
}

export interface BuildDeepLinkInput {
  baseUrl: string | null;
  weekStart: string;
  dayDate: string;
  familyPasscode: string | null;
  includeFamilyPassInLinks: boolean;
  openAdvice?: boolean;
}

export function buildMenuDeepLink(input: BuildDeepLinkInput): string | undefined {
  const cleanBase = input.baseUrl ? input.baseUrl.replace(/\/+$/, '') : '';
  if (!cleanBase) {
    return undefined;
  }
  const params = new URLSearchParams();
  params.set('week', input.weekStart);
  params.set('day', input.dayDate);
  if (input.openAdvice) {
    params.set('advice', '1');
  }
  if (input.familyPasscode && input.includeFamilyPassInLinks) {
    params.set('k', input.familyPasscode);
  }
  const query = params.toString();
  return `${cleanBase}/?${query}`;
}

export function buildAdminLink(baseUrl: string | null): string | undefined {
  const cleanBase = baseUrl ? baseUrl.replace(/\/+$/, '') : '';
  return cleanBase ? `${cleanBase}/admin` : undefined;
}

interface AllergyDetailHit {
  slot: MealSlot;
  dish: DishItem;
}

function collectDayDietaryMatches(
  day: MenuDay,
  profile: DietaryProfileInput,
): {
  matchedAllergies: string[];
  matchedDislikes: string[];
  matchedLiked: string[];
  allergyHits: AllergyDetailHit[];
} {
  const seenAllergy = new Set<string>();
  const seenDislike = new Set<string>();
  const seenLiked = new Set<string>();
  const matchedAllergies: string[] = [];
  const matchedDislikes: string[] = [];
  const matchedLiked: string[] = [];
  const allergyHits: AllergyDetailHit[] = [];

  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes) {
      continue;
    }
    for (const dish of dishes) {
      const res = matchDietaryProfile(dish, profile);
      if (res.verdict === 'allergy') {
        allergyHits.push({ slot, dish });
        for (const kw of res.allergy.matchedKeywords) {
          const lower = kw.toLowerCase();
          if (!seenAllergy.has(lower)) {
            seenAllergy.add(lower);
            matchedAllergies.push(kw);
          }
        }
      }
      if (res.verdict === 'disliked' || res.verdict === 'maybe_disliked') {
        for (const kw of res.dislike.matchedKeywords) {
          const lower = kw.toLowerCase();
          if (!seenDislike.has(lower) && !seenAllergy.has(lower)) {
            seenDislike.add(lower);
            matchedDislikes.push(kw);
          }
        }
      }
      if (res.verdict === 'liked') {
        for (const kw of res.liked.matchedKeywords) {
          const lower = kw.toLowerCase();
          if (
            !seenLiked.has(lower) &&
            !seenAllergy.has(lower) &&
            !seenDislike.has(lower)
          ) {
            seenLiked.add(lower);
            matchedLiked.push(kw);
          }
        }
      }
    }
  }
  return { matchedAllergies, matchedDislikes, matchedLiked, allergyHits };
}

function formatAllergyDetailLines(allergyHits: readonly AllergyDetailHit[]): string[] {
  return allergyHits.map(({ slot, dish }) => {
    const slotLabel = MEAL_SLOT_LABELS[slot];
    const altNote = dish.allergyAlt
      ? `（可换：${dish.allergyAlt}）`
      : '（无替代菜，请提醒老师）';
    return `过敏提醒：${slotLabel}「${dish.name}」${altNote}`;
  });
}

function formatDishPlain(dish: DishItem): string {
  const alt = dish.allergyAlt ? `（替：${dish.allergyAlt}）` : '';
  return `${dish.name}${alt}`;
}

function buildCompactMealLines(day: MenuDay): string[] {
  const lines: string[] = [];
  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes || dishes.length === 0) {
      continue;
    }
    const label = SHORT_SLOT_LABELS[slot];
    const list = dishes.map(formatDishPlain).join(' · ');
    lines.push(`${label}：${list}`);
  }
  return lines;
}

export interface FormatTomorrowMenuInput {
  tomorrowDay: MenuDay;
  tomorrowWeek: MenuWeek;
  settings: PublicSettings;
  deepLinkUrl: string | undefined;
  titlePrefix?: string;
  dayContextLabel?: string;
}

export function formatTomorrowMenuMessage(
  input: FormatTomorrowMenuInput,
): FormattedPushMessage {
  const {
    tomorrowDay,
    settings,
    deepLinkUrl,
    titlePrefix,
    dayContextLabel = '明日',
  } = input;
  const profile: DietaryProfileInput = {
    allergyKeywords: settings.allergyKeywords,
    dislikeKeywords: settings.dislikeKeywords,
    likedKeywords: settings.likedKeywords,
  };
  const { matchedAllergies, matchedDislikes, matchedLiked, allergyHits } =
    collectDayDietaryMatches(tomorrowDay, profile);
  const weekdayLabel = formatWeekdayCn(tomorrowDay.weekday);
  const dateLabel = formatMonthDay(tomorrowDay.date);

  const prefix = titlePrefix ? `${titlePrefix} ` : '';
  const title =
    matchedAllergies.length > 0
      ? `${prefix}⚠️ 过敏提醒：含${matchedAllergies.join('、')} · ${dayContextLabel}${weekdayLabel}食谱 (${dateLabel})`
      : `${prefix}${dayContextLabel}${weekdayLabel}食谱预告 · ${dateLabel}`;

  const subtitle = resolveTomorrowPreviewSubtitle(
    tomorrowDay,
    profile,
    settings.childNickname,
  );

  const plainLines: string[] = [];
  if (allergyHits.length > 0) {
    plainLines.push(...formatAllergyDetailLines(allergyHits));
  }

  plainLines.push(...buildCompactMealLines(tomorrowDay));

  const barkBody =
    plainLines.length > 0 ? plainLines.join('\n') : '明日暂无具体菜品记录';

  return {
    title,
    subtitle,
    barkBody,
    deepLinkUrl,
    matchedAllergies,
    matchedDislikes,
    matchedLiked,
  };
}

export interface FormatTodayMorningInput {
  todayDay: MenuDay;
  todayWeek: MenuWeek;
  settings: PublicSettings;
  deepLinkUrl: string | undefined;
  titlePrefix?: string;
}

export function formatTodayMorningMessage(
  input: FormatTodayMorningInput,
): FormattedPushMessage {
  const { todayDay, settings, deepLinkUrl, titlePrefix } = input;
  const profile: DietaryProfileInput = {
    allergyKeywords: settings.allergyKeywords,
    dislikeKeywords: settings.dislikeKeywords,
    likedKeywords: settings.likedKeywords,
  };
  const { matchedAllergies, matchedDislikes, matchedLiked, allergyHits } =
    collectDayDietaryMatches(todayDay, profile);
  const weekdayLabel = formatWeekdayCn(todayDay.weekday);
  const dateLabel = formatMonthDay(todayDay.date);
  const guide = resolveDayHomeGuide(todayDay, profile);

  const prefix = titlePrefix ? `${titlePrefix} ` : '';
  const title =
    matchedAllergies.length > 0
      ? `${prefix}⚠️ 过敏提醒：含${matchedAllergies.join('、')} · 今日${weekdayLabel}放学备餐 (${dateLabel})`
      : `${prefix}今日${weekdayLabel}放学备餐 · ${dateLabel}`;

  const rawHeadline = guide ? sanitizePushPlainText(guide.headline) : '';
  const subtitle = rawHeadline || '今日在园食谱与晚餐搭配参考';

  const plainLines: string[] = [];
  if (allergyHits.length > 0) {
    plainLines.push(...formatAllergyDetailLines(allergyHits));
  }

  if (guide) {
    const cleanSummary = sanitizePushPlainText(guide.summary);
    const cleanShouldEat = sanitizePushPlainTextList(guide.shouldEat);
    const cleanAvoid = sanitizePushPlainTextList(guide.avoidOrLess);

    if (cleanSummary) {
      plainLines.push(`在园情况：${cleanSummary}`);
    }
    if (cleanShouldEat.length > 0) {
      plainLines.push(`建议补充：${cleanShouldEat.join('；')}`);
    }
    if (cleanAvoid.length > 0) {
      plainLines.push(`晚餐避重：${cleanAvoid.join('；')}`);
    }
    plainLines.push('');
  }

  const mealLines = buildCompactMealLines(todayDay);
  if (mealLines.length > 0) {
    plainLines.push('今日在园');
    plainLines.push(...mealLines);
  }

  const barkBody =
    plainLines.length > 0 ? plainLines.join('\n') : '今日暂无具体菜品记录';

  return {
    title,
    subtitle,
    barkBody,
    deepLinkUrl,
    matchedAllergies,
    matchedDislikes,
    matchedLiked,
  };
}

export function formatMissingUploadReminder(
  nextMondayDate: string,
  adminUrl: string | undefined,
): { title: string; body: string; url: string | undefined } {
  const dateLabel = formatMonthDay(nextMondayDate);
  return {
    title: '下周幼儿园食谱尚未上传',
    body: `下周一（${dateLabel}）的周食谱尚未发布，请前往管理后台上传或录入，以免错过明日食谱预告推送。`,
    url: adminUrl,
  };
}
