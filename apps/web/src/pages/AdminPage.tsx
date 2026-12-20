import { ExternalLink, LogOut } from 'lucide-react';
import {
  Component,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PasswordField } from '@/components/ui/password-field';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs';
import { ThemeSwitch } from '@/components/ui/theme-switch';
import type {
  AdminBootstrapResponse,
  AdminDraftsListResponse,
  MenuDraftResponse,
  MenuWeek,
  PublicSettings,
  PushDispatchResponse,
  PushSettings,
} from '@kabu-menu/shared';
import { AdminDietaryTab } from '../components/AdminDietaryTab.js';
import { AdminMenusTab } from '../components/AdminMenusTab.js';
import { AdminSystemTab } from '../components/AdminSystemTab.js';
import { PixelRobotMark } from '../components/PixelRobotMark.js';
import {
  mergeDietaryProfileIntoSettings,
  mergeSiteSettingsIntoSettings,
  type AdminDietaryProfile,
  type AdminSiteSettings,
} from '../lib/admin-settings.js';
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
  parseUploadedMenuImageToDraft,
  publishAdminDraft,
  regeneratePublishedWeekAdvice,
  saveAdminPushSettings,
  saveAdminSettings,
  saveAdminWeek,
  sendAdminTestPush,
  uploadMenuImageForDraft,
} from '../lib/admin-api.js';
import { transitionTheme, useAppTheme } from '../lib/theme.js';
import styles from './AdminPage.module.css';

export const ADMIN_TAB_ITEMS = [
  { value: 'menus', label: '食谱管理' },
  { value: 'dietary', label: '宝宝饮食' },
  { value: 'system', label: '系统设置' },
] as const;

