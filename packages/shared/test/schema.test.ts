import { describe, expect, it } from 'vitest';
import {
  getLogicalAdminTargetMonday,
  inferMondayFromHeaderDateText,
} from '../src/calendar.js';
import {
  DishConflictResolutionSchema,
  DishDietaryFlagsSchema,
  DishItemSchema,
  HomeAdviceSchema,
  MenuDaySchema,
  MenuDraftResponseSchema,
  MenuWeekSchema,
  PublicSettingsSchema,
  PushSettingsSchema,
  WeekSummarySchema,
} from '../src/schema.js';
import { buildDietaryProfileKey } from '../src/dislike.js';
import { resolveDayHomeGuide } from '../src/home-guide.js';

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

  it('rejects MenuWeek when weekEnd does not equal the last day date', () => {
    const mismatchedEnd = {
      schemaVersion: 1 as const,
      weekStart: '2026-12-14',
      weekEnd: '2026-12-18',
      headerDateText: null,
      schoolName: null,
      days: [makeValidDay('2026-12-14', 1), makeValidDay('2026-12-15', 2)],
    };
    expect(MenuWeekSchema.safeParse(mismatchedEnd).success).toBe(false);
  });

  it('trims PublicSettings siteTitle, childNickname, and dislikeKeywords', () => {
    const parsed = PublicSettingsSchema.parse({
      siteTitle: '  宝宝食谱  ',
      childNickname: '  小满  ',
      hideSchoolName: false,
      cutoffHour: 17,
      dislikeKeywords: [' 菠萝 ', '凤梨'],
    });
    expect(parsed.siteTitle).toBe('宝宝食谱');
    expect(parsed.childNickname).toBe('小满');
    expect(parsed.dislikeKeywords).toEqual(['菠萝', '凤梨']);

    const defaulted = PublicSettingsSchema.parse({
      siteTitle: '宝宝食谱',
      hideSchoolName: true,
      cutoffHour: 16,
      dislikeKeywords: [],
    });
    expect(defaulted.childNickname).toBe('');

    expect(
      PublicSettingsSchema.safeParse({
        siteTitle: '宝宝食谱',
        childNickname: '字'.repeat(17),
        hideSchoolName: true,
        cutoffHour: 16,
        dislikeKeywords: [],
      }).success,
    ).toBe(false);
    expect(
      PublicSettingsSchema.safeParse({
        siteTitle: '   ',
        hideSchoolName: true,
        cutoffHour: 16,
        dislikeKeywords: [],
      }).success,
    ).toBe(false);
  });

  it('resolves logical admin target Monday in Asia/Shanghai (Mon-Thu current, Fri-Sun next)', () => {
    // Thu 2026-12-17 23:59 Shanghai -> current Monday 2026-12-14
    expect(
      getLogicalAdminTargetMonday(Date.parse('2026-12-17T23:59:00+08:00')),
    ).toBe('2026-12-14');
    // Fri 2026-12-18 00:01 Shanghai -> next Monday 2026-12-21
    expect(
      getLogicalAdminTargetMonday(Date.parse('2026-12-18T00:01:00+08:00')),
    ).toBe('2026-12-21');
    // Sun 2026-12-20 12:00 Shanghai -> next Monday 2026-12-21
    expect(
      getLogicalAdminTargetMonday(Date.parse('2026-12-20T12:00:00+08:00')),
    ).toBe('2026-12-21');
  });

  it('validates PushSettingsSchema HH:mm 24-hour times, defaults, and strips legacy wxpusherEnabled', () => {
    const valid = PushSettingsSchema.parse({
      dailyPushEnabled: true,
      dailyPushTime: '18:00',
      barkEnabled: true,
      wxpusherEnabled: false,
      sundayReminderEnabled: true,
      sundayReminderTime: '20:00',
      includeFamilyPassInLinks: true,
    });
    expect(valid.dailyPushTime).toBe('18:00');
    expect(valid.sundayReminderTime).toBe('20:00');
    expect('wxpusherEnabled' in valid).toBe(false);

    expect(
      PushSettingsSchema.safeParse({
        ...valid,
        dailyPushTime: '00:00',
        sundayReminderTime: '23:59',
      }).success,
    ).toBe(true);

    expect(
      PushSettingsSchema.safeParse({ ...valid, dailyPushTime: '25:00' }).success,
    ).toBe(false);
    expect(
      PushSettingsSchema.safeParse({ ...valid, dailyPushTime: '8:00' }).success,
    ).toBe(false);
    expect(
      PushSettingsSchema.safeParse({ ...valid, sundayReminderTime: '20:60' })
        .success,
    ).toBe(false);
  });

  it('validates HomeAdviceSchema and preserves backward compatibility when homeAdvice is absent or null', () => {
    const validAdvice = HomeAdviceSchema.parse({
      headline: '  宜补清蒸鱼虾与绿叶菜 · 少吃猪肉重油  ',
      summary: '今日在园主菜以猪肉和谷物为主，水产蛋白与深色绿叶菜偏少。',
      tomorrowPreview: '  午餐有小满爱吃的板栗烧鸡块，全天碳水偏多，明晚少做主食  ',
      shouldEat: [
        '清蒸鲈鱼或白灼虾（补优质水产蛋白与 DHA）',
        '蒜蓉西兰花或清炒菠菜（补深色绿叶菜维 C）',
      ],
      avoidOrLess: ['今晚尽量少吃油炸或红烧猪肉类主菜，避免重复'],
    });
    expect(validAdvice.headline).toBe('宜补清蒸鱼虾与绿叶菜 · 少吃猪肉重油');
    expect(validAdvice.tomorrowPreview).toBe(
      '午餐有小满爱吃的板栗烧鸡块，全天碳水偏多，明晚少做主食',
    );
    expect(validAdvice.shouldEat).toHaveLength(2);

    // Rejects empty shouldEat or oversized headline
    expect(
      HomeAdviceSchema.safeParse({
        ...validAdvice,
        shouldEat: [],
      }).success,
    ).toBe(false);
    expect(
      HomeAdviceSchema.safeParse({
        ...validAdvice,
        headline: '字'.repeat(49),
      }).success,
    ).toBe(false);

    // MenuDay without homeAdvice (legacy SQLite payload) stays valid
    const legacyDay = MenuDaySchema.parse(makeValidDay('2026-12-14', 1));
    expect(legacyDay.homeAdvice).toBeUndefined();

    // MenuDay with explicit null homeAdvice stays valid
    const nullAdviceDay = MenuDaySchema.parse({
      ...makeValidDay('2026-12-14', 1),
      homeAdvice: null,
    });
    expect(nullAdviceDay.homeAdvice).toBeNull();

    // MenuDay with populated HomeAdvice stays valid
    const enrichedDay = MenuDaySchema.parse({
      ...makeValidDay('2026-12-14', 1),
      homeAdvice: validAdvice,
    });
    expect(enrichedDay.homeAdvice?.headline).toBe(validAdvice.headline);
  });

  it('resolves AI HomeAdvice when present and falls back deterministically when absent', () => {
    const baseDay = MenuDaySchema.parse(makeValidDay('2026-12-14', 1));
    const fallback = resolveDayHomeGuide(baseDay, ['菠菜', '酸奶']);
    expect(fallback).not.toBeNull();
    expect(fallback?.source).toBe('fallback');
    expect(fallback?.headline).toContain('菠萝咕咾肉');
    expect(fallback?.servedDishes).toContain('小米南瓜粥');
    expect(fallback?.servedDishes).toContain('菠萝咕咾肉');
    // Fallback candidates containing dislike keywords ("菠菜", "酸奶") are filtered out,
    // and main-dish hit ("菠萝") triggers replenishment guidance
    expect(fallback?.shouldEat.join(' ')).not.toContain('菠菜');
    expect(fallback?.shouldEat.join(' ')).not.toContain('酸奶');
    const mainDislikeFallback = resolveDayHomeGuide(baseDay, {
      allergyKeywords: ['牛奶'],
      dislikeKeywords: ['菠萝'],
    });
    expect(mainDislikeFallback?.summary).toContain('不爱吃的「菠萝」');
    expect(mainDislikeFallback?.shouldEat.join(' ')).not.toContain('酸奶');
    expect(mainDislikeFallback?.shouldEat.join(' ')).not.toContain('牛奶');

    const withAdvice = MenuDaySchema.parse({
      ...makeValidDay('2026-12-14', 1),
      homeAdvice: {
        headline: '宜补清蒸鱼虾与绿叶菜',
        summary: '今日在园主食与肉类充足，水产与绿叶菜偏少。',
        shouldEat: ['清蒸鳕鱼', '清炒时蔬'],
        avoidOrLess: ['今晚少吃酸甜油炸肉类'],
      },
    });
    const aiGuide = resolveDayHomeGuide(withAdvice);
    expect(aiGuide?.source).toBe('ai');
    expect(aiGuide?.headline).toBe('宜补清蒸鱼虾与绿叶菜');
    expect(aiGuide?.shouldEat).toEqual(['清蒸鳕鱼', '清炒时蔬']);

    const emptyDay = MenuDaySchema.parse({
      date: '2026-12-14',
      weekday: 1,
      meals: {
        breakfast: null,
        morning_snack: null,
        lunch: null,
        afternoon_snack: null,
        dinner: null,
      },
    });
    expect(resolveDayHomeGuide(emptyDay)).toBeNull();

    // maybe_liked main dish (e.g. 鹌鹑蛋红烧肉) must NOT warn that child ate poorly
    const maybeLikedProfile = {
      allergyKeywords: [],
      dislikeKeywords: ['鹌鹑蛋'],
      likedKeywords: ['红烧肉'],
    };
    const maybeLikedDay = MenuDaySchema.parse({
      date: '2026-12-14',
      weekday: 1,
      meals: {
        breakfast: [{ name: '小米粥', allergyAlt: null, note: null }],
        morning_snack: null,
        lunch: [
          {
            name: '鹌鹑蛋红烧肉',
            allergyAlt: null,
            note: null,
            dietaryFlags: {
              likedHits: ['红烧肉'],
              dislikeHits: ['鹌鹑蛋'],
              conflictResolution: 'maybe_liked',
              profileHash: buildDietaryProfileKey(maybeLikedProfile),
            },
          },
        ],
        afternoon_snack: null,
        dinner: null,
      },
    });
    const maybeLikedGuide = resolveDayHomeGuide(maybeLikedDay, maybeLikedProfile);
    expect(maybeLikedGuide?.summary).not.toContain('不爱吃的');

    // maybe_disliked main dish SHOULD still warn parents to supplement after school
    const maybeDislikedDay = MenuDaySchema.parse({
      date: '2026-12-14',
      weekday: 1,
      meals: {
        breakfast: [{ name: '小米粥', allergyAlt: null, note: null }],
        morning_snack: null,
        lunch: [
          {
            name: '鹌鹑蛋红烧肉',
            allergyAlt: null,
            note: null,
            dietaryFlags: {
              likedHits: ['红烧肉'],
              dislikeHits: ['鹌鹑蛋'],
              conflictResolution: 'maybe_disliked',
              profileHash: buildDietaryProfileKey(maybeLikedProfile),
            },
          },
        ],
        afternoon_snack: null,
        dinner: null,
      },
    });
    const maybeDislikedGuide = resolveDayHomeGuide(maybeDislikedDay, maybeLikedProfile);
    expect(maybeDislikedGuide?.summary).toContain('不爱吃的「鹌鹑蛋」');
  });

  it('defaults allergyKeywords and likedKeywords in PublicSettingsSchema, supports 36-char tags, and keeps DishDietaryFlags backward compatible', () => {
    const pub = PublicSettingsSchema.parse({
      siteTitle: '宝宝食谱',
      hideSchoolName: true,
      cutoffHour: 16,
      dislikeKeywords: ['菠萝'],
    });
    expect(pub.allergyKeywords).toEqual([]);
    expect(pub.likedKeywords).toEqual([]);

    const longTag = '番茄煎荷包蛋或者清蒸鲈鱼不要放太多葱姜蒜'.slice(0, 36);
    expect(
      PublicSettingsSchema.safeParse({
        siteTitle: '宝宝食谱',
        hideSchoolName: true,
        cutoffHour: 16,
        likedKeywords: [longTag],
        dislikeKeywords: ['清水蛋'],
        allergyKeywords: ['牛奶'],
      }).success,
    ).toBe(true);
    expect(
      PublicSettingsSchema.safeParse({
        siteTitle: '宝宝食谱',
        hideSchoolName: true,
        cutoffHour: 16,
        likedKeywords: ['字'.repeat(37)],
        dislikeKeywords: [],
      }).success,
    ).toBe(false);

    // Legacy DishItem without dietaryFlags remains valid
    const legacyDish = DishItemSchema.parse({
      name: '清蒸鳕鱼',
      allergyAlt: null,
      note: null,
    });
    expect(legacyDish.dietaryFlags).toBeUndefined();

    // DishItem with DishDietaryFlags parses cleanly (including optional conflictResolution)
    const flaggedDish = DishItemSchema.parse({
      name: '清水鹌鹑蛋',
      allergyAlt: null,
      note: null,
      dietaryFlags: DishDietaryFlagsSchema.parse({
        dislikeHits: ['清水蛋'],
        conflictResolution: DishConflictResolutionSchema.parse('maybe_liked'),
        profileHash: 'a:|d:清水蛋|l:煎鸡蛋',
      }),
    });
    expect(flaggedDish.dietaryFlags?.dislikeHits).toEqual(['清水蛋']);
    expect(flaggedDish.dietaryFlags?.likedHits).toEqual([]);
    expect(flaggedDish.dietaryFlags?.conflictResolution).toBe('maybe_liked');

    // WeekSummarySchema supports optional revision and updatedAt
    const summary = WeekSummarySchema.parse({
      weekStart: '2026-12-14',
      weekEnd: '2026-12-18',
      dayDates: ['2026-12-14'],
      imageUrl: null,
      revision: 3,
      updatedAt: '2026-12-14T10:00:00.000Z',
    });
    expect(summary.revision).toBe(3);
    expect(summary.updatedAt).toBe('2026-12-14T10:00:00.000Z');

    // MenuDraftResponseSchema supports optional adviceStatus and adviceError
    const draftRes = MenuDraftResponseSchema.parse({
      id: 'draft-1',
      targetWeekStart: '2026-12-14',
      week: {
        schemaVersion: 1,
        weekStart: '2026-12-14',
        weekEnd: '2026-12-14',
        headerDateText: null,
        schoolName: null,
        days: [makeValidDay('2026-12-14', 1)],
      },
      warnings: [],
      imageUrl: null,
      modelUsed: 'deepseek-flash',
      createdAt: '2026-12-14T10:00:00.000Z',
      expiresAt: '2026-12-21T10:00:00.000Z',
      adviceStatus: 'running',
      adviceError: null,
    });
    expect(draftRes.adviceStatus).toBe('running');
    expect(draftRes.adviceError).toBeNull();

    const push = PushSettingsSchema.parse({});
    expect(push.dailyPushTime).toBe('20:00');
    expect(push.morningPushEnabled).toBe(true);
    expect(push.morningPushTime).toBe('15:00');
    expect(push.sundayReminderTime).toBe('19:00');
  });

  it('infers Monday weekStart from full and year-less headerDateText strings', () => {
    const refDec = Date.parse('2026-12-18T11:00:00+08:00');
    expect(inferMondayFromHeaderDateText('2026. 12. 14-2026. 12. 18', refDec)).toBe(
      '2026-12-14',
    );
    expect(inferMondayFromHeaderDateText('2026年12月15日—12月18日', refDec)).toBe(
      '2026-12-14',
    );
    expect(inferMondayFromHeaderDateText('2026/12/21 - 12/25', refDec)).toBe(
      '2026-12-21',
    );
    expect(inferMondayFromHeaderDateText('12月14日-12月18日', refDec)).toBe(
      '2026-12-14',
    );
    // Dec -> Jan rollover & Nov -> Jan nearest-year inference
    expect(inferMondayFromHeaderDateText('1月4日-1月8日', refDec)).toBe(
      '2027-01-04',
    );
    const refNov = Date.parse('2026-11-25T10:00:00+08:00');
    expect(inferMondayFromHeaderDateText('1月5日-1月9日', refNov)).toBe(
      '2027-01-04',
    );
    expect(inferMondayFromHeaderDateText(null, refDec)).toBeNull();
  });
});
