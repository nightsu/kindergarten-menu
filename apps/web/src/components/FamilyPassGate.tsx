import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/arc/alert/alert';
import { Button } from '@/components/arc/button/button';
import { PasswordField } from '@/components/arc/password-field/password-field';
import { ThemeSwitch } from '@/components/arc/theme-switch/theme-switch';
import type { ComplianceConfig } from '@kabu-menu/shared';
import { submitFamilyPasscode } from '../lib/api.js';
import { useAppTheme } from '../lib/theme.js';
import { ComplianceFooter } from './ComplianceFooter.js';
import { PixelRobotMark } from './PixelRobotMark.js';
import styles from './FamilyPassGate.module.css';

interface FamilyPassGateProps {
  compliance: ComplianceConfig;
  onUnlocked: () => void;
}

export function FamilyPassGate({
  compliance,
  onUnlocked,
}: FamilyPassGateProps) {
  const { theme, setTheme } = useAppTheme();
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = passcode.trim();
    if (!trimmed) {
      setError('请输入家庭访问口令后再解锁');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await submitFamilyPasscode(trimmed);
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : '口令验证失败，请核对后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.shell}>
      <main className={styles.card}>
        <div className={styles.header}>
          <div className={styles.brand}>
            <PixelRobotMark size={36} />
            <div>
              <h1 className={styles.title}>宝宝每日食谱</h1>
              <p className={styles.subtitle}>输入家庭访问口令查看本周菜单</p>
            </div>
          </div>
          <ThemeSwitch
            theme={theme}
            iconOnly
            label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            onThemeChange={(next) => {
              if (!document.startViewTransition) {
                setTheme(next);
                return;
              }
              document.startViewTransition(() => setTheme(next));
            }}
          />
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className={styles.form}>
          <PasswordField
            label="家庭访问口令"
            autoComplete="current-password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="输入口令，或直接点群内专属免密链接"
            messages={{
              showPassword: '显示口令',
              hidePassword: '隐藏口令',
            }}
          />

          {error ? (
            <Alert tone="danger" title="无法解锁">
              {error}
            </Alert>
          ) : null}

          <Button type="submit" size="lg" loading={submitting}>
            解锁查看食谱
          </Button>
        </form>
      </main>

      <ComplianceFooter compliance={compliance} />
    </div>
  );
}
