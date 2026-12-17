import { describe, expect, it } from 'vitest';
import {
  DishItemSchema,
  MenuDaySchema,
  MenuWeekSchema,
} from '../src/schema.js';

function makeValidDay(date: string, weekday: number) {
  return {
    date,
    weekday,
    meals: {
      breakfast: [{ name: '小米南瓜粥', allergyAlt: null, note: null }],
      morning_snack: [{ name: '时令水果', allergyAlt: null, note: null }],
      lunch: [
        {
          name: '菠萝咕咾肉',
          allergyAlt: '番茄炒肉丝',
          note: null,
        },
      ],
      afternoon_snack: [
        {
          name: '冰糖雪梨水',
          allergyAlt: null,
          note: '润肺止咳',
          truncated: false,
        },
      ],
      dinner: null,
    },
  };
}

describe('Seam 1: @kabu-menu/shared domain schemas', () => {
  it('accepts a valid MenuWeek with elastic days and nullable meal slots', () => {
    const validWeek = {
      schemaVersion: 1 as const,
      weekStart: '2026-12-14', // Monday
      weekEnd: '2026-12-16',
      headerDateText: '2026年12月14日-12月16日',
      schoolName: '阳光森林示例幼儿园',
      days: [
        makeValidDay('2026-12-14', 1),
        makeValidDay('2026-12-15', 2),
        makeValidDay('2026-12-16', 3),
      ],
    };

    const parsed = MenuWeekSchema.parse(validWeek);
    expect(parsed.days).toHaveLength(3);
    expect(parsed.days[0]?.meals.breakfast?.[0]?.truncated).toBe(false);
    expect(parsed.days[0]?.meals.dinner).toBeNull();
  });

  it('accepts a 6-day make-up workweek including Saturday', () => {
    const sixDayWeek = {
      schemaVersion: 1 as const,
      weekStart: '2026-12-14',
      weekEnd: '2026-12-19',
      headerDateText: null,
      schoolName: null,
      days: [
        makeValidDay('2026-12-14', 1),
        makeValidDay('2026-12-15', 2),
        makeValidDay('2026-12-16', 3),
        makeValidDay('2026-12-17', 4),
        makeValidDay('2026-12-18', 5),
        makeValidDay('2026-12-19', 6),
      ],
    };

    expect(MenuWeekSchema.safeParse(sixDayWeek).success).toBe(true);
  });

  it('rejects DishItem names containing half-width or full-width brackets', () => {
    expect(
      DishItemSchema.safeParse({
        name: '菠萝咕咾肉(番茄炒肉丝)',
        allergyAlt: null,
        note: null,
      }).success,
    ).toBe(false);

    expect(
      DishItemSchema.safeParse({
        name: '雪梨水（润肺）',
        allergyAlt: null,
        note: null,
      }).success,
    ).toBe(false);
  });

  it('rejects invalid calendar dates like 2026-02-30', () => {
    expect(MenuDaySchema.safeParse(makeValidDay('2026-02-30', 1)).success).toBe(
      false,
    );
  });

  it('rejects MenuWeek when weekStart is not a Monday', () => {
    const tuesdayStart = {
      schemaVersion: 1 as const,
      weekStart: '2026-12-15', // Tuesday
      weekEnd: '2026-12-18',
      headerDateText: null,
      schoolName: null,
      days: [makeValidDay('2026-12-15', 2)],
    };

    expect(MenuWeekSchema.safeParse(tuesdayStart).success).toBe(false);
  });

  it('rejects MenuWeek when day dates are out of order, duplicated, or outside [weekStart, weekStart+6]', () => {
    const outOfRange = {
      schemaVersion: 1 as const,
      weekStart: '2026-12-14',
      weekEnd: '2026-12-21',
      headerDateText: null,
      schoolName: null,
      days: [makeValidDay('2026-12-21', 1)],
    };
    expect(MenuWeekSchema.safeParse(outOfRange).success).toBe(false);

    const outOfOrder = {
      schemaVersion: 1 as const,
      weekStart: '2026-12-14',
      weekEnd: '2026-12-15',
      headerDateText: null,
      schoolName: null,
      days: [makeValidDay('2026-12-15', 2), makeValidDay('2026-12-14', 1)],
    };
    expect(MenuWeekSchema.safeParse(outOfOrder).success).toBe(false);
  });

  it('rejects MenuDay when weekday does not match the actual calendar date', () => {
    // 2026-12-14 is Monday (1), not Wednesday (3)
    expect(MenuDaySchema.safeParse(makeValidDay('2026-12-14', 3)).success).toBe(
      false,
    );
  });
});
