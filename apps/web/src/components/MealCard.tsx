import {
  AlertTriangle,
  Apple,
  Coffee,
  Moon,
  Sparkles,
  Sunrise,
  Utensils,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/arc/badge/badge';
import {
  MEAL_SLOT_LABELS,
  matchDislikes,
  type DishItem,
  type MealSlot,
} from '@kabu-menu/shared';
import styles from './MealCard.module.css';

interface MealCardProps {
  slot: MealSlot;
  dishes: readonly DishItem[] | null;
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

export function MealCard({
  slot,
  dishes,
  dislikeKeywords,
  isActiveSlot,
}: MealCardProps) {
  const label = MEAL_SLOT_LABELS[slot];
  const Icon = SLOT_ICONS[slot];
  const headingId = `meal-slot-${slot}`;

  return (
    <section
      aria-labelledby={headingId}
      className={[styles.card, isActiveSlot ? styles.cardActive : '']
        .filter(Boolean)
        .join(' ')}
    >
      <header className={styles.header}>
        <h2 id={headingId} className={styles.heading}>
          <Icon
            size={18}
            strokeWidth={1.75}
            aria-hidden="true"
            className={[
              styles.slotIcon,
              isActiveSlot ? styles.slotIconActive : '',
            ]
              .filter(Boolean)
              .join(' ')}
          />
          <span>{label}</span>
        </h2>
        {isActiveSlot ? (
          <Badge tone="info" dot pill>
            当前餐次
          </Badge>
        ) : null}
      </header>

      {dishes === null || dishes.length === 0 ? (
        <p className={styles.emptyText}>该餐次不供应</p>
      ) : (
        <ul className={styles.list}>
          {dishes.map((dish, idx) => {
            const match = matchDislikes(dish, dislikeKeywords);
            const matchedText = match.matchedKeywords.join('、');
            const hasMeta =
              Boolean(dish.allergyAlt) || Boolean(dish.note) || dish.truncated;

            return (
              <li
                key={`${dish.name}-${idx}`}
                className={[styles.item, match.hasMatch ? styles.itemAlert : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className={styles.dishRow}>
                  <span className={styles.dishName}>{dish.name}</span>
                  {match.hasMatch ? (
                    <Badge
                      tone="warning"
                      size="md"
                      pill
                      icon={<AlertTriangle size={12} strokeWidth={1.75} />}
                    >
                      {`含「${matchedText}」`}
                    </Badge>
                  ) : null}
                </div>

                {match.matchedInName && dish.allergyAlt && !match.matchedInAlt ? (
                  <p className={styles.altHint}>
                    原菜含「{matchedText}」，可选过敏替代：{dish.allergyAlt}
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
      )}
    </section>
  );
}
