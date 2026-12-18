import { describe, expect, it } from 'vitest';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  inferDishCategory,
} from '../src/dish-category.js';

describe('inferDishCategory (Plan A lexical classifier)', () => {
  it('accurately classifies all 14 real-world kindergarten menu dishes', () => {
    expect(inferDishCategory('鲜蔬肉丝通心粉', 'breakfast')).toBe('staple');
    expect(inferDishCategory('水果玉米', 'breakfast')).toBe('staple');
    expect(inferDishCategory('清水鹌鹑蛋', 'breakfast')).toBe('egg_soy');
    expect(inferDishCategory('龙眼', 'morning_snack')).toBe('fruit');
    expect(inferDishCategory('橙香饮', 'morning_snack')).toBe('drink');
    expect(inferDishCategory('红烧狮子头', 'lunch')).toBe('meat');
    expect(inferDishCategory('木耳肉沫豆腐', 'lunch')).toBe('egg_soy');
    expect(inferDishCategory('香菇大白菜', 'lunch')).toBe('veggie');
    expect(inferDishCategory('山药老鸭汤', 'lunch')).toBe('soup');
    expect(inferDishCategory('红豆米饭', 'lunch')).toBe('staple');
    expect(inferDishCategory('蒙牛鲜牛奶', 'afternoon_snack')).toBe('drink');
    expect(inferDishCategory('桂花米糕', 'afternoon_snack')).toBe('staple');
    expect(inferDishCategory('平菇猪肉粉丝汤', 'dinner')).toBe('soup');
    expect(inferDishCategory('上校鸡块', 'dinner')).toBe('meat');
  });

  it('covers seafood, fruit, drink, soup, egg_soy, veggie, staple, and meat edge cases', () => {
    expect(inferDishCategory('清蒸鳕鱼')).toBe('seafood');
    expect(inferDishCategory('白灼基围虾')).toBe('seafood');
    expect(inferDishCategory('番茄虾仁滑蛋')).toBe('egg_soy');
    expect(inferDishCategory('凉拌海带丝')).toBe('veggie');
    expect(inferDishCategory('冰糖雪梨水')).toBe('drink');
    expect(inferDishCategory('紫菜蛋花汤')).toBe('soup');
    expect(inferDishCategory('红枣银耳羹')).toBe('soup');
    expect(inferDishCategory('小米南瓜粥')).toBe('staple');
    expect(inferDishCategory('精品香蕉')).toBe('fruit');
    expect(inferDishCategory('鱼香肉丝')).toBe('meat');
    expect(inferDishCategory('鱼香茄子')).toBe('veggie');
    expect(inferDishCategory('原味奶酪棒')).toBe('egg_soy');
  });

  it('uses slot-aware fallback for unknown dish names and exposes all 8 labels', () => {
    expect(inferDishCategory('神秘新品', 'morning_snack')).toBe('fruit');
    expect(inferDishCategory('神秘新品', 'afternoon_snack')).toBe('staple');
    expect(inferDishCategory('神秘新品', 'lunch')).toBe('veggie');
    expect(DISH_CATEGORIES).toHaveLength(8);
    for (const cat of DISH_CATEGORIES) {
      expect(DISH_CATEGORY_LABELS[cat].length).toBeGreaterThan(0);
    }
  });
});
