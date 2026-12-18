import type { MealSlot } from './schema.js';

export const DISH_CATEGORIES = [
  'staple',
  'meat',
  'seafood',
  'egg_soy',
  'veggie',
  'soup',
  'fruit',
  'drink',
] as const;

export type DishCategory = (typeof DISH_CATEGORIES)[number];

export const DISH_CATEGORY_LABELS: Record<DishCategory, string> = {
  staple: '主食面点',
  meat: '肉禽荤菜',
  seafood: '鱼虾水产',
  egg_soy: '蛋豆制品',
  veggie: '时蔬菌菇',
  soup: '汤羹',
  fruit: '鲜果点心',
  drink: '饮品奶类',
};

const DRINK_SUFFIXES = [
  '鲜牛奶',
  '纯牛奶',
  '牛奶',
  '酸奶',
  '豆浆',
  '米浆',
  '果汁',
  '雪梨水',
  '梨水',
  '绿豆水',
  '马蹄水',
  '红枣水',
  '柠檬水',
  '酸梅汤',
  '饮品',
  '茶饮',
  '果饮',
  '奶昔',
  '奶茶',
  '露',
  '饮',
  '奶',
  '浆',
  '汁',
] as const;

const SOUP_SUFFIXES = ['粉丝汤', '汤', '羹'] as const;

const STAPLE_SUFFIXES = [
  '通心粉',
  '意大利面',
  '意面',
  '乌冬面',
  '刀削面',
  '阳春面',
  '焖面',
  '炒面',
  '拌面',
  '汤面',
  '拉面',
  '面条',
  '挂面',
  '手擀面',
  '米饭',
  '炒饭',
  '焖饭',
  '盖饭',
  '拌饭',
  '饭团',
  '紫菜包饭',
  '饭',
  '粥',
  '米粉',
  '河粉',
  '米线',
  '包子',
  '小笼包',
  '奶黄包',
  '豆沙包',
  '叉烧包',
  '菜包',
  '肉包',
  '流沙包',
  '生煎包',
  '包',
  '馒头',
  '花卷',
  '米糕',
  '发糕',
  '年糕',
  '蛋糕',
  '红枣糕',
  '山药糕',
  '桂花糕',
  '定胜糕',
  '糕',
  '吐司',
  '面包',
  '小饼干',
  '饼干',
  '煎饼',
  '馅饼',
  '葱油饼',
  '手抓饼',
  '松饼',
  '玉米饼',
  '鸡蛋饼',
  '饼',
  '水饺',
  '蒸饺',
  '煎饺',
  '饺子',
  '饺',
  '馄饨',
  '抄手',
  '云吞',
  '烧麦',
  '烧卖',
  '春卷',
  '汤圆',
  '元宵',
  '麻球',
  '油条',
  '水果玉米',
  '甜玉米',
  '糯玉米',
  '玉米棒',
  '玉米',
  '红薯',
  '紫薯',
  '地瓜',
  '番薯',
  '燕麦',
  '麦片',
  '窝头',
  '窝窝头',
  '三明治',
  '汉堡',
  '披萨',
  '面',
] as const;

const EGG_SOY_SUFFIXES = [
  '鹌鹑蛋',
  '鸡蛋',
  '鸭蛋',
  '蒸蛋',
  '炒蛋',
  '炖蛋',
  '荷包蛋',
  '卤蛋',
  '茶叶蛋',
  '蛋卷',
  '蛋',
  '豆腐',
  '千张',
  '百叶',
  '腐竹',
  '豆干',
  '香干',
  '素鸡',
  '兰花干',
  '油豆腐',
  '豆腐皮',
] as const;

const SEAFOOD_KEYWORDS = [
  '三文鱼',
  '龙利鱼',
  '巴沙鱼',
  '鳕鱼',
  '鲈鱼',
  '鲳鱼',
  '带鱼',
  '黄鱼',
  '鲫鱼',
  '草鱼',
  '鱼丸',
  '鱼排',
  '鱼片',
  '鱼块',
  '鱼柳',
  '虾仁',
  '虾滑',
  '虾球',
  '基围虾',
  '明虾',
  '河虾',
  '海虾',
  '大虾',
  '虾',
  '鱼',
  '蟹',
  '贝',
  '蛤',
  '蚝',
  '鱿',
  '墨鱼',
  '八爪鱼',
  '海参',
  '扇贝',
  '花甲',
] as const;

const EGG_SOY_KEYWORDS = [
  '鹌鹑蛋',
  '鸡蛋',
  '鸭蛋',
  '蒸蛋',
  '炒蛋',
  '炖蛋',
  '荷包蛋',
  '卤蛋',
  '蛋卷',
  '蛋花',
  '豆腐',
  '千张',
  '百叶',
  '腐竹',
  '豆干',
  '香干',
  '素鸡',
  '兰花干',
  '奶酪棒',
  '奶酪',
  '芝士',
] as const;

