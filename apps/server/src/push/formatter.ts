import {
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  dayHasServedDishes,
  matchDietaryProfile,
  resolveDayHomeGuide,
  type DietaryProfileInput,
  type DietaryVerdict,
  type DishItem,
  type MenuDay,
  type MenuWeek,
  type PublicSettings,
} from '@kabu-menu/shared';

const VERDICT_PUSH_STYLE: Record<
  Exclude<DietaryVerdict, 'neutral'>,
  { emoji: string; htmlColor: string }
> = {
  allergy: { emoji: '🚨', htmlColor: '#b91c1c' },
  liked: { emoji: '😄', htmlColor: '#be123c' },
  maybe_liked: { emoji: '🙂', htmlColor: '#b45309' },
  maybe_disliked: { emoji: '😐', htmlColor: '#9a3412' },
  disliked: { emoji: '☹️', htmlColor: '#ae4613' },
};

const WEEKDAY_CN = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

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

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface FormattedPushMessage {
  title: string;
  barkBody: string;
  wxPusherSummary: string;
  wxPusherHtml: string;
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

function collectDayDietaryMatches(
  day: MenuDay,
  profile: DietaryProfileInput,
): {
  matchedAllergies: string[];
  matchedDislikes: string[];
  matchedLiked: string[];
} {
  const seenAllergy = new Set<string>();
  const seenDislike = new Set<string>();
  const seenLiked = new Set<string>();
  const matchedAllergies: string[] = [];
  const matchedDislikes: string[] = [];
  const matchedLiked: string[] = [];

  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes) {
      continue;
    }
    for (const dish of dishes) {
      const res = matchDietaryProfile(dish, profile);
      if (res.verdict === 'allergy') {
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
  return { matchedAllergies, matchedDislikes, matchedLiked };
}

function formatDishPlain(
  dish: DishItem,
  profile: DietaryProfileInput,
): string {
  const res = matchDietaryProfile(dish, profile);
  const flag =
    res.verdict === 'neutral' ? '' : VERDICT_PUSH_STYLE[res.verdict].emoji;
  const alt = dish.allergyAlt ? `（过敏替代：${dish.allergyAlt}）` : '';
  return `${flag}${dish.name}${alt}`;
}

function formatDishHtml(
  dish: DishItem,
  profile: DietaryProfileInput,
): string {
  const res = matchDietaryProfile(dish, profile);
  let nameHtml: string;
  if (res.verdict === 'neutral') {
    nameHtml = escapeHtml(dish.name);
  } else {
    const { emoji, htmlColor } = VERDICT_PUSH_STYLE[res.verdict];
    nameHtml = `<strong style="color:${htmlColor};">${emoji}${escapeHtml(dish.name)}</strong>`;
  }
  const altHtml = dish.allergyAlt
    ? `<span style="color:#666;">（过敏替代：${escapeHtml(dish.allergyAlt)}）</span>`
    : '';
  return `${nameHtml}${altHtml}`;
}

function formatTodayRecapLine(todayDay: MenuDay): string | null {
  const parts: string[] = [];
  for (const slot of ['lunch', 'dinner'] as const) {
    const dishes = todayDay.meals[slot];
    if (dishes && dishes.length > 0) {
      const names = dishes.map((d) => d.name).join('、');
      parts.push(`${MEAL_SLOT_LABELS[slot]}：${names}`);
    }
  }
  if (parts.length === 0) {
    return null;
  }
  return parts.join('；');
}

function buildDietaryAlertTitlePrefix(
  matchedAllergies: readonly string[],
  matchedDislikes: readonly string[],
): string | null {
  if (matchedAllergies.length > 0) {
    return `🚨 含过敏「${matchedAllergies.join('、')}」`;
  }
  if (matchedDislikes.length > 0) {
    return `☹️ 含「${matchedDislikes.join('、')}」`;
  }
  return null;
}

export interface FormatTomorrowMenuInput {
  tomorrowDay: MenuDay;
  tomorrowWeek: MenuWeek;
  todayDay: MenuDay | null;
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
    todayDay,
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
  const { matchedAllergies, matchedDislikes, matchedLiked } =
    collectDayDietaryMatches(tomorrowDay, profile);
  const weekdayLabel = formatWeekdayCn(tomorrowDay.weekday);
  const dateLabel = formatMonthDay(tomorrowDay.date);

  const prefix = titlePrefix ? `${titlePrefix} ` : '';
  const alertPrefix = buildDietaryAlertTitlePrefix(
    matchedAllergies,
    matchedDislikes,
  );
  const title = alertPrefix
    ? `${prefix}${alertPrefix} · ${dayContextLabel}（${weekdayLabel}）食谱预告 · ${dateLabel}`
    : `${prefix}🌙 ${dayContextLabel}（${weekdayLabel}）食谱预告 · ${dateLabel}`;

  const plainLines: string[] = [];
  const htmlBlocks: string[] = [];

  htmlBlocks.push(
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;color:#222823;line-height:1.6;">`,
  );
  htmlBlocks.push(
    `<h3 style="margin:0 0 8px 0;color:#222823;">${escapeHtml(settings.siteTitle)} · ${escapeHtml(dayContextLabel)} ${escapeHtml(weekdayLabel)}（${escapeHtml(dateLabel)}）</h3>`,
  );

  if (matchedAllergies.length > 0) {
    plainLines.push(
      `🚨 过敏预警：${dayContextLabel}含「${matchedAllergies.join('、')}」`,
    );
    htmlBlocks.push(
      `<p style="margin:0 0 10px 0;padding:8px 10px;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;color:#b91c1c;font-weight:600;">🚨 过敏预警：${escapeHtml(dayContextLabel)}包含「${escapeHtml(matchedAllergies.join('、'))}」，请提前提醒老师注意替代</p>`,
    );
  }

  if (matchedDislikes.length > 0) {
    plainLines.push(
      `☹️ 不爱吃提醒：${dayContextLabel}含「${matchedDislikes.join('、')}」`,
    );
    htmlBlocks.push(
      `<p style="margin:0 0 10px 0;padding:8px 10px;background:#fff4ec;border:1px solid #f4b78c;border-radius:8px;color:#ae4613;font-weight:600;">☹️ 不爱吃提醒：${escapeHtml(dayContextLabel)}包含「${escapeHtml(matchedDislikes.join('、'))}」</p>`,
    );
  }

  if (matchedLiked.length > 0) {
    plainLines.push(
      `😄 宝宝爱吃：含「${matchedLiked.join('、')}」（干饭开心日）`,
    );
    htmlBlocks.push(
      `<p style="margin:0 0 10px 0;padding:8px 10px;background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;color:#be123c;font-weight:600;">😄 宝宝爱吃：${escapeHtml(dayContextLabel)}含「${escapeHtml(matchedLiked.join('、'))}」（干饭开心日）</p>`,
    );
  }

  for (const slot of MEAL_SLOTS) {
    const dishes = tomorrowDay.meals[slot];
    if (!dishes || dishes.length === 0) {
      continue;
    }
    const label = MEAL_SLOT_LABELS[slot];
    const plainList = dishes
      .map((dish) => formatDishPlain(dish, profile))
      .join('、');
    plainLines.push(`${label}：${plainList}`);

    const htmlList = dishes
      .map((dish) => formatDishHtml(dish, profile))
      .join('、');
    htmlBlocks.push(
      `<p style="margin:4px 0;"><strong>${escapeHtml(label)}：</strong>${htmlList}</p>`,
    );
  }

  if (todayDay) {
    const recap = formatTodayRecapLine(todayDay);
    const advice = dayHasServedDishes(todayDay)
      ? (todayDay.homeAdvice ?? null)
      : null;
    if (advice || recap) {
      htmlBlocks.push(
        `<hr style="border:none;border-top:1px solid #e7e3d9;margin:12px 0;" />`,
      );
    }

    if (advice) {
      plainLines.push('');
      plainLines.push(`🏠 今晚回家饮食建议：${advice.headline}`);
      plainLines.push(`🥗 宜补：${advice.shouldEat.join('；')}`);
      plainLines.push(`🚫 少吃：${advice.avoidOrLess.join('；')}`);

      htmlBlocks.push(
        `<div style="margin:6px 0 8px 0;padding:10px 12px;background:#f5f9f6;border:1px solid #d5e6da;border-radius:10px;font-size:13px;color:#222823;">` +
          `<p style="margin:0 0 4px 0;"><strong>🏠 今晚回家饮食建议：${escapeHtml(advice.headline)}</strong></p>` +
          `<p style="margin:2px 0;color:#266848;"><strong>🥗 宜补：</strong>${escapeHtml(advice.shouldEat.join('；'))}</p>` +
          `<p style="margin:2px 0;color:#9b4d14;"><strong>🚫 少吃：</strong>${escapeHtml(advice.avoidOrLess.join('；'))}</p>` +
          `</div>`,
      );
    }

    if (recap) {
      plainLines.push('');
      plainLines.push('📋 今日在园已吃（晚餐避重样参考）');
      plainLines.push(recap);

      htmlBlocks.push(
        `<p style="margin:4px 0;font-size:13px;color:#5f665f;"><strong>📋 今日在园已吃（晚餐避重样参考）</strong><br/>${escapeHtml(recap)}</p>`,
      );
    }
  }

  if (deepLinkUrl) {
    htmlBlocks.push(
      `<p style="margin:12px 0 0 0;font-size:13px;"><a href="${escapeHtml(deepLinkUrl)}" style="color:#ae4613;">点击查看完整明日食谱 →</a></p>`,
    );
  }
  htmlBlocks.push(`</div>`);

  const barkBody =
    plainLines.length > 0 ? plainLines.join('\n') : '明日暂无具体菜品记录';
  const summarySource =
    matchedAllergies.length > 0
      ? `🚨含过敏${matchedAllergies.join('、')} | ${plainLines.slice(1, 3).join(' / ')}`
      : matchedDislikes.length > 0
        ? `☹️含${matchedDislikes.join('、')} | ${plainLines.slice(1, 3).join(' / ')}`
        : plainLines.slice(0, 2).join(' / ') || title;
  const wxPusherSummary = summarySource.slice(0, 90);

  return {
    title,
    barkBody,
    wxPusherSummary,
    wxPusherHtml: htmlBlocks.join(''),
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
  const { matchedAllergies, matchedDislikes, matchedLiked } =
    collectDayDietaryMatches(todayDay, profile);
  const weekdayLabel = formatWeekdayCn(todayDay.weekday);
  const dateLabel = formatMonthDay(todayDay.date);
  const guide = resolveDayHomeGuide(todayDay, profile);

  const prefix = titlePrefix ? `${titlePrefix} ` : '';
  const alertPrefix = buildDietaryAlertTitlePrefix(
    matchedAllergies,
    matchedDislikes,
  );
  const title = alertPrefix
    ? `${prefix}${alertPrefix} · 今日（${weekdayLabel}）在园食谱与回家建议 · ${dateLabel}`
    : `${prefix}🏠 今日（${weekdayLabel}）在园食谱与回家备餐 · ${dateLabel}`;

  const plainLines: string[] = [];
  const htmlBlocks: string[] = [];

  htmlBlocks.push(
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;color:#222823;line-height:1.6;">`,
  );
  htmlBlocks.push(
    `<h3 style="margin:0 0 8px 0;color:#222823;">${escapeHtml(settings.siteTitle)} · 今日 ${escapeHtml(weekdayLabel)}（${escapeHtml(dateLabel)}）</h3>`,
  );

  if (matchedAllergies.length > 0) {
    plainLines.push(`🚨 过敏预警：今日含「${matchedAllergies.join('、')}」`);
    htmlBlocks.push(
      `<p style="margin:0 0 10px 0;padding:8px 10px;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;color:#b91c1c;font-weight:600;">🚨 过敏预警：今日在园含「${escapeHtml(matchedAllergies.join('、'))}」，请提醒老师注意过敏替代</p>`,
    );
  }

  if (matchedDislikes.length > 0) {
    plainLines.push(`☹️ 不爱吃提醒：今日含「${matchedDislikes.join('、')}」`);
    htmlBlocks.push(
      `<p style="margin:0 0 10px 0;padding:8px 10px;background:#fff4ec;border:1px solid #f4b78c;border-radius:8px;color:#ae4613;font-weight:600;">☹️ 不爱吃提醒：今日在园含「${escapeHtml(matchedDislikes.join('、'))}」</p>`,
    );
  }

  if (matchedLiked.length > 0) {
    plainLines.push(
      `😄 宝宝爱吃：含「${matchedLiked.join('、')}」（干饭开心日）`,
    );
    htmlBlocks.push(
      `<p style="margin:0 0 10px 0;padding:8px 10px;background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;color:#be123c;font-weight:600;">😄 宝宝爱吃：今日在园含「${escapeHtml(matchedLiked.join('、'))}」（干饭开心日）</p>`,
    );
  }

  if (guide) {
    plainLines.push(`🏠 今晚回家备餐建议：${guide.headline}`);
    plainLines.push(`🥗 宜补：${guide.shouldEat.join('；')}`);
    plainLines.push(`🚫 少吃/避重：${guide.avoidOrLess.join('；')}`);
    plainLines.push('');

    htmlBlocks.push(
      `<div style="margin:0 0 12px 0;padding:10px 12px;background:#f5f9f6;border:1px solid #d5e6da;border-radius:10px;font-size:13px;color:#222823;">` +
        `<p style="margin:0 0 4px 0;"><strong>🏠 今晚回家备餐建议：${escapeHtml(guide.headline)}</strong></p>` +
        `<p style="margin:2px 0;color:#266848;"><strong>🥗 宜补：</strong>${escapeHtml(guide.shouldEat.join('；'))}</p>` +
        `<p style="margin:2px 0;color:#9b4d14;"><strong>🚫 少吃/避重：</strong>${escapeHtml(guide.avoidOrLess.join('；'))}</p>` +
        `</div>`,
    );
  }

  plainLines.push('📋 今日在园五餐明细');
  htmlBlocks.push(
    `<p style="margin:6px 0 4px 0;font-size:13px;color:#5f665f;"><strong>📋 今日在园五餐明细</strong></p>`,
  );

  for (const slot of MEAL_SLOTS) {
    const dishes = todayDay.meals[slot];
    if (!dishes || dishes.length === 0) {
      continue;
    }
    const label = MEAL_SLOT_LABELS[slot];
    const plainList = dishes
      .map((dish) => formatDishPlain(dish, profile))
      .join('、');
    plainLines.push(`${label}：${plainList}`);

    const htmlList = dishes
      .map((dish) => formatDishHtml(dish, profile))
      .join('、');
    htmlBlocks.push(
      `<p style="margin:4px 0;"><strong>${escapeHtml(label)}：</strong>${htmlList}</p>`,
    );
  }

  if (deepLinkUrl) {
    htmlBlocks.push(
      `<p style="margin:12px 0 0 0;font-size:13px;"><a href="${escapeHtml(deepLinkUrl)}" style="color:#ae4613;">点击查看放学加餐与晚餐建议 →</a></p>`,
    );
  }
  htmlBlocks.push(`</div>`);

  const barkBody =
    plainLines.length > 0 ? plainLines.join('\n') : '今日暂无具体菜品记录';
  const summarySource = guide
    ? `🏠${guide.headline} | ${matchedAllergies.length > 0 ? `🚨含过敏${matchedAllergies.join('、')}` : matchedDislikes.length > 0 ? `☹️含${matchedDislikes.join('、')}` : `今日${weekdayLabel}`}`
    : plainLines.slice(0, 2).join(' / ') || title;
  const wxPusherSummary = summarySource.slice(0, 90);

  return {
    title,
    barkBody,
    wxPusherSummary,
    wxPusherHtml: htmlBlocks.join(''),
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
    title: '📌 下周幼儿园食谱尚未上传',
    body: `下周一（${dateLabel}）的周食谱尚未发布，请尽快前往管理后台上传或录入，以免错过明日食谱预告推送。`,
    url: adminUrl,
  };
}
