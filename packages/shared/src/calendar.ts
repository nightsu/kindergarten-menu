const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ShanghaiDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 1 = Monday .. 7 = Sunday */
  weekday: number;
  /** YYYY-MM-DD */
  dateStr: string;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseCalendarDate(
  dateStr: string,
): { year: number; month: number; day: number } | null {
  const match = ISO_DATE_RE.exec(dateStr);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isValidCalendarDate(dateStr: string): boolean {
  return parseCalendarDate(dateStr) !== null;
}

export function formatCalendarDate(
  year: number,
  month: number,
  day: number,
): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns 1 (Monday) .. 7 (Sunday) for a valid YYYY-MM-DD calendar date.
 */
export function getIsoWeekday(dateStr: string): number {
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  const utcDay = new Date(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day),
  ).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

export function isMondayDate(dateStr: string): boolean {
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) {
    return false;
  }
  const utcDay = new Date(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day),
  ).getUTCDay();
  return utcDay === 1;
}

export function addDays(dateStr: string, deltaDays: number): string {
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  const utcMs =
    Date.UTC(parsed.year, parsed.month - 1, parsed.day) + deltaDays * DAY_MS;
  const next = new Date(utcMs);
  return formatCalendarDate(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
  );
}

export function diffDays(startDateStr: string, endDateStr: string): number {
  const start = parseCalendarDate(startDateStr);
  const end = parseCalendarDate(endDateStr);
  if (!start || !end) {
    throw new Error(`Invalid calendar date range: ${startDateStr}..${endDateStr}`);
  }
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endMs - startMs) / DAY_MS);
}

export function getMondayOfWeek(dateStr: string): string {
  const weekday = getIsoWeekday(dateStr);
  return addDays(dateStr, -(weekday - 1));
}

/**
 * Resolves the logical target Monday for admin week authoring in Asia/Shanghai:
 * Mon–Thu -> current week's Monday; Fri–Sun -> next week's Monday.
 */
export function getLogicalAdminTargetMonday(nowMs: number): string {
  const now = getShanghaiDateTime(nowMs);
  const currentMonday = getMondayOfWeek(now.dateStr);
  return now.weekday >= 5 ? addDays(currentMonday, 7) : currentMonday;
}

/**
 * Pure Asia/Shanghai (UTC+8, no DST since 1991) calendar decomposition
 * from an epoch timestamp in milliseconds. Independent of host TZ.
 */
export function getShanghaiDateTime(nowMs: number): ShanghaiDateTimeParts {
  const shifted = new Date(nowMs + SHANGHAI_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const utcDay = shifted.getUTCDay();
  const weekday = utcDay === 0 ? 7 : utcDay;
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday,
    dateStr: formatCalendarDate(year, month, day),
  };
}
