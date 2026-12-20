import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './button.js';
import styles from './date-picker.module.css';

export interface DatePickerProps {
  label?: string;
  description?: string;
  locale?: string;
  showToday?: boolean;
  value?: Date | null;
  onChange: (date: Date | null) => void;
  className?: string;
}

const WEEKDAYS_CN = ['一', '二', '三', '四', '五', '六', '日'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function startOfMondayWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return d;
}

function isWithinMonFri(day: Date, selected: Date | null): boolean {
  if (!selected) return false;
  const monday = startOfMondayWeek(selected);
  const diff = Math.round(
    (new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime() -
      monday.getTime()) /
      86_400_000,
  );
  return diff >= 0 && diff <= 4;
}

export function DatePicker({
  label,
  description,
  showToday = true,
  value,
  onChange,
  className,
}: DatePickerProps) {
  const baseDate = value ?? new Date();
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(baseDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(baseDate.getMonth());
  const fieldRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const descId = description ? `${id}-desc` : undefined;
  const valueTime = value ? value.getTime() : null;

  useEffect(() => {
    if (valueTime === null) {
      return;
    }
    const synced = new Date(valueTime);
    setViewYear(synced.getFullYear());
    setViewMonth(synced.getMonth());
  }, [valueTime]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (fieldRef.current && target && !fieldRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const cells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(viewYear, viewMonth, 1 - startOffset);
    const result: Array<{ date: Date; outside: boolean }> = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + i,
      );
      result.push({ date: d, outside: d.getMonth() !== viewMonth });
    }
    return result;
  }, [viewYear, viewMonth]);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const handlePick = (d: Date) => {
    onChange(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setOpen(false);
  };

  return (
    <div ref={fieldRef} className={cn(styles.field, className)}>
      {label ? (
        <label htmlFor={id} className={styles.label}>
          {label}
        </label>
      ) : null}

      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-describedby={descId}
        className={styles.trigger}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{value ? formatYmd(value) : '选择日期'}</span>
        <Calendar size={15} strokeWidth={2} aria-hidden="true" />
      </button>

      {open ? (
        <div
          className={styles.calendar}
          role="dialog"
          aria-label={label ?? '选择日期'}
        >
          <div className={styles.calHeader}>
            <button
              type="button"
              className={styles.navBtn}
              aria-label="上个月"
              onClick={() => stepMonth(-1)}
            >
              <ChevronLeft size={15} strokeWidth={2} aria-hidden="true" />
            </button>
            <span className={styles.monthLabel}>
              {viewYear} 年 {viewMonth + 1} 月
            </span>
            <button
              type="button"
              className={styles.navBtn}
              aria-label="下个月"
              onClick={() => stepMonth(1)}
            >
              <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          <div className={styles.weekdays} aria-hidden="true">
            {WEEKDAYS_CN.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>

          <div className={styles.grid}>
            {cells.map(({ date, outside }) => {
              const selected = value ? sameDay(date, value) : false;
              const inWeek = isWithinMonFri(date, value ?? null);
              return (
                <button
                  key={formatYmd(date)}
                  type="button"
                  aria-label={formatYmd(date)}
                  aria-pressed={selected}
                  className={cn(
                    styles.dayCell,
                    outside && styles.dayOutside,
                    inWeek && !selected && styles.dayInWeek,
                    selected && styles.daySelected,
                  )}
                  onClick={() => handlePick(date)}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>

          <div className={styles.calFooter}>
            {showToday ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handlePick(new Date())}
              >
                今天
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setOpen(false)}
            >
              收起
            </Button>
          </div>
        </div>
      ) : null}

      {description ? (
        <p id={descId} className={styles.description}>
          {description}
        </p>
      ) : null}
    </div>
  );
}
