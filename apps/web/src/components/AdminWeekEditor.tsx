import { useEffect, useState, type FormEvent } from 'react';
import {
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  addDays,
  getIsoWeekday,
  getMondayOfWeek,
  type AdminWeekResponse,
  type DishItem,
  type MealSlot,
  type MealsRecord,
  type MenuDay,
  type MenuWeek,
} from '@kabu-menu/shared';
import { formatShortMonthDay, formatWeekdayCn } from '../lib/url.js';

interface WeekEditorProps {
  initialMonday: string;
  initialWeek?: MenuWeek;
  publishedWeeks: AdminWeekResponse[];
  saving: boolean;
  rollingBack: boolean;
  submitLabel?: string;
  hideWeekSwitcher?: boolean;
  onDraftChange?: (week: MenuWeek) => void;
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

/**
 * Quick line parser for convenient multiline paste:
 *   "菠萝咕咾肉（番茄炒肉丝）[健脾]" -> name, allergyAlt, note
 */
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

  // Strip any stray brackets from name to keep DishItemSchema happy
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
      };
    }),
  };
}

export function AdminWeekEditor({
  initialMonday,
  initialWeek,
  publishedWeeks,
  saving,
  rollingBack,
  submitLabel,
  hideWeekSwitcher = false,
  onDraftChange,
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
  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);
  const [activeDayDate, setActiveDayDate] = useState<string>(
    () => draft.days[0]?.date ?? initialMonday,
  );
  const [quickPasteSlot, setQuickPasteSlot] = useState<MealSlot | null>(null);
  const [quickPasteText, setQuickPasteText] = useState('');
  const [pushImmediately, setPushImmediately] = useState(false);

  const currentPublished = findExisting(draft.weekStart);

  const selectMonday = (rawDate: string) => {
    if (!rawDate) {
      return;
    }
    const monday = getMondayOfWeek(rawDate);
    if (hideWeekSwitcher) {
      // In draft review mode, re-anchor existing draft days onto the newly picked Monday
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

  const toggleDayOffset = (offset: number) => {
    const targetDate = addDays(draft.weekStart, offset);
    const exists = draft.days.some((d) => d.date === targetDate);
    if (exists && draft.days.length <= 1) {
      return;
    }

    const nextDays = exists
      ? draft.days.filter((d) => d.date !== targetDate)
      : [...draft.days, createEmptyDay(targetDate)].sort((a, b) =>
          a.date.localeCompare(b.date),
        );

    const lastDate = nextDays[nextDays.length - 1]?.date ?? draft.weekStart;
    setDraft({
      ...draft,
      weekEnd: lastDate,
      days: nextDays,
    });

    if (exists && activeDayDate === targetDate) {
      setActiveDayDate(nextDays[0]?.date ?? draft.weekStart);
    } else if (!exists) {
      setActiveDayDate(targetDate);
    }
  };

  const activeDay =
    draft.days.find((d) => d.date === activeDayDate) ?? draft.days[0] ?? null;

  const updateActiveDayMeals = (updater: (meals: MealsRecord) => MealsRecord) => {
    if (!activeDay) {
      return;
    }
    setDraft((prev) => ({
      ...prev,
      days: prev.days.map((day) =>
        day.date === activeDay.date
          ? { ...day, meals: updater(day.meals) }
          : day,
      ),
    }));
  };

  const toggleMealSlot = (slot: MealSlot) => {
    updateActiveDayMeals((meals) => ({
      ...meals,
      [slot]: meals[slot] === null ? [] : null,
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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned: MenuWeek = {
      ...draft,
      headerDateText: draft.headerDateText?.trim() || null,
      schoolName: draft.schoolName?.trim() || null,
      weekEnd: draft.days[draft.days.length - 1]?.date ?? draft.weekStart,
      days: draft.days.map((day) => {
        const cleanedMeals = {} as MealsRecord;
        for (const slot of MEAL_SLOTS) {
          cleanedMeals[slot] = cleanSlot(day.meals[slot]);
        }
        return {
          ...day,
          meals: cleanedMeals,
        };
      }),
    };
    await onSave(cleaned, { pushImmediately });
    setPushImmediately(false);
  };

  const handleRollbackClick = async () => {
    if (!onRollback) {
      return;
    }
    await onRollback(draft.weekStart);
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {/* Week Selector & Revision Status */}
      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="admin-week-start"
              className="text-[14px] font-semibold text-ink"
            >
              目标周（周一）
            </label>
            <input
              id="admin-week-start"
              type="date"
              value={draft.weekStart}
              onChange={(e) => selectMonday(e.target.value)}
              className="rounded-lg border border-line bg-paper px-2.5 py-1.5 font-mono text-[14px] text-ink outline-none focus:border-accent"
            />
          </div>

          <div className="flex items-center gap-2">
            {currentPublished ? (
              <span className="rounded-full bg-warmbg px-2.5 py-1 font-mono text-[12px] font-semibold text-warmtext">
                已发布 v{currentPublished.revision}
              </span>
            ) : (
              <span className="rounded-full border border-line bg-paper px-2.5 py-1 text-[12px] text-muted">
                新建周食谱
              </span>
            )}

            {!hideWeekSwitcher && onRollback && currentPublished?.hasPreviousRevision ? (
              <button
                type="button"
                disabled={rollingBack || saving}
                onClick={() => void handleRollbackClick()}
                className="rounded-full border border-alertborder bg-alertbg px-3 py-1 text-[12px] font-semibold text-accent hover:bg-accent hover:text-white disabled:opacity-50"
              >
                {rollingBack
                  ? '回滚中…'
                  : `回滚到上一版本 (v${currentPublished.previousRevision?.revision ?? ''})`}
              </button>
            ) : null}
          </div>
        </div>

        {!hideWeekSwitcher && publishedWeeks.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-muted">已发布周：</span>
            {publishedWeeks.map((w) => (
              <button
                key={w.week.weekStart}
                type="button"
                onClick={() => selectMonday(w.week.weekStart)}
                className={`rounded-full px-2.5 py-1 font-mono text-[12px] font-medium ${
                  w.week.weekStart === draft.weekStart
                    ? 'bg-accent text-white'
                    : 'border border-line bg-paper text-ink hover:border-accent'
                }`}
              >
                {w.week.weekStart} (v{w.revision})
              </button>
            ))}
          </div>
        ) : null}

        {/* Optional Metadata */}
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="admin-school-name"
              className="mb-1 block text-[12px] font-medium text-muted"
            >
              幼儿园名称（可选，公开页默认隐藏）
            </label>
            <input
              id="admin-school-name"
              type="text"
              maxLength={60}
              value={draft.schoolName ?? ''}
              onChange={(e) =>
                setDraft({ ...draft, schoolName: e.target.value || null })
              }
              placeholder="如：阳光森林幼儿园"
              className="w-full rounded-lg border border-line bg-paper px-3 py-1.5 text-[14px] text-ink outline-none focus:border-accent"
            />
          </div>
          <div>
            <label
              htmlFor="admin-header-date"
              className="mb-1 block text-[12px] font-medium text-muted"
            >
              表头日期标注（可选）
            </label>
            <input
              id="admin-header-date"
              type="text"
              maxLength={80}
              value={draft.headerDateText ?? ''}
              onChange={(e) =>
                setDraft({ ...draft, headerDateText: e.target.value || null })
              }
              placeholder="如：2026年12月21日-12月25日"
              className="w-full rounded-lg border border-line bg-paper px-3 py-1.5 text-[14px] text-ink outline-none focus:border-accent"
            />
          </div>
        </div>

        {/* Elastic 1-7 Days Toggle */}
        <div className="mt-3">
          <p className="mb-1.5 text-[12px] font-medium text-muted">
            本周开园日期（弹性 1–7 天，支持节假日短周与周六/周日调休）：
          </p>
          <div className="grid grid-cols-7 gap-1.5">
            {[0, 1, 2, 3, 4, 5, 6].map((offset) => {
              const date = addDays(draft.weekStart, offset);
              const enabled = draft.days.some((d) => d.date === date);
              return (
                <button
                  key={date}
                  type="button"
                  onClick={() => toggleDayOffset(offset)}
                  className={`flex flex-col items-center rounded-xl border px-1 py-1.5 text-center text-[12px] transition-colors ${
                    enabled
                      ? 'border-accent bg-warmbg font-semibold text-warmtext'
                      : 'border-line bg-paper text-muted opacity-60'
                  }`}
                >
                  <span>{formatWeekdayCn(offset + 1)}</span>
                  <span className="font-mono text-[11px]">
                    {formatShortMonthDay(date)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Active Day Selector & 5 MealSlot Editors */}
      <section className="rounded-2xl border border-line bg-card p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {draft.days.map((day) => (
            <button
              key={day.date}
              type="button"
              onClick={() => {
                setActiveDayDate(day.date);
                setQuickPasteSlot(null);
              }}
              className={`rounded-xl px-3 py-1.5 text-[13px] font-semibold ${
                day.date === activeDay?.date
                  ? 'bg-accent text-white'
                  : 'border border-line bg-paper text-ink hover:border-accent'
              }`}
            >
              {formatWeekdayCn(day.weekday)} {formatShortMonthDay(day.date)}
            </button>
          ))}
        </div>

        {activeDay ? (
          <div className="space-y-3.5">
            {MEAL_SLOTS.map((slot) => {
              const dishes = activeDay.meals[slot];
              const isServed = dishes !== null;
              return (
                <div
                  key={slot}
                  className="rounded-xl border border-line bg-paper p-3"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-bold text-ink">
                        {MEAL_SLOT_LABELS[slot]}
                      </span>
                      <label className="flex cursor-pointer items-center gap-1 text-[12px] text-muted">
                        <input
                          type="checkbox"
                          checked={isServed}
                          onChange={() => toggleMealSlot(slot)}
                        />
                        供应
                      </label>
                    </div>

                    {isServed ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickPasteSlot(
                              quickPasteSlot === slot ? null : slot,
                            );
                            setQuickPasteText('');
                          }}
                          className="rounded-lg border border-line bg-card px-2 py-1 text-[12px] text-muted hover:border-accent hover:text-accent"
                        >
                          批量粘贴
                        </button>
                        <button
                          type="button"
                          onClick={() => addDish(slot)}
                          className="rounded-lg bg-warmbg px-2.5 py-1 text-[12px] font-semibold text-warmtext hover:bg-orange hover:text-white"
                        >
                          + 加一道菜
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {isServed && quickPasteSlot === slot ? (
                    <div className="mb-2.5 rounded-lg border border-line bg-card p-2.5">
                      <p className="mb-1 text-[12px] text-muted">
                        每行一道菜，支持格式：
                        <span className="font-mono">
                          菠萝咕咾肉（番茄炒肉丝）[健脾]
                        </span>
                      </p>
                      <textarea
                        rows={3}
                        value={quickPasteText}
                        onChange={(e) => setQuickPasteText(e.target.value)}
                        placeholder={'小米南瓜粥[健脾]\n奶香花卷（白面馒头）'}
                        className="w-full rounded-lg border border-line bg-paper p-2 text-[13px] text-ink outline-none focus:border-accent"
                      />
                      <div className="mt-1.5 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setQuickPasteSlot(null)}
                          className="rounded-lg px-2.5 py-1 text-[12px] text-muted"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => applyQuickPaste(slot)}
                          className="rounded-lg bg-accent px-3 py-1 text-[12px] font-semibold text-white"
                        >
                          替换本餐菜品
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {!isServed ? (
                    <p className="text-[12px] text-muted">本餐次不供应（null）</p>
                  ) : dishes.length === 0 ? (
                    <p className="text-[12px] text-muted">
                      暂无菜品，点击「+ 加一道菜」或「批量粘贴」添加
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {dishes.map((dish, idx) => (
                        <div
                          key={`${slot}-${idx}`}
                          className="grid grid-cols-1 gap-1.5 rounded-lg border border-line bg-card p-2 sm:grid-cols-12"
                        >
                          <input
                            type="text"
                            maxLength={40}
                            value={dish.name}
                            onChange={(e) =>
                              updateDish(slot, idx, { name: e.target.value })
                            }
                            placeholder="菜名（不含括号）"
                            className="rounded-md border border-line bg-paper px-2 py-1 text-[13px] text-ink outline-none focus:border-accent sm:col-span-4"
                          />
                          <input
                            type="text"
                            maxLength={40}
                            value={dish.allergyAlt ?? ''}
                            onChange={(e) =>
                              updateDish(slot, idx, {
                                allergyAlt: e.target.value || null,
                              })
                            }
                            placeholder="过敏替代（可选）"
                            className="rounded-md border border-line bg-paper px-2 py-1 text-[13px] text-ink outline-none focus:border-accent sm:col-span-3"
                          />
                          <input
                            type="text"
                            maxLength={120}
                            value={dish.note ?? ''}
                            onChange={(e) =>
                              updateDish(slot, idx, {
                                note: e.target.value || null,
                              })
                            }
                            placeholder="园方标注（可选）"
                            className="rounded-md border border-line bg-paper px-2 py-1 text-[13px] text-ink outline-none focus:border-accent sm:col-span-3"
                          />
                          <div className="flex items-center justify-between gap-1 sm:col-span-2">
                            <label
                              className={`flex items-center gap-1 text-[11px] ${
                                dish.truncated
                                  ? 'font-semibold text-accent'
                                  : 'text-muted'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={dish.truncated}
                                onChange={(e) =>
                                  updateDish(slot, idx, {
                                    truncated: e.target.checked,
                                  })
                                }
                              />
                              {dish.truncated ? '⚠️ 截断' : '截断'}
                            </label>
                            <button
                              type="button"
                              onClick={() => removeDish(slot, idx)}
                              className="rounded px-1.5 py-0.5 text-[12px] text-accent hover:bg-alertbg"
                            >
                              删
                            </button>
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

      <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-card px-3.5 py-2.5 text-[13px] text-ink">
          <input
            type="checkbox"
            checked={pushImmediately}
            onChange={(e) => setPushImmediately(e.target.checked)}
            className="h-4 w-4 accent-accent"
          />
          <span>发布后立即向家人推送明日食谱（适合周日晚补传）</span>
        </label>
        <button
          type="submit"
          disabled={saving}
          className="w-full shrink-0 rounded-xl bg-accent px-5 py-3 text-[15px] font-semibold text-white shadow-sm transition-opacity disabled:opacity-50 sm:w-auto"
        >
          {saving
            ? '正在保存发布…'
            : (submitLabel ?? `保存并发布 ${draft.weekStart} 周食谱`)}
        </button>
      </div>
    </form>
  );
}
