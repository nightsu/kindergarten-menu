import { ExternalLink, LogOut } from 'lucide-react';
import {
  Component,
  useCallback,
  useEffect,
  useState,
  type ErrorInfo,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { PasswordField } from '@/components/arc/password-field/password-field';
import { Skeleton } from '@/components/arc/skeleton/skeleton';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/arc/tabs/tabs';
import { ThemeSwitch } from '@/components/arc/theme-switch/theme-switch';
import type {
  AdminBootstrapResponse,
  AdminDraftsListResponse,
  MenuDraftResponse,
  MenuWeek,
  PublicSettings,
  PushDispatchResponse,
  PushSettings,
} from '@kabu-menu/shared';
import { AdminMenusTab } from '../components/AdminMenusTab.js';
import { AdminPreferencesTab } from '../components/AdminPreferencesTab.js';
import { PixelRobotMark } from '../components/PixelRobotMark.js';
import {
  AdminApiError,
  deleteAdminDraft,
  deleteAdminWeek,
  fetchAdminBootstrap,
  fetchAdminDrafts,
  fetchAdminSession,
  generateAdminHomeAdvice,
  loginAdmin,
  logoutAdmin,
  parseMenuImageToDraft,
  publishAdminDraft,
  saveAdminPushSettings,
  saveAdminSettings,
  saveAdminWeek,
  sendAdminTestPush,
} from '../lib/admin-api.js';
import { useAppTheme } from '../lib/theme.js';
import styles from './AdminPage.module.css';

type AdminTab = 'menus' | 'preferences';

interface AdminErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
}

interface AdminErrorBoundaryState {
  error: Error | null;
}

class AdminSectionErrorBoundary extends Component<
  AdminErrorBoundaryProps,
  AdminErrorBoundaryState
