import {
  formatCalendarDate,
  getMondayOfWeek,
  isValidCalendarDate,
  parseCalendarDate,
} from './calendar.js';
import { MEAL_SLOTS, MEAL_SLOT_LABELS, type DraftWarning, type MealSlot, type MenuWeek } from './schema.js';

const FULL_DATE_RE = /(20\d{2})\s*[.\-/年]\s*(\d{1,2})\s*[.\-/月]\s*(\d{1,2})\s*日?/g;
const MONTH_DAY_RE = /(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/g;

function extractHeaderDates(headerDateText: string, anchorYear: number): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  for (const match of headerDateText.matchAll(FULL_DATE_RE)) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const candidate = formatCalendarDate(year, month, day);
    if (isValidCalendarDate(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      found.push(candidate);
    }
  }

  if (found.length > 0) {
    return found;
  }

  // Fallback for yearless dates like "12月14日-12月18日" or "12.14-12.18"
  for (const match of headerDateText.matchAll(MONTH_DAY_RE)) {
    const month = Number(match[1]);
    const day = Number(match[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      continue;
    }
    const candidate = formatCalendarDate(anchorYear, month, day);
    if (isValidCalendarDate(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      found.push(candidate);
    }
  }

  return found;
}

/**
 * Computes structured review warnings for a MenuWeek draft:
 * - date_mismatch: recognizable dates in headerDateText disagree with week.weekStart
 * - truncated_text: any DishItem has truncated === true
 * - duplicate_dish: identical DishItem.name appears in 2+ different MealSlots on the same MenuDay
 */
export function computeDraftWarnings(week: MenuWeek): DraftWarning[] {
  const warnings: DraftWarning[] = [];

  if (week.headerDateText) {
    const anchor = parseCalendarDate(week.weekStart);
    const anchorYear = anchor
      ? anchor.year
      : Number(week.weekStart.slice(0, 4));
    const extracted = extractHeaderDates(week.headerDateText, anchorYear);
    if (extracted.length > 0) {
      const firstDate = extracted[0];
      if (firstDate) {
        const expectedMonday = getMondayOfWeek(firstDate);
        if (expectedMonday !== week.weekStart) {
          warnings.push({
            type: 'date_mismatch',
            message: `图片表头日期「${week.headerDateText}」对应周一约为 ${expectedMonday}，与当前目标周 ${week.weekStart} 不符`,
            date: firstDate,
          });
        }
      }
    }
  }

  for (const day of week.days) {
    const slotsByDishName = new Map<string, MealSlot[]>();

    for (const slot of MEAL_SLOTS) {
      const dishes = day.meals[slot];
      if (!dishes) {
        continue;
      }

      const seenInSlot = new Set<string>();
      for (const dish of dishes) {
        const normalizedName = dish.name.trim();
        if (dish.truncated) {
          warnings.push({
            type: 'truncated_text',
            message: `${day.date} ${MEAL_SLOT_LABELS[slot]}「${normalizedName}」疑似文字截断，请对照原图核对`,
            date: day.date,
            slot,
            dishName: normalizedName,
          });
        }

        if (normalizedName && !seenInSlot.has(normalizedName)) {
          seenInSlot.add(normalizedName);
          const list = slotsByDishName.get(normalizedName) ?? [];
          list.push(slot);
          slotsByDishName.set(normalizedName, list);
        }
      }
    }

    for (const [dishName, slots] of slotsByDishName.entries()) {
      if (slots.length >= 2) {
        const labels = slots.map((s) => MEAL_SLOT_LABELS[s]).join('、');
        warnings.push({
          type: 'duplicate_dish',
          message: `${day.date}「${dishName}」同时出现在 ${labels}，请确认是否正常`,
          date: day.date,
          slot: slots[0],
          dishName,
          slots,
        });
      }
    }
  }

  return warnings;
}
