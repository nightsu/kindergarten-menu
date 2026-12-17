import { Badge } from '@/components/arc/badge/badge';
import SegmentedControl from '@/components/arc/segmented-control/segmented-control';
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
  const options = days.map((day) => {
    const tag =
      day.date === todayDate
        ? '今'
        : day.date === tomorrowDate
          ? '明'
          : null;

    const compactLabel =
      days.length <= 5
        ? `${formatWeekdayCn(day.weekday)} ${formatShortMonthDay(day.date)}`
        : formatWeekdayCn(day.weekday);

    return {
      value: day.date,
      label: compactLabel,
      accessory: tag ? (
        <Badge size="sm" tone={day.date === todayDate ? 'info' : 'neutral'} pill>
          {tag}
        </Badge>
      ) : undefined,
    };
  });

  return (
    <div className={styles.wrap}>
      <SegmentedControl
        label="选择日期"
        fullWidth
        value={selectedDate}
        onValueChange={onSelect}
        options={options}
        className={styles.segmented}
      />
    </div>
  );
}
