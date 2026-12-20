import * as RadixDialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import styles from './dialog.module.css';

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;

export interface DialogContentProps
  extends Omit<
    ComponentPropsWithoutRef<typeof RadixDialog.Content>,
    'title'
  > {
  title: string;
  description?: string;
  className?: string;
  children: ReactNode;
}

export function DialogContent({
  title,
  description,
  className,
  children,
  ...rest
}: DialogContentProps) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className={styles.overlay}>
        <RadixDialog.Content
          aria-describedby={description ? undefined : rest['aria-describedby']}
          className={cn(styles.content, className)}
          {...rest}
        >
          <div className={styles.header}>
            <div className={styles.headerCopy}>
              <RadixDialog.Title className={styles.title}>
                {title}
              </RadixDialog.Title>
              {description ? (
                <RadixDialog.Description className={styles.description}>
                  {description}
                </RadixDialog.Description>
              ) : null}
            </div>
            <RadixDialog.Close asChild>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label="关闭弹窗"
              >
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </RadixDialog.Close>
          </div>
          <div className={styles.body}>{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Overlay>
    </RadixDialog.Portal>
  );
}
