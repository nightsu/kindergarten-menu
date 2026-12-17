import {
  MEAL_SLOT_LABELS,
  matchDislikes,
  type DishItem,
  type MealSlot,
} from '@kabu-menu/shared';

interface MealCardProps {
  slot: MealSlot;
  dishes: readonly DishItem[] | null;
  dislikeKeywords: readonly string[];
  isActiveSlot: boolean;
}

const SLOT_ICON: Record<MealSlot, string> = {
  breakfast: '🌅',
  morning_snack: '🍎',
  lunch: '🍚',
  afternoon_snack: '🫖',
  dinner: '🌙',
};

export function MealCard({
  slot,
  dishes,
  dislikeKeywords,
  isActiveSlot,
}: MealCardProps) {
  const label = MEAL_SLOT_LABELS[slot];

  return (
    <section
      className={[
        'rounded-2xl border bg-card p-4 shadow-sm',
        isActiveSlot ? 'border-orange ring-1 ring-orange' : 'border-line',
      ].join(' ')}
    >
      <header className="mb-3 flex items-center justify-between gap-2 border-b border-line pb-2.5">
        <h2 className="flex items-center gap-2 text-[19px] font-bold tracking-tight text-ink">
          <span aria-hidden="true">{SLOT_ICON[slot]}</span>
          <span>{label}</span>
        </h2>
        {isActiveSlot ? (
          <span className="rounded-full bg-warmbg px-2.5 py-0.5 text-[12px] font-semibold text-warmtext">
            当前餐次
          </span>
        ) : null}
      </header>

      {dishes === null || dishes.length === 0 ? (
        <p className="py-1 text-[15px] text-muted">该餐次不供应</p>
      ) : (
        <ul className="space-y-3">
          {dishes.map((dish, idx) => {
            const match = matchDislikes(dish, dislikeKeywords);
            const matchedText = match.matchedKeywords.join('、');

            return (
              <li
                key={`${dish.name}-${idx}`}
                className={[
                  'rounded-xl px-3 py-2.5',
                  match.hasMatch
                    ? 'border border-alertborder bg-alertbg'
                    : 'bg-paper',
                ].join(' ')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[18px] font-semibold leading-snug text-ink">
                    {dish.name}
                  </span>
                  {match.hasMatch ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-[13px] font-semibold text-white">
                      <span aria-hidden="true">🍍</span>
                      <span>含「{matchedText}」</span>
                    </span>
                  ) : null}
                </div>

                {match.matchedInName && dish.allergyAlt && !match.matchedInAlt ? (
                  <p className="mt-1.5 text-[14px] font-medium text-accent">
                    原菜含「{matchedText}」 → 可选过敏替代：{dish.allergyAlt}
                  </p>
                ) : null}

                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  {dish.allergyAlt ? (
                    <span className="inline-flex items-center rounded-md border border-alertborder bg-white px-2 py-0.5 text-[13px] font-medium text-warmtext">
                      过敏替代：{dish.allergyAlt}
                    </span>
                  ) : null}

                  {dish.note ? (
                    <span className="inline-flex items-center rounded-md border border-line bg-leafbg px-2 py-0.5 text-[13px] font-medium text-leaf">
                      园方标注：{dish.note}
                    </span>
                  ) : null}

                  {dish.truncated ? (
                    <span className="inline-flex items-center rounded-md border border-line bg-white px-2 py-0.5 text-[12px] text-muted">
                      ⚠️ 原图文字有截断
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
