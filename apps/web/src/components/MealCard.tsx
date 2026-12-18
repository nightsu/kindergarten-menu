import {
  AlertTriangle,
  Apple,
  Cherry,
  Coffee,
  Drumstick,
  Egg,
  Fish,
  Frown,
  Heart,
  LeafyGreen,
  Milk,
  Moon,
  ShieldAlert,
  Soup,
  Sparkles,
  Sunrise,
  Utensils,
  Wheat,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/arc/badge/badge';
import {
  DISH_CATEGORY_LABELS,
  MEAL_SLOT_LABELS,
  inferDishCategory,
  matchDietaryProfile,
  type DishCategory,
  type DishItem,
  type MealSlot,
} from '@kabu-menu/shared';
import styles from './MealCard.module.css';

interface MealCardProps {
  slot: MealSlot;
  dishes: readonly DishItem[] | null;
  likedKeywords?: readonly string[];
  allergyKeywords?: readonly string[];
  dislikeKeywords: readonly string[];
  isActiveSlot: boolean;
}

const SLOT_ICONS: Record<MealSlot, LucideIcon> = {
  breakfast: Sunrise,
  morning_snack: Apple,
  lunch: Utensils,
  afternoon_snack: Coffee,
  dinner: Moon,
};

const CATEGORY_ICONS: Record<DishCategory, LucideIcon> = {
  staple: Wheat,
  meat: Drumstick,
  seafood: Fish,
  egg_soy: Egg,
  veggie: LeafyGreen,
  soup: Soup,
  fruit: Cherry,
  drink: Milk,
};

const CATEGORY_CLASS: Record<DishCategory, string> = {
  staple: styles.catStaple ?? '',
  meat: styles.catMeat ?? '',
  seafood: styles.catSeafood ?? '',
  egg_soy: styles.catEggSoy ?? '',
  veggie: styles.catVeggie ?? '',
  soup: styles.catSoup ?? '',
  fruit: styles.catFruit ?? '',
  drink: styles.catDrink ?? '',
};

const SLOT_PERIOD_HINTS: Record<MealSlot, string> = {
  breakfast: '晨光早餐',
  morning_snack: '果蔬轻食',
  lunch: '正餐主食',
  afternoon_snack: '午后茶点',
  dinner: '在园晚餐',
};

const SLOT_STYLE_CLASS: Record<MealSlot, string> = {
  breakfast: styles.slotBreakfast ?? '',
  morning_snack: styles.slotMorningSnack ?? '',
  lunch: styles.slotLunch ?? '',
  afternoon_snack: styles.slotAfternoonSnack ?? '',
  dinner: styles.slotDinner ?? '',
};

export function MealCard({
  slot,
  dishes,
  likedKeywords = [],
  allergyKeywords = [],
  dislikeKeywords,
  isActiveSlot,
}: MealCardProps) {
  const label = MEAL_SLOT_LABELS[slot];
  const periodHint = SLOT_PERIOD_HINTS[slot];
  const Icon = SLOT_ICONS[slot];
  const headingId = `meal-slot-${slot}`;
  const isUnserved = dishes === null || dishes.length === 0;

  if (isUnserved) {
    return (
      <section
        aria-labelledby={headingId}
        data-slot={slot}
        data-unserved="true"
        className={[styles.card, styles.cardUnserved, SLOT_STYLE_CLASS[slot]]
          .filter(Boolean)
          .join(' ')}
      >
        <div className={styles.unservedRow}>
          <h2 id={headingId} className={styles.unservedHeading}>
            <span className={styles.iconChipMuted} aria-hidden="true">
              <Icon size={15} strokeWidth={1.75} />
            </span>
            <span>{label}</span>
          </h2>
          <span className={styles.unservedText}>该餐次不供应</span>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      data-slot={slot}
      className={[
        styles.card,
        SLOT_STYLE_CLASS[slot],
        isActiveSlot ? styles.cardActive : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <header className={styles.header}>
        <div className={styles.headingWrap}>
          <span className={styles.iconChip} aria-hidden="true">
            <Icon size={16} strokeWidth={1.85} />
          </span>
          <h2 id={headingId} className={styles.heading}>
            {label}
          </h2>
          <span className={styles.periodHint}>{periodHint}</span>
        </div>
        {isActiveSlot ? (
          <Badge tone="info" dot pill>
            当前餐次
          </Badge>
        ) : null}
      </header>

      <ul className={styles.list}>
        {dishes.map((dish, idx) => {
          const category = inferDishCategory(dish.name, slot);
          const CategoryIcon = CATEGORY_ICONS[category];
          const categoryLabel = DISH_CATEGORY_LABELS[category];
          const dietary = matchDietaryProfile(dish, {
            allergyKeywords,
            dislikeKeywords,
            likedKeywords,
          });
          const rawAllergyText = dietary.allergy.matchedKeywords.join('、');
          const allergyText =
            rawAllergyText.length > 12
              ? `${rawAllergyText.slice(0, 11)}…`
              : rawAllergyText;
          const dislikeText = dietary.dislike.matchedKeywords.join('、');
          const likedText = dietary.liked.matchedKeywords.join('、');
          const showAllergy = dietary.allergy.hasMatch;
          const showDislike = !showAllergy && dietary.dislike.hasMatch;
          const showLiked = !showAllergy && !showDislike && dietary.liked.hasMatch;
          const hasPreferencePill = showAllergy || showDislike || showLiked;
          const hasMeta =
            Boolean(dish.allergyAlt) || Boolean(dish.note) || dish.truncated;

          return (
            <li
              key={`${dish.name}-${idx}`}
              className={[
                styles.item,
                showAllergy
                  ? styles.itemAllergy
                  : showDislike
                    ? styles.itemAlert
                    : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div className={styles.dishRow}>
                <div className={styles.dishLead}>
                  <span
                    className={[styles.catChip, CATEGORY_CLASS[category]]
                      .filter(Boolean)
                      .join(' ')}
                    data-category={category}
                    title={categoryLabel}
                    aria-label={categoryLabel}
                    role="img"
                  >
                    <CategoryIcon
                      size={13}
                      strokeWidth={1.85}
                      aria-hidden="true"
                    />
                  </span>
                  <span className={styles.dishName}>{dish.name}</span>
                </div>

                {hasPreferencePill ? (
                  <div className={styles.alertPills}>
                    {showAllergy ? (
                      <Badge
                        tone="danger"
                        size="md"
                        pill
                        icon={<ShieldAlert size={12} strokeWidth={1.85} />}
                        title={`过敏预警：含「${rawAllergyText}」`}
                        aria-label={`过敏 · ${rawAllergyText}`}
                      >
                        {`过敏 · ${allergyText}`}
                      </Badge>
                    ) : showDislike ? (
                      <Badge
                        tone="warning"
                        size="md"
                        pill
                        icon={<Frown size={12} strokeWidth={1.85} />}
                        title={`不爱吃：命中「${dislikeText}」`}
                        aria-label={`不爱吃（${dislikeText}）`}
                      >
                        不爱吃
                      </Badge>
                    ) : showLiked ? (
                      <Badge
                        color="rose"
                        size="md"
                        pill
                        icon={
                          <Heart
                            size={11}
                            strokeWidth={2}
                            fill="currentColor"
                          />
                        }
                        title={`宝宝爱吃：命中「${likedText}」`}
                        aria-label={`爱吃（${likedText}）`}
                      >
                        爱吃
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {dietary.allergy.matchedInName &&
              dish.allergyAlt &&
              !dietary.allergy.matchedInAlt &&
              !dietary.dislike.matchedInAlt ? (
                <p className={styles.altHintDanger}>
                  原菜含过敏食材「{allergyText}」，请提醒老师更换过敏替代：
                  {dish.allergyAlt}
                </p>
              ) : !showAllergy &&
                dietary.dislike.matchedInName &&
                dish.allergyAlt &&
                !dietary.dislike.matchedInAlt &&
                !dietary.allergy.matchedInAlt ? (
                <p className={styles.altHint}>
                  原菜命中不爱吃「{dislikeText}」，可选替代菜：{dish.allergyAlt}
                </p>
              ) : null}

              {hasMeta ? (
                <div className={styles.badges}>
                  {dish.allergyAlt ? (
                    <Badge color="amber" size="md" outline>
                      {`过敏替代：${dish.allergyAlt}`}
                    </Badge>
                  ) : null}

                  {dish.note ? (
                    <Badge
                      color="teal"
                      size="md"
                      icon={<Sparkles size={12} strokeWidth={1.75} />}
                    >
                      {`园方标注：${dish.note}`}
                    </Badge>
                  ) : null}

                  {dish.truncated ? (
                    <Badge
                      tone="warning"
                      size="sm"
                      icon={<AlertTriangle size={12} strokeWidth={1.75} />}
                    >
                      原图文字有截断
                    </Badge>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
