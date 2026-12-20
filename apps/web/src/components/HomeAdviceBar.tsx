import {
  ChevronRight,
  Home,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog';
import type { ResolvedHomeGuide } from '@kabu-menu/shared';
import { formatShortMonthDay, formatWeekdayCn } from '../lib/url.js';
import { BrickCard } from './BrickCard.js';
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
        data-brick-module="home-advice"
        data-brick-tone="neutral"
        className={[styles.brickBar, styles.barIdle].join(' ')}
        role="status"
        aria-live="polite"
      >
        <div className={styles.barTop}>
          <span className={[styles.tagChip, styles.tagIdle].join(' ')}>
            <Home size={13} strokeWidth={2} aria-hidden="true" />
            <span>回家营养搭档</span>
          </span>
        </div>
        <p className={[styles.headline, styles.headlineIdle].join(' ')}>
          {loading
            ? '正在同步今日在园食谱与回家搭配建议…'
            : '当日暂无在园食谱记录，无需避重参考'}
        </p>
      </div>
    );
  }

  const isAi = target.guide.source === 'ai';
  const tone = isAi ? 'green' : 'yellow';
  const dateLabel = `${formatShortMonthDay(target.date)} ${formatWeekdayCn(target.weekday)}`;
  const dialogTitle = target.isTonightMode
    ? `今晚回家吃啥 · ${dateLabel}`
    : `回家营养搭档 · ${dateLabel}`;

  return (
    <>
      <button
        type="button"
        data-brick-module="home-advice"
        data-brick-tone={tone}
        className={[
          styles.brickBar,
          styles.barInteractive,
          isAi ? styles.barGreen : styles.barYellow,
        ].join(' ')}
        onClick={() => onOpenChange(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          target.isTonightMode
            ? `今晚回家吃啥（${formatWeekdayCn(target.weekday)}放学）：${target.guide.headline}`
            : `回家营养搭档：${target.guide.headline}`
        }
      >
        <span className={styles.studs} aria-hidden="true">
          <span className={styles.stud} />
          <span className={styles.stud} />
        </span>

        <div className={styles.barTop}>
          <span
            className={[
              styles.tagChip,
              isAi ? styles.tagGreen : styles.tagYellow,
            ].join(' ')}
          >
            <Home size={13} strokeWidth={2} aria-hidden="true" />
            <span>
              {target.isTonightMode ? (
                <>
                  今晚回家吃啥
                  <span className={styles.tagSuffix}>
                    {`（${formatWeekdayCn(target.weekday)}放学）`}
                  </span>
                </>
              ) : (
                '回家营养搭档'
              )}
            </span>
          </span>

          <span className={styles.actionChip}>
            <span>{target.isTonightMode ? '查看' : '详情'}</span>
            <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
          </span>
        </div>

        <p className={styles.headline}>{target.guide.headline}</p>
      </button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          title={dialogTitle}
          description="根据当日在园食谱生成的放学加餐与晚餐搭配参考"
        >
          <div className={styles.modalBody}>
            <BrickCard
              as="section"
              tone="blue"
              studs={3}
              variant="compact"
              header={
                <div className={styles.modalBrickHead}>
                  <span className={styles.modalBrickTitle}>
                    📊 今日在园营养速览
                  </span>
                  <span className={styles.modalBrickBadge}>
                    {isAi ? (
                      <>
                        <Sparkles size={11} strokeWidth={2} aria-hidden="true" />
                        <span>AI 搭配建议</span>
                      </>
                    ) : (
                      '主菜避重参考'
                    )}
                  </span>
                </div>
              }
            >
              <p className={styles.summaryText}>{target.guide.summary}</p>
              <div className={styles.dishesWrap} aria-label="当日在园菜品速览">
                <span className={styles.dishesLabel}>
                  <UtensilsCrossed size={12} strokeWidth={1.85} aria-hidden="true" />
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
            </BrickCard>

            <BrickCard
              as="section"
              tone="green"
              studs={3}
              variant="compact"
              header={
                <span className={styles.modalBrickTitle}>🥗 回家建议补充</span>
              }
            >
              <ul className={styles.adviceList}>
                {target.guide.shouldEat.map((item, idx) => (
                  <li key={`eat-${idx}`} className={styles.adviceItem}>
                    {item}
                  </li>
                ))}
              </ul>
            </BrickCard>

            <BrickCard
              as="section"
              tone="yellow"
              studs={3}
              variant="compact"
              header={
                <span className={styles.modalBrickTitle}>
                  🚫 今晚尽量少吃 / 避重
                </span>
              }
            >
              <ul className={styles.adviceList}>
                {target.guide.avoidOrLess.map((item, idx) => (
                  <li key={`avoid-${idx}`} className={styles.adviceItem}>
                    {item}
                  </li>
                ))}
              </ul>
            </BrickCard>

            <p className={styles.disclaimer}>
              AI 营养搭配仅供参考，请结合宝宝当日食欲与过敏情况灵活调整。
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
