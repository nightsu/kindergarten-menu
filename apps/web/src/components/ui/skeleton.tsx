import { cn } from '@/lib/cn';
import styles from './empty-skeleton.module.css';

export interface SkeletonProps {
  avatar?: boolean;
  lines?: number;
  label?: string;
  className?: string;
}

export function Skeleton({
  avatar = false,
  lines = 3,
  label = '正在加载',
  className,
}: SkeletonProps) {
  const count = Math.max(1, Math.min(8, Math.trunc(lines)));

  return (
    <div role="status" aria-label={label} className={cn(styles.skeleton, className)}>
      <span className={styles.srOnly}>{label}</span>
      {avatar ? <span className={styles.avatar} aria-hidden="true" /> : null}
      <div className={styles.lines} aria-hidden="true">
        {Array.from({ length: count }).map((_, idx) => (
          <span
            key={idx}
            className={cn(
              styles.line,
              idx === count - 1 && count > 1 && styles.lineShort,
              idx === 0 && count > 2 && styles.lineMedium,
            )}
          />
        ))}
      </div>
    </div>
  );
}
