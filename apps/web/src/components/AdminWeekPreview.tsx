import {
  Cherry,
  Drumstick,
  Egg,
  Fish,
  Frown,
  Heart,
  LeafyGreen,
  Milk,
  Pencil,
  ShieldAlert,
  Soup,
  Sparkles,
  Trash2,
  Wheat,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog';
import { Input } from '@/components/arc/input/input';
import SegmentedControl from '@/components/arc/segmented-control/segmented-control';
import {
  DISH_CATEGORY_LABELS,
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  dayHasServedDishes,
  inferDishCategory,
  matchDietaryProfile,
  type DietaryProfileInput,
  type DishCategory,
  type DishItem,
  type MealSlot,
  type MenuDay,
  type MenuWeek,
} from '@kabu-menu/shared';
import { formatShortMonthDay, formatWeekdayCn } from '../lib/url.js';
import styles from './AdminWeekPreview.module.css';

const CATEGORY_ICONS: Record<DishCategory, LucideIcon> = {
  staple: Wheat,
  meat: Drumstick,
  seafood: Fish,
  egg_soy: Egg,
  veggie: LeafyGreen,
  soup: Soup,
  fruit: Cherry,
  drink: Milk,
};

const CATEGORY_CLASS: Record<DishCategory, string> = {
  staple: styles.catStaple ?? '',
  meat: styles.catMeat ?? '',
  seafood: styles.catSeafood ?? '',
  egg_soy: styles.catEggSoy ?? '',
  veggie: styles.catVeggie ?? '',
  soup: styles.catSoup ?? '',
  fruit: styles.catFruit ?? '',
  drink: styles.catDrink ?? '',
};

interface EditingDishTarget {
  dayIndex: number;
  slot: MealSlot;
  dishIndex: number;
}

export interface AdminWeekPreviewProps {
  week: MenuWeek;
  /** Optional 3-track dietary profile for rendering preference pills in Admin preview. */
  dietaryProfile?: DietaryProfileInput;
  /** Called with updated MenuWeek after a lightweight single-dish edit/delete. */
  onUpdateWeek: (nextWeek: MenuWeek) => Promise<void> | void;
  /** Label describing what happens when the dish dialog confirms (e.g. "保存修改" or "更新预览"). */
  saveDishLabel?: string;
}

export function AdminWeekPreview({
  week,
  dietaryProfile,
  onUpdateWeek,
  saveDishLabel = '保存修改',
}: AdminWeekPreviewProps) {
  const [selectedDate, setSelectedDate] = useState<string>(
    () => week.days[0]?.date ?? '',
  );
  const [editing, setEditing] = useState<EditingDishTarget | null>(null);
  const [dishName, setDishName] = useState('');
  const [allergyAlt, setAllergyAlt] = useState('');
  const [note, setNote] = useState('');
  const [savingDish, setSavingDish] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const activeDayIndex = Math.max(
    0,
    week.days.findIndex((d) => d.date === selectedDate),
  );
  const activeDay = week.days[activeDayIndex] ?? week.days[0] ?? null;

  const dayOptions = week.days.map((day) => ({
    value: day.date,
    label: `${formatWeekdayCn(day.weekday)} ${formatShortMonthDay(day.date)}`,
  }));

  const openEditDish = (
    dayIndex: number,
    slot: MealSlot,
    dishIndex: number,
    dish: DishItem,
  ) => {
    setEditing({ dayIndex, slot, dishIndex });
    setDishName(dish.name);
    setAllergyAlt(dish.allergyAlt ?? '');
    setNote(dish.note ?? '');
    setEditError(null);
  };

  const handleSaveDish = async () => {
    if (!editing) {
      return;
    }
    const cleanName = dishName.trim();
    if (!cleanName) {
      setEditError('菜名不能为空');
      return;
    }
    if (/[()（）]/.test(cleanName)) {
      setEditError('菜名不能包含括号，请填到「过敏替代」或「园方标注」');
      return;
    }

    const nextDays = week.days.map((day, idx) => {
      if (idx !== editing.dayIndex) {
        return day;
      }
      const list = day.meals[editing.slot] ?? [];
      let nameChanged = false;
      const updatedList = list.map((item, dIdx) => {
        if (dIdx !== editing.dishIndex) {
          return item;
        }
        nameChanged = item.name !== cleanName;
        const cleanAlt = allergyAlt.trim() || null;
        const altChanged = (item.allergyAlt ?? null) !== cleanAlt;
        return {
          ...item,
          name: cleanName,
          allergyAlt: cleanAlt,
          note: note.trim() || null,
          truncated: nameChanged ? false : item.truncated,
          dietaryFlags: nameChanged || altChanged ? null : item.dietaryFlags,
        };
      });
      return {
        ...day,
        meals: {
          ...day.meals,
          [editing.slot]: updatedList,
        },
        // Clear cached AI homeAdvice when dish name changes so stale dish advice isn't shown
        homeAdvice: nameChanged ? null : day.homeAdvice,
      };
    });

    setSavingDish(true);
    setEditError(null);
    try {
      await onUpdateWeek({ ...week, days: nextDays });
      setEditing(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSavingDish(false);
    }
  };

  const handleDeleteDish = async () => {
    if (!editing) {
      return;
    }
    const nextDays = week.days.map((day, idx) => {
      if (idx !== editing.dayIndex) {
        return day;
      }
      const list = day.meals[editing.slot] ?? [];
      const updatedList = list.filter((_, dIdx) => dIdx !== editing.dishIndex);
      const nextDayCandidate: MenuDay = {
        ...day,
        meals: {
          ...day.meals,
          [editing.slot]: updatedList.length > 0 ? updatedList : null,
        },
      };
      return {
        ...nextDayCandidate,
        // Clear stale AI homeAdvice after deleting a dish
        homeAdvice: dayHasServedDishes(nextDayCandidate) ? null : null,
      };
    });

    setSavingDish(true);
    setEditError(null);
    try {
      await onUpdateWeek({ ...week, days: nextDays });
      setEditing(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : '删除失败，请重试');
    } finally {
      setSavingDish(false);
    }
  };

  if (!activeDay) {
    return null;
  }

  return (
    <div className={styles.wrap}>
      {dayOptions.length > 1 ? (
        <SegmentedControl
          label="切换查看日期"
          options={dayOptions}
          value={activeDay.date}
          onValueChange={setSelectedDate}
        />
      ) : null}

      {activeDay.homeAdvice ? (
        <div className={styles.adviceBox}>
          <div className={styles.adviceHeader}>
            <span className={styles.adviceTitle}>
              <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
              回家营养建议
            </span>
            <Badge size="sm" tone="success" pill>
              AI 已生成
            </Badge>
          </div>
          <p className={styles.adviceHeadline}>
            {activeDay.homeAdvice.headline}
          </p>
          <p className={styles.adviceSummary}>{activeDay.homeAdvice.summary}</p>
          <div className={styles.adviceLists}>
            <p className={styles.adviceLine}>
              <strong>宜补：</strong>
              {activeDay.homeAdvice.shouldEat.join('；')}
            </p>
            <p className={styles.adviceLine}>
              <strong>少吃：</strong>
              {activeDay.homeAdvice.avoidOrLess.join('；')}
            </p>
          </div>
        </div>
      ) : (
        <div className={styles.adviceEmpty}>
          <span>当日尚未生成 AI 回家营养建议</span>
        </div>
      )}

      <div className={styles.mealsGrid}>
        {MEAL_SLOTS.map((slot) => {
          const dishes = activeDay.meals[slot];
          if (!dishes || dishes.length === 0) {
            return (
              <div key={slot} className={styles.mealRowUnserved}>
                <span className={styles.mealLabel}>
                  {MEAL_SLOT_LABELS[slot]}
                </span>
                <span className={styles.unservedHint}>不供应</span>
              </div>
            );
          }

          return (
            <div key={slot} className={styles.mealCard}>
              <div className={styles.mealCardHeader}>
                <span className={styles.mealLabel}>
                  {MEAL_SLOT_LABELS[slot]}
                </span>
                <span className={styles.dishCount}>{dishes.length} 道</span>
              </div>
              <ul className={styles.dishList}>
                {dishes.map((dish, dishIdx) => {
                  const cat = inferDishCategory(dish.name, slot);
                  const CatIcon = CATEGORY_ICONS[cat];
                  const dietary = dietaryProfile
                    ? matchDietaryProfile(dish, dietaryProfile)
                    : null;
                  const showAllergy = Boolean(dietary?.allergy.hasMatch);
                  const showDislike =
                    !showAllergy && Boolean(dietary?.dislike.hasMatch);
                  const showLiked =
                    !showAllergy &&
                    !showDislike &&
                    Boolean(dietary?.liked.hasMatch);
                  const rawAllergyText =
                    dietary?.allergy.matchedKeywords.join('、') ?? '';
                  const allergyText =
                    rawAllergyText.length > 10
                      ? `${rawAllergyText.slice(0, 9)}…`
                      : rawAllergyText;
                  const dislikeText =
                    dietary?.dislike.matchedKeywords.join('、') ?? '';
                  const likedText =
                    dietary?.liked.matchedKeywords.join('、') ?? '';
                  const hasPreferencePill =
                    showAllergy || showDislike || showLiked;
                  const hasMetaBadges =
                    Boolean(dish.allergyAlt) ||
                    Boolean(dish.note) ||
                    dish.truncated;
                  const showSafeAllergySwap = Boolean(
                    dietary?.allergy.matchedInName &&
                      dish.allergyAlt &&
                      !dietary.allergy.matchedInAlt &&
                      !dietary.dislike.matchedInAlt,
                  );
                  const showSafeDislikeSwap = Boolean(
                    !showAllergy &&
                      dietary?.dislike.matchedInName &&
                      dish.allergyAlt &&
                      !dietary.dislike.matchedInAlt &&
                      !dietary.allergy.matchedInAlt,
                  );
                  return (
                    <li
                      key={`${dish.name}-${dishIdx}`}
                      className={[
                        styles.dishItem,
                        showAllergy
                          ? styles.dishItemAllergy
                          : showDislike
                            ? styles.dishItemAlert
                            : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <div className={styles.dishMain}>
                        <span
                          className={[styles.catChip, CATEGORY_CLASS[cat]]
                            .filter(Boolean)
                            .join(' ')}
                          title={DISH_CATEGORY_LABELS[cat]}
                          aria-label={DISH_CATEGORY_LABELS[cat]}
                          role="img"
                        >
                          <CatIcon
                            size={13}
                            strokeWidth={1.85}
                            aria-hidden="true"
                          />
                        </span>
                        <div className={styles.dishText}>
                          <div className={styles.dishNameRow}>
                            <span className={styles.dishName}>{dish.name}</span>
                            {hasPreferencePill ? (
                              <div className={styles.dishAlertPills}>
                                {showAllergy ? (
                                  <Badge
                                    tone="danger"
                                    size="sm"
                                    pill
                                    icon={
                                      <ShieldAlert size={11} strokeWidth={1.85} />
                                    }
                                    title={`过敏预警：含「${rawAllergyText}」`}
                                    aria-label={`过敏 · ${rawAllergyText}`}
                                  >
                                    {`过敏 · ${allergyText}`}
                                  </Badge>
                                ) : showDislike ? (
                                  <Badge
                                    tone="warning"
                                    size="sm"
                                    pill
                                    icon={<Frown size={11} strokeWidth={1.85} />}
                                    title={`不爱吃：命中「${dislikeText}」`}
                                    aria-label={`不爱吃（${dislikeText}）`}
                                  >
                                    不爱吃
                                  </Badge>
                                ) : showLiked ? (
                                  <Badge
                                    color="rose"
                                    size="sm"
                                    pill
                                    icon={
                                      <Heart
                                        size={10}
                                        strokeWidth={2}
                                        fill="currentColor"
                                      />
                                    }
                                    title={`宝宝爱吃：命中「${likedText}」`}
                                    aria-label={`爱吃（${likedText}）`}
                                  >
                                    爱吃
                                  </Badge>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                          {showSafeAllergySwap ? (
                            <p className={styles.altHintDanger}>
                              {`原菜含过敏食材「${rawAllergyText}」，可更换替代：${dish.allergyAlt}`}
                            </p>
                          ) : showSafeDislikeSwap ? (
                            <p className={styles.altHint}>
                              {`原菜命中不爱吃「${dislikeText}」，可选替代菜：${dish.allergyAlt}`}
                            </p>
                          ) : null}
                          {hasMetaBadges ? (
                            <div className={styles.dishMeta}>
                              {dish.allergyAlt ? (
                                <Badge color="amber" size="sm" outline>
                                  {`过敏替代：${dish.allergyAlt}`}
                                </Badge>
                              ) : null}
                              {dish.note ? (
                                <Badge color="teal" size="sm">
                                  {`标注：${dish.note}`}
                                </Badge>
                              ) : null}
                              {dish.truncated ? (
                                <Badge tone="warning" size="sm">
                                  文字截断
                                </Badge>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={styles.editButton}
                        aria-label={`修改菜品 ${dish.name}`}
                        title="点击微调菜名错字"
                        onClick={() =>
                          openEditDish(activeDayIndex, slot, dishIdx, dish)
                        }
                      >
                        <Pencil size={13} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !savingDish) {
            setEditing(null);
          }
        }}
      >
        <DialogContent
          title="微调单道菜品"
          description="仅用于快速修正 AI 识图错别字或补充过敏替代"
        >
          <div className={styles.dialogForm}>
            <Input
              label="菜名"
              maxLength={40}
              value={dishName}
              onChange={(e) => setDishName(e.target.value)}
              placeholder="例如：清蒸鲈鱼"
            />
            <Input
              label="过敏替代（可选）"
              maxLength={40}
              value={allergyAlt}
              onChange={(e) => setAllergyAlt(e.target.value)}
              placeholder="园方括号中的替代菜，无则留空"
            />
            <Input
              label="园方标注（可选）"
              maxLength={120}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：健脾养胃，无则留空"
            />
            {editError ? (
              <Alert tone="danger" title="无法保存">
                {editError}
              </Alert>
            ) : null}
            <div className={styles.dialogActions}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingDish}
                onClick={() => void handleDeleteDish()}
              >
                <Trash2
                  size={14}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className={styles.buttonIcon}
                />
                删除该菜
              </Button>
              <div className={styles.dialogRightActions}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={savingDish}
                  onClick={() => setEditing(null)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  size="sm"
                  loading={savingDish}
                  onClick={() => void handleSaveDish()}
                >
                  {saveDishLabel}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
