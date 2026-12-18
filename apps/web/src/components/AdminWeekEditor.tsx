import { ClipboardPaste, History, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ActionButton } from '@/components/arc/action-button/action-button';
import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { Checkbox } from '@/components/arc/checkbox/checkbox';
import { ConfirmMorph } from '@/components/arc/confirm-morph/confirm-morph';
import { DatePicker } from '@/components/arc/date-picker/date-picker';
import { Input } from '@/components/arc/input/input';
import SegmentedControl from '@/components/arc/segmented-control/segmented-control';
import { Switch } from '@/components/arc/switch/switch';
import { Textarea } from '@/components/arc/textarea/textarea';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/arc/toggle-group/toggle-group';
import {
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  addDays,
  dayHasServedDishes,
  getIsoWeekday,
  getMondayOfWeek,
  type AdminWeekResponse,
  type DishItem,
  type HomeAdvice,
  type MealSlot,
  type MealsRecord,
  type MenuDay,
  type MenuWeek,
} from '@kabu-menu/shared';
import {
  calendarDateToLocalDate,
  localDateToCalendarDate,
} from '../lib/date-picker-adapter.js';
import { formatShortMonthDay, formatWeekdayCn } from '../lib/url.js';
import styles from './AdminWeekEditor.module.css';

interface WeekEditorProps {
  initialMonday: string;
  initialWeek?: MenuWeek;
  publishedWeeks: AdminWeekResponse[];
  submitLabel?: string;
  hideWeekSwitcher?: boolean;
  onDraftChange?: (week: MenuWeek) => void;
  onGenerateAdvice?: (
    week: MenuWeek,
  ) => Promise<{ week: MenuWeek; modelUsed: string }>;
  onSave: (
    week: MenuWeek,
    options: { pushImmediately: boolean },
  ) => Promise<void>;
  onRollback?: (weekStart: string) => Promise<void>;
}

function createEmptyMeals(): MealsRecord {
  return {
    breakfast: [],
    morning_snack: [],
    lunch: [],
    afternoon_snack: [],
    dinner: null,
  };
}

function createEmptyDay(date: string): MenuDay {
  return {
    date,
    weekday: getIsoWeekday(date),
    meals: createEmptyMeals(),
  };
}

function createBlankWeek(weekStart: string): MenuWeek {
  const days = [0, 1, 2, 3, 4].map((offset) =>
    createEmptyDay(addDays(weekStart, offset)),
  );
  return {
    schemaVersion: 1,
    weekStart,
    weekEnd: addDays(weekStart, 4),
    headerDateText: null,
    schoolName: null,
    days,
  };
}

function parseQuickDishLine(rawLine: string): DishItem | null {
  let text = rawLine.trim();
  if (!text) {
    return null;
  }

  let note: string | null = null;
  const noteMatch = /\[([^\]]+)\]\s*$/.exec(text);
  if (noteMatch?.[1]) {
    note = noteMatch[1].trim() || null;
    text = text.slice(0, noteMatch.index).trim();
  }

  let allergyAlt: string | null = null;
  const altMatch = /[（(]([^）)]+)[）)]\s*$/.exec(text);
  if (altMatch?.[1]) {
    allergyAlt = altMatch[1].trim() || null;
    text = text.slice(0, altMatch.index).trim();
  }

  const cleanName = text.replace(/[()（）]/g, '').trim();
  if (!cleanName) {
    return null;
  }

  return {
    name: cleanName.slice(0, 40),
    allergyAlt: allergyAlt ? allergyAlt.slice(0, 40) : null,
    note: note ? note.slice(0, 120) : null,
    truncated: false,
  };
}

function cloneSlot(slot: readonly DishItem[] | null): DishItem[] | null {
  return slot ? slot.map((d) => ({ ...d })) : null;
}

function cleanSlot(slot: readonly DishItem[] | null): DishItem[] | null {
  if (!slot) {
    return null;
  }
  return slot
    .filter((d) => d.name.trim().length > 0)
    .map((d) => ({
      ...d,
      name: d.name.trim(),
      allergyAlt: d.allergyAlt?.trim() || null,
      note: d.note?.trim() || null,
    }));
}

