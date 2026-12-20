import {
  AlertTriangle,
  Apple,
  Cherry,
  Coffee,
  Drumstick,
  Egg,
  Fish,
  LeafyGreen,
  Milk,
  Moon,
  Soup,
  Sunrise,
  Utensils,
  Wheat,
  type LucideIcon,
} from 'lucide-react';
import {
  DISH_CATEGORY_LABELS,
  MEAL_SLOT_LABELS,
  inferDishCategory,
  matchDietaryProfile,
  type DishCategory,
  type DishItem,
  type MealSlot,
} from '@kabu-menu/shared';
import { BrickCard, type BrickTone } from './BrickCard.js';
import styles from './MealCard.module.css';
import { PreferenceGlyph } from './PreferenceGlyph.js';

export interface MealCardProps {
  slot: MealSlot;
  dishes: readonly DishItem[] | null;
  likedKeywords?: readonly string[];
  allergyKeywords?: readonly string[];
  dislikeKeywords: readonly string[];
  isActiveSlot: boolean;
  compact?: boolean;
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

const SLOT_BRICK_TONES: Record<MealSlot, BrickTone> = {
  breakfast: 'yellow',
  morning_snack: 'green',
  lunch: 'red',
  afternoon_snack: 'blue',
  dinner: 'indigo',
};

export function MealCard({
  slot,
  dishes,
  likedKeywords = [],
  allergyKeywords = [],
  dislikeKeywords,
  isActiveSlot,
  compact = false,
}: MealCardProps) {
  const label = MEAL_SLOT_LABELS[slot];
  const periodHint = SLOT_PERIOD_HINTS[slot];
  const Icon = SLOT_ICONS[slot];
  const headingId = `meal-slot-${slot}`;
  const isUnserved = dishes === null || dishes.length === 0;
  const tone = SLOT_BRICK_TONES[slot];

  if (isUnserved) {
    return (
      <section
        aria-labelledby={headingId}
        data-slot={slot}
        data-unserved="true"
        className={styles.unservedTile}
      >
        <div className={styles.unservedRow}>
          <h2 id={headingId} className={styles.unservedHeading}>
            <span className={styles.iconChipMuted} aria-hidden="true">
              <Icon size={15} strokeWidth={1.85} />
            </span>
            <span>{label}</span>
          </h2>
          <span className={styles.unservedText}>该餐次不供应</span>
        </div>
      </section>
    );
  }

  const isHero = slot === 'lunch' && !compact;
  const variant = compact ? 'compact' : isHero ? 'hero' : 'brick';

  return (
    <BrickCard
      as="section"
      aria-labelledby={headingId}
      data-slot={slot}
      tone={tone}
      studs={compact ? 2 : 4}
      variant={variant}
      active={isActiveSlot}
      bodyClassName={compact ? styles.bodyCompact : styles.bodyStandard}
      header={
        <>
          <div className={styles.headingWrap}>
            <span className={styles.iconChip} aria-hidden="true">
              <Icon size={15} strokeWidth={2} />
            </span>
            <h2 id={headingId} className={styles.heading}>
              {label}
            </h2>
            {!compact ? (
              <span className={styles.periodHint}>{periodHint}</span>
            ) : null}
          </div>
          {isActiveSlot ? (
            <span className={styles.activePill}>当前餐次</span>
          ) : null}
        </>
      }
    >
      <ul
        className={[styles.list, compact ? styles.listCompact : '']
          .filter(Boolean)
          .join(' ')}
      >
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
          const hasPreferencePill = dietary.verdict !== 'neutral';
          const showNegativeDislikeSwap =
            (dietary.verdict === 'disliked' ||
              dietary.verdict === 'maybe_disliked') &&
            dietary.dislike.matchedInName &&
            Boolean(dish.allergyAlt) &&
            !dietary.dislike.matchedInAlt &&
            !dietary.allergy.matchedInAlt;
          const hasMeta = Boolean(dish.allergyAlt) || dish.truncated;

          return (
            <li
              key={`${dish.name}-${idx}`}
              className={[styles.item, compact ? styles.itemCompact : '']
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
                  <span
                    className={[
                      styles.dishName,
                      isHero ? styles.dishNameHero : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {dish.name}
                  </span>
                </div>

                {hasPreferencePill ? (
                  <div className={styles.alertPills}>
                    <PreferenceGlyph match={dietary} size="md" />
                  </div>
                ) : null}
              </div>

              {dietary.allergy.matchedInName &&
              dish.allergyAlt &&
              !dietary.allergy.matchedInAlt &&
              !dietary.dislike.matchedInAlt ? (
                <p className={styles.altHintDanger}>
                  {`原菜含过敏食材「${allergyText}」，请提醒老师更换过敏替代：${dish.allergyAlt}`}
                </p>
              ) : showNegativeDislikeSwap ? (
                <p className={styles.altHint}>
                  {`原菜命中不爱吃「${dislikeText}」，可选替代菜：${dish.allergyAlt}`}
                </p>
              ) : null}

              {hasMeta ? (
                <div
                  className={[
                    styles.badges,
                    compact ? styles.badgesCompact : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {dish.allergyAlt ? (
                    <span
                      className={[styles.metaTag, styles.metaTagAlt].join(' ')}
                    >
                      {`过敏替代：${dish.allergyAlt}`}
                    </span>
                  ) : null}

                  {dish.truncated ? (
                    <span
                      className={[
                        styles.metaTag,
                        styles.metaTagTruncated,
                      ].join(' ')}
                    >
                      <AlertTriangle
                        size={12}
                        strokeWidth={1.75}
                        className={styles.metaTagIcon}
                        aria-hidden="true"
                      />
                      <span>原图文字有截断</span>
                    </span>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </BrickCard>
  );
}
