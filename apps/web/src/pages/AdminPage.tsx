import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  getLogicalAdminTargetMonday,
  type AdminBootstrapResponse,
  type MenuWeek,
  type PublicSettings,
} from '@kabu-menu/shared';
import { AdminSettingsPanel } from '../components/AdminSettingsPanel.js';
import { AdminWeekEditor } from '../components/AdminWeekEditor.js';
import {
  AdminApiError,
  fetchAdminBootstrap,
  fetchAdminSession,
  loginAdmin,
  logoutAdmin,
  rollbackAdminWeek,
  saveAdminSettings,
  saveAdminWeek,
} from '../lib/admin-api.js';

type AdminTab = 'weeks' | 'settings';

export default function AdminPage() {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [bootstrap, setBootstrap] = useState<AdminBootstrapResponse | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<AdminTab>('weeks');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [savingWeek, setSavingWeek] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [notice, setNotice] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);

  const loadBootstrap = useCallback(async () => {
    const data = await fetchAdminBootstrap();
    setBootstrap(data);
    document.title = `管理后台 · ${data.settings.siteTitle}`;
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const session = await fetchAdminSession();
        if (!active) {
          return;
        }
        setAuthenticated(session.authenticated);
        if (session.authenticated) {
          await loadBootstrap();
        }
      } catch (err) {
        if (active) {
          setLoginError(
            err instanceof Error ? err.message : '检查登录状态失败',
          );
        }
      } finally {
        if (active) {
          setChecking(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [loadBootstrap]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setLoginError('请输入管理员密码');
      return;
    }
    setLoggingIn(true);
    setLoginError(null);
    try {
      await loginAdmin(password);
      setPassword('');
      setAuthenticated(true);
      await loadBootstrap();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 429) {
        const waitHint = err.retryAfterSeconds
          ? `（请等待约 ${Math.ceil(err.retryAfterSeconds / 60)} 分钟后重试）`
          : '';
        setLoginError(`${err.message}${waitHint}`);
      } else {
        setLoginError(err instanceof Error ? err.message : '登录失败');
      }
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logoutAdmin(false);
    setAuthenticated(false);
    setBootstrap(null);
    setNotice(null);
  };

  const handleSaveWeek = async (week: MenuWeek) => {
    setSavingWeek(true);
    setNotice(null);
    try {
      const saved = await saveAdminWeek(week);
      await loadBootstrap();
      setNotice({
        type: 'ok',
        text: `已保存并发布 ${saved.week.weekStart} 周食谱（v${saved.revision}）`,
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : '保存失败',
      });
    } finally {
      setSavingWeek(false);
    }
  };

  const handleRollbackWeek = async (weekStart: string) => {
    setRollingBack(true);
    setNotice(null);
    try {
      const restored = await rollbackAdminWeek(weekStart);
      await loadBootstrap();
      setEditorVersion((v) => v + 1);
      setNotice({
        type: 'ok',
        text: `已回滚 ${weekStart} 至 v${restored.revision}`,
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : '回滚失败',
      });
    } finally {
      setRollingBack(false);
    }
  };

  const handleSaveSettings = async (settings: PublicSettings) => {
    setSavingSettings(true);
    setNotice(null);
    try {
      await saveAdminSettings(settings);
      await loadBootstrap();
      setNotice({ type: 'ok', text: '站点设置已保存并生效' });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : '保存设置失败',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  if (checking) {
    return (
      <div className="mx-auto flex min-h-screen max-w-[680px] flex-col px-4 py-8">
        <div className="rounded-2xl border border-line bg-card p-6 text-center text-[15px] text-muted">
          正在检查管理员会话…
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="mx-auto flex min-h-screen max-w-[440px] flex-col justify-center px-4 py-8">
        <div className="rounded-2xl border border-line bg-card p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="kabu-orange" aria-hidden="true" />
            <div>
              <h1 className="text-[20px] font-bold text-ink">食谱管理后台</h1>
              <p className="text-[13px] text-muted">请使用管理员密码登录</p>
            </div>
          </div>

          <form onSubmit={(e) => void handleLogin(e)} className="space-y-3">
            <div>
              <label
                htmlFor="admin-password"
                className="mb-1 block text-[14px] font-medium text-ink"
              >
                管理员密码
              </label>
              <input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                className="w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-[16px] text-ink outline-none focus:border-accent"
              />
            </div>

            {loginError ? (
              <p className="rounded-lg border border-alertborder bg-alertbg px-3 py-2 text-[13px] font-medium text-accent">
                {loginError}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full rounded-xl bg-accent px-4 py-2.5 text-[15px] font-semibold text-white transition-opacity disabled:opacity-50"
            >
              {loggingIn ? '登录中…' : '登录管理后台'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="mx-auto flex min-h-screen max-w-[680px] flex-col px-4 py-8">
        <div className="rounded-2xl border border-line bg-card p-6 text-center text-[15px] text-muted">
          正在加载管理后台数据…
        </div>
      </div>
    );
  }

  const initialMonday = getLogicalAdminTargetMonday(bootstrap.serverTime);

  return (
    <div className="mx-auto flex min-h-screen max-w-[720px] flex-col px-4 pb-10 pt-5">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="kabu-orange" aria-hidden="true" />
          <div>
            <h1 className="text-[20px] font-bold text-ink">
              食谱管理后台 · {bootstrap.settings.siteTitle}
            </h1>
            <p className="text-[12px] text-muted">
              手动录入 / 版本回滚 / 站点与家庭口令设置
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/"
            className="rounded-full border border-line bg-card px-3 py-1.5 text-[13px] font-medium text-ink hover:border-accent"
          >
            查看首页
          </a>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="rounded-full border border-line bg-card px-3 py-1.5 text-[13px] font-medium text-muted hover:border-accent hover:text-accent"
          >
            退出登录
          </button>
        </div>
      </header>

      <nav className="mb-4 flex gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('weeks')}
          className={`rounded-xl px-4 py-2 text-[14px] font-semibold ${
            activeTab === 'weeks'
              ? 'bg-accent text-white'
              : 'border border-line bg-card text-ink'
          }`}
        >
          周食谱管理
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`rounded-xl px-4 py-2 text-[14px] font-semibold ${
            activeTab === 'settings'
              ? 'bg-accent text-white'
              : 'border border-line bg-card text-ink'
          }`}
        >
          站点与分享设置
        </button>
      </nav>

      {notice ? (
        <div
          className={`mb-4 rounded-xl border px-3.5 py-2.5 text-[14px] font-medium ${
            notice.type === 'ok'
              ? 'border-line bg-warmbg text-warmtext'
              : 'border-alertborder bg-alertbg text-accent'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {activeTab === 'weeks' ? (
        <AdminWeekEditor
          key={editorVersion}
          initialMonday={initialMonday}
          publishedWeeks={bootstrap.weeks}
          saving={savingWeek}
          rollingBack={rollingBack}
          onSave={handleSaveWeek}
          onRollback={handleRollbackWeek}
        />
      ) : (
        <AdminSettingsPanel
          settings={bootstrap.settings}
          familyPassEnabled={bootstrap.familyPassEnabled}
          familyShareUrl={bootstrap.familyShareUrl}
          saving={savingSettings}
          onSave={handleSaveSettings}
        />
      )}
    </div>
  );
}
