import { describe, expect, it } from 'vitest';
import {
  buildDietaryProfileKey,
  matchDietaryProfile,
  matchDislikes,
} from '../src/dislike.js';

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
    expect(res.hasAlertMatch).toBe(true);
    expect(res.allergy.matchedKeywords).toEqual(['芒果', '虾']);
    expect(res.dislike.matchedKeywords).toEqual(['菠萝']);
    expect(res.liked.hasMatch).toBe(false);
  });

  it('uses fresh AI semantic dietaryFlags to distinguish cooking styles (煎鸡蛋 vs 清水蛋 vs 蛋花汤)', () => {
    const profile = {
      allergyKeywords: [],
      dislikeKeywords: ['清水蛋'],
      likedKeywords: ['煎鸡蛋'],
    };
    const profileHash = buildDietaryProfileKey(profile);

    const boiledQuailEgg = {
      name: '清水鹌鹑蛋',
      allergyAlt: null,
      note: '补充优质蛋白',
      truncated: false,
      dietaryFlags: {
        likedHits: [],
        dislikeHits: ['清水蛋'],
        allergyHits: [],
        altLikedHits: [],
        altDislikeHits: [],
        altAllergyHits: [],
        profileHash,
      },
    };
    const friedEgg = {
      name: '番茄煎荷包蛋',
      allergyAlt: null,
      note: null,
      truncated: false,
      dietaryFlags: {
        likedHits: ['煎鸡蛋'],
        dislikeHits: [],
        allergyHits: [],
        altLikedHits: [],
        altDislikeHits: [],
        altAllergyHits: [],
        profileHash,
      },
    };
    const eggDropSoup = {
      name: '紫菜蛋花汤',
      allergyAlt: null,
      note: '含煎鸡蛋风味',
      truncated: false,
      dietaryFlags: {
        likedHits: [],
        dislikeHits: [],
        allergyHits: [],
        altLikedHits: [],
        altDislikeHits: [],
        altAllergyHits: [],
        profileHash,
      },
    };

    const resBoiled = matchDietaryProfile(boiledQuailEgg, profile);
    expect(resBoiled.dislike.hasMatch).toBe(true);
    expect(resBoiled.dislike.matchedKeywords).toEqual(['清水蛋']);
    expect(resBoiled.liked.hasMatch).toBe(false);
    expect(resBoiled.hasAlertMatch).toBe(true);

    const resFried = matchDietaryProfile(friedEgg, profile);
    expect(resFried.liked.hasMatch).toBe(true);
    expect(resFried.liked.matchedKeywords).toEqual(['煎鸡蛋']);
    expect(resFried.dislike.hasMatch).toBe(false);
    expect(resFried.hasAnyMatch).toBe(false);
    expect(resFried.hasAlertMatch).toBe(false);

    const resSoup = matchDietaryProfile(eggDropSoup, profile);
    expect(resSoup.allergy.hasMatch).toBe(false);
    expect(resSoup.dislike.hasMatch).toBe(false);
    expect(resSoup.liked.hasMatch).toBe(false);
  });

  it('enforces allergy > dislike > liked precedence and invalidates stale profileHash immediately', () => {
    const profile = {
      allergyKeywords: ['牛奶'],
      dislikeKeywords: ['菠萝'],
      likedKeywords: ['酸奶', '通心粉'],
    };
    const profileHash = buildDietaryProfileKey(profile);

    // Allergy overrides liked even if AI emitted both
    const yogurt = {
      name: '原味酸奶',
      allergyAlt: null,
      note: null,
      truncated: false,
      dietaryFlags: {
        likedHits: ['酸奶'],
        dislikeHits: [],
        allergyHits: ['牛奶'],
        altLikedHits: [],
        altDislikeHits: [],
        altAllergyHits: [],
        profileHash,
      },
    };
    const resYogurt = matchDietaryProfile(yogurt, profile);
    expect(resYogurt.allergy.hasMatch).toBe(true);
    expect(resYogurt.liked.hasMatch).toBe(false);

    // Conflict: simultaneous liked + dislike preserves BOTH tracks and resolves via conflictResolution (default 'maybe_liked')
    const conflictingDish = {
      name: '菠萝通心粉',
      allergyAlt: null,
      note: null,
      truncated: false,
      dietaryFlags: {
        likedHits: ['通心粉'],
        dislikeHits: ['菠萝'],
        allergyHits: [],
        altLikedHits: [],
        altDislikeHits: [],
        altAllergyHits: [],
        conflictResolution: 'maybe_disliked' as const,
        profileHash,
      },
    };
    const resConflict = matchDietaryProfile(conflictingDish, profile);
    expect(resConflict.dislike.hasMatch).toBe(true);
    expect(resConflict.liked.hasMatch).toBe(true);
    expect(resConflict.verdict).toBe('maybe_disliked');
    expect(resConflict.hasAlertMatch).toBe(true);
    expect(resConflict.hasAnyMatch).toBe(true);

    // Stale profileHash: removing '牛奶' from allergyKeywords invalidates old AI flags immediately
    const updatedProfile = {
      allergyKeywords: [],
      dislikeKeywords: ['菠萝'],
      likedKeywords: ['酸奶', '通心粉'],
    };
    const resAfterRemoval = matchDietaryProfile(yogurt, updatedProfile);
    expect(resAfterRemoval.allergy.hasMatch).toBe(false);
    expect(resAfterRemoval.liked.hasMatch).toBe(true);
    expect(resAfterRemoval.liked.matchedKeywords).toEqual(['酸奶']);
  });

  it('prevents delimiter collisions in buildDietaryProfileKey, filters hallucinated AI hits, and ignores allergyAlt for liked badges', () => {
    // Delimiter collision check: ["虾,凤梨"] vs ["虾"] + ["凤梨"]
    const keyA = buildDietaryProfileKey({
      allergyKeywords: ['虾,凤梨'],
      dislikeKeywords: [],
      likedKeywords: [],
    });
    const keyB = buildDietaryProfileKey({
      allergyKeywords: ['虾'],
      dislikeKeywords: ['凤梨'],
      likedKeywords: [],
    });
    expect(keyA).not.toBe(keyB);

    // Long profile (>120 canonical chars) still produces deterministic compact key <= 128 chars
    const longKeywords = Array.from({ length: 15 }, (_, i) => `测试超长食材关键词编号${i + 1}`);
    const longKey1 = buildDietaryProfileKey({
      allergyKeywords: longKeywords,
      dislikeKeywords: longKeywords,
      likedKeywords: longKeywords,
    });
    const longKey2 = buildDietaryProfileKey({
      allergyKeywords: [...longKeywords].reverse(),
      dislikeKeywords: longKeywords,
      likedKeywords: longKeywords,
    });
    expect(longKey1).toBe(longKey2);
    expect(longKey1.length).toBeLessThanOrEqual(128);

    // Hallucinated AI keyword not in configured profile is ignored, and liked keyword in allergyAlt never badges main dish as ❤️
    const profile = {
      allergyKeywords: ['牛奶'],
      dislikeKeywords: ['肥肉'],
      likedKeywords: ['煎鸡蛋'],
    };
    const dishWithAltLikedAndHallucination = {
      name: '清蒸鳕鱼',
      allergyAlt: '番茄煎鸡蛋',
      note: null,
      truncated: false,
      dietaryFlags: {
        likedHits: ['红烧肉'],
        dislikeHits: [],
        allergyHits: ['不存在的幻觉过敏词'],
        altLikedHits: ['煎鸡蛋'],
        altDislikeHits: [],
        altAllergyHits: [],
        profileHash: buildDietaryProfileKey(profile),
      },
    };
    const res = matchDietaryProfile(dishWithAltLikedAndHallucination, profile);
    expect(res.allergy.hasMatch).toBe(false);
    expect(res.dislike.hasMatch).toBe(false);
    expect(res.liked.hasMatch).toBe(false);
  });

  it('expands unambiguous whole-boiled-egg synonyms (水煮蛋 ↔ 清水鸡蛋 / 清水鹌鹑蛋 / 白煮蛋) without false positives on fried/steamed/soup eggs', () => {
    const boiledChickenEgg = {
      name: '清水鸡蛋',
      allergyAlt: null,
      note: null,
      truncated: false,
    };
    const boiledQuailEgg = {
      name: '清水鹌鹑蛋',
      allergyAlt: null,
      note: null,
      truncated: false,
    };
    const plainBoiledEgg = {
      name: '白煮蛋',
      allergyAlt: null,
      note: null,
      truncated: false,
    };

    const resChicken = matchDislikes(boiledChickenEgg, ['水煮蛋']);
    expect(resChicken.hasMatch).toBe(true);
    expect(resChicken.matchedKeywords).toEqual(['水煮蛋']);
    expect(resChicken.matchedInName).toBe(true);

    const resQuail = matchDislikes(boiledQuailEgg, ['水煮蛋']);
    expect(resQuail.hasMatch).toBe(true);
    expect(resQuail.matchedKeywords).toEqual(['水煮蛋']);

    const resPlain = matchDislikes(plainBoiledEgg, ['水煮蛋']);
    expect(resPlain.hasMatch).toBe(true);
    expect(resPlain.matchedKeywords).toEqual(['水煮蛋']);

    // Reverse & native-egg / quail-egg symmetry: 清水鹌鹑蛋 / 水煮蛋 matches 水煮土鸡蛋 / 清水鸡蛋
    const resNativeEgg = matchDislikes(
      { name: '水煮土鸡蛋', allergyAlt: null },
      ['水煮蛋'],
    );
    expect(resNativeEgg.hasMatch).toBe(true);
    expect(resNativeEgg.matchedKeywords).toEqual(['水煮蛋']);

    const resQuailSymmetry = matchDislikes(
      { name: '清水鸡蛋', allergyAlt: null },
      ['清水鹌鹑蛋'],
    );
    expect(resQuailSymmetry.hasMatch).toBe(true);
    expect(resQuailSymmetry.matchedKeywords).toEqual(['清水鹌鹑蛋']);

    const resReverse = matchDislikes(
      { name: '水煮鹌鹑蛋', allergyAlt: null },
      ['清水鸡蛋'],
    );
    expect(resReverse.hasMatch).toBe(true);
    expect(resReverse.matchedKeywords).toEqual(['清水鸡蛋']);

    // Must NEVER false-positive on fried, steamed, scrambled, or egg-drop soup dishes (including 清水蛋花汤)
    const nonBoiledDishes = [
      '番茄煎鸡蛋',
      '香煎荷包蛋',
      '番茄炒蛋',
      '肉末水蒸蛋',
      '嫩滑蒸蛋',
      '紫菜蛋花汤',
      '清水蛋花汤',
    ];
    for (const name of nonBoiledDishes) {
      const res = matchDislikes({ name, allergyAlt: null }, ['水煮蛋']);
      expect(res.hasMatch, `expected "${name}" not to match 水煮蛋`).toBe(false);
    }

    // Works through matchDietaryProfile even before AI dietaryFlags are computed
    const profileRes = matchDietaryProfile(boiledChickenEgg, {
      allergyKeywords: [],
      dislikeKeywords: ['水煮蛋'],
      likedKeywords: ['煎鸡蛋'],
    });
    expect(profileRes.dislike.hasMatch).toBe(true);
    expect(profileRes.dislike.matchedKeywords).toEqual(['水煮蛋']);
    expect(profileRes.liked.hasMatch).toBe(false);
    expect(profileRes.verdict).toBe('disliked');
  });

  it('resolves 5-tier DietaryVerdict for liked+dislike conflicts (maybe_liked vs maybe_disliked vs literal fallback) and allergy veto', () => {
    const profile = {
      allergyKeywords: ['牛奶'],
      dislikeKeywords: ['鹌鹑蛋', '香菜'],
      likedKeywords: ['红烧肉', '牛肉'],
    };
    const profileHash = buildDietaryProfileKey(profile);

    // 1. Separable conflict with fresh AI conflictResolution='maybe_liked' -> does NOT trigger negative alert
    const quailEggBraisedPork = {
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
        conflictResolution: 'maybe_liked' as const,
        profileHash,
      },
    };
    const resMaybeLiked = matchDietaryProfile(quailEggBraisedPork, profile);
    expect(resMaybeLiked.verdict).toBe('maybe_liked');
    expect(resMaybeLiked.liked.matchedKeywords).toEqual(['红烧肉']);
    expect(resMaybeLiked.dislike.matchedKeywords).toEqual(['鹌鹑蛋']);
    expect(resMaybeLiked.hasAlertMatch).toBe(false);
    expect(resMaybeLiked.hasAnyMatch).toBe(false);

    // 2. Literal fallback (no AI flags yet) defaults liked+dislike conflict to 'maybe_liked'
    const resLiteralConflict = matchDietaryProfile(
      { name: '鹌鹑蛋红烧肉', allergyAlt: null, dietaryFlags: null },
      profile,
    );
    expect(resLiteralConflict.verdict).toBe('maybe_liked');
    expect(resLiteralConflict.liked.matchedKeywords).toEqual(['红烧肉']);
    expect(resLiteralConflict.dislike.matchedKeywords).toEqual(['鹌鹑蛋']);
    expect(resLiteralConflict.hasAlertMatch).toBe(false);

    // 3. Inseparable minced conflict with fresh AI conflictResolution='maybe_disliked' -> triggers negative alert
    const cilantroBeef = {
      name: '香菜碎拌牛肉',
      allergyAlt: null,
      note: null,
      truncated: false,
      dietaryFlags: {
        likedHits: ['牛肉'],
        dislikeHits: ['香菜'],
        allergyHits: [],
        altLikedHits: [],
        altDislikeHits: [],
        altAllergyHits: [],
        conflictResolution: 'maybe_disliked' as const,
        profileHash,
      },
    };
    const resMaybeDisliked = matchDietaryProfile(cilantroBeef, profile);
    expect(resMaybeDisliked.verdict).toBe('maybe_disliked');
    expect(resMaybeDisliked.liked.matchedKeywords).toEqual(['牛肉']);
    expect(resMaybeDisliked.dislike.matchedKeywords).toEqual(['香菜']);
    expect(resMaybeDisliked.hasAlertMatch).toBe(true);
    expect(resMaybeDisliked.hasAnyMatch).toBe(true);

    // 4. Stale profileHash ignores stale conflictResolution and falls back to literal 'maybe_liked'
    const staleCilantroBeef = {
      ...cilantroBeef,
      dietaryFlags: {
        ...cilantroBeef.dietaryFlags,
        profileHash: 'stale-hash',
      },
    };
    const resStale = matchDietaryProfile(staleCilantroBeef, profile);
    expect(resStale.verdict).toBe('maybe_liked');

    // 5. Pure liked, pure disliked, neutral, and allergy red-line veto
    const resPureLiked = matchDietaryProfile(
      { name: '红烧肉', allergyAlt: null },
      profile,
    );
    expect(resPureLiked.verdict).toBe('liked');
    expect(resPureLiked.hasAlertMatch).toBe(false);

    const resPureDisliked = matchDietaryProfile(
      { name: '卤鹌鹑蛋', allergyAlt: null },
      profile,
    );
    expect(resPureDisliked.verdict).toBe('disliked');
    expect(resPureDisliked.hasAlertMatch).toBe(true);

    const resNeutral = matchDietaryProfile(
      { name: '清炒西兰花', allergyAlt: null },
      profile,
    );
    expect(resNeutral.verdict).toBe('neutral');
    expect(resNeutral.hasAlertMatch).toBe(false);

    const resAllergyVeto = matchDietaryProfile(
      { name: '牛奶炖牛肉', allergyAlt: null },
      profile,
    );
    expect(resAllergyVeto.verdict).toBe('allergy');
    expect(resAllergyVeto.liked.hasMatch).toBe(false);
    expect(resAllergyVeto.liked.matchedKeywords).toEqual([]);
    expect(resAllergyVeto.hasAlertMatch).toBe(true);
  });

  it('keeps verdict as liked when dislike matches ONLY in allergyAlt while liked matches main dish name', () => {
    const profile = {
      allergyKeywords: [],
      dislikeKeywords: ['鹌鹑蛋'],
      likedKeywords: ['红烧肉'],
    };
    const res = matchDietaryProfile(
      { name: '红烧肉', allergyAlt: '清水鹌鹑蛋', dietaryFlags: null },
      profile,
    );
    expect(res.verdict).toBe('liked');
    expect(res.liked.matchedKeywords).toEqual(['红烧肉']);
    expect(res.dislike.matchedInName).toBe(false);
    expect(res.dislike.matchedInAlt).toBe(true);
    expect(res.dislike.matchedKeywords).toEqual(['鹌鹑蛋']);
    expect(res.hasAlertMatch).toBe(false);
  });
});
