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

export const DishConflictResolutionSchema = z.enum([
  'maybe_liked',
  'maybe_disliked',
]);
export type DishConflictResolution = z.infer<
  typeof DishConflictResolutionSchema
>;

export const DishDietaryFlagsSchema = z.object({
  likedHits: z.array(z.string().trim().min(1).max(36)).max(10).default([]),
  dislikeHits: z.array(z.string().trim().min(1).max(36)).max(10).default([]),
  allergyHits: z.array(z.string().trim().min(1).max(36)).max(10).default([]),
  altLikedHits: z.array(z.string().trim().min(1).max(36)).max(10).default([]),
  altDislikeHits: z.array(z.string().trim().min(1).max(36)).max(10).default([]),
  altAllergyHits: z.array(z.string().trim().min(1).max(36)).max(10).default([]),
  conflictResolution: DishConflictResolutionSchema.optional(),
  /** Deterministic signature of the 3-track profile evaluated by AI so removed/changed tags never leave stale flags. */
  profileHash: z.string().trim().min(1).max(128).optional(),
});
export type DishDietaryFlags = z.infer<typeof DishDietaryFlagsSchema>;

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
  dietaryFlags: DishDietaryFlagsSchema.nullable().optional(),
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

export const HomeAdviceSchema = z.object({
  headline: z.string().trim().min(1).max(48),
  summary: z.string().trim().min(1).max(160),
  shouldEat: z.array(z.string().trim().min(1).max(80)).min(1).max(4),
  avoidOrLess: z.array(z.string().trim().min(1).max(80)).min(1).max(4),
});
export type HomeAdvice = z.infer<typeof HomeAdviceSchema>;

export const MenuDaySchema = z
  .object({
    date: CalendarDateSchema,
    weekday: z.number().int().min(1).max(7),
    meals: MealsRecordSchema,
    homeAdvice: HomeAdviceSchema.nullable().optional(),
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
  likedKeywords: z.array(z.string().trim().min(1).max(36)).max(30).default([]),
  allergyKeywords: z.array(z.string().trim().min(1).max(36)).max(30).default([]),
  dislikeKeywords: z.array(z.string().trim().min(1).max(36)).max(30),
});
export type PublicSettings = z.infer<typeof PublicSettingsSchema>;

export const DietarySyncSummarySchema = z.object({
  triggered: z.boolean(),
  background: z.boolean().optional(),
  updatedWeeks: z.number().int().min(0),
  updatedDrafts: z.number().int().min(0),
  warning: z.string().optional(),
});
export type DietarySyncSummary = z.infer<typeof DietarySyncSummarySchema>;

