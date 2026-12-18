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
    </section>
  );
}