> {
  override state: AdminErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AdminErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Admin section render error:', error, info);
  }

  private handleReset = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  override render() {
    if (this.state.error) {
      return (
        <div className={styles.errorRecovery}>
          <Alert tone="danger" title="当前后台模块渲染出现异常">
            {this.state.error.message || '请点击下方按钮重新加载后台数据。'}
          </Alert>
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={this.handleReset}
            >
              重新加载当前模块
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function formatPushDispatchSummary(
  dispatch: PushDispatchResponse | null | undefined,
): string {
  if (!dispatch) {
    return '';
  }
  const summary = dispatch.results
    .map(
      (r) =>
        `${r.channel === 'bark' ? 'Bark' : 'WxPusher'}: ${r.ok ? '成功' : r.skipped ? '跳过' : '失败'}`,
    )
    .join(' / ');
  return `，立即推送结果：${summary}`;
}

export default function AdminPage() {
  const { theme, setTheme } = useAppTheme();
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [bootstrap, setBootstrap] = useState<AdminBootstrapResponse | null>(
    null,
  );
  const [draftsData, setDraftsData] = useState<AdminDraftsListResponse | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<AdminTab>('menus');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [sendingTestPush, setSendingTestPush] = useState(false);
  const [lastTestResult, setLastTestResult] =
    useState<PushDispatchResponse | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'warning' | 'danger';
    title: string;
    text: string;
  } | null>(null);

  const loadBootstrap = useCallback(async () => {
    const [data, drafts] = await Promise.all([
      fetchAdminBootstrap(),
      fetchAdminDrafts().catch(() => null),
    ]);
    setBootstrap(data);
    if (drafts) {
      setDraftsData(drafts);
    }
    document.title = `食谱管理后台 - ${data.settings.siteTitle}`;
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
            err instanceof Error ? err.message : '检查登录状态失败，请刷新重试',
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
      setLoginError('请输入管理员密码后再登录');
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
          ? ` (请等待约 ${Math.ceil(err.retryAfterSeconds / 60)} 分钟后重试)`
          : '';
        setLoginError(`${err.message}${waitHint}`);
      } else {
        setLoginError(
          err instanceof Error ? err.message : '密码验证失败，请核对后重试',
        );
      }
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logoutAdmin(false);
    setAuthenticated(false);
    setBootstrap(null);
    setDraftsData(null);
    setNotice(null);
  };

  const handleUploadAndParse = async (params: {
    blob: Blob;
    filename: string;
  }): Promise<MenuDraftResponse | null> => {
    setNotice(null);
    try {
      const result = await parseMenuImageToDraft(params);
      const latestDrafts = await fetchAdminDrafts();
      setDraftsData(latestDrafts);
      if (result.adviceWarning) {
        setNotice({
          tone: 'warning',
          title: 'AI 识图完成（回家建议待补齐）',
          text: result.adviceWarning,
        });
      } else {
        setNotice({
          tone: 'success',
          title: 'AI 视觉识别完成',
          text: `已由 ${result.draft.modelUsed} 识别归属周 ${result.draft.targetWeekStart} 并生成回家营养建议，请在下方确认发布。`,
        });
      }
      return result.draft;
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return null;
      }
      setNotice({
        tone: 'danger',
        title: 'AI 识别未完成',
        text:
          err instanceof Error
            ? err.message
            : '请检查模型配置或更换清晰原图重试',
      });
      const latestDrafts = await fetchAdminDrafts().catch(() => null);
      if (latestDrafts) {
        setDraftsData(latestDrafts);
      }
      return null;
    }
  };

  const handlePublishDraft = async (
    draftId: string,
    week: MenuWeek,
    options: { pushImmediately: boolean },
  ) => {
    setNotice(null);
    try {
      const saved = await publishAdminDraft(draftId, week, options);
      await loadBootstrap();
      setNotice({
        tone: 'success',
        title: '周食谱已发布上线',
        text: `已发布 ${saved.week.weekStart} 周食谱 (v${saved.revision})${formatPushDispatchSummary(saved.pushDispatch)}`,
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '发布草稿失败',
        text:
          err instanceof Error ? err.message : '请检查各餐字段长度与格式后重试',
      });
      throw err;
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    setNotice(null);
    try {
      await deleteAdminDraft(draftId);
      const latestDrafts = await fetchAdminDrafts();
      setDraftsData(latestDrafts);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '删除草稿失败',
        text: err instanceof Error ? err.message : '请刷新页面后重试',
      });
      throw err;
    }
  };

  const handleSavePublishedWeek = async (
    week: MenuWeek,
    noticeTitle = '周食谱已保存更新',
    noticeText?: string,
  ) => {
    setNotice(null);
    try {
      const saved = await saveAdminWeek(week, { pushImmediately: false });
      await loadBootstrap();
      setNotice({
        tone: 'success',
        title: noticeTitle,
        text:
          noticeText ??
          `${saved.week.weekStart} 周食谱已更新至 v${saved.revision}。`,
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '保存失败',
        text: err instanceof Error ? err.message : '请核对菜名格式后重试',
      });
      throw err;
    }
  };

  const handleDeletePublishedWeek = async (weekStart: string) => {
    setNotice(null);
    try {
      await deleteAdminWeek(weekStart);
      await loadBootstrap();
      setNotice({
        tone: 'success',
        title: '已删除该周食谱',
        text: `${weekStart} 周食谱及对应历史快照已清理。`,
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '删除周食谱失败',
        text: err instanceof Error ? err.message : '请刷新页面后重试',
      });
      throw err;
    }
  };

  const handleGenerateAdvice = async (week: MenuWeek) => {
    try {
      return await generateAdminHomeAdvice(week);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
      }
      setNotice({
        tone: 'danger',
        title: '回家营养建议生成失败',
        text: err instanceof Error ? err.message : '请稍后重试',
      });
      throw err;
    }
  };

  const handleSaveSettings = async (nextSettings: PublicSettings) => {
    setNotice(null);
    try {
      await saveAdminSettings(nextSettings);
      await loadBootstrap();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '保存设置失败',
        text: err instanceof Error ? err.message : '请检查输入后重试',
      });
      throw err;
    }
  };

  const handleSavePushSettings = async (nextPushSettings: PushSettings) => {
    setNotice(null);
    try {
      await saveAdminPushSettings(nextPushSettings);
      await loadBootstrap();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '保存推送设置失败',
        text: err instanceof Error ? err.message : '请检查时间格式后重试',
      });
      throw err;
    }
  };

  const handleSendTestPush = async () => {
    setSendingTestPush(true);
    setNotice(null);
    try {
      const result = await sendAdminTestPush();
      setLastTestResult(result);
      await loadBootstrap();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '测试推送失败',
        text: err instanceof Error ? err.message : '请检查推送配置后重试',
      });
    } finally {
      setSendingTestPush(false);
    }
  };

  if (checking) {
    return (
      <div className={styles.page} aria-busy="true">
        <div className={styles.skeletonCard}>
          <Skeleton avatar lines={3} label="正在验证管理员会话" />
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className={styles.loginShell}>
        <main className={styles.loginCard}>
          <div className={styles.header}>
            <div className={styles.brand}>
              <PixelRobotMark size={36} />
              <div>
                <h1 className={styles.title}>食谱管理后台</h1>
                <p className={styles.subtitle}>输入管理员密码继续操作</p>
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

          <form onSubmit={(e) => void handleLogin(e)} className={styles.form}>
            <PasswordField
              label="管理员密码"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入服务器 .env 中配置的 ADMIN_PASSWORD"
              messages={{
                showPassword: '显示密码',
                hidePassword: '隐藏密码',
              }}
            />

            {loginError ? (
              <Alert tone="danger" title="登录未通过">
                {loginError}
              </Alert>
            ) : null}

            <Button type="submit" size="lg" loading={loggingIn}>
              登录管理后台
            </Button>
          </form>
        </main>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className={styles.page} aria-busy="true">
        <div className={styles.skeletonCard}>
          <Skeleton avatar lines={2} label="正在加载管理后台" />
        </div>
        <div className={styles.skeletonCard}>
          <Skeleton lines={5} label="正在加载食谱与配置数据" />
        </div>
      </div>
    );
  }

  const draftCount = draftsData?.drafts.length ?? 0;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <PixelRobotMark size={34} />
          <div>
            <h1 className={styles.title}>食谱管理后台</h1>
          </div>
        </div>

        <div className={styles.headerActions}>
          <a href="/" className={styles.homeLink}>
            <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>查看首页</span>
          </a>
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
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleLogout()}
          >
            <LogOut
              size={14}
              strokeWidth={1.75}
              aria-hidden="true"
              className={styles.buttonIcon}
            />
            退出
          </Button>
        </div>
      </header>

      {notice ? (
        <Alert
          tone={notice.tone}
          title={notice.title}
          onDismiss={() => setNotice(null)}
        >
          {notice.text}
        </Alert>
      ) : null}

      <main>
        <Tabs
          value={activeTab}
          onValueChange={(next) => setActiveTab(next as AdminTab)}
        >
          <TabsList aria-label="管理后台功能分区">
            <TabsTrigger value="menus">
              食谱与传图
              {draftCount > 0 ? (
                <>
                  {' '}
                  <Badge size="sm" tone="info" pill>
                    {draftCount}
                  </Badge>
                </>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="preferences">偏好与推送</TabsTrigger>
          </TabsList>

          <TabsContent
            value="menus"
            forceMount
            hidden={activeTab !== 'menus'}
            className={styles.tabContent}
          >
            <AdminSectionErrorBoundary onReset={() => void loadBootstrap()}>
              <AdminMenusTab
                serverTime={bootstrap.serverTime}
                drafts={draftsData?.drafts ?? []}
                dailyQuota={draftsData?.dailyQuota ?? null}
                publishedWeeks={bootstrap.weeks}
                onUploadAndParse={handleUploadAndParse}
                onPublishDraft={handlePublishDraft}
                onDeleteDraft={handleDeleteDraft}
                onGenerateAdvice={handleGenerateAdvice}
                onSavePublishedWeek={handleSavePublishedWeek}
                onDeletePublishedWeek={handleDeletePublishedWeek}
              />
            </AdminSectionErrorBoundary>
          </TabsContent>

          <TabsContent
            value="preferences"
            forceMount
            hidden={activeTab !== 'preferences'}
            className={styles.tabContent}
          >
            <AdminSectionErrorBoundary onReset={() => void loadBootstrap()}>
              <AdminPreferencesTab
                settings={bootstrap.settings}
                pushSettings={bootstrap.pushSettings}
                channelStatus={bootstrap.pushChannelStatus}
                recentLogs={bootstrap.recentPushLogs}
                familyPassEnabled={bootstrap.familyPassEnabled}
                familyShareUrl={bootstrap.familyShareUrl}
                testing={sendingTestPush}
                lastTestResult={lastTestResult}
                onSaveSettings={handleSaveSettings}
                onSavePushSettings={handleSavePushSettings}
                onSendTestPush={handleSendTestPush}
              />
            </AdminSectionErrorBoundary>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
