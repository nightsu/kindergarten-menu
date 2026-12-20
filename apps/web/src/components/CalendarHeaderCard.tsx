import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  Moon,
  RotateCcw,
  Sun,
} from 'lucide-react';
import { Button } from '@/components/arc/button/button';
import type {
  MenuDay,
  MenuWeek,
  TargetResolution,
  WeekSummary,
} from '@kabu-menu/shared';
import {
  formatShortMonthDay,
  formatWeekRange,
  formatWeekdayCn,
} from '../lib/url.js';
import styles from './CalendarHeaderCard.module.css';
import { DayTabs } from './DayTabs.js';

export interface CalendarHeaderCardProps {
  resolution: TargetResolution;
  week: MenuWeek;
  currentDay: MenuDay | null;
  selectedDate: string;
  tomorrowDate: string;
  isViewingDefaultTarget: boolean;
  isPeekingToday: boolean;
  prevWeek: WeekSummary | null;
  nextWeek: WeekSummary | null;
  weekLoading: boolean;
  onSelectWeek: (weekStart: string) => void;
  onSelectDay: (date: string) => void;
  onPeekToday: () => void;
  onReturnToTarget: () => void;
}

function formatReturnButtonLabel(resolution: TargetResolution): string {
  if (resolution.reason === 'after_school_tomorrow') {
    return '返回明日预告';
  }
  if (resolution.reason === 'weekend_next_monday') {
    return '返回下周一预告';
  }
  if (resolution.reason === 'today') {
    return '回到今日食谱';
  }
  return '回到默认日期';
}

export function CalendarHeaderCard({
  resolution,
  week,
  currentDay,
  selectedDate,
  tomorrowDate,
  isViewingDefaultTarget,
  isPeekingToday,
  prevWeek,
  nextWeek,
  weekLoading,
  onSelectWeek,
  onSelectDay,
  onPeekToday,
  onReturnToTarget,
}: CalendarHeaderCardProps) {
  const BannerIcon = isPeekingToday
    ? Eye
    : resolution.reason === 'after_school_tomorrow'
      ? Moon
      : resolution.reason === 'today'
        ? Sun
        : CalendarDays;

  const statusHeading = (() => {
    if (isPeekingToday) {
      return '正在回看今日在园食谱';
    }
    if (!isViewingDefaultTarget && currentDay) {
      return `正在查看 ${formatShortMonthDay(currentDay.date)} ${formatWeekdayCn(currentDay.weekday)}`;
    }
    return resolution.bannerText.replace(/\s*·\s*/g, '，');
  })();

  const activeDateLabel = currentDay
    ? `${formatShortMonthDay(currentDay.date)} ${formatWeekdayCn(currentDay.weekday)}`
    : null;

  return (
    <section
      aria-label="食谱日历导航"
      data-brick-module="calendar-header"
      className={styles.card}
    >
      <div className={styles.topRow}>
        <div className={styles.statusGroup}>
          <span className={styles.statusIconWrap} aria-hidden="true">
            <BannerIcon size={16} strokeWidth={1.85} />
          </span>
          <span className={styles.statusText}>{statusHeading}</span>
        </div>

        <div className={styles.quickAction}>
          {!isViewingDefaultTarget && resolution.targetDate ? (
            <Button
              variant={isPeekingToday ? 'primary' : 'secondary'}
              size="sm"
              onClick={onReturnToTarget}
            >
              <RotateCcw
                size={13}
                strokeWidth={1.85}
                aria-hidden="true"
                className={styles.buttonIcon}
              />
              {formatReturnButtonLabel(resolution)}
            </Button>
          ) : resolution.canPeekToday && !isPeekingToday ? (
            <Button variant="secondary" size="sm" onClick={onPeekToday}>
              查看今天吃了啥
            </Button>
          ) : activeDateLabel ? (
            <span className={styles.activeDateBadge}>{activeDateLabel}</span>
          ) : null}
        </div>
      </div>

      <div className={styles.weekRow}>
        <div className={styles.weekSwitcher}>
          <Button
            variant="ghost"
            size="sm"
            aria-label="上一周"
            disabled={!prevWeek || weekLoading}
            onClick={() => prevWeek && onSelectWeek(prevWeek.weekStart)}
            className={styles.weekNavBtn}
          >
            <ChevronLeft size={16} strokeWidth={1.85} aria-hidden="true" />
          </Button>
          <span className={styles.weekRange}>
            {formatWeekRange(week.weekStart, week.weekEnd)}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label="下一周"
            disabled={!nextWeek || weekLoading}
            onClick={() => nextWeek && onSelectWeek(nextWeek.weekStart)}
            className={styles.weekNavBtn}
          >
            <ChevronRight size={16} strokeWidth={1.85} aria-hidden="true" />
          </Button>
        </div>

        {week.headerDateText ? (
          <span className={styles.headerDateNote} title={week.headerDateText}>
            {week.headerDateText}
          </span>
        ) : null}
      </div>

      <div className={styles.tabsZone}>
        <DayTabs
          days={week.days}
          selectedDate={selectedDate}
          todayDate={resolution.todayDate}
          tomorrowDate={tomorrowDate}
          onSelect={onSelectDay}
        />
      </div>
    </section>
  );
}
