import { describe, expect, it } from 'vitest';
import { matchDietaryProfile, matchDislikes } from '../src/dislike.js';

describe('Seam 1: DislikeRadar (matchDislikes)', () => {
  it('matches keywords in DishItem.name and DishItem.allergyAlt while ignoring DishItem.note', () => {
    const dishWithPineappleName = {
      name: '菠萝咕咾肉',
      allergyAlt: '番茄炒肉丝',
      note: '富含维C',
      truncated: false,
    };
    const res1 = matchDislikes(dishWithPineappleName, ['菠萝', '凤梨']);
    expect(res1.hasMatch).toBe(true);
    expect(res1.matchedKeywords).toEqual(['菠萝']);
    expect(res1.matchedInName).toBe(true);
    expect(res1.matchedInAlt).toBe(false);

    const dishWithAltMatch = {
      name: '清蒸鳕鱼',
      allergyAlt: '凤梨炒鸡丁',
      note: null,
      truncated: false,
    };
    const res2 = matchDislikes(dishWithAltMatch, ['菠萝', '凤梨']);
    expect(res2.hasMatch).toBe(true);
    expect(res2.matchedKeywords).toEqual(['凤梨']);
    expect(res2.matchedInName).toBe(false);
    expect(res2.matchedInAlt).toBe(true);

    const dishWithKeywordOnlyInNote = {
      name: '冰糖雪梨水',
      allergyAlt: null,
      note: '不含菠萝与凤梨，润肺止咳',
      truncated: false,
    };
    const res3 = matchDislikes(dishWithKeywordOnlyInNote, ['菠萝', '凤梨']);
    expect(res3.hasMatch).toBe(false);
    expect(res3.matchedKeywords).toEqual([]);
    expect(res3.matchedInName).toBe(false);
    expect(res3.matchedInAlt).toBe(false);
  });

  it('trims, deduplicates, ignores empty keywords, and matches case-insensitively', () => {
    const dish = {
      name: 'Kiwi Fruit Cup',
      allergyAlt: 'kiwi yogurt',
      note: null,
      truncated: false,
    };
    const res = matchDislikes(dish, ['  ', 'KIWI', 'kiwi', '']);
    expect(res.hasMatch).toBe(true);
    expect(res.matchedKeywords).toEqual(['KIWI']);
    expect(res.matchedInName).toBe(true);
    expect(res.matchedInAlt).toBe(true);
  });

  it('matchDietaryProfile prioritizes allergyKeywords over dislikeKeywords and ignores note', () => {
    const dish = {
      name: '菠萝芒果虾仁沙拉',
      allergyAlt: '清炒时蔬',
      note: '不含花生',
      truncated: false,
    };
    const res = matchDietaryProfile(dish, {
      allergyKeywords: ['芒果', '虾', '花生'],
      dislikeKeywords: ['芒果', '菠萝'],
    });
    expect(res.hasAnyMatch).toBe(true);
    expect(res.allergy.matchedKeywords).toEqual(['芒果', '虾']);
    expect(res.dislike.matchedKeywords).toEqual(['菠萝']);
  });
});