export const DietarySyncStatusSchema = z.object({
  running: z.boolean(),
  updatedWeeks: z.number().int().min(0),
  updatedDrafts: z.number().int().min(0),
  warning: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type DietarySyncStatus = z.infer<typeof DietarySyncStatusSchema>;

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
  revision: z.number().int().min(1).optional(),
  updatedAt: z.string().optional(),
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

export const DraftAdviceStatusSchema = z.enum([
  'idle',
  'running',
  'done',
  'failed',
]);
export type DraftAdviceStatus = z.infer<typeof DraftAdviceStatusSchema>;

export const AdminWeekResponseSchema = z.object({
  week: MenuWeekSchema,
  imageUrl: z.string().nullable(),
  revision: z.number().int().min(1),
  hasPreviousRevision: z.boolean(),
  previousRevision: MenuRevisionSummarySchema.nullable(),
  updatedAt: z.string(),
  adviceStatus: DraftAdviceStatusSchema.optional(),
  adviceError: z.string().nullable().optional(),
});
export type AdminWeekResponse = z.infer<typeof AdminWeekResponseSchema>;

export const AdminWeeksListResponseSchema = z.object({
  weeks: z.array(AdminWeekResponseSchema),
});
export type AdminWeeksListResponse = z.infer<
  typeof AdminWeeksListResponseSchema
>;

export const PUSH_CHANNELS = ['bark', 'wxpusher'] as const;
export const PushChannelSchema = z.enum(PUSH_CHANNELS);
export type PushChannel = z.infer<typeof PushChannelSchema>;

export const PUSH_TRIGGER_TYPES = [
  'daily_preview',
  'morning_today',
  'missing_upload_reminder',
  'manual_test',
  'publish_immediate',
] as const;
export const PushTriggerTypeSchema = z.enum(PUSH_TRIGGER_TYPES);
export type PushTriggerType = z.infer<typeof PushTriggerTypeSchema>;

const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const PushSettingsSchema = z.object({
  dailyPushEnabled: z.boolean().default(true),
  dailyPushTime: z
    .string()
    .regex(HH_MM_RE, '推送时间必须是 24 小时制 HH:mm 格式')
    .default('20:00'),
  morningPushEnabled: z.boolean().default(true),
  morningPushTime: z
    .string()
    .regex(HH_MM_RE, '推送时间必须是 24 小时制 HH:mm 格式')
    .default('15:00'),
  barkEnabled: z.boolean().default(true),
  wxpusherEnabled: z.boolean().default(true),
  sundayReminderEnabled: z.boolean().default(true),
  sundayReminderTime: z
    .string()
    .regex(HH_MM_RE, '提醒时间必须是 24 小时制 HH:mm 格式')
    .default('19:00'),
  includeFamilyPassInLinks: z.boolean().default(true),
});
export type PushSettings = z.infer<typeof PushSettingsSchema>;

export const BarkChannelStatusSchema = z.object({
  configured: z.boolean(),
  deviceCount: z.number().int().min(0),
  maskedKeys: z.array(z.string()),
  serverUrl: z.string(),
  adminReminderReady: z.boolean(),
  maskedAdminKeys: z.array(z.string()),
});
export type BarkChannelStatus = z.infer<typeof BarkChannelStatusSchema>;

export const WxPusherChannelStatusSchema = z.object({
  configured: z.boolean(),
  maskedAppToken: z.string().nullable(),
  topicIds: z.array(z.number().int().positive()),
});
export type WxPusherChannelStatus = z.infer<
  typeof WxPusherChannelStatusSchema
>;

export const PushChannelStatusSchema = z.object({
  bark: BarkChannelStatusSchema,
  wxpusher: WxPusherChannelStatusSchema,
  publicBaseUrl: z.string().nullable(),
});
export type PushChannelStatus = z.infer<typeof PushChannelStatusSchema>;

export const PushDeliveryLogEntrySchema = z.object({
  id: z.number().int().positive(),
  targetDate: CalendarDateSchema,
  channel: PushChannelSchema,
  triggerType: PushTriggerTypeSchema,
  status: z.enum(['sent', 'failed']),
  detail: z.string().nullable(),
  sentAt: z.string(),
});
export type PushDeliveryLogEntry = z.infer<typeof PushDeliveryLogEntrySchema>;

export const PushChannelDeliveryResultSchema = z.object({
  channel: PushChannelSchema,
  ok: z.boolean(),
  skipped: z.boolean(),
  detail: z.string(),
});
export type PushChannelDeliveryResult = z.infer<
  typeof PushChannelDeliveryResultSchema
>;

export const PushDispatchResponseSchema = z.object({
  targetDate: CalendarDateSchema.nullable(),
  results: z.array(PushChannelDeliveryResultSchema),
});
export type PushDispatchResponse = z.infer<typeof PushDispatchResponseSchema>;

export const AdminWeekPublishResponseSchema = AdminWeekResponseSchema.extend({
  pushDispatch: PushDispatchResponseSchema.nullable().optional(),
});
export type AdminWeekPublishResponse = z.infer<
  typeof AdminWeekPublishResponseSchema
>;

export const AdminBootstrapResponseSchema = z.object({
  serverTime: z.number().int(),
  settings: PublicSettingsSchema,
  pushSettings: PushSettingsSchema,
  pushChannelStatus: PushChannelStatusSchema,
  recentPushLogs: z.array(PushDeliveryLogEntrySchema),
  familyPassEnabled: z.boolean(),
  familyShareUrl: z.string().nullable(),
  weeks: z.array(AdminWeekResponseSchema),
  dietarySyncStatus: DietarySyncStatusSchema.optional(),
});
export type AdminBootstrapResponse = z.infer<
  typeof AdminBootstrapResponseSchema
>;

export const DraftWarningTypeSchema = z.enum([
  'date_mismatch',
  'truncated_text',
  'duplicate_dish',
]);
export type DraftWarningType = z.infer<typeof DraftWarningTypeSchema>;

export const DraftWarningSchema = z.object({
  type: DraftWarningTypeSchema,
  message: z.string().min(1),
  date: CalendarDateSchema.optional(),
  slot: MealSlotSchema.optional(),
  dishName: z.string().optional(),
  slots: z.array(MealSlotSchema).optional(),
});
export type DraftWarning = z.infer<typeof DraftWarningSchema>;

export const MenuDraftResponseSchema = z.object({
  id: z.string().min(1),
  targetWeekStart: CalendarDateSchema,
  week: MenuWeekSchema,
  warnings: z.array(DraftWarningSchema),
  imageUrl: z.string().nullable(),
  modelUsed: z.string().min(1),
  createdAt: z.string(),
  expiresAt: z.string(),
  adviceStatus: DraftAdviceStatusSchema.optional(),
  adviceError: z.string().nullable().optional(),
});
export type MenuDraftResponse = z.infer<typeof MenuDraftResponseSchema>;

export const AdminDraftsListResponseSchema = z.object({
  drafts: z.array(MenuDraftResponseSchema),
  dailyQuota: z.object({
    date: CalendarDateSchema,
    used: z.number().int().min(0),
    limit: z.number().int().min(1),
  }),
});
export type AdminDraftsListResponse = z.infer<
  typeof AdminDraftsListResponseSchema
>;
