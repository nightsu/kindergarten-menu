import {
  addDays,
  getMondayOfWeek,
  getShanghaiDateTime,
  isValidCalendarDate,
} from './calendar.js';
import type { MealSlot } from './schema.js';

export type TargetResolutionReason =
  | 'today'
  | 'after_school_tomorrow'
  | 'weekend_next_monday'
  | 'fallback_future'
  | 'fallback_recent'
  | 'empty';

export interface TargetResolutionInput {
  nowMs: number;
  cutoffHour?: number;
  publishedDates: readonly string[];
}

export interface TargetResolution {
  targetDate: string | null;
  targetWeekStart: string | null;
  logicalTargetDate: string;
  todayDate: string;
  todayPublished: boolean;
  canPeekToday: boolean;
  reason: TargetResolutionReason;
  bannerText: string;
  activeMealSlot: MealSlot | null;
}

export function getActiveMealSlot(hour: number, minute: number): MealSlot | null {
  const totalMinutes = hour * 60 + minute;
  if (totalMinutes < 8 * 60 + 30) {
    return 'breakfast';
  }
  if (totalMinutes < 10 * 60 + 30) {
    return 'morning_snack';
  }
  if (totalMinutes < 13 * 60) {
    return 'lunch';
  }
  if (totalMinutes < 15 * 60 + 30) {
    return 'afternoon_snack';
  }
  if (totalMinutes < 18 * 60 + 30) {
    return 'dinner';
  }
  return null;
}

export function resolveTargetView(input: TargetResolutionInput): TargetResolution {
  const cutoffHour = input.cutoffHour ?? 16;
  const now = getShanghaiDateTime(input.nowMs);
  const todayDate = now.dateStr;
  const currentWeekStart = getMondayOfWeek(todayDate);
  const currentWeekEnd = addDays(currentWeekStart, 6);

  const uniqueSortedDates = Array.from(
    new Set(input.publishedDates.filter(isValidCalendarDate)),
  ).sort();
  const publishedSet = new Set(uniqueSortedDates);
  const todayPublished = publishedSet.has(todayDate);
  const isBeforeCutoff = now.hour < cutoffHour;

  let logicalTargetDate: string;
  let primaryReason: 'today' | 'after_school_tomorrow' | 'weekend_next_monday';

  if (now.weekday <= 4) {
    if (isBeforeCutoff) {
      logicalTargetDate = todayDate;
      primaryReason = 'today';
    } else {
      logicalTargetDate = addDays(todayDate, 1);
      primaryReason = 'after_school_tomorrow';
    }
  } else if (now.weekday === 5) {
    if (isBeforeCutoff) {
      logicalTargetDate = todayDate;
      primaryReason = 'today';
    } else {
      logicalTargetDate = addDays(todayDate, 3); // Next Monday
      primaryReason = 'weekend_next_monday';
    }
  } else {
    // Saturday (6) or Sunday (7): support make-up workdays if today is published before cutoff
    if (todayPublished && isBeforeCutoff) {
      logicalTargetDate = todayDate;
      primaryReason = 'today';
    } else {
      const daysUntilNextMonday = 8 - now.weekday;
      logicalTargetDate = addDays(todayDate, daysUntilNextMonday);
      primaryReason = 'weekend_next_monday';
    }
  }

  if (uniqueSortedDates.length === 0) {
    return {
      targetDate: null,
      targetWeekStart: null,
      logicalTargetDate,
      todayDate,
      todayPublished: false,
      canPeekToday: false,
      reason: 'empty',
      bannerText: '暂未发布食谱，请等待管理员上传',
      activeMealSlot: null,
    };
  }

  if (publishedSet.has(logicalTargetDate)) {
    const isViewingToday = logicalTargetDate === todayDate;
    const canPeekToday = !isViewingToday && todayPublished;
    const bannerText =
      primaryReason === 'today'
        ? '今日在园食谱'
        : primaryReason === 'after_school_tomorrow'
          ? '已放学 · 明日食谱预告'
          : '周末预告 · 下周一食谱';

    return {
      targetDate: logicalTargetDate,
      targetWeekStart: getMondayOfWeek(logicalTargetDate),
      logicalTargetDate,
      todayDate,
      todayPublished,
      canPeekToday,
      reason: primaryReason,
      bannerText,
      activeMealSlot: isViewingToday
        ? getActiveMealSlot(now.hour, now.minute)
        : null,
    };
  }

  // Fallback tier 1: next future published date (>= logicalTargetDate, or > todayDate)
  const nextFuture =
    uniqueSortedDates.find((d) => d >= logicalTargetDate) ??
    uniqueSortedDates.find((d) => d > todayDate);

  if (nextFuture) {
    return {
      targetDate: nextFuture,
      targetWeekStart: getMondayOfWeek(nextFuture),
      logicalTargetDate,
      todayDate,
      todayPublished,
      canPeekToday: todayPublished && nextFuture !== todayDate,
      reason: 'fallback_future',
      bannerText: '目标日暂无食谱 · 已自动展示下一开园日',
      activeMealSlot: null,
    };
  }

  // Fallback tier 2: latest published date in current week
  const currentWeekDates = uniqueSortedDates.filter(
    (d) => d >= currentWeekStart && d <= currentWeekEnd,
  );
  const latestInCurrentWeek = currentWeekDates[currentWeekDates.length - 1];
  if (latestInCurrentWeek) {
    const isViewingToday = latestInCurrentWeek === todayDate;
    return {
      targetDate: latestInCurrentWeek,
      targetWeekStart: getMondayOfWeek(latestInCurrentWeek),
      logicalTargetDate,
      todayDate,
      todayPublished,
      canPeekToday: !isViewingToday && todayPublished,
      reason: 'fallback_recent',
      bannerText: '下阶段食谱暂未发布 · 已展示本周最近食谱',
      activeMealSlot: isViewingToday
        ? getActiveMealSlot(now.hour, now.minute)
        : null,
    };
  }

  // Fallback tier 3: latest published date overall
  const latestOverall = uniqueSortedDates[uniqueSortedDates.length - 1] ?? null;
  return {
    targetDate: latestOverall,
    targetWeekStart: latestOverall ? getMondayOfWeek(latestOverall) : null,
    logicalTargetDate,
    todayDate,
    todayPublished,
    canPeekToday: todayPublished && latestOverall !== todayDate,
    reason: 'fallback_recent',
    bannerText: '最新一周食谱暂未发布 · 已展示最近历史食谱',
    activeMealSlot: null,
  };
}
