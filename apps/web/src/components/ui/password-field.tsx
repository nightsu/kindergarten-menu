import { Eye, EyeOff } from 'lucide-react';
import { forwardRef, useId, useState, type InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import styles from './field.module.css';

export interface PasswordFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
  description?: string;
  error?: string;
  messages?: {
    showPassword?: string;
    hidePassword?: string;
  };
}

export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  function PasswordField(
    { label, description, error, messages, id, className, ...rest },
    ref,
  ) {
    const [visible, setVisible] = useState(false);
    const autoId = useId();
    const inputId = id ?? autoId;
    const descId = description ? `${inputId}-desc` : undefined;
    const errId = error ? `${inputId}-err` : undefined;
    const showLabel = messages?.showPassword ?? '显示密码';
    const hideLabel = messages?.hidePassword ?? '隐藏密码';

    return (
      <div className={cn(styles.field, className)}>
        {label ? (
          <label htmlFor={inputId} className={styles.label}>
            {label}
          </label>
        ) : null}
        <div className={styles.inputWrap}>
          <input
            ref={ref}
            id={inputId}
            type={visible ? 'text' : 'password'}
            aria-invalid={error ? true : undefined}
            aria-describedby={
              [descId, errId].filter(Boolean).join(' ') || undefined
            }
            className={cn(
              styles.input,
              styles.inputWithToggle,
              error && styles.inputError,
            )}
            {...rest}
          />
          <button
            type="button"
            className={styles.toggleBtn}
            aria-label={visible ? hideLabel : showLabel}
            aria-pressed={visible}
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? (
              <EyeOff size={16} strokeWidth={1.9} aria-hidden="true" />
            ) : (
              <Eye size={16} strokeWidth={1.9} aria-hidden="true" />
            )}
          </button>
        </div>
        {description ? (
          <p id={descId} className={styles.description}>
            {description}
          </p>
        ) : null}
        {error ? (
          <p id={errId} className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  },
);
