import { cn } from '@/lib/cn';
import styles from './usage-meter.module.css';

export interface UsageMeterSegment {
  id: string;
  label: string;
  value: number;
}

export interface UsageMeterProps {
  label: string;
  limit: number;
  segments: readonly UsageMeterSegment[];
  unit?: string;
  decimals?: number;
  freeLabel?: string;
  overLabel?: string;
  className?: string;
}

export function UsageMeter({
  label,
  limit,
  segments,
  unit = '',
  decimals = 0,
  freeLabel = '剩余',
  overLabel = '超出',
  className,
}: UsageMeterProps) {
  const used = segments.reduce((sum, seg) => sum + Math.max(0, seg.value), 0);
  const safeLimit = Math.max(1, limit);
  const ratio = Math.min(1, used / safeLimit);
  const isOver = used > limit;
  const remaining = Math.abs(limit - used);
  const fmt = (n: number) =>
    decimals > 0 ? n.toFixed(decimals) : String(Math.round(n));

  return (
    <div
      className={cn(styles.meter, className)}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={used}
    >
      <div className={styles.header}>
        <span className={styles.label}>{label}</span>
        <span className={styles.summary}>
          {`${fmt(used)} / ${fmt(limit)}${unit}`}
        </span>
      </div>
      <div className={styles.track} aria-hidden="true">
        <div
          className={cn(styles.fill, isOver && styles.fillOver)}
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
      <div className={styles.meta}>
        <span>{`${segments[0]?.label ?? '已用'} ${fmt(used)}${unit}`}</span>
        <span>
          {`${isOver ? overLabel : freeLabel} ${fmt(remaining)}${unit}`}
        </span>
      </div>
    </div>
  );
}