const MEAT_KEYWORDS = [
  '狮子头',
  '排骨',
  '上校鸡块',
  '鸡块',
  '鸡翅',
  '鸡腿',
  '鸡米花',
  '鸡柳',
  '鸡胸',
  '鸡丁',
  '猪',
  '肉',
  '牛',
  '羊',
  '鸡',
  '鸭',
  '鹅',
  '翅',
  '腿',
  '丸',
  '肠',
  '培根',
  '里脊',
  '蹄',
  '火腿',
  '午餐肉',
  '腊肠',
] as const;

const FRUIT_KEYWORDS = [
  '苹果',
  '香蕉',
  '龙眼',
  '桂圆',
  '脐橙',
  '甜橙',
  '橙',
  '橘',
  '桔',
  '柑',
  '柚',
  '梨',
  '桃',
  '李',
  '杏',
  '樱桃',
  '车厘子',
  '草莓',
  '蓝莓',
  '树莓',
  '桑葚',
  '葡萄',
  '提子',
  '西瓜',
  '哈密瓜',
  '香瓜',
  '甜瓜',
  '木瓜',
  '火龙果',
  '猕猴桃',
  '奇异果',
  '芒果',
  '菠萝',
  '凤梨',
  '荔枝',
  '圣女果',
  '小番茄',
  '红枣',
  '冬枣',
  '枣',
  '山楂',
  '石榴',
  '柿',
  '水果',
  '果盘',
] as const;

const VEGGIE_KEYWORDS = [
  '白菜',
  '青菜',
  '油菜',
  '油麦菜',
  '生菜',
  '菠菜',
  '芹菜',
  '韭菜',
  '茼蒿',
  '空心菜',
  '苋菜',
  '西兰花',
  '花菜',
  '菜花',
  '包菜',
  '卷心菜',
  '甘蓝',
  '萝卜',
  '胡萝卜',
  '土豆',
  '马铃薯',
  '番茄',
  '西红柿',
  '黄瓜',
  '冬瓜',
  '南瓜',
  '丝瓜',
  '苦瓜',
  '西葫芦',
  '茄子',
  '豆角',
  '四季豆',
  '荷兰豆',
  '豌豆',
  '毛豆',
  '秋葵',
  '芦笋',
  '莴笋',
  '竹笋',
  '笋',
  '莲藕',
  '藕',
  '山药',
  '芋头',
  '芋',
  '百合',
  '木耳',
  '银耳',
  '香菇',
  '平菇',
  '金针菇',
  '杏鲍菇',
  '口蘑',
  '菌',
  '菇',
  '海带',
  '紫菜',
  '豆芽',
  '时蔬',
  '鲜蔬',
  '素什锦',
  '菜',
] as const;

const STAPLE_KEYWORDS = [
  '通心粉',
  '意面',
  '燕麦',
  '玉米',
  '红薯',
  '紫薯',
  '面包',
  '吐司',
  '饼干',
  '蛋糕',
  '米糕',
  '发糕',
  '馒头',
  '花卷',
  '包子',
  '饺子',
  '馄饨',
  '烧麦',
  '烧卖',
] as const;

function endsWithAny(text: string, suffixes: readonly string[]): boolean {
  for (const suffix of suffixes) {
    if (text.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

function includesAny(text: string, keywords: readonly string[]): boolean {
  for (const keyword of keywords) {
    if (text.includes(keyword)) {
      return true;
    }
  }
  return false;
}

/**
 * Pure lexical dish category classifier for Chinese kindergarten menu names.
 * Zero I/O, deterministic, and backward-compatible with all historical menus.
 */
export function inferDishCategory(
  dishName: string,
  slot?: MealSlot,
): DishCategory {
  const name = dishName.trim();
  if (!name) {
    if (slot === 'morning_snack') return 'fruit';
    if (slot === 'afternoon_snack') return 'staple';
    return 'veggie';
  }

  // 1. Form-factor / trailing head noun checks first
  if (endsWithAny(name, DRINK_SUFFIXES)) {
    return 'drink';
  }
  if (endsWithAny(name, SOUP_SUFFIXES)) {
    return 'soup';
  }
  if (endsWithAny(name, STAPLE_SUFFIXES)) {
    return 'staple';
  }
  if (endsWithAny(name, EGG_SOY_SUFFIXES)) {
    return 'egg_soy';
  }

  // 2. Core ingredient / protein checks (strip culinary flavor prefix "鱼香" so "鱼香肉丝/鱼香茄子" isn't misread as fish)
  const ingredientProbe = name.replaceAll('鱼香', '');
  if (includesAny(ingredientProbe, SEAFOOD_KEYWORDS)) {
    return 'seafood';
  }
  if (includesAny(ingredientProbe, MEAT_KEYWORDS)) {
    return 'meat';
  }
  if (includesAny(ingredientProbe, EGG_SOY_KEYWORDS)) {
    return 'egg_soy';
  }
  if (includesAny(ingredientProbe, FRUIT_KEYWORDS)) {
    return 'fruit';
  }
  if (includesAny(ingredientProbe, STAPLE_KEYWORDS)) {
    return 'staple';
  }
  if (includesAny(ingredientProbe, VEGGIE_KEYWORDS)) {
    return 'veggie';
  }

  // 3. Slot-aware fallback
  if (slot === 'morning_snack') {
    return 'fruit';
  }
  if (slot === 'afternoon_snack') {
    return 'staple';
  }
  return 'veggie';
}
