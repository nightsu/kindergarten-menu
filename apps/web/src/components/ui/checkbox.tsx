import * as RadixCheckbox from '@radix-ui/react-checkbox';
import { Check } from 'lucide-react';
import { useId, type ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/cn';
import styles from './checkbox.module.css';

export interface CheckboxProps
  extends ComponentPropsWithoutRef<typeof RadixCheckbox.Root> {
  label?: string;
}

export function Checkbox({ label, id, className, ...props }: CheckboxProps) {
  const autoId = useId();
  const checkboxId = id ?? autoId;

  return (
    <span className={cn(styles.wrap, className)}>
      <RadixCheckbox.Root id={checkboxId} className={styles.root} {...props}>
        <RadixCheckbox.Indicator className={styles.indicator}>
          <Check size={13} strokeWidth={2.8} aria-hidden="true" />
        </RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      {label ? (
        <label htmlFor={checkboxId} className={styles.label}>
          {label}
        </label>
      ) : null}
    </span>
  );
}
