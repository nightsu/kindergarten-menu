import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, type ButtonSize } from './button.js';

export interface CopyButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  iconOnly?: boolean;
  size?: ButtonSize;
  className?: string;
}

export function CopyButton({
  value,
  label = '复制',
  copiedLabel = '已复制',
  iconOnly = false,
  size = 'sm',
  className,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      // Clipboard may be unavailable in insecure contexts
    }
  };

  return (
    <Button
      type="button"
      variant={copied ? 'success' : 'secondary'}
      size={size}
      iconOnly={iconOnly}
      aria-label={copied ? copiedLabel : label}
      className={className}
      onClick={() => void handleCopy()}
    >
      {copied ? (
        <>
          <Check size={14} strokeWidth={2.2} aria-hidden="true" />
          {!iconOnly ? <span>{copiedLabel}</span> : null}
        </>
      ) : (
        <>
          <Copy size={14} strokeWidth={1.9} aria-hidden="true" />
          {!iconOnly ? <span>{label}</span> : null}
        </>
      )}
    </Button>
  );
}
