import {
  Image as ImageIcon,
  UtensilsCrossed,
} from 'lucide-react';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Alert } from '@/components/arc/alert/alert';
import { Button } from '@/components/arc/button/button';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { Skeleton } from '@/components/arc/skeleton/skeleton';
import { ThemeSwitch } from '@/components/arc/theme-switch/theme-switch';
import {
  addDays,
  dayHasServedDishes,
  getMondayOfWeek,
  resolveDayHomeGuide,
  resolveTargetView,
  type ComplianceConfig,
  type MenuDay,
  type PublicBootstrapResponse,
  type PublicWeekResponse,
  type WeekSummary,
} from '@kabu-menu/shared';
import styles from './App.module.css';
import { BentoMealGrid } from './components/BentoMealGrid.js';
import { CalendarHeaderCard } from './components/CalendarHeaderCard.js';
import { ComplianceFooter } from './components/ComplianceFooter.js';
import { FamilyPassGate } from './components/FamilyPassGate.js';
import {
  HomeAdviceBar,
  type HomeAdviceTarget,
} from './components/HomeAdviceBar.js';
import { ImageLightbox } from './components/ImageLightbox.js';
import { PixelRobotMark } from './components/PixelRobotMark.js';
import { fetchPublicBootstrap, fetchPublicWeek } from './lib/api.js';
import { useAppTheme } from './lib/theme.js';
import {
  consumeAdviceParamFromUrl,
  readUrlSelection,
  syncUrlSelection,
} from './lib/url.js';

const LazyAdminPage = lazy(() => import('./pages/AdminPage.js'));

