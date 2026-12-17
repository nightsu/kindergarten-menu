import { describe, expect, it } from 'vitest';
import { resolveTargetView } from '../src/schedule.js';

function shanghaiMs(isoWithoutOffset: string): number {
  return Date.parse(`${isoWithoutOffset}+08:00`);
}

describe('Seam 1: resolveTargetView (Asia/Shanghai)', () => {
  const week1 = [
    '2026-12-14', // Mon
    '2026-12-15', // Tue
    '2026-12-16', // Wed
    '2026-12-17', // Thu
    '2026-12-18', // Fri
  ];
  const week2 = [
    '2026-12-21', // Next Mon
    '2026-12-22',
    '2026-12-23',
    '2026-12-24',
    '2026-12-25',
  ];

  it('shows today at 15:59:59.999 Mon-Thu and switches to tomorrow at 16:00:00.000', () => {
    const beforeCutoff = resolveTargetView({
      nowMs: shanghaiMs('2026-12-16T15:59:59.999'),
      cutoffHour: 16,
      publishedDates: [...week1, ...week2],
    });
    expect(beforeCutoff.targetDate).toBe('2026-12-16');
    expect(beforeCutoff.targetWeekStart).toBe('2026-12-14');
    expect(beforeCutoff.reason).toBe('today');
    expect(beforeCutoff.canPeekToday).toBe(false);
    expect(beforeCutoff.todayDate).toBe('2026-12-16');
    expect(beforeCutoff.activeMealSlot).toBe('dinner');

    const atCutoff = resolveTargetView({
      nowMs: shanghaiMs('2026-12-16T16:00:00.000'),
      cutoffHour: 16,
      publishedDates: [...week1, ...week2],
    });
    expect(atCutoff.targetDate).toBe('2026-12-17');
    expect(atCutoff.targetWeekStart).toBe('2026-12-14');
    expect(atCutoff.reason).toBe('after_school_tomorrow');
    expect(atCutoff.canPeekToday).toBe(true);
    expect(atCutoff.todayDate).toBe('2026-12-16');
    expect(atCutoff.activeMealSlot).toBeNull();
  });

  it('computes activeMealSlot accurately throughout a school day', () => {
    const morning = resolveTargetView({
      nowMs: shanghaiMs('2026-12-15T08:15:00.000'),
      cutoffHour: 16,
      publishedDates: week1,
    });
    expect(morning.activeMealSlot).toBe('breakfast');

    const lunch = resolveTargetView({
      nowMs: shanghaiMs('2026-12-15T11:40:00.000'),
      cutoffHour: 16,
      publishedDates: week1,
    });
    expect(lunch.activeMealSlot).toBe('lunch');

    const afternoon = resolveTargetView({
      nowMs: shanghaiMs('2026-12-15T14:50:00.000'),
      cutoffHour: 16,
      publishedDates: week1,
    });
    expect(afternoon.activeMealSlot).toBe('afternoon_snack');
  });

  it('switches from Friday to next Monday at 16:00:00.000 and allows peeking Friday', () => {
    const friBefore = resolveTargetView({
      nowMs: shanghaiMs('2026-12-18T15:59:59.999'),
      cutoffHour: 16,
      publishedDates: [...week1, ...week2],
    });
    expect(friBefore.targetDate).toBe('2026-12-18');
    expect(friBefore.reason).toBe('today');
    expect(friBefore.canPeekToday).toBe(false);

    const friAfter = resolveTargetView({
      nowMs: shanghaiMs('2026-12-18T16:00:00.000'),
      cutoffHour: 16,
      publishedDates: [...week1, ...week2],
    });
    expect(friAfter.targetDate).toBe('2026-12-21');
    expect(friAfter.targetWeekStart).toBe('2026-12-21');
    expect(friAfter.reason).toBe('weekend_next_monday');
    expect(friAfter.canPeekToday).toBe(true);
    expect(friAfter.todayDate).toBe('2026-12-18');
  });

  it('targets next Monday on Saturday and Sunday when published', () => {
    const sat = resolveTargetView({
      nowMs: shanghaiMs('2026-12-19T10:00:00.000'),
      cutoffHour: 16,
      publishedDates: [...week1, ...week2],
    });
    expect(sat.targetDate).toBe('2026-12-21');
    expect(sat.reason).toBe('weekend_next_monday');
    expect(sat.canPeekToday).toBe(false);

    const sun = resolveTargetView({
      nowMs: shanghaiMs('2026-12-20T21:30:00.000'),
      cutoffHour: 16,
      publishedDates: [...week1, ...week2],
    });
    expect(sun.targetDate).toBe('2026-12-21');
    expect(sun.reason).toBe('weekend_next_monday');
  });

  it('handles year-end rollover from 2026-12-31 16:00 to 2027-01-01 and holiday gap fallback', () => {
    // 2026-12-31 is Thursday. If 2027-01-01 is published:
    const rolloverPublished = resolveTargetView({
      nowMs: shanghaiMs('2026-12-31T16:00:00.000'),
      cutoffHour: 16,
      publishedDates: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'],
    });
    expect(rolloverPublished.targetDate).toBe('2027-01-01');
    expect(rolloverPublished.targetWeekStart).toBe('2026-12-28');
    expect(rolloverPublished.reason).toBe('after_school_tomorrow');
    expect(rolloverPublished.canPeekToday).toBe(true);

    // If 2027-01-01 is New Year holiday (missing) and next school day is 2027-01-04 (Monday):
    const holidayGap = resolveTargetView({
      nowMs: shanghaiMs('2026-12-31T16:00:00.000'),
      cutoffHour: 16,
      publishedDates: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-04'],
    });
    expect(holidayGap.targetDate).toBe('2027-01-04');
    expect(holidayGap.targetWeekStart).toBe('2027-01-04');
    expect(holidayGap.reason).toBe('fallback_future');
    expect(holidayGap.canPeekToday).toBe(true);
    expect(holidayGap.todayDate).toBe('2026-12-31');
  });

  it('falls back to latest published day in current week or overall when next week is not uploaded yet', () => {
    const sunNoNextWeek = resolveTargetView({
      nowMs: shanghaiMs('2026-12-20T18:00:00.000'),
      cutoffHour: 16,
      publishedDates: week1,
    });
    expect(sunNoNextWeek.targetDate).toBe('2026-12-18');
    expect(sunNoNextWeek.targetWeekStart).toBe('2026-12-14');
    expect(sunNoNextWeek.reason).toBe('fallback_recent');

    // Tier 3: current week has NO published dates at all, falls back to latest overall historical week
    const nextWedNoCurrentWeek = resolveTargetView({
      nowMs: shanghaiMs('2026-12-30T10:00:00.000'),
      cutoffHour: 16,
      publishedDates: week1,
    });
    expect(nextWedNoCurrentWeek.targetDate).toBe('2026-12-18');
    expect(nextWedNoCurrentWeek.targetWeekStart).toBe('2026-12-14');
    expect(nextWedNoCurrentWeek.reason).toBe('fallback_recent');
    expect(nextWedNoCurrentWeek.bannerText).toContain('历史食谱');

    const empty = resolveTargetView({
      nowMs: shanghaiMs('2026-12-20T18:00:00.000'),
      cutoffHour: 16,
      publishedDates: [],
    });
    expect(empty.targetDate).toBeNull();
    expect(empty.targetWeekStart).toBeNull();
    expect(empty.reason).toBe('empty');
  });

  it('supports Saturday make-up workday when Saturday is published', () => {
    const satMakeUp = resolveTargetView({
      nowMs: shanghaiMs('2026-12-19T09:00:00.000'),
      cutoffHour: 16,
      publishedDates: [...week1, '2026-12-19'],
    });
    expect(satMakeUp.targetDate).toBe('2026-12-19');
    expect(satMakeUp.reason).toBe('today');
    expect(satMakeUp.activeMealSlot).toBe('morning_snack');
  });
});
