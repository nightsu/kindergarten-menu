import { describe, expect, it } from 'vitest';
import { computeDraftWarnings, type MenuWeek } from '../src/index.js';

function makeWeek(overrides: Partial<MenuWeek> = {}): MenuWeek {
  return {
    schemaVersion: 1,
    weekStart: '2026-12-14',
    weekEnd: '2026-12-18',
    headerDateText: '2026. 12. 14-2026. 12. 18',
    schoolName: '阳光幼儿园',
    days: [
      {
        date: '2026-12-14',
        weekday: 1,
        meals: {
          breakfast: [
            { name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: [
            { name: '香蕉', allergyAlt: null, note: null, truncated: false },
          ],
          lunch: [
            { name: '红豆米饭', allergyAlt: null, note: null, truncated: false },
          ],
          afternoon_snack: [
            { name: '酸奶', allergyAlt: null, note: null, truncated: false },
          ],
          dinner: null,
        },
      },
      {
        date: '2026-12-18',
        weekday: 5,
        meals: {
          breakfast: [
            { name: '肉末青菜面', allergyAlt: null, note: null, truncated: false },
          ],
          morning_snack: null,
          lunch: [
            { name: '红豆米饭', allergyAlt: null, note: null, truncated: false },
            {
              name: '雪梨银耳汤',
              allergyAlt: null,
              note: '生津止咳，滋阴润',
              truncated: true,
            },
          ],
          afternoon_snack: [
            { name: '红豆米饭', allergyAlt: null, note: null, truncated: false },
          ],
          dinner: null,
        },
      },
    ],
    ...overrides,
  };
}

describe('computeDraftWarnings', () => {
  it('returns no warnings for a clean matching week', () => {
    const clean = makeWeek({
      days: [
        {
          date: '2026-12-14',
          weekday: 1,
          meals: {
            breakfast: [
              { name: '小米粥', allergyAlt: null, note: null, truncated: false },
            ],
            morning_snack: null,
            lunch: [
              { name: '番茄炒蛋', allergyAlt: null, note: null, truncated: false },
            ],
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
      weekEnd: '2026-12-14',
    });

    expect(computeDraftWarnings(clean)).toEqual([]);
  });

  it('flags date_mismatch when headerDateText maps to a different Monday', () => {
    const week = makeWeek({
      weekStart: '2026-12-21',
      weekEnd: '2026-12-21',
      headerDateText: '2026. 12. 14-2026. 12. 18',
      days: [
        {
          date: '2026-12-21',
          weekday: 1,
          meals: {
            breakfast: null,
            morning_snack: null,
            lunch: null,
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
    });

    const warnings = computeDraftWarnings(week);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.type).toBe('date_mismatch');
    expect(warnings[0]?.date).toBe('2026-12-14');
  });

  it('handles Chinese month-day header text without year', () => {
    const week = makeWeek({
      weekStart: '2026-12-21',
      weekEnd: '2026-12-21',
      headerDateText: '12月14日-12月18日',
      days: [
        {
          date: '2026-12-21',
          weekday: 1,
          meals: {
            breakfast: null,
            morning_snack: null,
            lunch: null,
            afternoon_snack: null,
            dinner: null,
          },
        },
      ],
    });

    const warnings = computeDraftWarnings(week);
    expect(warnings.some((w) => w.type === 'date_mismatch')).toBe(true);
  });

  it('flags truncated_text and cross-slot duplicate_dish on the same day', () => {
    const warnings = computeDraftWarnings(makeWeek());

    const truncated = warnings.filter((w) => w.type === 'truncated_text');
    expect(truncated).toHaveLength(1);
    expect(truncated[0]).toMatchObject({
      type: 'truncated_text',
      date: '2026-12-18',
      slot: 'lunch',
      dishName: '雪梨银耳汤',
    });

    const duplicates = warnings.filter((w) => w.type === 'duplicate_dish');
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]).toMatchObject({
      type: 'duplicate_dish',
      date: '2026-12-18',
      dishName: '红豆米饭',
      slots: ['lunch', 'afternoon_snack'],
    });
  });
});
