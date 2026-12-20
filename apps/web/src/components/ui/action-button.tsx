import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, type ButtonSize, type ButtonVariant } from './button.js';

export interface ActionButtonProps {
  label: string;
  pendingLabel?: string;
  successLabel?: string;
  resetAfterMs?: number;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  className?: string;
  onAction: () => Promise<void> | void;
  onActionError?: (error: unknown) => void;
}

type ActionPhase = 'idle' | 'pending' | 'success';

export function ActionButton({
  label,
  pendingLabel = '处理中…',
  successLabel = '已完成',
  resetAfterMs = 1800,
  variant = 'primary',
  size = 'md',
  disabled = false,
  className,
  onAction,
  onActionError,
}: ActionButtonProps) {
  const [phase, setPhase] = useState<ActionPhase>('idle');
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleClick = async () => {
    if (phase === 'pending' || disabled) {
      return;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPhase('pending');
    try {
      await onAction();
      if (!mountedRef.current) return;
      setPhase('success');
      timerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setPhase('idle');
        }
      }, resetAfterMs);
    } catch (err) {
      if (!mountedRef.current) return;
      setPhase('idle');
      onActionError?.(err);
    }
  };

  const activeVariant: ButtonVariant =
    phase === 'success' ? 'success' : variant;
  const isPending = phase === 'pending';

  return (
    <Button
      type="button"
      variant={activeVariant}
      size={size}
      disabled={disabled}
      aria-disabled={isPending || disabled || undefined}
      aria-busy={isPending || undefined}
      className={className}
      onClick={() => void handleClick()}
    >
      {isPending ? (
        <span
          style={{
            width: '0.9em',
            height: '0.9em',
            borderRadius: '9999px',
            border: '2px solid currentColor',
            borderRightColor: 'transparent',
            flexShrink: 0,
            animation: 'lego-spin 650ms linear infinite',
          }}
          aria-hidden="true"
        />
      ) : null}
      <span role="status" aria-live="polite" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}>
        {phase === 'success' ? (
          <>
            <Check size={15} strokeWidth={2.25} aria-hidden="true" />
            <span>{successLabel}</span>
          </>
        ) : isPending ? (
          <span>{pendingLabel}</span>
        ) : (
          <span>{label}</span>
        )}
      </span>
    </Button>
  );
}
