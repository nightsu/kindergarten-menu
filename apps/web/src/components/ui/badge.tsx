import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import styles from './badge.module.css';

export type BadgeTone = 'neutral' | 'success' | 'info' | 'warning' | 'danger';
export type BadgeColor = 'teal' | 'sky' | 'orchid' | 'violet' | 'rose' | 'amber';
export type BadgeSize = 'sm' | 'md' | 'lg';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  color?: BadgeColor;
  size?: BadgeSize;
  pill?: boolean;
  outline?: boolean;
  dot?: boolean;
  icon?: ReactNode;
}

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: styles.toneNeutral ?? '',
  success: styles.toneSuccess ?? '',
  info: styles.toneInfo ?? '',
  warning: styles.toneWarning ?? '',
  danger: styles.toneDanger ?? '',
};

const COLOR_CLASS: Record<BadgeColor, string> = {
  teal: styles.colorTeal ?? '',
  sky: styles.colorSky ?? '',
  orchid: styles.colorOrchid ?? '',
  violet: styles.colorViolet ?? '',
  rose: styles.colorRose ?? '',
  amber: styles.colorAmber ?? '',
};

export function Badge({
  tone = 'neutral',
  color,
  size = 'md',
  pill = false,
  outline = false,
  dot = false,
  icon,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      data-lego-badge={color ?? tone}
      className={cn(
        styles.badge,
        color ? COLOR_CLASS[color] : TONE_CLASS[tone],
        size === 'sm' && styles.sm,
        size === 'lg' && styles.lg,
        pill && styles.pill,
        outline && styles.outline,
        className,
      )}
      {...rest}
    >
      {dot ? <span className={styles.dot} aria-hidden="true" /> : null}
      {icon ? (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}
