import {
  MEAL_SLOTS,
  buildDietaryProfileKey,
  dayHasServedDishes,
  type DraftAdviceStatus,
  type MenuWeek,
  type PublicSettings,
} from '@kabu-menu/shared';
import type { HomeAdviceGeneratorPort } from './home-advice-generator.js';
import type { MenuDatabase, WeeklyMenuRow } from '../db.js';
import type { DraftStore } from '../drafts/draft-store.js';
import type { DualLayerRateLimiter } from '../middleware/security.js';

export interface DraftAdviceState {
  status: DraftAdviceStatus;
  error: string | null;
}

export interface BackgroundAdviceRunnerOptions {
  db: MenuDatabase;
  draftStore: DraftStore;
  homeAdviceGenerator: HomeAdviceGeneratorPort;
  adviceQuotaLimiter?: DualLayerRateLimiter;
  clock: () => number;
  onPublishedWeekEnriched?: (weekStart: string) => void;
  isDietarySyncRunning?: () => boolean;
}

export interface PublishedWeekRegenResult {
  started: boolean;
  error?: string;
  statusCode?: 404 | 429 | 503;
  retryAfterSeconds?: number;
}

const MAX_PUBLISHED_HEAL_ATTEMPTS = 2;

/**
 * Returns true when a MenuWeek has at least one served day missing `homeAdvice`
 * OR at least one served dish whose `dietaryFlags.profileHash` does not match
 * the current 3-track dietary profile.
 */
