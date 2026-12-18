import { ClipboardPaste, History, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ActionButton } from '@/components/arc/action-button/action-button';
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
  getIsoWeekday,
  getMondayOfWeek,
  type AdminWeekResponse,
  type DishItem,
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

  const currentPublished = findExisting(draft.weekStart);

  const selectMonday = (rawDate: string) => {
    if (!rawDate) {
      return;
    }
    const monday = getMondayOfWeek(rawDate);
    if (hideWeekSwitcher) {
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
    setDraft((prev) => ({
      ...prev,
      days: prev.days.map((day) =>
        day.date === activeDay.date
          ? { ...day, meals: updater(day.meals) }
          : day,
      ),
    }));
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

  const performSave = async () => {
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
