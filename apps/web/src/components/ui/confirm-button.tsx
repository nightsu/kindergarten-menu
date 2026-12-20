import { AlertCircle, Check } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Button, type ButtonSize } from './button.js';
import styles from './confirm-button.module.css';

export interface ConfirmButtonProps {
  label: string;
  prompt?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  pendingLabel?: string;
  doneLabel?: string;
  errorLabel?: string;
  tone?: 'danger' | 'primary';
  size?: ButtonSize;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
  onConfirm: () => Promise<void> | void;
  onError?: (error: unknown) => void;
}

type ConfirmPhase = 'idle' | 'confirming' | 'pending' | 'done' | 'error';

export function ConfirmButton({
  label,
  prompt = '确认执行？',
  confirmLabel = '确认',
  cancelLabel = '取消',
  pendingLabel = '处理中…',
  doneLabel = '已完成',
  errorLabel = '操作失败，点击重试',
  tone = 'danger',
  size = 'sm',
  icon,
  disabled = false,
  className,
  onConfirm,
  onError,
}: ConfirmButtonProps) {
  const [phase, setPhase] = useState<ConfirmPhase>('idle');
  const wrapRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (phase !== 'confirming') {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (wrapRef.current && target && !wrapRef.current.contains(target)) {
        setPhase('idle');
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPhase('idle');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [phase]);

  const scheduleReset = (delayMs: number) => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setPhase('idle');
      }
    }, delayMs);
  };

  const handleConfirm = async () => {
    setPhase('pending');
    try {
      await onConfirm();
      if (!mountedRef.current) return;
      setPhase('done');
      scheduleReset(1200);
    } catch (err) {
      if (!mountedRef.current) return;
      onError?.(err);
      setPhase('error');
      scheduleReset(2600);
    }
  };

  if (phase === 'confirming' || phase === 'pending') {
    return (
      <div
        ref={wrapRef}
        role="group"
        aria-label={prompt}
        className={cn(styles.confirmWrap, className)}
      >
        <span className={styles.prompt}>{prompt}</span>
        <Button
          type="button"
          variant={tone === 'danger' ? 'danger' : 'primary'}
          size="sm"
          loading={phase === 'pending'}
          onClick={() => void handleConfirm()}
        >
          {phase === 'pending' ? pendingLabel : confirmLabel}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={phase === 'pending'}
          onClick={() => setPhase('idle')}
        >
          {cancelLabel}
        </Button>
      </div>
    );
  }

  if (phase === 'done') {
    return (
      <Button
        type="button"
        variant="success"
        size={size}
        disabled
        className={className}
      >
        <Check size={14} strokeWidth={2.2} aria-hidden="true" />
        <span>{doneLabel}</span>
      </Button>
    );
  }

  if (phase === 'error') {
    return (
      <Button
        type="button"
        variant="danger"
        size={size}
        disabled={disabled}
        className={className}
        onClick={() => {
          if (resetTimerRef.current !== null) {
            window.clearTimeout(resetTimerRef.current);
            resetTimerRef.current = null;
          }
          setPhase('confirming');
        }}
      >
        <AlertCircle size={14} strokeWidth={2.2} aria-hidden="true" />
        <span role="alert">{errorLabel}</span>
      </Button>
    );
  }

  return (
    <Button
      type="button"
      variant="secondary"
      size={size}
      disabled={disabled}
      className={className}
      onClick={() => setPhase('confirming')}
    >
      {icon ? (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span>{label}</span>
    </Button>
  );
}
