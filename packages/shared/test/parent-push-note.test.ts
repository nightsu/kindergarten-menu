import { describe, expect, it } from 'vitest';
import {
  buildDeterministicTomorrowPreview,
  buildDietaryProfileKey,
  MenuDaySchema,
  resolveTomorrowPreviewSubtitle,
  sanitizePushPlainText,
  type MenuDay,
} from '../src/index.js';

function makeDay(
  overrides: Partial<MenuDay['meals']>,
  homeAdvice?: MenuDay['homeAdvice'],
): MenuDay {
  return MenuDaySchema.parse({
    date: '2026-12-15',
    weekday: 2,
    meals: {
      breakfast: null,
      morning_snack: null,
      lunch: null,
      afternoon_snack: null,
      dinner: null,
      ...overrides,
    },
    ...(homeAdvice !== undefined ? { homeAdvice } : {}),
  });
}

describe('parent-push-note: pure sanitizer & tomorrow preview analyzer', () => {
  it('strips decorative emojis and banned clichés while preserving clean Chinese prose', () => {
    const raw =
      '🌙😄 午餐有小满爱吃的板栗烧鸡块（干饭开心日）🥗，明晚少做主食 📌🚨';
    expect(sanitizePushPlainText(raw)).toBe(
      '午餐有小满爱吃的板栗烧鸡块，明晚少做主食',
    );
    expect(
      sanitizePushPlainText('⚠️ 过敏提醒：含牛奶 🚨', {
        preserveWarningSign: true,
      }),
    ).toBe('⚠️ 过敏提醒：含牛奶');
    expect(sanitizePushPlainText('⚠️ 过敏提醒：含牛奶')).toBe(
      '过敏提醒：含牛奶',
    );
  });

  it('highlights liked meat dish + high-carb day + childNickname in deterministic preview', () => {
    const day = makeDay({
      breakfast: [
        { name: '小米南瓜粥', allergyAlt: null, note: null, truncated: false },
        { name: '鲜肉小笼包', allergyAlt: null, note: null, truncated: false },
      ],
      morning_snack: [
        { name: '温热纯牛奶', allergyAlt: null, note: null, truncated: false },
      ],
      lunch: [
        { name: '板栗烧鸡块', allergyAlt: null, note: null, truncated: false },
        { name: '香米饭', allergyAlt: null, note: null, truncated: false },
      ],
      afternoon_snack: [
        { name: '红枣山药糕', allergyAlt: null, note: null, truncated: false },
      ],
      dinner: [
        { name: '阳春面', allergyAlt: null, note: null, truncated: false },
      ],
    });

    const preview = buildDeterministicTomorrowPreview(
      day,
      { likedKeywords: ['鸡块'], dislikeKeywords: [], allergyKeywords: [] },
      '小满',
    );
    expect(preview).toContain('午餐有小满爱吃的板栗烧鸡块');
    expect(preview).toContain('碳水偏多');
    expect(preview).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    expect(preview).not.toContain('干饭开心日');

    // Empty childNickname falls back cleanly to neutral '小朋友' instead of grammatically awkward '午餐有爱吃的...'
    const neutralPreview = buildDeterministicTomorrowPreview(
      day,
      { likedKeywords: ['鸡块'], dislikeKeywords: [], allergyKeywords: [] },
      '',
    );
    expect(neutralPreview).toContain('午餐有小朋友爱吃的板栗烧鸡块');
  });

  it('warns on disliked/maybe_disliked main dish, but NOT on maybe_liked conflict dish', () => {
    const profile = {
      likedKeywords: ['红烧肉'],
      dislikeKeywords: ['鹌鹑蛋', '菠萝'],
      allergyKeywords: [],
    };
    const profileHash = buildDietaryProfileKey(profile);

    const maybeLikedDay = makeDay({
      breakfast: [
        { name: '南瓜粥', allergyAlt: null, note: null, truncated: false },
      ],
      lunch: [
        {
          name: '鹌鹑蛋红烧肉',
          allergyAlt: null,
          note: null,
          truncated: false,
          dietaryFlags: {
            likedHits: ['红烧肉'],
            dislikeHits: ['鹌鹑蛋'],
            allergyHits: [],
            altLikedHits: [],
            altDislikeHits: [],
            altAllergyHits: [],
            conflictResolution: 'maybe_liked',
            profileHash,
          },
        },
      ],
    });
    const maybeLikedPreview = buildDeterministicTomorrowPreview(
      maybeLikedDay,
      profile,
      '豆豆',
    );
    expect(maybeLikedPreview).not.toContain('可能不爱吃');

    const dislikedDay = makeDay({
      lunch: [
        {
          name: '菠萝咕咾肉',
          allergyAlt: '番茄炒肉丝',
          note: null,
          truncated: false,
        },
      ],
    });
    const dislikedPreview = buildDeterministicTomorrowPreview(
      dislikedDay,
      profile,
      '豆豆',
    );
    expect(dislikedPreview).toContain('午餐菠萝咕咾肉可能不爱吃');
  });

  it('prefers sanitized AI tomorrowPreview and guarantees allergy visibility when AI omits allergen', () => {
    const dayWithAi = makeDay(
      {
        morning_snack: [
          {
            name: '温热纯牛奶',
            allergyAlt: '温豆浆',
            note: null,
            truncated: false,
          },
        ],
        lunch: [
          { name: '清蒸鳕鱼', allergyAlt: null, note: null, truncated: false },
        ],
      },
      {
        headline: '宜补绿叶菜',
        summary: '在园鱼肉不错。',
        tomorrowPreview: '😄 午餐有清蒸鳕鱼（干饭开心日），明晚清淡搭配',
        shouldEat: ['清炒油菜'],
        avoidOrLess: ['少油炸'],
      },
    );

    // Without allergy: uses sanitized AI preview directly
    const normalSubtitle = resolveTomorrowPreviewSubtitle(
      dayWithAi,
      { likedKeywords: [], dislikeKeywords: [], allergyKeywords: [] },
      '小满',
    );
    expect(normalSubtitle).toBe('午餐有清蒸鳕鱼，明晚清淡搭配');

    // With allergy not mentioned in AI preview (even if AI says unrelated '换着花样'): prepends allergy clause
    const dayWithHuanHuaYang = makeDay(dayWithAi.meals, {
      headline: '宜补绿叶菜',
      summary: '在园鱼肉不错。',
      tomorrowPreview: '午餐有清蒸鳕鱼，明晚换着花样清淡搭配',
      shouldEat: ['清炒油菜'],
      avoidOrLess: ['少油炸'],
    });
    const allergySubtitle = resolveTomorrowPreviewSubtitle(
      dayWithHuanHuaYang,
      { likedKeywords: [], dislikeKeywords: [], allergyKeywords: ['牛奶'] },
      '小满',
    );
    expect(allergySubtitle).toContain('温热纯牛奶');
    expect(allergySubtitle).toContain('温豆浆');
    expect(allergySubtitle).not.toContain('干饭开心日');
  });
});
