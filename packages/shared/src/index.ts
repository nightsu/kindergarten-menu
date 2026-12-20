export {
  addDays,
  diffDays,
  formatCalendarDate,
  getIsoWeekday,
  getLogicalAdminTargetMonday,
  getMondayOfWeek,
  getShanghaiDateTime,
  inferMondayFromHeaderDateText,
  isMondayDate,
  isValidCalendarDate,
  parseCalendarDate,
  reanchorMenuWeekToMonday,
} from './calendar.js';
export type { ShanghaiDateTimeParts } from './calendar.js';

export {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  inferDishCategory,
} from './dish-category.js';
export type { DishCategory } from './dish-category.js';

export {
  buildDietaryProfileKey,
  matchDietaryProfile,
  matchDislikes,
} from './dislike.js';
export type {
  DietaryMatchResult,
  DietaryProfileInput,
  DietaryVerdict,
  DislikeMatchResult,
} from './dislike.js';

export { computeDraftWarnings } from './draft-warnings.js';

export {
  collectServedDishes,
  dayHasServedDishes,
  expandAllergyKeywordsWithDerivatives,
  resolveDayHomeGuide,
} from './home-guide.js';
export type { ResolvedHomeGuide } from './home-guide.js';

export { getActiveMealSlot, resolveTargetView } from './schedule.js';
export type {
  TargetResolution,
  TargetResolutionInput,
  TargetResolutionReason,
} from './schedule.js';

export {
  AdminBootstrapResponseSchema,
  AdminDraftsListResponseSchema,
  AdminSessionResponseSchema,
  AdminWeekPublishResponseSchema,
  AdminWeekResponseSchema,
  AdminWeeksListResponseSchema,
  BarkChannelStatusSchema,
  ComplianceConfigSchema,
  DietarySyncStatusSchema,
  DietarySyncSummarySchema,
  DishConflictResolutionSchema,
  DishDietaryFlagsSchema,
  DishItemSchema,
  DraftAdviceStatusSchema,
  DraftWarningSchema,
  DraftWarningTypeSchema,
  FamilyPassRequiredResponseSchema,
  HomeAdviceSchema,
  MEAL_SLOTS,
  MEAL_SLOT_LABELS,
  MealSlotSchema,
  MealsRecordSchema,
  MenuDaySchema,
  MenuDraftResponseSchema,
  MenuRevisionSummarySchema,
  MenuWeekSchema,
  PUSH_CHANNELS,
  PUSH_TRIGGER_TYPES,
  PublicBootstrapResponseSchema,
  PublicSettingsSchema,
  PublicWeekResponseSchema,
  PushChannelDeliveryResultSchema,
  PushChannelSchema,
  PushChannelStatusSchema,
  PushDeliveryLogEntrySchema,
  PushDispatchResponseSchema,
  PushSettingsSchema,
  PushTriggerTypeSchema,
  WeekSummarySchema,
  WxPusherChannelStatusSchema,
} from './schema.js';
export type {
  AdminBootstrapResponse,
  AdminDraftsListResponse,
  AdminSessionResponse,
  AdminWeekPublishResponse,
  AdminWeekResponse,
  AdminWeeksListResponse,
  BarkChannelStatus,
  ComplianceConfig,
  DietarySyncStatus,
  DietarySyncSummary,
  DishConflictResolution,
  DishDietaryFlags,
  DishItem,
  DraftAdviceStatus,
  DraftWarning,
  DraftWarningType,
  FamilyPassRequiredResponse,
  HomeAdvice,
  MealSlot,
  MealsRecord,
  MenuDay,
  MenuDraftResponse,
  MenuRevisionSummary,
  MenuWeek,
  PublicBootstrapResponse,
  PublicSettings,
  PublicWeekResponse,
  PushChannel,
  PushChannelDeliveryResult,
  PushChannelStatus,
  PushDeliveryLogEntry,
  PushDispatchResponse,
  PushSettings,
  PushTriggerType,
  WeekSummary,
  WxPusherChannelStatus,
} from './schema.js';
