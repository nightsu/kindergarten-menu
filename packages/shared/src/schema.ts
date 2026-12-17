import { z } from 'zod';
import {
  diffDays,
  getIsoWeekday,
  isMondayDate,
  isValidCalendarDate,
} from './calendar.js';

export const MEAL_SLOTS = [
  'breakfast',
  'morning_snack',
  'lunch',
  'afternoon_snack',
  'dinner',
] as const;

export const MealSlotSchema = z.enum(MEAL_SLOTS);
export type MealSlot = z.infer<typeof MealSlotSchema>;

export const MEAL_SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: '早餐',
  morning_snack: '早点',
  lunch: '午餐',
  afternoon_snack: '午点',
  dinner: '晚餐',
};

const BRACKET_RE = /[()（）]/;

export const DishItemSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '菜名不能为空')
    .max(40, '菜名不能超过 40 字')
    .refine(
      (value) => !BRACKET_RE.test(value),
      '菜名不能包含括号，请拆分到 allergyAlt 或 note',
    ),
  allergyAlt: z.string().trim().min(1).max(40).nullable(),
  note: z.string().trim().min(1).max(120).nullable(),
  truncated: z.boolean().default(false),
});
export type DishItem = z.infer<typeof DishItemSchema>;

const CalendarDateSchema = z
  .string()
  .refine(isValidCalendarDate, '必须是有效的日历日期 YYYY-MM-DD');

const MealSlotDishesSchema = z.array(DishItemSchema).max(12).nullable();

export const MealsRecordSchema = z.object({
  breakfast: MealSlotDishesSchema,
  morning_snack: MealSlotDishesSchema,
  lunch: MealSlotDishesSchema,
  afternoon_snack: MealSlotDishesSchema,
  dinner: MealSlotDishesSchema,
});
export type MealsRecord = z.infer<typeof MealsRecordSchema>;

export const MenuDaySchema = z
  .object({
    date: CalendarDateSchema,
    weekday: z.number().int().min(1).max(7),
    meals: MealsRecordSchema,
  })
  .superRefine((day, ctx) => {
    if (isValidCalendarDate(day.date)) {
      const actualWeekday = getIsoWeekday(day.date);
      if (day.weekday !== actualWeekday) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['weekday'],
          message: `日期 ${day.date} 实际为周 ${actualWeekday}，与 weekday=${day.weekday} 不一致`,
        });
      }
    }
  });
export type MenuDay = z.infer<typeof MenuDaySchema>;

export const MenuWeekSchema = z
  .object({
    schemaVersion: z.literal(1),
    weekStart: CalendarDateSchema.refine(
      isMondayDate,
      'weekStart 必须是周一日期',
    ),
    weekEnd: CalendarDateSchema,
    headerDateText: z.string().trim().max(80).nullable(),
    schoolName: z.string().trim().max(60).nullable(),
    days: z.array(MenuDaySchema).min(1).max(7),
  })
  .superRefine((week, ctx) => {
    if (!isValidCalendarDate(week.weekStart) || !isValidCalendarDate(week.weekEnd)) {
      return;
    }

    const endSpan = diffDays(week.weekStart, week.weekEnd);
    if (endSpan < 0 || endSpan > 6) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['weekEnd'],
        message: 'weekEnd 必须在 [weekStart, weekStart + 6] 范围内',
      });
    }

    let prevDate: string | null = null;
    for (let i = 0; i < week.days.length; i += 1) {
      const day = week.days[i];
      if (!day || !isValidCalendarDate(day.date)) {
        continue;
      }
      const offset = diffDays(week.weekStart, day.date);
      if (offset < 0 || offset > 6) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['days', i, 'date'],
          message: `日期 ${day.date} 超出当周范围 [${week.weekStart}, +6]`,
        });
      }
      if (prevDate !== null && day.date <= prevDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['days', i, 'date'],
          message: 'days 必须按日期严格递增且不能重复',
        });
      }
      prevDate = day.date;
    }

    const lastDay = week.days[week.days.length - 1];
    if (lastDay && week.weekEnd !== lastDay.date) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['weekEnd'],
        message: `weekEnd (${week.weekEnd}) 必须等于最后一天日期 (${lastDay.date})`,
      });
    }
  });
export type MenuWeek = z.infer<typeof MenuWeekSchema>;

export const PublicSettingsSchema = z.object({
  siteTitle: z.string().trim().min(1).max(40),
  hideSchoolName: z.boolean(),
  cutoffHour: z.number().int().min(0).max(23),
  dislikeKeywords: z.array(z.string().trim().min(1).max(20)).max(30),
});
export type PublicSettings = z.infer<typeof PublicSettingsSchema>;

export const ComplianceConfigSchema = z.object({
  icpNumber: z.string().nullable(),
  psbNumber: z.string().nullable(),
  psbCode: z.string().nullable(),
});
export type ComplianceConfig = z.infer<typeof ComplianceConfigSchema>;

export const WeekSummarySchema = z.object({
  weekStart: CalendarDateSchema,
  weekEnd: CalendarDateSchema,
  dayDates: z.array(CalendarDateSchema),
  imageUrl: z.string().nullable(),
});
export type WeekSummary = z.infer<typeof WeekSummarySchema>;

export const PublicWeekResponseSchema = z.object({
  week: MenuWeekSchema,
  imageUrl: z.string().nullable(),
  updatedAt: z.string(),
});
export type PublicWeekResponse = z.infer<typeof PublicWeekResponseSchema>;

export const PublicBootstrapResponseSchema = z.object({
  serverTime: z.number().int(),
  settings: PublicSettingsSchema,
  compliance: ComplianceConfigSchema,
  availableWeeks: z.array(WeekSummarySchema),
  initialWeek: PublicWeekResponseSchema.nullable(),
});
export type PublicBootstrapResponse = z.infer<typeof PublicBootstrapResponseSchema>;

export const FamilyPassRequiredResponseSchema = z.object({
  error: z.literal('FAMILY_PASS_REQUIRED'),
  familyPassRequired: z.literal(true),
  compliance: ComplianceConfigSchema,
});
export type FamilyPassRequiredResponse = z.infer<
  typeof FamilyPassRequiredResponseSchema
>;

export const AdminSessionResponseSchema = z.object({
  authenticated: z.boolean(),
  familyPassEnabled: z.boolean(),
});
export type AdminSessionResponse = z.infer<typeof AdminSessionResponseSchema>;

export const MenuRevisionSummarySchema = z.object({
  revision: z.number().int().min(1),
  createdAt: z.string(),
});
export type MenuRevisionSummary = z.infer<typeof MenuRevisionSummarySchema>;

export const AdminWeekResponseSchema = z.object({
  week: MenuWeekSchema,
  imageUrl: z.string().nullable(),
  revision: z.number().int().min(1),
  hasPreviousRevision: z.boolean(),
  previousRevision: MenuRevisionSummarySchema.nullable(),
  updatedAt: z.string(),
});
export type AdminWeekResponse = z.infer<typeof AdminWeekResponseSchema>;

export const AdminWeeksListResponseSchema = z.object({
  weeks: z.array(AdminWeekResponseSchema),
});
export type AdminWeeksListResponse = z.infer<
  typeof AdminWeeksListResponseSchema
>;

export const AdminBootstrapResponseSchema = z.object({
  serverTime: z.number().int(),
  settings: PublicSettingsSchema,
  familyPassEnabled: z.boolean(),
  familyShareUrl: z.string().nullable(),
  weeks: z.array(AdminWeekResponseSchema),
});
export type AdminBootstrapResponse = z.infer<
  typeof AdminBootstrapResponseSchema
>;
