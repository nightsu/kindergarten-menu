import { useState, type FormEvent } from 'react';
import type { ComplianceConfig } from '@kabu-menu/shared';
import { ComplianceFooter } from './ComplianceFooter.js';
import { submitFamilyPasscode } from '../lib/api.js';

interface FamilyPassGateProps {
  compliance: ComplianceConfig;
  onUnlocked: () => void;
}

export function FamilyPassGate({
  compliance,
  onUnlocked,
}: FamilyPassGateProps) {
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = passcode.trim();
    if (!trimmed) {
      setError('请输入家庭访问口令');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await submitFamilyPasscode(trimmed);
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : '口令验证失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-[560px] flex-col justify-between px-4 py-8">
      <div className="my-auto rounded-2xl border border-line bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2.5">
          <span className="kabu-orange" aria-hidden="true" />
          <div>
            <h1 className="text-[20px] font-bold tracking-tight text-ink">
              宝宝每日食谱
            </h1>
            <p className="text-[13px] text-muted">
              请输入家庭访问口令查看宝宝食谱
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <label
              htmlFor="family-passcode-input"
              className="mb-1.5 block text-[14px] font-medium text-ink"
            >
              家庭访问口令
            </label>
            <input
              id="family-passcode-input"
              type="password"
              autoComplete="current-password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="输入口令或点击群内专属免密链接"
              className="w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-[16px] text-ink outline-none focus:border-accent"
            />
          </div>

          {error ? (
            <p className="rounded-lg border border-alertborder bg-alertbg px-3 py-2 text-[13px] font-medium text-accent">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-accent px-4 py-2.5 text-[15px] font-semibold text-white transition-opacity disabled:opacity-50"
          >
            {submitting ? '正在验证…' : '解锁查看食谱'}
          </button>
        </form>
      </div>

      <ComplianceFooter compliance={compliance} />
    </div>
  );
}
