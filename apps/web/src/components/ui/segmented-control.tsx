import { useRef, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';
import styles from './segmented-control.module.css';

export interface SegmentedOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SegmentedControlProps {
  label?: string;
  options: readonly SegmentedOption[];
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
}

export function SegmentedControl({
  label,
  options,
  value,
  onValueChange,
  className,
}: SegmentedControlProps) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabledIndices = options
    .map((opt, idx) => (!opt.disabled ? idx : -1))
    .filter((idx) => idx >= 0);
  const selectedIndex = options.findIndex(
    (opt) => opt.value === value && !opt.disabled,
  );
  const activeTabStopIndex =
    selectedIndex >= 0 ? selectedIndex : (enabledIndices[0] ?? -1);

  const moveFocus = (nextIdx: number) => {
    const nextOption = options[nextIdx];
    if (!nextOption || nextOption.disabled) {
      return;
    }
    onValueChange(nextOption.value);
    buttonRefs.current[nextIdx]?.focus();
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    if (enabledIndices.length === 0) {
      return;
    }
    const pos = enabledIndices.indexOf(currentIndex);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const nextPos = pos >= 0 ? (pos + 1) % enabledIndices.length : 0;
      moveFocus(enabledIndices[nextPos]!);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prevPos =
        pos >= 0
          ? (pos - 1 + enabledIndices.length) % enabledIndices.length
          : enabledIndices.length - 1;
      moveFocus(enabledIndices[prevPos]!);
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveFocus(enabledIndices[0]!);
    } else if (event.key === 'End') {
      event.preventDefault();
      moveFocus(enabledIndices[enabledIndices.length - 1]!);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(styles.track, className)}
    >
      {options.map((opt, index) => {
        const checked = opt.value === value;
        const isTabStop = index === activeTabStopIndex;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={opt.disabled ? -1 : isTabStop ? 0 : -1}
            disabled={opt.disabled}
            className={styles.option}
            onClick={() => onValueChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedControl;
