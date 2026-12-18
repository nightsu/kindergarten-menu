import { isValidCalendarDate } from '@kabu-menu/shared';

export interface UrlSelection {
  week: string | null;
  day: string | null;
  openAdvice: boolean;
}

export function readUrlSelection(search: string): UrlSelection {
  const params = new URLSearchParams(search);
  const rawWeek = params.get('week');
  const rawDay = params.get('day');
  return {
    week: rawWeek && isValidCalendarDate(rawWeek) ? rawWeek : null,
    day: rawDay && isValidCalendarDate(rawDay) ? rawDay : null,
    openAdvice: params.get('advice') === '1',
  };
}

export function consumeAdviceParamFromUrl(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('advice')) {
    return;
  }
  url.searchParams.delete('advice');
  window.history.replaceState(
    null,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
}

export function syncUrlSelection(
  weekStart: string | null,
  dayDate: string | null,
): void {
  const url = new URL(window.location.href);
  const hadAdvice = url.searchParams.has('advice');
  if (hadAdvice) {
    url.searchParams.delete('advice');
  }
  if (!weekStart || !dayDate) {
    if (!hadAdvice && !url.searchParams.has('week') && !url.searchParams.has('day')) {
      return;
    }
    url.searchParams.delete('week');
    url.searchParams.delete('day');
    window.history.replaceState(
      null,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
    return;
  }
  if (
    !hadAdvice &&
    url.searchParams.get('week') === weekStart &&
    url.searchParams.get('day') === dayDate
  ) {
    return;
  }
  url.searchParams.set('week', weekStart);
  url.searchParams.set('day', dayDate);
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

const WEEKDAY_CN: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日',
};

export function formatWeekdayCn(weekday: number): string {
  return WEEKDAY_CN[weekday] ?? `周${weekday}`;
}

export function formatShortMonthDay(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

export function formatWeekRange(weekStart: string, weekEnd: string): string {
  return `${formatShortMonthDay(weekStart)} – ${formatShortMonthDay(weekEnd)}`;
}
