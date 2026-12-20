import { Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { Theme } from '@/lib/theme';
import styles from './theme-switch.module.css';

export interface ThemeSwitchProps {
  theme: Theme;
  onThemeChange: (next: Theme) => void;
  iconOnly?: boolean;
  label?: string;
  className?: string;
}

export function ThemeSwitch({
  theme,
  onThemeChange,
  iconOnly = false,
  label,
  className,
}: ThemeSwitchProps) {
  const nextTheme: Theme = theme === 'dark' ? 'light' : 'dark';
  const ariaLabel =
    label ?? (theme === 'dark' ? '切换浅色模式' : '切换深色模式');

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={ariaLabel}
      data-theme-switch={theme}
      className={cn(styles.btn, iconOnly && styles.iconOnly, className)}
      onClick={() => onThemeChange(nextTheme)}
    >
      {theme === 'dark' ? (
        <Sun size={15} strokeWidth={2} aria-hidden="true" />
      ) : (
        <Moon size={15} strokeWidth={2} aria-hidden="true" />
      )}
      {!iconOnly ? (
        <span>{theme === 'dark' ? '浅色' : '深色'}</span>
      ) : null}
    </button>
  );
}
