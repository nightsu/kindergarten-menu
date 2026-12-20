import type { KeyboardEvent } from 'react';
import type { MenuDay } from '@kabu-menu/shared';
import { formatShortMonthDay, formatWeekdayCn } from '../lib/url.js';
import styles from './DayTabs.module.css';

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
  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (days.length <= 1) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % days.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + days.length) % days.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = days.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const target = days[nextIdx];
      if (target) {
        onSelect(target.date);
      }
    }
  };

  return (
    <div
      className={styles.rail}
      role="radiogroup"
      aria-label="选择日期"
      style={{
        gridTemplateColumns: `repeat(${Math.max(1, Math.min(days.length, 7))}, minmax(0, 1fr))`,
      }}
    >
      {days.map((day, idx) => {
        const isSelected = day.date === selectedDate;
        const isToday = day.date === todayDate;
        const tag = isToday ? '今' : day.date === tomorrowDate ? '明' : null;
        const weekdayLabel = formatWeekdayCn(day.weekday);
        const dateLabel = formatShortMonthDay(day.date);

        return (
          <button
            key={day.date}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-label={`${weekdayLabel} ${dateLabel}${tag ? `（${tag}）` : ''}`}
            tabIndex={isSelected ? 0 : -1}
            data-brick-day-tile="true"
            data-value={day.date}
            className={[
              styles.tile,
              isSelected ? styles.tileSelected : '',
              isToday && !isSelected ? styles.tileToday : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => onSelect(day.date)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
          >
            <span className={styles.studs} aria-hidden="true">
              <span className={styles.stud} />
              <span className={styles.stud} />
            </span>
            <span className={styles.weekday}>
              {weekdayLabel}
              {tag ? (
                <span
                  className={[
                    styles.tag,
                    isToday ? styles.tagToday : styles.tagTomorrow,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {tag}
                </span>
              ) : null}
            </span>
            <strong className={styles.dateNum}>{dateLabel}</strong>
          </button>
        );
      })}
    </div>
  );
}
