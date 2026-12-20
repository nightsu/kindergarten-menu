import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import styles from './button-group.module.css';

export interface ButtonGroupItem {
  id: string;
  label: string;
  content?: ReactNode;
  icon?: ReactNode;
  iconOnly?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ButtonGroupProps {
  label: string;
  size?: 'sm' | 'md';
  items: readonly ButtonGroupItem[];
  className?: string;
}

export function ButtonGroup({
  label,
  size = 'md',
  items,
  className,
}: ButtonGroupProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(styles.group, size === 'sm' && styles.sm, className)}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-label={item.label}
          title={item.label}
          disabled={item.disabled}
          className={cn(styles.item, item.iconOnly && styles.iconOnly)}
          onClick={item.onSelect}
        >
          {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
          {!item.iconOnly ? (item.content ?? <span>{item.label}</span>) : null}
        </button>
      ))}
    </div>
  );
}