function isAdminRoute(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/**
 * Reconciles in-memory `weeksCache` against refreshed `availableWeeks` summaries:
 * - Evicts deleted weeks not in `availableWeeks`.
 * - Replaces any week matching `initialWeek`.
 * - Evicts stale cached weeks whose `updatedAt` differs from `summary.updatedAt`
 *   and returns their `weekStart` keys so active/today weeks can be re-fetched.
 */
export function reconcileWeeksCacheWithBootstrap(
  prevCache: Record<string, PublicWeekResponse>,
  availableWeeks: readonly WeekSummary[],
  initialWeek: PublicWeekResponse | null,
): {
  nextCache: Record<string, PublicWeekResponse>;
  staleWeekStarts: string[];
} {
  const summaryByStart = new Map(
    availableWeeks.map((summary) => [summary.weekStart, summary]),
  );
  const nextCache: Record<string, PublicWeekResponse> = {};
  const staleWeekStarts: string[] = [];

  for (const [weekStart, cached] of Object.entries(prevCache)) {
    const summary = summaryByStart.get(weekStart);
    if (!summary) {
      continue;
    }
    if (initialWeek && initialWeek.week.weekStart === weekStart) {
      nextCache[weekStart] = initialWeek;
      continue;
    }
    if (summary.updatedAt && cached.updatedAt !== summary.updatedAt) {
      staleWeekStarts.push(weekStart);
      continue;
    }
    nextCache[weekStart] = cached;
  }

  if (initialWeek) {
    nextCache[initialWeek.week.weekStart] = initialWeek;
  }

  return { nextCache, staleWeekStarts };
}

function PublicMenuView() {
  const { theme, setTheme } = useAppTheme();
  const [bootstrap, setBootstrap] = useState<PublicBootstrapResponse | null>(
    null,
  );
  const [familyPassGate, setFamilyPassGate] = useState<ComplianceConfig | null>(
    null,
  );
  const [weeksCache, setWeeksCache] = useState<
    Record<string, PublicWeekResponse>
  >({});
  const [selectedWeekStart, setSelectedWeekStart] = useState<string | null>(
    null,
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [, setIsManualSelection] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowTickMs, setNowTickMs] = useState(0);
  const [loading, setLoading] = useState(true);
  const [weekLoading, setWeekLoading] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [weekError, setWeekError] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [adviceDialogOpen, setAdviceDialogOpen] = useState(false);
  const [todayWeekPreloading, setTodayWeekPreloading] = useState(false);
  const [todayWeekPreloadFailed, setTodayWeekPreloadFailed] = useState(false);
  const isManualRef = useRef(false);
  const lastBootstrapAtRef = useRef(0);
  const selectedWeekStartRef = useRef<string | null>(null);
  selectedWeekStartRef.current = selectedWeekStart;
  const weeksCacheRef = useRef<Record<string, PublicWeekResponse>>({});
  weeksCacheRef.current = weeksCache;
  const weekFetchSeqRef = useRef<Record<string, number>>({});

  const setManualMode = useCallback((manual: boolean) => {
    isManualRef.current = manual;
    setIsManualSelection(manual);
  }, []);

  const loadWeekIfNeeded = useCallback(
    async (
      weekStart: string,
      existingCache: Record<string, PublicWeekResponse>,
    ): Promise<PublicWeekResponse | null> => {
      if (existingCache[weekStart]) {
        setWeekError(null);
        return existingCache[weekStart];
      }
      setWeekLoading(true);
      setWeekError(null);
      try {
        const res = await fetchPublicWeek(weekStart);
        setWeeksCache((prev) => ({ ...prev, [weekStart]: res }));
        return res;
      } catch (err) {
        setWeekError(
          err instanceof Error ? err.message : '切换周食谱失败，请重试',
        );
        return null;
      } finally {
        setWeekLoading(false);
      }
    },
    [],
  );

  const refreshBootstrapSilently = useCallback(
    async (options?: { force?: boolean }) => {
      const minIntervalMs = options?.force ? 1_000 : 15_000;
      if (Date.now() - lastBootstrapAtRef.current < minIntervalMs) {
        setNowTickMs(Date.now());
        return;
      }
      try {
        const result = await fetchPublicBootstrap();
        if (result.status === 'family_pass_required') {
          setFamilyPassGate(result.compliance);
          setBootstrap(null);
          return;
        }
        const { data } = result;
        const clientNow = Date.now();
        lastBootstrapAtRef.current = clientNow;
        setClockOffsetMs(data.serverTime - clientNow);
        setNowTickMs(clientNow);
        setFamilyPassGate(null);
        setBootstrap(data);
        document.title = data.settings.siteTitle;

        const { nextCache, staleWeekStarts } = reconcileWeeksCacheWithBootstrap(
          weeksCacheRef.current,
          data.availableWeeks,
          data.initialWeek,
        );
        weeksCacheRef.current = nextCache;
        setWeeksCache(nextCache);

        const resolvedNow = resolveTargetView({
          nowMs: data.serverTime,
          cutoffHour: data.settings.cutoffHour,
          publishedDates: data.availableWeeks.flatMap((w) => w.dayDates),
        });
        const todayMonday = resolvedNow.todayPublished
          ? getMondayOfWeek(resolvedNow.todayDate)
          : null;
        const weeksToRefetch = new Set<string>();
        const activeStart = selectedWeekStartRef.current;
        for (const staleStart of staleWeekStarts) {
          if (staleStart === activeStart || staleStart === todayMonday) {
            weeksToRefetch.add(staleStart);
          }
        }
        for (const weekStart of weeksToRefetch) {
          const seq = (weekFetchSeqRef.current[weekStart] ?? 0) + 1;
          weekFetchSeqRef.current[weekStart] = seq;
          void fetchPublicWeek(weekStart)
            .then((fresh) => {
              if (weekFetchSeqRef.current[weekStart] !== seq) {
                return;
              }
              setWeeksCache((prev) => {
                const existing = prev[weekStart];
                if (existing && existing.updatedAt >= fresh.updatedAt) {
                  return prev;
                }
                return { ...prev, [weekStart]: fresh };
              });
            })
            .catch(() => {
              // Ignore transient background refresh error
            });
        }
      } catch {
        setNowTickMs(Date.now());
      }
    },
    [],
  );

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setFatalError(null);
    setWeekError(null);
    try {
      const result = await fetchPublicBootstrap();
      if (result.status === 'family_pass_required') {
        setFamilyPassGate(result.compliance);
        setBootstrap(null);
        return;
      }

      const { data } = result;
      const clientNow = Date.now();
      setFamilyPassGate(null);
      lastBootstrapAtRef.current = clientNow;
      setClockOffsetMs(data.serverTime - clientNow);
      setNowTickMs(clientNow);
      setBootstrap(data);
      document.title = data.settings.siteTitle;

      const nextCache: Record<string, PublicWeekResponse> = {};
      if (data.initialWeek) {
        nextCache[data.initialWeek.week.weekStart] = data.initialWeek;
      }
      setWeeksCache((prev) => ({ ...prev, ...nextCache }));

      const allPublishedDates = data.availableWeeks.flatMap((w) => w.dayDates);
      const urlSel = readUrlSelection(window.location.search);
      const urlDayIsPublished = Boolean(
        urlSel.day && allPublishedDates.includes(urlSel.day),
      );

      let chosenWeekStart: string | null = null;
      let chosenDate: string | null = null;

      if (urlSel.day && allPublishedDates.includes(urlSel.day)) {
        chosenDate = urlSel.day;
        chosenWeekStart = getMondayOfWeek(urlSel.day);
        setManualMode(true);
      } else if (
        urlSel.week &&
        data.availableWeeks.some((w) => w.weekStart === urlSel.week)
      ) {
        chosenWeekStart = urlSel.week;
        const summary = data.availableWeeks.find(
          (w) => w.weekStart === urlSel.week,
        );
        chosenDate = summary?.dayDates[0] ?? null;
        setManualMode(true);
      } else {
        const resolved = resolveTargetView({
          nowMs: data.serverTime,
          cutoffHour: data.settings.cutoffHour,
          publishedDates: allPublishedDates,
        });
        chosenWeekStart = resolved.targetWeekStart;
        chosenDate = resolved.targetDate;
        setManualMode(false);
      }

      if (chosenWeekStart) {
        const loadedWeek =
          nextCache[chosenWeekStart] ??
          (await loadWeekIfNeeded(chosenWeekStart, nextCache));
        setSelectedWeekStart(chosenWeekStart);
        setSelectedDate(chosenDate);

        if (urlSel.openAdvice) {
          if (urlSel.day && !urlDayIsPublished) {
            consumeAdviceParamFromUrl();
          } else if (loadedWeek) {
            const targetDay =
              (chosenDate
                ? loadedWeek.week.days.find((d) => d.date === chosenDate)
                : null) ??
              loadedWeek.week.days[0] ??
              null;
            if (targetDay && dayHasServedDishes(targetDay)) {
              setAdviceDialogOpen(true);
            }
            consumeAdviceParamFromUrl();
          }
        }
      } else if (urlSel.openAdvice) {
        consumeAdviceParamFromUrl();
      }
    } catch (err) {
      setFatalError(err instanceof Error ? err.message : '加载食谱失败');
    } finally {
      setLoading(false);
    }
  }, [loadWeekIfNeeded, setManualMode]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setTodayWeekPreloadFailed(false);
        void refreshBootstrapSilently({ force: true });
      }
    };
    const onPageShow = () => {
      setTodayWeekPreloadFailed(false);
      void refreshBootstrapSilently({ force: true });
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    const interval = window.setInterval(() => setNowTickMs(Date.now()), 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
      window.clearInterval(interval);
    };
  }, [refreshBootstrapSilently]);

  const calibratedNowMs =
    nowTickMs > 0 ? nowTickMs + clockOffsetMs : (bootstrap?.serverTime ?? 0);

  const publishedDates = useMemo(
    () => bootstrap?.availableWeeks.flatMap((w) => w.dayDates) ?? [],
    [bootstrap],
  );

  const resolution = useMemo(() => {
    if (!bootstrap) {
      return null;
    }
    return resolveTargetView({
      nowMs: calibratedNowMs,
      cutoffHour: bootstrap.settings.cutoffHour,
      publishedDates,
    });
  }, [bootstrap, calibratedNowMs, publishedDates]);

  useEffect(() => {
    if (!resolution || isManualRef.current) {
      return;
    }
    if (
      resolution.targetWeekStart &&
      resolution.targetDate &&
      (resolution.targetWeekStart !== selectedWeekStart ||
        resolution.targetDate !== selectedDate)
    ) {
      void (async () => {
        await loadWeekIfNeeded(resolution.targetWeekStart!, weeksCache);
        setSelectedWeekStart(resolution.targetWeekStart);
        setSelectedDate(resolution.targetDate);
      })();
    }
  }, [
    resolution,
    selectedWeekStart,
    selectedDate,
    loadWeekIfNeeded,
    weeksCache,
  ]);

  // Preload today's week silently when after 16:00 target switched to next week (e.g. Friday after 16:00 -> next Monday)
  useEffect(() => {
    if (!resolution?.todayPublished) {
      setTodayWeekPreloading(false);
      return;
    }
    const todayMonday = getMondayOfWeek(resolution.todayDate);
    if (weeksCache[todayMonday]) {
      setTodayWeekPreloading(false);
      return;
    }
    if (todayWeekPreloadFailed) {
      return;
    }
    let cancelled = false;
    setTodayWeekPreloading(true);
    void fetchPublicWeek(todayMonday)
      .then((res) => {
        if (!cancelled) {
          setWeeksCache((prev) =>
            prev[todayMonday] ? prev : { ...prev, [todayMonday]: res },
          );
          setTodayWeekPreloading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTodayWeekPreloading(false);
          setTodayWeekPreloadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    resolution?.todayPublished,
    resolution?.todayDate,
    weeksCache,
    todayWeekPreloadFailed,
  ]);

  const currentWeekRes = selectedWeekStart
    ? (weeksCache[selectedWeekStart] ?? null)
    : null;

  const currentDay = useMemo(() => {
    if (!currentWeekRes) {
      return null;
    }
    const days = currentWeekRes.week.days;
    if (selectedDate) {
      const exact = days.find((d) => d.date === selectedDate);
      if (exact) {
        return exact;
      }
    }
    return days[0] ?? null;
  }, [currentWeekRes, selectedDate]);

  const todayMenuDay: MenuDay | null = useMemo(() => {
    if (!resolution?.todayPublished) {
      return null;
    }
    const todayMonday = getMondayOfWeek(resolution.todayDate);
    const todayWeek = weeksCache[todayMonday];
    if (!todayWeek) {
      return null;
    }
    return (
      todayWeek.week.days.find((d) => d.date === resolution.todayDate) ?? null
    );
  }, [resolution?.todayPublished, resolution?.todayDate, weeksCache]);

  const currentWeekIndex = useMemo(() => {
    if (!bootstrap || !selectedWeekStart) {
      return -1;
    }
    return bootstrap.availableWeeks.findIndex(
      (w) => w.weekStart === selectedWeekStart,
    );
  }, [bootstrap, selectedWeekStart]);

  const applyWeekSelection = async (
    weekStart: string,
    preferredDate: string | null,
    manual: boolean,
  ) => {
    const loaded = await loadWeekIfNeeded(weekStart, weeksCache);
    if (!loaded) {
      return;
    }
    const days = loaded.week.days;
    const nextDate =
      preferredDate && days.some((d) => d.date === preferredDate)
        ? preferredDate
        : (days[0]?.date ?? null);

    setManualMode(manual);
    setSelectedWeekStart(weekStart);
    setSelectedDate(nextDate);
    syncUrlSelection(manual ? weekStart : null, manual ? nextDate : null);
  };

  const handleSelectWeek = async (weekStart: string) => {
    await applyWeekSelection(weekStart, null, true);
  };

  const handleSelectDay = (date: string) => {
    if (!selectedWeekStart) {
      return;
    }
    setManualMode(true);
    setSelectedDate(date);
    syncUrlSelection(selectedWeekStart, date);
  };

  const handlePeekToday = async () => {
    if (!resolution?.todayPublished) {
      return;
    }
    const todayMonday = getMondayOfWeek(resolution.todayDate);
    await applyWeekSelection(todayMonday, resolution.todayDate, true);
  };

  const handleReturnToTarget = async () => {
    if (!resolution?.targetWeekStart || !resolution.targetDate) {
      return;
    }
    await applyWeekSelection(
      resolution.targetWeekStart,
      resolution.targetDate,
      false,
    );
  };

  if (loading) {
    return (
      <div className={styles.page} aria-busy="true">
        <div className={styles.skeletonCard}>
          <Skeleton avatar lines={2} label="正在加载食谱标题" />
        </div>
        <div className={styles.skeletonCard}>
          <Skeleton lines={5} label="正在加载本周菜单" />
        </div>
        <div className={styles.skeletonCard}>
          <Skeleton lines={4} label="正在加载餐次详情" />
        </div>
      </div>
    );
  }

  if (familyPassGate) {
    return (
      <FamilyPassGate
        compliance={familyPassGate}
        onUnlocked={() => void loadInitial()}
      />
    );
  }

  if (fatalError || !bootstrap || !resolution) {
    return (
      <div className={styles.page}>
        <div className={styles.errorBox}>
          <Alert tone="danger" title="暂时无法加载食谱">
            {fatalError ?? '请检查网络连接后重试。'}
          </Alert>
          <div>
            <Button variant="secondary" onClick={() => void loadInitial()}>
              重新加载食谱
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const tomorrowDate = addDays(resolution.todayDate, 1);
  const isPeekingToday =
    resolution.canPeekToday && selectedDate === resolution.todayDate;
  const isViewingDefaultTarget =
    selectedDate === resolution.targetDate &&
    selectedWeekStart === resolution.targetWeekStart;

  const prevWeek =
    currentWeekIndex > 0
      ? (bootstrap.availableWeeks[currentWeekIndex - 1] ?? null)
      : null;
  const nextWeek =
    currentWeekIndex >= 0 &&
    currentWeekIndex < bootstrap.availableWeeks.length - 1
      ? (bootstrap.availableWeeks[currentWeekIndex + 1] ?? null)
      : null;

  const awaitingTonightPreload =
    isViewingDefaultTarget &&
    resolution.reason !== 'today' &&
    resolution.todayPublished &&
    !todayMenuDay &&
    todayWeekPreloading;

  const homeAdviceTarget: HomeAdviceTarget | null = (() => {
    if (awaitingTonightPreload) {
      return null;
    }
    const dietaryProfile = {
      likedKeywords: bootstrap.settings.likedKeywords,
      allergyKeywords: bootstrap.settings.allergyKeywords,
      dislikeKeywords: bootstrap.settings.dislikeKeywords,
    };
    if (
      isViewingDefaultTarget &&
      resolution.reason !== 'today' &&
      todayMenuDay
    ) {
      const todayGuide = resolveDayHomeGuide(todayMenuDay, dietaryProfile);
      if (todayGuide) {
        return {
          date: todayMenuDay.date,
          weekday: todayMenuDay.weekday,
          isTonightMode: true,
          guide: todayGuide,
        };
      }
    }
    if (currentDay) {
      const dayGuide = resolveDayHomeGuide(currentDay, dietaryProfile);
      if (dayGuide) {
        return {
          date: currentDay.date,
          weekday: currentDay.weekday,
          isTonightMode:
            isPeekingToday || currentDay.date === resolution.todayDate,
          guide: dayGuide,
        };
      }
    }
    return null;
  })();

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <PixelRobotMark size={36} />
          <div>
            <h1 className={styles.title}>{bootstrap.settings.siteTitle}</h1>
            {currentWeekRes?.week.schoolName ? (
              <p className={styles.school}>{currentWeekRes.week.schoolName}</p>
            ) : null}
          </div>
        </div>

        <div className={styles.headerActions}>
          {currentWeekRes?.imageUrl ? (
            <button
              type="button"
              className={styles.photoBrickBtn}
              onClick={() => setLightboxOpen(true)}
            >
              <ImageIcon
                size={15}
                strokeWidth={2}
                aria-hidden="true"
                className={styles.buttonIcon}
              />
              <span>查看原图</span>
            </button>
          ) : null}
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
      </header>

      {weekError ? (
        <Alert tone="danger" title="切换周食谱失败">
          {weekError}
        </Alert>
      ) : null}

      {bootstrap.availableWeeks.length === 0 || !currentWeekRes ? (
        <main className={styles.main}>
          <EmptyState
            icon={<UtensilsCrossed size={24} strokeWidth={1.75} />}
            title="暂未发布本周食谱"
            description="老师发布新一周食谱图片并核对上架后，这里会自动展示每日五餐。"
            action={
              <Button variant="secondary" onClick={() => void loadInitial()}>
                刷新食谱
              </Button>
            }
          />
        </main>
      ) : (
        <main className={styles.main}>
          <CalendarHeaderCard
            resolution={resolution}
            week={currentWeekRes.week}
            currentDay={currentDay}
            selectedDate={currentDay?.date ?? ''}
            tomorrowDate={tomorrowDate}
            isViewingDefaultTarget={isViewingDefaultTarget}
            isPeekingToday={isPeekingToday}
            prevWeek={prevWeek}
            nextWeek={nextWeek}
            weekLoading={weekLoading}
            onSelectWeek={(ws) => void handleSelectWeek(ws)}
            onSelectDay={handleSelectDay}
            onPeekToday={() => void handlePeekToday()}
            onReturnToTarget={() => void handleReturnToTarget()}
          />

          <HomeAdviceBar
            target={homeAdviceTarget}
            loading={awaitingTonightPreload}
            open={adviceDialogOpen}
            onOpenChange={setAdviceDialogOpen}
          />

          {currentDay ? (
            <BentoMealGrid
              day={currentDay}
              likedKeywords={bootstrap.settings.likedKeywords}
              allergyKeywords={bootstrap.settings.allergyKeywords}
              dislikeKeywords={bootstrap.settings.dislikeKeywords}
              activeMealSlot={
                currentDay.date === resolution.todayDate
                  ? resolution.activeMealSlot
                  : null
              }
            />
          ) : null}
        </main>
      )}

      <ComplianceFooter compliance={bootstrap.compliance} />

      {lightboxOpen && currentWeekRes?.imageUrl ? (
        <ImageLightbox
          imageUrl={currentWeekRes.imageUrl}
          title={
            currentWeekRes.week.headerDateText ??
            `${currentWeekRes.week.weekStart} 食谱原图`
          }
          onClose={() => setLightboxOpen(false)}
        />
      ) : null}
    </div>
  );
}

export function App() {
  const [adminRoute] = useState(() =>
    typeof window !== 'undefined' ? isAdminRoute(window.location.pathname) : false,
  );

  if (adminRoute) {
    return (
      <Suspense
        fallback={
          <div className={styles.page} aria-busy="true">
            <div className={styles.skeletonCard}>
              <Skeleton avatar lines={3} label="正在加载管理后台" />
            </div>
          </div>
        }
      >
        <LazyAdminPage />
      </Suspense>
    );
  }

  return <PublicMenuView />;
}