export function weekNeedsAdviceEnrichment(
  week: MenuWeek,
  settings: PublicSettings,
): boolean {
  const expectedProfileKey = buildDietaryProfileKey({
    allergyKeywords: settings.allergyKeywords,
    dislikeKeywords: settings.dislikeKeywords,
    likedKeywords: settings.likedKeywords,
  });

  for (const day of week.days) {
    if (!dayHasServedDishes(day)) {
      continue;
    }
    if (!day.homeAdvice) {
      return true;
    }
    for (const slot of MEAL_SLOTS) {
      const dishes = day.meals[slot];
      if (!dishes) continue;
      for (const dish of dishes) {
        if (dish.dietaryFlags?.profileHash !== expectedProfileKey) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Non-destructively merges generated `homeAdvice` and `dietaryFlags` from
 * `enrichedWeek` onto `currentWeek`, preserving any day/dish edited since
 * `snapshotWeek` was captured.
 */
function mergeEnrichedAdviceOntoCurrentDraft(
  currentWeek: MenuWeek,
  snapshotWeek: MenuWeek,
  enrichedWeek: MenuWeek,
): { mergedWeek: MenuWeek; changed: boolean } {
  const snapshotByDate = new Map(snapshotWeek.days.map((d) => [d.date, d]));
  const enrichedByDate = new Map(enrichedWeek.days.map((d) => [d.date, d]));
  let changed = false;

  const nextDays = currentWeek.days.map((currentDay) => {
    const snapshotDay = snapshotByDate.get(currentDay.date);
    const enrichedDay = enrichedByDate.get(currentDay.date);
    if (!snapshotDay || !enrichedDay) {
      return currentDay;
    }

    let dayDishesUnchanged = true;
    let mealsChanged = false;
    const nextMeals = { ...currentDay.meals };

    for (const slot of MEAL_SLOTS) {
      const curList = currentDay.meals[slot];
      const snapList = snapshotDay.meals[slot];
      const enrList = enrichedDay.meals[slot];
      if (
        (curList?.length ?? 0) !== (snapList?.length ?? 0) ||
        (curList?.length ?? 0) !== (enrList?.length ?? 0)
      ) {
        dayDishesUnchanged = false;
        continue;
      }
      if (!curList || !snapList || !enrList) {
        continue;
      }

      let slotChanged = false;
      const mergedList = curList.map((curDish, idx) => {
        const snapDish = snapList[idx];
        const enrDish = enrList[idx];
        if (
          !snapDish ||
          !enrDish ||
          curDish.name !== snapDish.name ||
          (curDish.allergyAlt ?? null) !== (snapDish.allergyAlt ?? null)
        ) {
          dayDishesUnchanged = false;
          return curDish;
        }
        if (enrDish.dietaryFlags && curDish.dietaryFlags !== enrDish.dietaryFlags) {
          slotChanged = true;
          return { ...curDish, dietaryFlags: enrDish.dietaryFlags };
        }
        return curDish;
      });

      if (slotChanged) {
        nextMeals[slot] = mergedList;
        mealsChanged = true;
      }
    }

    const shouldAdoptAdvice =
      dayDishesUnchanged && !currentDay.homeAdvice && Boolean(enrichedDay.homeAdvice);

    if (!mealsChanged && !shouldAdoptAdvice) {
      return currentDay;
    }
    changed = true;
    return {
      ...currentDay,
      meals: mealsChanged ? nextMeals : currentDay.meals,
      homeAdvice: shouldAdoptAdvice ? enrichedDay.homeAdvice : currentDay.homeAdvice,
    };
  });

  return {
    mergedWeek: changed ? { ...currentWeek, days: nextDays } : currentWeek,
    changed,
  };
}

/**
 * Coordinates background Step-2 AI advice enrichment for newly parsed drafts
 * and post-publish/post-save auto-healing of published weeks.
 *
 * Respects `cancel()` on app shutdown so tests and server closes never write
 * to a closed SQLite database or leak unhandled rejections.
 */
export class BackgroundAdviceRunner {
  private readonly db: MenuDatabase;
  private readonly draftStore: DraftStore;
  private readonly homeAdviceGenerator: HomeAdviceGeneratorPort;
  private readonly adviceQuotaLimiter?: DualLayerRateLimiter;
  private readonly clock: () => number;
  private readonly onPublishedWeekEnriched?: (weekStart: string) => void;
  private readonly isDietarySyncRunning?: () => boolean;

  private readonly draftStates = new Map<string, DraftAdviceState>();
  private readonly publishedWeekStates = new Map<string, DraftAdviceState>();
  private readonly activePublishedWeeks = new Map<string, number>();
  private readonly publishedRunSeq = new Map<string, number>();
  private nextRunSeq = 0;
  private cancelled = false;
  private generation = 0;

  constructor(options: BackgroundAdviceRunnerOptions) {
    this.db = options.db;
    this.draftStore = options.draftStore;
    this.homeAdviceGenerator = options.homeAdviceGenerator;
    this.adviceQuotaLimiter = options.adviceQuotaLimiter;
    this.clock = options.clock;
    this.onPublishedWeekEnriched = options.onPublishedWeekEnriched;
    this.isDietarySyncRunning = options.isDietarySyncRunning;
  }

  isAdviceConfigured(): boolean {
    return (
      !this.homeAdviceGenerator.isConfigured ||
      this.homeAdviceGenerator.isConfigured()
    );
  }

  getDraftState(draftId: string): DraftAdviceState {
    return this.draftStates.get(draftId) ?? { status: 'idle', error: null };
  }

  clearDraftState(draftId: string): void {
    this.draftStates.delete(draftId);
  }

  getPublishedWeekState(weekStart: string): DraftAdviceState {
    return (
      this.publishedWeekStates.get(weekStart) ?? { status: 'idle', error: null }
    );
  }

  clearPublishedWeekState(weekStart: string): void {
    this.publishedWeekStates.delete(weekStart);
    // Advance runSeq monotonically instead of deleting so any older in-flight
    // run for this weekStart cannot collide after delete -> recreate -> regenerate.
    this.nextPublishedRunSeq(weekStart);
  }

  markPublishedWeekClean(weekStart: string): void {
    const state = this.publishedWeekStates.get(weekStart);
    if (state && state.status !== 'running') {
      this.publishedWeekStates.delete(weekStart);
    }
  }

  pruneStaleDraftStates(activeDraftIds: ReadonlySet<string>): void {
    for (const [id, state] of this.draftStates.entries()) {
      if (state.status !== 'running' && !activeDraftIds.has(id)) {
        this.draftStates.delete(id);
      }
    }
  }

  hasRunningPublishedEnrichment(): boolean {
    return this.activePublishedWeeks.size > 0;
  }

  cancel(): void {
    this.cancelled = true;
    this.generation += 1;
    this.activePublishedWeeks.clear();
  }

  private incrementActiveWeek(weekStart: string): void {
    this.activePublishedWeeks.set(
      weekStart,
      (this.activePublishedWeeks.get(weekStart) ?? 0) + 1,
    );
  }

  private decrementActiveWeek(weekStart: string): void {
    const count = (this.activePublishedWeeks.get(weekStart) ?? 0) - 1;
    if (count <= 0) {
      this.activePublishedWeeks.delete(weekStart);
    } else {
      this.activePublishedWeeks.set(weekStart, count);
    }
  }

  enqueueDraftEnrichment(
    draftId: string,
    week: MenuWeek,
    clientIp = 'background',
  ): boolean {
    if (this.cancelled || !this.isAdviceConfigured()) {
      return false;
    }
    if (!week.days.some(dayHasServedDishes)) {
      this.draftStates.set(draftId, { status: 'done', error: null });
      return false;
    }

    if (this.adviceQuotaLimiter) {
      const limit = this.adviceQuotaLimiter.check(clientIp);
      if (!limit.allowed) {
        this.draftStates.set(draftId, {
          status: 'failed',
          error: 'AI 营养建议生成触发过于频繁，请稍后点击「重算回家建议」重试',
        });
        return false;
      }
      this.adviceQuotaLimiter.recordAttempt(clientIp);
    }

    const runGen = this.generation;
    const snapshotJson = JSON.stringify(week);
    this.draftStates.set(draftId, { status: 'running', error: null });

    let settings: PublicSettings;
    try {
      settings = this.db.getPublicSettings();
    } catch {
      this.draftStates.set(draftId, {
        status: 'failed',
        error: '无法读取饮食档案设置',
      });
      return false;
    }

    void this.homeAdviceGenerator
      .populateWeekAdvice({
        week,
        allergyKeywords: settings.allergyKeywords,
        dislikeKeywords: settings.dislikeKeywords,
        likedKeywords: settings.likedKeywords,
        childNickname: settings.childNickname,
      })
      .then((enriched) => {
        if (this.cancelled || runGen !== this.generation) {
          return;
        }
        try {
          const nowMs = this.clock();
          const applied = this.draftStore.updateDraftWeek(
            draftId,
            enriched.week,
            nowMs,
            snapshotJson,
          );
          if (applied) {
            this.draftStates.set(draftId, { status: 'done', error: null });
            return;
          }

          const currentDraft = this.draftStore.getDraft(draftId, nowMs);
          if (!currentDraft) {
            // Draft was published or deleted while AI ran — clean up state without leaking
            this.draftStates.delete(draftId);
            return;
          }

          // Draft was edited while AI ran — non-destructively merge advice for unchanged days/dishes
          const { mergedWeek, changed } = mergeEnrichedAdviceOntoCurrentDraft(
            currentDraft.week,
            week,
            enriched.week,
          );
          if (changed) {
            this.draftStore.updateDraftWeek(
              draftId,
              mergedWeek,
              this.clock(),
              JSON.stringify(currentDraft.week),
            );
          }
          this.draftStates.set(draftId, { status: 'done', error: null });
        } catch (err) {
          if (this.cancelled) return;
          if (!this.draftStore.getDraft(draftId, this.clock())) {
            this.draftStates.delete(draftId);
            return;
          }
          this.draftStates.set(draftId, {
            status: 'failed',
            error:
              err instanceof Error ? err.message : '写入 AI 回家营养建议失败',
          });
        }
      })
      .catch((err) => {
        if (this.cancelled || runGen !== this.generation) {
          return;
        }
        try {
          if (!this.draftStore.getDraft(draftId, this.clock())) {
            this.draftStates.delete(draftId);
            return;
          }
        } catch {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : '回家营养建议生成失败，可点击「重算回家建议」重试';
        this.draftStates.set(draftId, { status: 'failed', error: message });
      });

    return true;
  }

  private nextPublishedRunSeq(weekStart: string): number {
    this.nextRunSeq += 1;
    this.publishedRunSeq.set(weekStart, this.nextRunSeq);
    return this.nextRunSeq;
  }

  private isLatestPublishedRun(weekStart: string, runSeq: number): boolean {
    return this.publishedRunSeq.get(weekStart) === runSeq;
  }

  enqueuePublishedWeekRegeneration(
    weekStart: string,
    clientIp = 'admin',
  ): PublishedWeekRegenResult {
    if (this.cancelled) {
      return {
        started: false,
        statusCode: 503,
        error: '服务正在关闭，请稍后重试',
      };
    }

    const row = this.db.getAdminWeek(weekStart);
    if (!row) {
      return {
        started: false,
        statusCode: 404,
        error: 'Menu week not found',
      };
    }

    if (!this.isAdviceConfigured()) {
      return {
        started: false,
        statusCode: 503,
        error: 'AI 模型未配置：请设置 AI_API_KEY（或 DEEPSEEK_API_KEY）',
      };
    }

    // Deduplicate in-flight regeneration/auto-heal for the same week without burning extra quota
    if (this.getPublishedWeekState(weekStart).status === 'running') {
      return { started: true };
    }

    let settings: PublicSettings;
    try {
      settings = this.db.getPublicSettings();
    } catch {
      return {
        started: false,
        statusCode: 503,
        error: '无法读取饮食档案设置',
      };
    }

    if (this.adviceQuotaLimiter) {
      const limit = this.adviceQuotaLimiter.check(clientIp);
      if (!limit.allowed) {
        return {
          started: false,
          statusCode: 429,
          error: '营养建议生成过于频繁，请稍后再试',
          retryAfterSeconds: limit.retryAfterSeconds,
        };
      }
      this.adviceQuotaLimiter.recordAttempt(clientIp);
    }

    this.runPublishedWeekEnrichment({
      savedRow: row,
      clientIp,
      attempt: 1,
      forceRegenerate: true,
      prefetchedSettings: settings,
    });
    return { started: true };
  }

  enqueuePublishedWeekAutoHeal(
    savedRow: WeeklyMenuRow,
    clientIp = 'background',
    attempt = 1,
  ): boolean {
    if (
      this.cancelled ||
      !this.isAdviceConfigured() ||
      attempt > MAX_PUBLISHED_HEAL_ATTEMPTS
    ) {
      return false;
    }

    let settings: PublicSettings;
    try {
      settings = this.db.getPublicSettings();
    } catch {
      return false;
    }

    if (!weekNeedsAdviceEnrichment(savedRow.payload, settings)) {
      return false;
    }

    if (this.adviceQuotaLimiter) {
      const limit = this.adviceQuotaLimiter.check(clientIp);
      if (!limit.allowed) {
        return false;
      }
      this.adviceQuotaLimiter.recordAttempt(clientIp);
    }

    this.runPublishedWeekEnrichment({
      savedRow,
      clientIp,
      attempt,
      forceRegenerate: false,
      prefetchedSettings: settings,
    });

    return true;
  }

  private runPublishedWeekEnrichment(params: {
    savedRow: WeeklyMenuRow;
    clientIp: string;
    attempt: number;
    forceRegenerate: boolean;
    prefetchedSettings?: PublicSettings;
  }): void {
    const { savedRow, clientIp, attempt, forceRegenerate } = params;
    const weekStart = savedRow.weekStart;

    let settings: PublicSettings;
    try {
      settings = params.prefetchedSettings ?? this.db.getPublicSettings();
    } catch {
      this.publishedWeekStates.set(weekStart, {
        status: 'failed',
        error: '无法读取饮食档案设置',
      });
      return;
    }

    const expectedProfileKey = buildDietaryProfileKey(settings);
    const runGen = this.generation;
    const runSeq = this.nextPublishedRunSeq(weekStart);
    this.publishedWeekStates.set(weekStart, { status: 'running', error: null });
    this.incrementActiveWeek(weekStart);

    void this.homeAdviceGenerator
      .populateWeekAdvice({
        week: savedRow.payload,
        allergyKeywords: settings.allergyKeywords,
        dislikeKeywords: settings.dislikeKeywords,
        likedKeywords: settings.likedKeywords,
        childNickname: settings.childNickname,
      })
      .then((enriched) => {
        if (this.cancelled || runGen !== this.generation) {
          return;
        }
        try {
          const currentSettings = this.db.getPublicSettings();
          const currentProfileKey = buildDietaryProfileKey(currentSettings);
          if (currentProfileKey !== expectedProfileKey) {
            const latestRow = this.db.getAdminWeek(weekStart);
            if (!latestRow) {
              this.clearPublishedWeekState(weekStart);
              return;
            }
            if (!weekNeedsAdviceEnrichment(latestRow.payload, currentSettings)) {
              if (this.isLatestPublishedRun(weekStart, runSeq)) {
                this.publishedWeekStates.set(weekStart, {
                  status: 'done',
                  error: null,
                });
              }
              return;
            }
            if (attempt < MAX_PUBLISHED_HEAL_ATTEMPTS) {
              if (this.adviceQuotaLimiter) {
                const limit = this.adviceQuotaLimiter.check(clientIp);
                if (!limit.allowed) {
                  if (
                    forceRegenerate &&
                    this.isLatestPublishedRun(weekStart, runSeq)
                  ) {
                    this.publishedWeekStates.set(weekStart, {
                      status: 'failed',
                      error: '营养建议生成过于频繁，请稍后再试',
                    });
                  }
                  return;
                }
                this.adviceQuotaLimiter.recordAttempt(clientIp);
              }
              this.runPublishedWeekEnrichment({
                savedRow: latestRow,
                clientIp,
                attempt: attempt + 1,
                forceRegenerate,
                prefetchedSettings: currentSettings,
              });
              return;
            }
            if (this.isLatestPublishedRun(weekStart, runSeq)) {
              if (this.isDietarySyncRunning?.()) {
                this.publishedWeekStates.set(weekStart, {
                  status: 'done',
                  error: null,
                });
              } else {
                this.publishedWeekStates.set(weekStart, {
                  status: 'failed',
                  error: '饮食档案刚发生变更，请再次点击「重算回家建议」',
                });
              }
            }
            return;
          }
          const applied = this.db.updateWeekInPlace(
            enriched.week,
            new Date(this.clock()).toISOString(),
            {
              updatedAt: savedRow.updatedAt,
              revision: savedRow.revision,
            },
          );
          if (applied) {
            if (this.isLatestPublishedRun(weekStart, runSeq)) {
              this.publishedWeekStates.set(weekStart, {
                status: 'done',
                error: null,
              });
            }
            this.onPublishedWeekEnriched?.(weekStart);
            return;
          }

          // CAS conflict (admin made another quick edit mid-flight): allow 1 bounded retry onto latest row
          const latestRow = this.db.getAdminWeek(weekStart);
          if (!latestRow) {
            this.clearPublishedWeekState(weekStart);
            return;
          }
          const stillNeedsEnrichment = weekNeedsAdviceEnrichment(
            latestRow.payload,
            currentSettings,
          );
          if (!forceRegenerate && !stillNeedsEnrichment) {
            if (this.isLatestPublishedRun(weekStart, runSeq)) {
              this.publishedWeekStates.set(weekStart, {
                status: 'done',
                error: null,
              });
            }
            return;
          }
          if (
            attempt < MAX_PUBLISHED_HEAL_ATTEMPTS &&
            (forceRegenerate || stillNeedsEnrichment)
          ) {
            if (this.adviceQuotaLimiter) {
              const limit = this.adviceQuotaLimiter.check(clientIp);
              if (!limit.allowed) {
                if (
                  forceRegenerate &&
                  this.isLatestPublishedRun(weekStart, runSeq)
                ) {
                  this.publishedWeekStates.set(weekStart, {
                    status: 'failed',
                    error: '营养建议生成过于频繁，请稍后再试',
                  });
                }
                return;
              }
              this.adviceQuotaLimiter.recordAttempt(clientIp);
            }
            this.runPublishedWeekEnrichment({
              savedRow: latestRow,
              clientIp,
              attempt: attempt + 1,
              forceRegenerate,
              prefetchedSettings: currentSettings,
            });
            return;
          }
          if (this.isLatestPublishedRun(weekStart, runSeq)) {
            this.publishedWeekStates.set(weekStart, {
              status: 'failed',
              error: '周食谱在重算期间已被修改，请再次点击「重算回家建议」',
            });
          }
        } catch (err) {
          if (this.cancelled || runGen !== this.generation) {
            return;
          }
          if (this.isLatestPublishedRun(weekStart, runSeq)) {
            this.publishedWeekStates.set(weekStart, {
              status: 'failed',
              error:
                err instanceof Error ? err.message : '写入 AI 回家营养建议失败',
            });
          }
        }
      })
      .catch((err) => {
        if (this.cancelled || runGen !== this.generation) {
          return;
        }
        try {
          if (!this.db.getAdminWeek(weekStart)) {
            this.clearPublishedWeekState(weekStart);
            return;
          }
        } catch {
          return;
        }
        if (this.isLatestPublishedRun(weekStart, runSeq)) {
          const message =
            err instanceof Error
              ? err.message
              : '回家营养建议生成失败，可点击「重算回家建议」重试';
          this.publishedWeekStates.set(weekStart, {
            status: 'failed',
            error: message,
          });
        }
      })
      .finally(() => {
        if (runGen === this.generation) {
          this.decrementActiveWeek(weekStart);
        }
      });
  }
}
