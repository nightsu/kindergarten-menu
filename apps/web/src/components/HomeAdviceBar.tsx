import {
  ChevronRight,
  Home,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { Badge } from '@/components/arc/badge/badge';
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog';
import type { ResolvedHomeGuide } from '@kabu-menu/shared';
import { formatShortMonthDay, formatWeekdayCn } from '../lib/url.js';
import styles from './HomeAdviceBar.module.css';

export interface HomeAdviceTarget {
  date: string;
  weekday: number;
  isTonightMode: boolean;
  guide: ResolvedHomeGuide;
}

interface HomeAdviceBarProps {
  target: HomeAdviceTarget | null;
  loading?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function HomeAdviceBar({
  target,
  loading = false,
  open,
  onOpenChange,
}: HomeAdviceBarProps) {
  if (!target) {
    return (
      <div
        className={[styles.pill, styles.pillIdle].join(' ')}
        role="status"
        aria-live="polite"
      >
        <span className={styles.pillIcon} aria-hidden="true">
          <Home size={15} strokeWidth={1.85} />
        </span>
        <span className={styles.pillTag}>回家营养搭档</span>
        <span className={styles.pillDot} aria-hidden="true">
          ·
        </span>
        <span className={styles.pillHeadline}>
          {loading
            ? '正在同步今日在园食谱与回家搭配建议…'
            : '当日暂无在园食谱记录，无需避重参考'}
        </span>
      </div>
    );
  }

  const dateLabel = `${formatShortMonthDay(target.date)} ${formatWeekdayCn(target.weekday)}`;
  const dialogTitle = target.isTonightMode
    ? `今晚回家吃啥 · ${dateLabel}`
    : `回家营养搭档 · ${dateLabel}`;

  return (
    <>
      <button
        type="button"
        className={[
          styles.pill,
          target.guide.source === 'ai' ? styles.pillAi : styles.pillFallback,
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={() => onOpenChange(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          target.isTonightMode
            ? `今晚回家吃啥（${formatWeekdayCn(target.weekday)}放学）：${target.guide.headline}`
            : `回家营养搭档：${target.guide.headline}`
        }
      >
        <span className={styles.pillIcon} aria-hidden="true">
          <Home size={15} strokeWidth={1.85} />
        </span>
        <span className={styles.pillTag}>
          {target.isTonightMode ? (
            <>
              今晚回家吃啥
              <span className={styles.pillTagSuffix}>
                {`（${formatWeekdayCn(target.weekday)}放学）`}
              </span>
            </>
          ) : (
            '回家营养搭档'
          )}
        </span>
        <span className={styles.pillDot} aria-hidden="true">
          ·
        </span>
        <span className={styles.pillHeadline}>{target.guide.headline}</span>
        <span className={styles.pillAction}>
          <span>{target.isTonightMode ? '查看' : '详情'}</span>
          <ChevronRight size={14} strokeWidth={1.9} aria-hidden="true" />
        </span>
      </button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          title={dialogTitle}
          description="根据当日在园食谱生成的放学加餐与晚餐搭配参考"
        >
          <div className={styles.modalBody}>
            <section className={styles.overviewBox} aria-label="今日在园营养速览">
              <div className={styles.sectionHead}>
                <span className={styles.sectionLabel}>📊 今日在园营养速览</span>
                <Badge
                  size="sm"
                  tone={target.guide.source === 'ai' ? 'success' : 'neutral'}
                  pill
                  icon={
                    target.guide.source === 'ai' ? (
                      <Sparkles size={11} strokeWidth={1.8} />
                    ) : undefined
                  }
                >
                  {target.guide.source === 'ai' ? 'AI 搭配建议' : '主菜避重参考'}
                </Badge>
              </div>
              <p className={styles.summaryText}>{target.guide.summary}</p>
              <div className={styles.dishesWrap} aria-label="当日在园菜品速览">
                <span className={styles.dishesLabel}>
                  <UtensilsCrossed size={12} strokeWidth={1.75} aria-hidden="true" />
                  在园已吃：
                </span>
                <div className={styles.dishChips}>
                  {target.guide.servedDishes.map((name, idx) => (
                    <span key={`${name}-${idx}`} className={styles.dishChip}>
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            </section>

            <section className={styles.shouldEatBox} aria-label="回家建议补充">
              <h3 className={styles.listHeading}>🥗 回家建议补充</h3>
              <ul className={styles.adviceList}>
                {target.guide.shouldEat.map((item, idx) => (
                  <li key={`eat-${idx}`} className={styles.adviceItem}>
                    {item}
                  </li>
                ))}
              </ul>
            </section>

            <section className={styles.avoidBox} aria-label="今晚尽量少吃或避重">
              <h3 className={styles.listHeading}>🚫 今晚尽量少吃 / 避重</h3>
              <ul className={styles.adviceList}>
                {target.guide.avoidOrLess.map((item, idx) => (
                  <li key={`avoid-${idx}`} className={styles.adviceItem}>
                    {item}
                  </li>
                ))}
              </ul>
            </section>

            <p className={styles.disclaimer}>
              AI 营养搭配仅供参考，请结合宝宝当日食欲与过敏情况灵活调整。
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