function cloneWeek(week: MenuWeek): MenuWeek {
  return {
    ...week,
    days: week.days.map((day) => {
      const nextMeals = {} as MealsRecord;
      for (const slot of MEAL_SLOTS) {
        nextMeals[slot] = cloneSlot(day.meals[slot]);
      }
      return {
        ...day,
        meals: nextMeals,
        homeAdvice: day.homeAdvice
          ? {
              headline: day.homeAdvice.headline,
              summary: day.homeAdvice.summary,
              shouldEat: [...day.homeAdvice.shouldEat],
              avoidOrLess: [...day.homeAdvice.avoidOrLess],
            }
          : day.homeAdvice,
      };
    }),
  };
}

export function AdminWeekEditor({
  initialMonday,
  initialWeek,
  publishedWeeks,
  submitLabel,
  hideWeekSwitcher = false,
  onDraftChange,
  onGenerateAdvice,
  onSave,
  onRollback,
}: WeekEditorProps) {
  const findExisting = (monday: string): AdminWeekResponse | undefined =>
    publishedWeeks.find((w) => w.week.weekStart === monday);

  const initialExisting = findExisting(initialMonday);
  const [draft, setDraft] = useState<MenuWeek>(() =>
    initialWeek
      ? cloneWeek(initialWeek)
      : initialExisting
        ? cloneWeek(initialExisting.week)
        : createBlankWeek(initialMonday),
  );

  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;

  useEffect(() => {
    onDraftChangeRef.current?.(draft);
  }, [draft]);

  const [activeDayDate, setActiveDayDate] = useState<string>(
    () => draft.days[0]?.date ?? initialMonday,
  );
  const [quickPasteSlot, setQuickPasteSlot] = useState<MealSlot | null>(null);
  const [quickPasteText, setQuickPasteText] = useState('');
  const [pushImmediately, setPushImmediately] = useState(false);
  const [generatingAdvice, setGeneratingAdvice] = useState(false);
  const [editingAdvice, setEditingAdvice] = useState(false);
  const [staleAdviceDates, setStaleAdviceDates] = useState<string[]>([]);
  const adviceReqIdRef = useRef(0);
  const [adviceStatus, setAdviceStatus] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);

  const currentPublished = findExisting(draft.weekStart);

  const selectMonday = (rawDate: string) => {
    if (!rawDate) {
      return;
    }
    const monday = getMondayOfWeek(rawDate);
    if (hideWeekSwitcher) {
      // Reanchoring Monday in draft-review mode keeps parsed dishes and homeAdvice aligned by weekday
      const reanchoredDays = draft.days.map((day) => {
        const nextDate = addDays(monday, day.weekday - 1);
        return {
          ...day,
          date: nextDate,
        };
      });
      const lastDate = reanchoredDays[reanchoredDays.length - 1]?.date ?? monday;
      setDraft({
        ...draft,
        weekStart: monday,
        weekEnd: lastDate,
        days: reanchoredDays,
      });
      setActiveDayDate(reanchoredDays[0]?.date ?? monday);
      return;
    }
    const existing = findExisting(monday);
    const next = existing ? cloneWeek(existing.week) : createBlankWeek(monday);
    setDraft(next);
    setActiveDayDate(next.days[0]?.date ?? monday);
    setQuickPasteSlot(null);
    setQuickPasteText('');
  };

  const handleOpenDaysChange = (selectedDates: string[]) => {
    if (selectedDates.length === 0) {
      return;
    }
    const desired = new Set(selectedDates);
    const nextDays = [0, 1, 2, 3, 4, 5, 6]
      .map((offset) => addDays(draft.weekStart, offset))
      .filter((date) => desired.has(date))
      .map((date) => {
        const existing = draft.days.find((d) => d.date === date);
        return existing ?? createEmptyDay(date);
      });

    if (nextDays.length === 0) {
      return;
    }

    const lastDate = nextDays[nextDays.length - 1]?.date ?? draft.weekStart;
    setDraft({
      ...draft,
      weekEnd: lastDate,
      days: nextDays,
    });

    if (!nextDays.some((d) => d.date === activeDayDate)) {
      setActiveDayDate(nextDays[0]?.date ?? draft.weekStart);
    }
  };

  const activeDay =
    draft.days.find((d) => d.date === activeDayDate) ?? draft.days[0] ?? null;

  const updateActiveDayMeals = (updater: (meals: MealsRecord) => MealsRecord) => {
    if (!activeDay) {
      return;
    }
    const targetDate = activeDay.date;
    let shouldMarkStale = false;
    setDraft((prev) => ({
      ...prev,
      days: prev.days.map((day) => {
        if (day.date !== targetDate) {
          return day;
        }
        const nextMeals = updater(day.meals);
        const nextDayCandidate: MenuDay = { ...day, meals: nextMeals };
        if (!dayHasServedDishes(nextDayCandidate)) {
          return { ...nextDayCandidate, homeAdvice: null };
        }
        if (day.homeAdvice) {
          shouldMarkStale = true;
        }
        return nextDayCandidate;
      }),
    }));
    if (shouldMarkStale) {
      setStaleAdviceDates((prev) =>
        prev.includes(targetDate) ? prev : [...prev, targetDate],
      );
    }
  };

  const setMealServed = (slot: MealSlot, served: boolean) => {
    updateActiveDayMeals((meals) => ({
      ...meals,
      [slot]: served ? (meals[slot] ?? []) : null,
    }));
  };

  const addDish = (slot: MealSlot) => {
    updateActiveDayMeals((meals) => {
      const current = meals[slot] ?? [];
      if (current.length >= 12) {
        return meals;
      }
      return {
        ...meals,
        [slot]: [
          ...current,
          { name: '', allergyAlt: null, note: null, truncated: false },
        ],
      };
    });
  };

  const updateDish = (
    slot: MealSlot,
    index: number,
    patch: Partial<DishItem>,
  ) => {
    updateActiveDayMeals((meals) => {
      const current = meals[slot];
      if (!current) {
        return meals;
      }
      return {
        ...meals,
        [slot]: current.map((item, i) =>
          i === index ? { ...item, ...patch } : item,
        ),
      };
    });
  };

  const removeDish = (slot: MealSlot, index: number) => {
    updateActiveDayMeals((meals) => {
      const current = meals[slot];
      if (!current) {
        return meals;
      }
      return {
        ...meals,
        [slot]: current.filter((_, i) => i !== index),
      };
    });
  };

  const applyQuickPaste = (slot: MealSlot) => {
    const parsed = quickPasteText
      .split(/\r?\n/)
      .map(parseQuickDishLine)
      .filter((item): item is DishItem => item !== null)
      .slice(0, 12);

    if (parsed.length > 0) {
      updateActiveDayMeals((meals) => ({
        ...meals,
        [slot]: parsed,
      }));
    }
    setQuickPasteSlot(null);
    setQuickPasteText('');
  };

  const cleanHomeAdvice = (
    advice: HomeAdvice | null | undefined,
  ): HomeAdvice | null => {
    if (!advice) {
      return null;
    }
    const headline = advice.headline.trim().slice(0, 48);
    const summary = advice.summary.trim().slice(0, 160);
    const shouldEat = advice.shouldEat
      .map((s) => s.trim().slice(0, 80))
      .filter((s) => s.length > 0)
      .slice(0, 4);
    const avoidOrLess = advice.avoidOrLess
      .map((s) => s.trim().slice(0, 80))
      .filter((s) => s.length > 0)
      .slice(0, 4);
    if (
      !headline ||
      !summary ||
      shouldEat.length === 0 ||
      avoidOrLess.length === 0
    ) {
      return null;
    }
    return { headline, summary, shouldEat, avoidOrLess };
  };

  const buildCleanedWeek = (source: MenuWeek): MenuWeek => ({
    ...source,
    headerDateText: source.headerDateText?.trim() || null,
    schoolName: source.schoolName?.trim() || null,
    weekEnd: source.days[source.days.length - 1]?.date ?? source.weekStart,
    days: source.days.map((day) => {
      const cleanedMeals = {} as MealsRecord;
      for (const slot of MEAL_SLOTS) {
        cleanedMeals[slot] = cleanSlot(day.meals[slot]);
      }
      const nextDay: MenuDay = {
        ...day,
        meals: cleanedMeals,
      };
      return {
        ...nextDay,
        homeAdvice: dayHasServedDishes(nextDay)
          ? cleanHomeAdvice(day.homeAdvice)
          : null,
      };
    }),
  });

  const handleGenerateAdvice = async () => {
    if (!onGenerateAdvice) {
      return;
    }
    const reqId = adviceReqIdRef.current + 1;
    adviceReqIdRef.current = reqId;
    const requestedWeekStart = draft.weekStart;
    setGeneratingAdvice(true);
    setAdviceStatus(null);
    try {
      const cleaned = buildCleanedWeek(draft);
      const result = await onGenerateAdvice(cleaned);
      if (adviceReqIdRef.current !== reqId) {
        return;
      }
      const adviceByDate = new Map(
        result.week.days.map((d) => [d.date, d.homeAdvice ?? null]),
      );
      setDraft((prev) => {
        if (prev.weekStart !== requestedWeekStart) {
          return prev;
        }
        return {
          ...prev,
          days: prev.days.map((day) => {
            const generated = adviceByDate.get(day.date);
            if (generated === undefined) {
              return day;
            }
            return {
              ...day,
              homeAdvice: dayHasServedDishes(day)
                ? generated
                  ? {
                      headline: generated.headline,
                      summary: generated.summary,
                      shouldEat: [...generated.shouldEat],
                      avoidOrLess: [...generated.avoidOrLess],
                    }
                  : null
                : null,
            };
          }),
        };
      });
      setStaleAdviceDates([]);
      setAdviceStatus({
        tone: 'success',
        text: `已由 ${result.modelUsed} 生成本周每日回家营养建议，确认后请点击下方「保存并发布」生效。`,
      });
    } catch (err) {
      if (adviceReqIdRef.current !== reqId) {
        return;
      }
      setAdviceStatus({
        tone: 'danger',
        text:
          err instanceof Error
            ? err.message
            : '生成回家营养建议失败，请稍后重试',
      });
    } finally {
      if (adviceReqIdRef.current === reqId) {
        setGeneratingAdvice(false);
      }
    }
  };

  const updateActiveDayAdvice = (patch: Partial<HomeAdvice>) => {
    if (!activeDay?.homeAdvice) {
      return;
    }
    const targetDate = activeDay.date;
    setDraft((prev) => ({
      ...prev,
      days: prev.days.map((day) =>
        day.date === targetDate && day.homeAdvice
          ? { ...day, homeAdvice: { ...day.homeAdvice, ...patch } }
          : day,
      ),
    }));
    setStaleAdviceDates((prev) => prev.filter((d) => d !== targetDate));
  };

  const clearActiveDayAdvice = () => {
    if (!activeDay) {
      return;
    }
    const targetDate = activeDay.date;
    setDraft((prev) => ({
      ...prev,
      days: prev.days.map((day) =>
        day.date === targetDate ? { ...day, homeAdvice: null } : day,
      ),
    }));
    setStaleAdviceDates((prev) => prev.filter((d) => d !== targetDate));
    setEditingAdvice(false);
  };

  const performSave = async () => {
    const cleaned = buildCleanedWeek(draft);
    await onSave(cleaned, { pushImmediately });
    setPushImmediately(false);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performSave();
  };

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <section aria-label="周食谱元信息" className={styles.section}>
        <div className={styles.topBar}>
          <div className={styles.datePickerWrap}>
            <DatePicker
              label="目标周 (自动对齐周一)"
              locale="zh-CN"
              showToday
              value={calendarDateToLocalDate(draft.weekStart)}
              onChange={(picked) => {
                if (picked) {
                  selectMonday(localDateToCalendarDate(picked));
                }
              }}
            />
          </div>

          <div className={styles.statusActions}>
            <Badge
              tone={currentPublished ? 'success' : 'neutral'}
              dot={Boolean(currentPublished)}
              pill
            >
              {currentPublished
                ? `已发布 v${currentPublished.revision}`
                : '新建周食谱'}
            </Badge>

            {onGenerateAdvice ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={generatingAdvice}
                onClick={() => void handleGenerateAdvice()}
              >
                <Sparkles
                  size={14}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className={styles.buttonIcon}
                />
                ✨ 一键生成本周回家营养建议
              </Button>
            ) : null}

            {!hideWeekSwitcher &&
            onRollback &&
            currentPublished?.hasPreviousRevision ? (
              <ConfirmMorph
                tone="neutral"
                label={`回滚到上一版本 (v${currentPublished.previousRevision?.revision ?? ''})`}
                icon={<History size={15} strokeWidth={1.75} />}
                prompt={`确认回滚到 v${currentPublished.previousRevision?.revision ?? ''} 吗？`}
                confirmLabel="确认回滚"
                cancelLabel="取消"
                pendingLabel="正在回滚"
                doneLabel="已回滚"
                onConfirm={() => onRollback(draft.weekStart)}
              />
            ) : null}
          </div>
        </div>

        {adviceStatus ? (
          <Alert
            tone={adviceStatus.tone}
            title={
              adviceStatus.tone === 'success'
                ? '回家营养建议已生成'
                : '回家营养建议生成失败'
            }
            onDismiss={() => setAdviceStatus(null)}
          >
            {adviceStatus.text}
          </Alert>
        ) : null}

        {!hideWeekSwitcher && publishedWeeks.length > 0 ? (
          <div className={styles.weekList}>
            <span className={styles.weekLabel}>快速切换已发布周：</span>
            {publishedWeeks.map((w) => (
              <Button
                key={w.week.weekStart}
                type="button"
                size="sm"
                variant={
                  w.week.weekStart === draft.weekStart ? 'primary' : 'secondary'
                }
                onClick={() => selectMonday(w.week.weekStart)}
              >
                {`${w.week.weekStart} (v${w.revision})`}
              </Button>
            ))}
          </div>
        ) : null}

        <div className={styles.metaGrid}>
          <Input
            label="幼儿园名称 (可选，公开页默认脱敏隐藏)"
            maxLength={60}
            value={draft.schoolName ?? ''}
            onChange={(e) =>
              setDraft({ ...draft, schoolName: e.target.value || null })
            }
            placeholder="例如：阳光森林幼儿园"
          />
          <Input
            label="原图表头日期标注 (可选)"
            maxLength={80}
            value={draft.headerDateText ?? ''}
            onChange={(e) =>
              setDraft({ ...draft, headerDateText: e.target.value || null })
            }
            placeholder="例如：2026.12.21 - 2026.12.25"
          />
        </div>

        <div className={styles.toggleBlock}>
          <p className={styles.blockLabel}>本周开园日期 (弹性 1 至 7 天)</p>
          <p className={styles.blockHint}>
            点击切换开园日，支持法定节假日短周与周六、周日调休
          </p>
          <div className={styles.toggleRow}>
            <ToggleGroup
              type="multiple"
              label="本周开园日期"
              value={draft.days.map((d) => d.date)}
              onValueChange={handleOpenDaysChange}
            >
              {[0, 1, 2, 3, 4, 5, 6].map((offset) => {
                const date = addDays(draft.weekStart, offset);
                return (
                  <ToggleGroupItem
                    key={date}
                    value={date}
                    label={`${formatWeekdayCn(offset + 1)} ${formatShortMonthDay(date)}`}
                  >
                    {`${formatWeekdayCn(offset + 1)} ${formatShortMonthDay(date)}`}
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          </div>
        </div>
      </section>

      <section aria-label="每日五餐菜品编辑" className={styles.section}>
        <SegmentedControl
          label="切换编辑日期"
          fullWidth
          className={styles.segmentedFull}
          value={activeDay?.date ?? ''}
          onValueChange={(nextDate) => {
            setActiveDayDate(nextDate);
            setQuickPasteSlot(null);
          }}
          options={draft.days.map((day) => ({
            value: day.date,
            label: `${formatWeekdayCn(day.weekday)} ${formatShortMonthDay(day.date)}`,
          }))}
        />

        {activeDay ? (
          <div className={styles.slotsStack}>
            {activeDay.homeAdvice ? (
              <div className={styles.advicePreviewBox}>
                <div className={styles.advicePreviewHeader}>
                  <div className={styles.adviceHeaderLeft}>
                    <span className={styles.advicePreviewTitle}>
                      🏠 当日回家营养建议：{activeDay.homeAdvice.headline}
                    </span>
                    {staleAdviceDates.includes(activeDay.date) ? (
                      <Badge size="sm" tone="warning" pill>
                        菜品已改动，建议重算或核对
                      </Badge>
                    ) : null}
                  </div>
                  <div className={styles.adviceHeaderActions}>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setEditingAdvice((v) => !v)}
                    >
                      <Pencil
                        size={13}
                        strokeWidth={1.75}
                        aria-hidden="true"
                        className={styles.buttonIcon}
                      />
                      {editingAdvice ? '收起微调' : '编辑建议'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={clearActiveDayAdvice}
                    >
                      清空当日建议
                    </Button>
                  </div>
                </div>

                {editingAdvice ? (
                  <div className={styles.adviceEditFields}>
                    <Input
                      label="一句话摘要 (胶囊入口展示，最多 48 字)"
                      maxLength={48}
                      value={activeDay.homeAdvice.headline}
                      onChange={(e) =>
                        updateActiveDayAdvice({ headline: e.target.value })
                      }
                    />
                    <Textarea
                      label="在园营养速览 (最多 160 字)"
                      rows={2}
                      maxLength={160}
                      value={activeDay.homeAdvice.summary}
                      onChange={(e) =>
                        updateActiveDayAdvice({ summary: e.target.value })
                      }
                    />
                    <div className={styles.advicePreviewCols}>
                      <Textarea
                        label="🥗 回家建议补充 (每行一条，最多 4 条)"
                        rows={3}
                        value={activeDay.homeAdvice.shouldEat.join('\n')}
                        onChange={(e) =>
                          updateActiveDayAdvice({
                            shouldEat: e.target.value.split(/\r?\n/),
                          })
                        }
                      />
                      <Textarea
                        label="🚫 今晚尽量少吃 (每行一条，最多 4 条)"
                        rows={3}
                        value={activeDay.homeAdvice.avoidOrLess.join('\n')}
                        onChange={(e) =>
                          updateActiveDayAdvice({
                            avoidOrLess: e.target.value.split(/\r?\n/),
                          })
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <p className={styles.advicePreviewSummary}>
                      {activeDay.homeAdvice.summary}
                    </p>
                    <div className={styles.advicePreviewCols}>
                      <div>
                        <p className={styles.advicePreviewSubhead}>🥗 建议补充</p>
                        <ul className={styles.advicePreviewList}>
                          {activeDay.homeAdvice.shouldEat.map((item, idx) => (
                            <li key={`adm-eat-${idx}`}>{item}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className={styles.advicePreviewSubhead}>🚫 尽量少吃</p>
                        <ul className={styles.advicePreviewList}>
                          {activeDay.homeAdvice.avoidOrLess.map((item, idx) => (
                            <li key={`adm-avoid-${idx}`}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {MEAL_SLOTS.map((slot) => {
              const dishes = activeDay.meals[slot];
              const isServed = dishes !== null;
              return (
                <div key={slot} className={styles.slotBox}>
                  <div className={styles.slotHeader}>
                    <div className={styles.slotTitleRow}>
                      <span className={styles.slotTitle}>
                        {MEAL_SLOT_LABELS[slot]}
                      </span>
                      <Switch
                        label="供应"
                        checked={isServed}
                        onCheckedChange={(checked) =>
                          setMealServed(slot, checked)
                        }
                      />
                    </div>

                    {isServed ? (
                      <div className={styles.slotActions}>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setQuickPasteSlot(
                              quickPasteSlot === slot ? null : slot,
                            );
                            setQuickPasteText('');
                          }}
                        >
                          <ClipboardPaste
                            size={14}
                            strokeWidth={1.75}
                            aria-hidden="true"
                            className={styles.buttonIcon}
                          />
                          批量粘贴
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => addDish(slot)}
                        >
                          <Plus
                            size={14}
                            strokeWidth={1.75}
                            aria-hidden="true"
                            className={styles.buttonIcon}
                          />
                          添加菜品
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  {isServed && quickPasteSlot === slot ? (
                    <div className={styles.pasteBox}>
                      <Textarea
                        label="批量粘贴本餐菜品"
                        rows={3}
                        value={quickPasteText}
                        onChange={(e) => setQuickPasteText(e.target.value)}
                        placeholder={'每行一道菜，例如：\n小米南瓜粥[健脾]\n番茄炒鸡蛋（番茄炒肉丝）'}
                        description="圆括号自动解析为过敏替代，方括号自动解析为园方标注"
                      />
                      <div className={styles.pasteFooter}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setQuickPasteSlot(null)}
                        >
                          取消
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => applyQuickPaste(slot)}
                        >
                          替换本餐菜品
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {!isServed ? (
                    <p className={styles.emptySlotText}>本餐次不供应</p>
                  ) : dishes.length === 0 ? (
                    <p className={styles.emptySlotText}>
                      暂无菜品，点击上方「添加菜品」或「批量粘贴」录入
                    </p>
                  ) : (
                    <div className={styles.dishList}>
                      {dishes.map((dish, idx) => (
                        <div key={`${slot}-${idx}`} className={styles.dishRow}>
                          <input
                            type="text"
                            maxLength={40}
                            aria-label={`${MEAL_SLOT_LABELS[slot]}第 ${idx + 1} 道菜名`}
                            value={dish.name}
                            onChange={(e) =>
                              updateDish(slot, idx, { name: e.target.value })
                            }
                            placeholder="菜名 (不含括号)"
                            className={styles.compactInput}
                          />
                          <input
                            type="text"
                            maxLength={40}
                            aria-label={`${MEAL_SLOT_LABELS[slot]}第 ${idx + 1} 道过敏替代`}
                            value={dish.allergyAlt ?? ''}
                            onChange={(e) =>
                              updateDish(slot, idx, {
                                allergyAlt: e.target.value || null,
                              })
                            }
                            placeholder="过敏替代 (可选)"
                            className={styles.compactInput}
                          />
                          <input
                            type="text"
                            maxLength={120}
                            aria-label={`${MEAL_SLOT_LABELS[slot]}第 ${idx + 1} 道园方标注`}
                            value={dish.note ?? ''}
                            onChange={(e) =>
                              updateDish(slot, idx, {
                                note: e.target.value || null,
                              })
                            }
                            placeholder="园方标注 (可选)"
                            className={styles.compactInput}
                          />
                          <div className={styles.dishTrailing}>
                            <Checkbox
                              label="截断"
                              checked={dish.truncated}
                              onCheckedChange={(checked) =>
                                updateDish(slot, idx, {
                                  truncated: checked === true,
                                })
                              }
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`删除菜品 ${dish.name || idx + 1}`}
                              onClick={() => removeDish(slot, idx)}
                            >
                              <Trash2
                                size={15}
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      <div className={styles.footerBar}>
        <Checkbox
          label="发布后立即推送明日食谱"
          description="适合周日晚补传或临时调整菜单后即时通知家人"
          checked={pushImmediately}
          onCheckedChange={(checked) => setPushImmediately(checked === true)}
        />
        <ActionButton
          label={submitLabel ?? `保存并发布 ${draft.weekStart} 周食谱`}
          pendingLabel="正在发布"
          successLabel="已成功发布"
          onAction={performSave}
        />
      </div>
    </form>
  );
}