type AdminTab = (typeof ADMIN_TAB_ITEMS)[number]['value'];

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
        `Bark: ${r.ok ? '成功' : r.skipped ? '跳过' : '失败'}`,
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
    tone: 'success' | 'warning' | 'danger' | 'info';
    title: string;
    text: string;
  } | null>(null);
  const [syncPolling, setSyncPolling] = useState(false);
  const runningPublishedWeeksRef = useRef<Set<string>>(new Set());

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

  const hasRunningDraftAdvice =
    draftsData?.drafts.some((d) => d.adviceStatus === 'running') ?? false;
  const hasRunningPublishedAdvice =
    bootstrap?.weeks.some((w) => w.adviceStatus === 'running') ?? false;
  const hasRunningBackgroundWork =
    syncPolling ||
    hasRunningDraftAdvice ||
    hasRunningPublishedAdvice ||
    Boolean(bootstrap?.dietarySyncStatus?.running);

  useEffect(() => {
    if (!hasRunningBackgroundWork || !authenticated) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const [data, drafts] = await Promise.all([
            fetchAdminBootstrap(),
            fetchAdminDrafts().catch(() => null),
          ]);
          if (cancelled) return;
          setBootstrap(data);
          if (drafts) {
            setDraftsData(drafts);
          }

          // Detect published week adviceStatus transitions ('running' -> 'done' / 'failed')
          const trackedRunning = runningPublishedWeeksRef.current;
          if (trackedRunning.size > 0) {
            const nextRunning = new Set<string>();
            for (const weekStart of trackedRunning) {
              const row = data.weeks.find((w) => w.week.weekStart === weekStart);
              if (!row) {
                continue;
              }
              if (row.adviceStatus === 'running') {
                nextRunning.add(weekStart);
              } else if (row.adviceStatus === 'done') {
                setNotice({
                  tone: 'success',
                  title: '回家营养建议已更新',
                  text: `已重新生成并保存 ${weekStart} 周的 AI 回家营养建议与菜品喜好分析。`,
                });
              } else if (row.adviceStatus === 'failed') {
                setNotice({
                  tone: 'danger',
                  title: '回家营养建议生成未完成',
                  text:
                    row.adviceError ||
                    `${weekStart} 周回家营养建议重算失败，请稍后重试。`,
                });
              }
            }
            runningPublishedWeeksRef.current = nextRunning;
          }

          const status = data.dietarySyncStatus;
          if (syncPolling && (!status || !status.running)) {
            setSyncPolling(false);
            if (status?.warning) {
              setNotice({
                tone: 'warning',
                title: '饮食档案已保存（部分食谱待同步）',
                text: status.warning,
              });
            } else if (status) {
              const parts: string[] = [];
              if (status.updatedWeeks > 0) {
                parts.push(`${status.updatedWeeks} 份已发布周食谱`);
              }
              if (status.updatedDrafts > 0) {
                parts.push(`${status.updatedDrafts} 份待发布草稿`);
              }
              setNotice({
                tone: 'success',
                title: '已保存并完成后台 AI 食谱同步',
                text:
                  parts.length > 0
                    ? `已在后台根据最新三轨饮食档案重新分析 ${parts.join('与')} 的菜品喜好标签和回家建议。`
                    : '三轨饮食档案后台同步已完成。',
              });
            }
          }
        } catch {
          if (!cancelled && syncPolling) {
            setSyncPolling(false);
          }
        }
      })();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hasRunningBackgroundWork, syncPolling, authenticated]);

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

  const handleUploadImage = async (params: {
    blob: Blob;
    filename: string;
    onProgress: (percent: number) => void;
    signal: AbortSignal;
  }): Promise<string | null> => {
    setNotice(null);
    try {
      const uploaded = await uploadMenuImageForDraft(params);
      return uploaded.uploadId;
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return null;
      }
      setNotice({
        tone: 'danger',
        title: '食谱图片上传失败',
        text: err instanceof Error ? err.message : '请检查网络连接后重试',
      });
      return null;
    }
  };

  const handleParseUploadedImage = async (
    uploadId: string,
  ): Promise<MenuDraftResponse | null> => {
    try {
      const result = await parseUploadedMenuImageToDraft(uploadId, {
        asyncAdvice: true,
      });
      const latestDrafts = await fetchAdminDrafts();
      setDraftsData(latestDrafts);
      if (result.draft.adviceStatus === 'running') {
        setNotice({
          tone: 'info',
          title: 'AI 识图完成，正在后台生成营养解读…',
          text: `已由 ${result.draft.modelUsed} 识别归属周 ${result.draft.targetWeekStart}，你可以立即核对菜名或修改错字，AI 营养建议与五档喜好分析将在后台自动刷入。`,
        });
      } else if (result.adviceWarning) {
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

  const handleUploadAndParse = async (params: {
    blob: Blob;
    filename: string;
  }): Promise<MenuDraftResponse | null> => {
    setNotice(null);
    try {
      const result = await parseMenuImageToDraft({
        ...params,
        asyncAdvice: true,
      });
      const latestDrafts = await fetchAdminDrafts();
      setDraftsData(latestDrafts);
      if (result.draft.adviceStatus === 'running') {
        setNotice({
          tone: 'info',
          title: 'AI 识图完成，正在后台生成营养解读…',
          text: `已由 ${result.draft.modelUsed} 识别归属周 ${result.draft.targetWeekStart}，你可以立即核对菜名或修改错字，AI 营养建议与五档喜好分析将在后台自动刷入。`,
        });
      } else if (result.adviceWarning) {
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

  const handleRegeneratePublishedAdvice = async (weekStart: string) => {
    setNotice(null);
    try {
      const updated = await regeneratePublishedWeekAdvice(weekStart);
      runningPublishedWeeksRef.current.add(weekStart);
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              weeks: prev.weeks.map((row) =>
                row.week.weekStart === weekStart ? updated : row,
              ),
              dietarySyncStatus: prev.dietarySyncStatus
                ? { ...prev.dietarySyncStatus, running: true }
                : prev.dietarySyncStatus,
            }
          : prev,
      );
      setNotice({
        tone: 'info',
        title: '正在后台重算回家营养建议…',
        text: `已提交 ${weekStart} 周的 AI 营养建议与喜好标签重算，完成后将自动刷新预览。`,
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setAuthenticated(false);
        return;
      }
      setNotice({
        tone: 'danger',
        title: '回家营养建议生成失败',
        text: err instanceof Error ? err.message : '请稍后重试',
      });
      throw err;
    }
  };

  const handleSaveSettings = async (
    nextSettings: PublicSettings,
    options?: { hadDietaryChanges?: boolean },
  ) => {
    setNotice(null);
    try {
      const { dietarySync } = await saveAdminSettings(nextSettings);
      await loadBootstrap();
      if (dietarySync.warning) {
        setSyncPolling(false);
        setNotice({
          tone: 'warning',
          title: '饮食档案已保存（部分食谱待同步）',
          text: dietarySync.warning,
        });
      } else if (dietarySync.triggered && dietarySync.background) {
        setSyncPolling(true);
        setNotice({
          tone: 'info',
          title: '饮食档案已保存，AI 正在后台继续同步食谱…',
          text: '设置已立即生效，正在后台重新分析周食谱与待发布草稿，完成后将自动刷新预览。',
        });
      } else if (dietarySync.triggered) {
        setSyncPolling(false);
        const parts: string[] = [];
        if (dietarySync.updatedWeeks > 0) {
          parts.push(`${dietarySync.updatedWeeks} 份已发布周食谱`);
        }
        if (dietarySync.updatedDrafts > 0) {
          parts.push(`${dietarySync.updatedDrafts} 份待发布草稿`);
        }
        setNotice({
          tone: 'success',
          title: '已保存并同步 AI 食谱分析',
          text:
            parts.length > 0
              ? `已根据最新三轨饮食档案重新分析 ${parts.join('与')} 的菜品喜好标签和回家建议。`
              : '已保存三轨饮食档案。',
        });
      } else if (options?.hadDietaryChanges) {
        setSyncPolling(false);
        setNotice({
          tone: 'success',
          title: '三轨饮食档案已保存',
          text: '当前暂无需要重算的当周/未来食谱或待发布草稿，后续上传新食谱时将自动套用。',
        });
      }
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

  const handleSaveDietaryProfile = async (
    profile: AdminDietaryProfile,
    options: { hadDietaryChanges: boolean },
  ) => {
    if (!bootstrap) {
      return;
    }
    await handleSaveSettings(
      mergeDietaryProfileIntoSettings(bootstrap.settings, profile),
      options,
    );
  };

  const handleSaveSiteSettings = async (siteSettings: AdminSiteSettings) => {
    if (!bootstrap) {
      return;
    }
    await handleSaveSettings(
      mergeSiteSettingsIntoSettings(bootstrap.settings, siteSettings),
      { hadDietaryChanges: false },
    );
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
              onThemeChange={(next) => transitionTheme(setTheme, next)}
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
            onThemeChange={(next) => transitionTheme(setTheme, next)}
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
            {ADMIN_TAB_ITEMS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
                {tab.value === 'menus' && draftCount > 0 ? (
                  <>
                    {' '}
                    <Badge size="sm" tone="info" pill>
                      {draftCount}
                    </Badge>
                  </>
                ) : null}
              </TabsTrigger>
            ))}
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
                dietaryProfile={{
                  likedKeywords: bootstrap.settings.likedKeywords,
                  dislikeKeywords: bootstrap.settings.dislikeKeywords,
                  allergyKeywords: bootstrap.settings.allergyKeywords,
                }}
                onUploadImage={handleUploadImage}
                onParseUploadedImage={handleParseUploadedImage}
                onUploadAndParse={handleUploadAndParse}
                onPublishDraft={handlePublishDraft}
                onDeleteDraft={handleDeleteDraft}
                onGenerateAdvice={handleGenerateAdvice}
                onRegeneratePublishedAdvice={handleRegeneratePublishedAdvice}
                onSavePublishedWeek={handleSavePublishedWeek}
                onDeletePublishedWeek={handleDeletePublishedWeek}
              />
            </AdminSectionErrorBoundary>
          </TabsContent>

          <TabsContent
            value="dietary"
            forceMount
            hidden={activeTab !== 'dietary'}
            className={styles.tabContent}
          >
            <AdminSectionErrorBoundary onReset={() => void loadBootstrap()}>
              <AdminDietaryTab
                dietaryProfile={{
                  likedKeywords: bootstrap.settings.likedKeywords,
                  dislikeKeywords: bootstrap.settings.dislikeKeywords,
                  allergyKeywords: bootstrap.settings.allergyKeywords,
                }}
                onSaveDietaryProfile={handleSaveDietaryProfile}
              />
            </AdminSectionErrorBoundary>
          </TabsContent>

          <TabsContent
            value="system"
            forceMount
            hidden={activeTab !== 'system'}
            className={styles.tabContent}
          >
            <AdminSectionErrorBoundary onReset={() => void loadBootstrap()}>
              <AdminSystemTab
                siteSettings={{
                  siteTitle: bootstrap.settings.siteTitle,
                  childNickname: bootstrap.settings.childNickname,
                  cutoffHour: bootstrap.settings.cutoffHour,
                  hideSchoolName: bootstrap.settings.hideSchoolName,
                }}
                pushSettings={bootstrap.pushSettings}
                channelStatus={bootstrap.pushChannelStatus}
                recentLogs={bootstrap.recentPushLogs}
                familyPassEnabled={bootstrap.familyPassEnabled}
                familyShareUrl={bootstrap.familyShareUrl}
                testing={sendingTestPush}
                lastTestResult={lastTestResult}
                onSaveSiteSettings={handleSaveSiteSettings}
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
