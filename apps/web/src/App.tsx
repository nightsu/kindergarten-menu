import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  MEAL_SLOTS,
  addDays,
  getMondayOfWeek,
  resolveTargetView,
  type ComplianceConfig,
  type PublicBootstrapResponse,
  type PublicWeekResponse,
  type TargetResolution,
} from '@kabu-menu/shared';
import { ComplianceFooter } from './components/ComplianceFooter.js';
import { DayTabs } from './components/DayTabs.js';
import { FamilyPassGate } from './components/FamilyPassGate.js';
import { ImageLightbox } from './components/ImageLightbox.js';
import { MealCard } from './components/MealCard.js';
import { fetchPublicBootstrap, fetchPublicWeek } from './lib/api.js';
import {
  formatShortMonthDay,
  formatWeekRange,
  formatWeekdayCn,
  readUrlSelection,
  syncUrlSelection,
} from './lib/url.js';

const LazyAdminPage = lazy(() => import('./pages/AdminPage.js'));

function isAdminRoute(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

function formatReturnButtonLabel(resolution: TargetResolution): string {
  if (resolution.reason === 'after_school_tomorrow') {
    return '返回明日预告';
  }
  if (resolution.reason === 'weekend_next_monday') {
    return '返回下周一预告';
  }
  if (resolution.reason === 'today') {
    return '回到今日食谱';
  }
  return '回到默认日期';
}

function PublicMenuView() {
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
  const [isManualSelection, setIsManualSelection] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [weekLoading, setWeekLoading] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [weekError, setWeekError] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const isManualRef = useRef(false);
  const lastBootstrapAtRef = useRef(0);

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

  const refreshBootstrapSilently = useCallback(async () => {
    if (Date.now() - lastBootstrapAtRef.current < 15_000) {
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
      lastBootstrapAtRef.current = Date.now();
      setClockOffsetMs(data.serverTime - Date.now());
      setNowTickMs(Date.now());
      setFamilyPassGate(null);
      setBootstrap(data);
      document.title = data.settings.siteTitle;
      if (data.initialWeek) {
        setWeeksCache((prev) => ({
          ...prev,
          [data.initialWeek!.week.weekStart]: data.initialWeek!,
        }));
      }
    } catch {
      setNowTickMs(Date.now());
    }
  }, []);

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
      setFamilyPassGate(null);
      lastBootstrapAtRef.current = Date.now();
      const offset = data.serverTime - Date.now();
      setClockOffsetMs(offset);
      setNowTickMs(Date.now());
      setBootstrap(data);
      document.title = data.settings.siteTitle;

      const nextCache: Record<string, PublicWeekResponse> = {};
      if (data.initialWeek) {
        nextCache[data.initialWeek.week.weekStart] = data.initialWeek;
      }
      setWeeksCache(nextCache);

      const allPublishedDates = data.availableWeeks.flatMap((w) => w.dayDates);
      const urlSel = readUrlSelection(window.location.search);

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
        if (!nextCache[chosenWeekStart]) {
          await loadWeekIfNeeded(chosenWeekStart, nextCache);
        }
        setSelectedWeekStart(chosenWeekStart);
        setSelectedDate(chosenDate);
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
        void refreshBootstrapSilently();
      }
    };
    const onPageShow = () => {
      void refreshBootstrapSilently();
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

  const calibratedNowMs = nowTickMs + clockOffsetMs;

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
      void loadWeekIfNeeded(resolution.targetWeekStart, weeksCache).then(
        (loaded) => {
          if (loaded) {
            setSelectedWeekStart(resolution.targetWeekStart);
            setSelectedDate(resolution.targetDate);
          }
        },
      );
    }
  }, [
    resolution,
    selectedWeekStart,
    selectedDate,
    weeksCache,
    loadWeekIfNeeded,
  ]);

  useEffect(() => {
    if (isManualSelection && selectedWeekStart && selectedDate) {
      syncUrlSelection(selectedWeekStart, selectedDate);
    } else if (!isManualSelection) {
      syncUrlSelection(null, null);
    }
  }, [isManualSelection, selectedWeekStart, selectedDate]);

  const currentWeekRes = selectedWeekStart
    ? (weeksCache[selectedWeekStart] ?? null)
    : null;

  const currentDay = useMemo(() => {
    if (!currentWeekRes || !selectedDate) {
      return null;
    }
    return (
      currentWeekRes.week.days.find((d) => d.date === selectedDate) ??
      currentWeekRes.week.days[0] ??
      null
    );
  }, [currentWeekRes, selectedDate]);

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
    preferredDate: string | undefined,
    manual: boolean,
  ) => {
    const loaded = await loadWeekIfNeeded(weekStart, weeksCache);
    if (!loaded) {
      return;
    }
    setManualMode(manual);
    setSelectedWeekStart(weekStart);
    const nextDate =
      preferredDate && loaded.week.days.some((d) => d.date === preferredDate)
        ? preferredDate
        : (loaded.week.days[0]?.date ?? null);
    setSelectedDate(nextDate);
  };

  const handleSelectWeek = async (weekStart: string, preferredDate?: string) => {
    await applyWeekSelection(weekStart, preferredDate, true);
  };

  const handleSelectDay = (date: string) => {
    setManualMode(true);
    setSelectedDate(date);
  };

  const handlePeekToday = async () => {
    if (!resolution?.todayPublished) {
      return;
    }
    const todayWeekStart = getMondayOfWeek(resolution.todayDate);
    await applyWeekSelection(todayWeekStart, resolution.todayDate, true);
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
      <div className="mx-auto flex min-h-screen max-w-[560px] flex-col px-4 py-8">
        <div className="rounded-2xl border border-line bg-card p-6 text-center text-[16px] text-muted">
          正在加载本周食谱…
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
      <div className="mx-auto flex min-h-screen max-w-[560px] flex-col px-4 py-8">
        <div className="rounded-2xl border border-alertborder bg-alertbg p-6 text-center">
          <p className="text-[16px] font-semibold text-accent">
            {fatalError ?? '暂时无法加载食谱'}
          </p>
          <button
            type="button"
            onClick={() => void loadInitial()}
            className="mt-4 rounded-xl bg-accent px-4 py-2 text-[15px] font-semibold text-white"
          >
            重新加载
          </button>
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

  const bannerMessage = (() => {
    if (isPeekingToday) {
      return '👀 正在回看 · 今日在园食谱';
    }
    if (!isViewingDefaultTarget && currentDay) {
      return `📅 正在查看 · ${formatShortMonthDay(currentDay.date)} ${formatWeekdayCn(currentDay.weekday)}食谱`;
    }
    if (resolution.reason === 'after_school_tomorrow') {
      return `🌙 ${resolution.bannerText}`;
    }
    if (resolution.reason === 'weekend_next_monday') {
      return `🌤️ ${resolution.bannerText}`;
    }
    if (resolution.reason === 'today') {
      return `☀️ ${resolution.bannerText}`;
    }
    return `📌 ${resolution.bannerText}`;
  })();

  const prevWeek =
    currentWeekIndex > 0
      ? bootstrap.availableWeeks[currentWeekIndex - 1]
      : null;
  const nextWeek =
    currentWeekIndex >= 0 &&
    currentWeekIndex < bootstrap.availableWeeks.length - 1
      ? bootstrap.availableWeeks[currentWeekIndex + 1]
      : null;

  return (
    <div className="mx-auto flex min-h-screen max-w-[560px] flex-col px-4 pb-6 pt-5">
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="kabu-orange" aria-hidden="true" />
          <div>
            <h1 className="text-[22px] font-bold tracking-tight text-ink">
              {bootstrap.settings.siteTitle}
            </h1>
            {currentWeekRes?.week.schoolName ? (
              <p className="text-[13px] text-muted">
                {currentWeekRes.week.schoolName}
              </p>
            ) : null}
          </div>
        </div>

        {currentWeekRes?.imageUrl ? (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="shrink-0 rounded-full border border-line bg-card px-3 py-1.5 text-[13px] font-semibold text-ink shadow-sm hover:border-accent hover:text-accent"
          >
            查看原图
          </button>
        ) : null}
      </header>

      <section className="mb-4 rounded-2xl border border-line bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[15px] font-semibold text-ink">{bannerMessage}</p>

          <div className="flex flex-wrap items-center gap-2">
            {resolution.canPeekToday && !isPeekingToday ? (
              <button
                type="button"
                onClick={() => void handlePeekToday()}
                className="rounded-full bg-warmbg px-3 py-1 text-[13px] font-semibold text-warmtext hover:bg-orange hover:text-white"
              >
                查看今天吃了啥
              </button>
            ) : null}

            {!isViewingDefaultTarget && resolution.targetDate ? (
              <button
                type="button"
                onClick={() => void handleReturnToTarget()}
                className={
                  isPeekingToday
                    ? 'rounded-full bg-accent px-3 py-1 text-[13px] font-semibold text-white'
                    : 'rounded-full border border-line bg-paper px-3 py-1 text-[13px] font-medium text-ink hover:border-accent'
                }
              >
                {formatReturnButtonLabel(resolution)}
              </button>
            ) : null}
          </div>
        </div>

        {weekError ? (
          <p className="mt-2 rounded-lg border border-alertborder bg-alertbg px-3 py-1.5 text-[13px] text-accent">
            {weekError}
          </p>
        ) : null}
      </section>

      {bootstrap.availableWeeks.length === 0 || !currentWeekRes ? (
        <main className="flex-1">
          <div className="rounded-2xl border border-line bg-card p-8 text-center text-[16px] text-muted">
            暂未发布食谱，请稍后再来查看。
          </div>
        </main>
      ) : (
        <main className="flex-1 space-y-4">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-card px-2 py-1.5">
            <button
              type="button"
              disabled={!prevWeek || weekLoading}
              onClick={() => prevWeek && void handleSelectWeek(prevWeek.weekStart)}
              className="rounded-lg px-2.5 py-1.5 text-[14px] font-medium text-ink disabled:opacity-35"
            >
              ‹ 上一周
            </button>
            <span className="font-mono text-[14px] font-semibold text-ink">
              {formatWeekRange(
                currentWeekRes.week.weekStart,
                currentWeekRes.week.weekEnd,
              )}
            </span>
            <button
              type="button"
              disabled={!nextWeek || weekLoading}
              onClick={() => nextWeek && void handleSelectWeek(nextWeek.weekStart)}
              className="rounded-lg px-2.5 py-1.5 text-[14px] font-medium text-ink disabled:opacity-35"
            >
              下一周 ›
            </button>
          </div>

          <DayTabs
            days={currentWeekRes.week.days}
            selectedDate={currentDay?.date ?? ''}
            todayDate={resolution.todayDate}
            tomorrowDate={tomorrowDate}
            onSelect={handleSelectDay}
          />

          {currentDay ? (
            <div className="space-y-3.5 pt-1">
              <div className="flex items-baseline justify-between px-1">
                <span className="text-[16px] font-bold text-ink">
                  {formatShortMonthDay(currentDay.date)}{' '}
                  {formatWeekdayCn(currentDay.weekday)}
                </span>
                {currentWeekRes.week.headerDateText ? (
                  <span className="text-[12px] text-muted">
                    {currentWeekRes.week.headerDateText}
                  </span>
                ) : null}
              </div>

              {MEAL_SLOTS.map((slot) => (
                <MealCard
                  key={slot}
                  slot={slot}
                  dishes={currentDay.meals[slot]}
                  dislikeKeywords={bootstrap.settings.dislikeKeywords}
                  isActiveSlot={
                    currentDay.date === resolution.todayDate &&
                    resolution.activeMealSlot === slot
                  }
                />
              ))}
            </div>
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
  if (isAdminRoute(window.location.pathname)) {
    return (
      <Suspense
        fallback={
          <div className="mx-auto flex min-h-screen max-w-[560px] flex-col px-4 py-8">
            <div className="rounded-2xl border border-line bg-card p-6 text-center text-[15px] text-muted">
              正在加载管理后台…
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
