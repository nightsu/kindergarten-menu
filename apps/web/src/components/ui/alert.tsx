import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import styles from './alert.module.css';

export type AlertTone = 'info' | 'success' | 'warning' | 'danger';

export interface AlertProps {
  tone?: AlertTone;
  title?: string;
  children?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const TONE_META: Record<
  AlertTone,
  { className: string; Icon: typeof Info; role: 'alert' | 'status' }
> = {
  info: { className: styles.toneInfo ?? '', Icon: Info, role: 'status' },
  success: {
    className: styles.toneSuccess ?? '',
    Icon: CheckCircle2,
    role: 'status',
  },
  warning: {
    className: styles.toneWarning ?? '',
    Icon: AlertTriangle,
    role: 'alert',
  },
  danger: { className: styles.toneDanger ?? '', Icon: XCircle, role: 'alert' },
};

export function Alert({
  tone = 'info',
  title,
  children,
  onDismiss,
  className,
}: AlertProps) {
  const { className: toneClass, Icon, role } = TONE_META[tone];

  return (
    <div
      role={role}
      data-lego-alert={tone}
      className={cn(styles.alert, toneClass, className)}
    >
      <span className={styles.iconWrap} aria-hidden="true">
        <Icon size={15} strokeWidth={2} />
      </span>
      <div className={styles.body}>
        {title ? <p className={styles.title}>{title}</p> : null}
        {children ? <div className={styles.content}>{children}</div> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          className={styles.dismissBtn}
          aria-label="关闭提示"
          onClick={onDismiss}
        >
          <X size={15} strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
