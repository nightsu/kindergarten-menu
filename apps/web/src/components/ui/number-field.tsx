import { Minus, Plus } from 'lucide-react';
import { useId } from 'react';
import { cn } from '@/lib/cn';
import styles from './field.module.css';

export interface NumberFieldProps {
  label?: string;
  description?: string;
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  limitHint?: boolean;
  disabled?: boolean;
  className?: string;
}

export function NumberField({
  label,
  description,
  value,
  onValueChange,
  min = Number.MIN_SAFE_INTEGER,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  suffix,
  limitHint = false,
  disabled = false,
  className,
}: NumberFieldProps) {
  const inputId = useId();
  const descId = description ? `${inputId}-desc` : undefined;

  const clamp = (next: number) => Math.max(min, Math.min(max, next));

  return (
    <div className={cn(styles.field, className)}>
      {label ? (
        <label htmlFor={inputId} className={styles.label}>
          {label}
        </label>
      ) : null}
      <div className={styles.stepper}>
        <button
          type="button"
          className={styles.stepBtn}
          aria-label={`减少${label ?? '数值'}`}
          disabled={disabled || value <= min}
          onClick={() => onValueChange(clamp(value - step))}
        >
          <Minus size={15} strokeWidth={2.1} aria-hidden="true" />
        </button>
        <span className={styles.stepValueWrap}>
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={value}
            aria-describedby={descId}
            className={styles.stepInput}
            onChange={(e) => {
              const parsed = Number.parseInt(e.target.value, 10);
              if (!Number.isNaN(parsed)) {
                onValueChange(clamp(parsed));
              }
            }}
          />
          {suffix ? <span className={styles.stepSuffix}>{suffix}</span> : null}
        </span>
        <button
          type="button"
          className={styles.stepBtn}
          aria-label={`增加${label ?? '数值'}`}
          disabled={disabled || value >= max}
          onClick={() => onValueChange(clamp(value + step))}
        >
          <Plus size={15} strokeWidth={2.1} aria-hidden="true" />
        </button>
      </div>
      {description ? (
        <p id={descId} className={styles.description}>
          {description}
        </p>
      ) : limitHint && Number.isFinite(min) && Number.isFinite(max) ? (
        <p className={styles.description}>
          范围：{min} – {max}
        </p>
      ) : null}
    </div>
  );
}
