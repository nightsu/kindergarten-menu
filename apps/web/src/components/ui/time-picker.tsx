import { Clock } from 'lucide-react';
import { useId } from 'react';
import { cn } from '@/lib/cn';
import styles from './time-picker.module.css';

export interface TimePickerProps {
  label?: string;
  value: string;
  onChange: (next: string) => void;
  minuteStep?: number;
  format?: '24h';
  disabled?: boolean;
  className?: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseTime(value: string): { hour: number; minute: number } {
  const [hStr, mStr] = value.split(':');
  const h = Number.parseInt(hStr ?? '0', 10);
  const m = Number.parseInt(mStr ?? '0', 10);
  return {
    hour: Number.isNaN(h) ? 0 : Math.max(0, Math.min(23, h)),
    minute: Number.isNaN(m) ? 0 : Math.max(0, Math.min(59, m)),
  };
}

export function TimePicker({
  label,
  value,
  onChange,
  minuteStep = 15,
  disabled = false,
  className,
}: TimePickerProps) {
  const id = useId();
  const { hour, minute } = parseTime(value);

  const safeStep = Math.max(1, Math.min(30, Math.trunc(minuteStep)));
  const minuteOptions: number[] = [];
  for (let m = 0; m < 60; m += safeStep) {
    minuteOptions.push(m);
  }
  if (!minuteOptions.includes(minute)) {
    minuteOptions.push(minute);
    minuteOptions.sort((a, b) => a - b);
  }

  return (
    <div className={cn(styles.field, className)}>
      {label ? (
        <label htmlFor={`${id}-hour`} className={styles.label}>
          {label}
        </label>
      ) : null}
      <div className={styles.controlRow}>
        <Clock size={14} strokeWidth={2} className={styles.icon} aria-hidden="true" />
        <select
          id={`${id}-hour`}
          aria-label={`${label ?? '时间'}（小时）`}
          disabled={disabled}
          value={hour}
          className={styles.select}
          onChange={(e) => {
            const nextH = Number.parseInt(e.target.value, 10);
            onChange(`${pad2(nextH)}:${pad2(minute)}`);
          }}
        >
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>
              {pad2(h)}
            </option>
          ))}
        </select>
        <span className={styles.colon} aria-hidden="true">
          :
        </span>
        <select
          id={`${id}-minute`}
          aria-label={`${label ?? '时间'}（分钟）`}
          disabled={disabled}
          value={minute}
          className={styles.select}
          onChange={(e) => {
            const nextM = Number.parseInt(e.target.value, 10);
            onChange(`${pad2(hour)}:${pad2(nextM)}`);
          }}
        >
          {minuteOptions.map((m) => (
            <option key={m} value={m}>
              {pad2(m)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
