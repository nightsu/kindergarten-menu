import type { MealSlot, MenuDay } from '@kabu-menu/shared';
import styles from './BentoMealGrid.module.css';
import { MealCard } from './MealCard.js';

export interface BentoMealGridProps {
  day: MenuDay;
  likedKeywords?: readonly string[];
  allergyKeywords?: readonly string[];
  dislikeKeywords: readonly string[];
  activeMealSlot: MealSlot | null;
}

export function BentoMealGrid({
  day,
  likedKeywords = [],
  allergyKeywords = [],
  dislikeKeywords,
  activeMealSlot,
}: BentoMealGridProps) {
  const renderMeal = (slot: MealSlot, compact = false) => (
    <MealCard
      key={slot}
      slot={slot}
      dishes={day.meals[slot]}
      likedKeywords={likedKeywords}
      allergyKeywords={allergyKeywords}
      dislikeKeywords={dislikeKeywords}
      isActiveSlot={activeMealSlot === slot}
      compact={compact}
    />
  );

  return (
    <div className={styles.stack} data-bento-layout="plan-a">
      {renderMeal('breakfast')}
      {renderMeal('lunch')}
      <div className={styles.snackPair} data-bento-pair="snacks">
        {renderMeal('morning_snack', true)}
        {renderMeal('afternoon_snack', true)}
      </div>
      {renderMeal('dinner')}
    </div>
  );
}
