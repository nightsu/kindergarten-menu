import type { MenuDay } from '@kabu-menu/shared';
import { formatShortMonthDay, formatWeekdayCn } from '../lib/url.js';

interface DayTabsProps {
  days: readonly MenuDay[];
  selectedDate: string;
  todayDate: string;
  tomorrowDate: string;
  onSelect: (date: string) => void;
}

export function DayTabs({
  days,
  selectedDate,
  todayDate,
  tomorrowDate,
  onSelect,
}: DayTabsProps) {
  return (
    <nav
      aria-label="选择日期"
      className="grid gap-1.5"
      style={{
        gridTemplateColumns: `repeat(${Math.max(days.length, 1)}, minmax(0, 1fr))`,
      }}
    >
      {days.map((day) => {
        const isSelected = day.date === selectedDate;
        const tag =
          day.date === todayDate
            ? '今'
            : day.date === tomorrowDate
              ? '明'
              : null;

        return (
          <button
            key={day.date}
            type="button"
            onClick={() => onSelect(day.date)}
            aria-pressed={isSelected}
            className={[
              'relative flex flex-col items-center justify-center rounded-xl border px-1 py-2.5 text-center transition-colors',
              isSelected
                ? 'border-accent bg-accent text-white shadow-sm'
                : 'border-line bg-card text-ink hover:border-orange',
            ].join(' ')}
          >
            {tag ? (
              <span
                className={[
                  'absolute right-1 top-1 rounded px-1 text-[10px] font-semibold leading-tight',
                  isSelected
                    ? 'bg-white text-accent'
                    : 'bg-warmbg text-warmtext',
                ].join(' ')}
              >
                {tag}
              </span>
            ) : null}
            <span className="text-[15px] font-semibold leading-tight">
              {formatWeekdayCn(day.weekday)}
            </span>
            <span
              className={[
                'mt-0.5 font-mono text-[12px] leading-tight',
                isSelected ? 'text-warmbg' : 'text-muted',
              ].join(' ')}
            >
              {formatShortMonthDay(day.date)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
