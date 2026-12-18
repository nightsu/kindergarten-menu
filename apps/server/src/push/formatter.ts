import {
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  dayHasServedDishes,
  matchDislikes,
  type DishItem,
  type MenuDay,
  type MenuWeek,
  type PublicSettings,
} from '@kabu-menu/shared';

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
  matchedDislikes: string[];
}

export interface BuildDeepLinkInput {
  baseUrl: string | null;
  weekStart: string;
  dayDate: string;
  familyPasscode: string | null;
  includeFamilyPassInLinks: boolean;
}

export function buildMenuDeepLink(input: BuildDeepLinkInput): string | undefined {
  const cleanBase = input.baseUrl ? input.baseUrl.replace(/\/+$/, '') : '';
  if (!cleanBase) {
    return undefined;
  }
  const params = new URLSearchParams();
  params.set('week', input.weekStart);
  params.set('day', input.dayDate);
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

function collectDayDislikes(
  day: MenuDay,
  keywords: readonly string[],
): string[] {
  const seen = new Set<string>();
  const matched: string[] = [];
  for (const slot of MEAL_SLOTS) {
    const dishes = day.meals[slot];
    if (!dishes) {
      continue;
    }
    for (const dish of dishes) {
      const res = matchDislikes(dish, keywords);
      for (const kw of res.matchedKeywords) {
        const lower = kw.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          matched.push(kw);
        }
      }
    }
  }
  return matched;
}

function formatDishPlain(
  dish: DishItem,
  keywords: readonly string[],
): string {
  const res = matchDislikes(dish, keywords);
  const flag = res.hasMatch ? '🍍' : '';
  const alt = dish.allergyAlt ? `（过敏替代：${dish.allergyAlt}）` : '';
  return `${flag}${dish.name}${alt}`;
}

function formatDishHtml(
  dish: DishItem,
  keywords: readonly string[],
): string {
  const res = matchDislikes(dish, keywords);
  const nameHtml = res.hasMatch
    ? `<strong style="color:#ae4613;">🍍${escapeHtml(dish.name)}</strong>`
    : escapeHtml(dish.name);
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

export interface FormatTomorrowMenuInput {
  tomorrowDay: MenuDay;
  tomorrowWeek: MenuWeek;
  todayDay: MenuDay | null;
  settings: PublicSettings;
  deepLinkUrl: string | undefined;
  titlePrefix?: string;
}

export function formatTomorrowMenuMessage(
  input: FormatTomorrowMenuInput,
): FormattedPushMessage {
  const { tomorrowDay, todayDay, settings, deepLinkUrl, titlePrefix } = input;
  const keywords = settings.dislikeKeywords;
  const matchedDislikes = collectDayDislikes(tomorrowDay, keywords);
  const weekdayLabel = formatWeekdayCn(tomorrowDay.weekday);
  const dateLabel = formatMonthDay(tomorrowDay.date);

  const prefix = titlePrefix ? `${titlePrefix} ` : '';
  const title =
    matchedDislikes.length > 0
      ? `${prefix}🍍 含「${matchedDislikes.join('、')}」· 明日（${weekdayLabel}）食谱预告 · ${dateLabel}`
      : `${prefix}🌙 明日（${weekdayLabel}）食谱预告 · ${dateLabel}`;

  const plainLines: string[] = [];
  const htmlBlocks: string[] = [];

  htmlBlocks.push(
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;color:#222823;line-height:1.6;">`,
  );
  htmlBlocks.push(
    `<h3 style="margin:0 0 8px 0;color:#222823;">${escapeHtml(settings.siteTitle)} · ${escapeHtml(weekdayLabel)}（${escapeHtml(dateLabel)}）</h3>`,
  );

  if (matchedDislikes.length > 0) {
    htmlBlocks.push(
      `<p style="margin:0 0 10px 0;padding:8px 10px;background:#fff4ec;border:1px solid #f4b78c;border-radius:8px;color:#ae4613;font-weight:600;">🍍 忌口雷达提醒：明日包含「${escapeHtml(matchedDislikes.join('、'))}」</p>`,
    );
  }

  for (const slot of MEAL_SLOTS) {
    const dishes = tomorrowDay.meals[slot];
    if (!dishes || dishes.length === 0) {
      continue;
    }
    const label = MEAL_SLOT_LABELS[slot];
    const plainList = dishes
      .map((dish) => formatDishPlain(dish, keywords))
      .join('、');
    plainLines.push(`${label}：${plainList}`);

    const htmlList = dishes
      .map((dish) => formatDishHtml(dish, keywords))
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
    matchedDislikes.length > 0
      ? `🍍含${matchedDislikes.join('、')} | ${plainLines.slice(0, 2).join(' / ')}`
      : plainLines.slice(0, 2).join(' / ') || title;
  const wxPusherSummary = summarySource.slice(0, 90);

  return {
    title,
    barkBody,
    wxPusherSummary,
    wxPusherHtml: htmlBlocks.join(''),
    deepLinkUrl,
    matchedDislikes,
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
