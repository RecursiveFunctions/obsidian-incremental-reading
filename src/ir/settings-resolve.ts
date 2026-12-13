import {
  cloneDefaultSettings,
  type IrSettings,
  type ReprioritizationAction,
} from "./settings-data";
import { normalizeLeechPolicy } from "./leech";
import { normalizeOcclusionMode } from "./occlusion";
import { isSafeVaultRelativePath } from "./source-paths";

/**
 * Settings keys that need a one-time grandfather when introduced.
 * Kept pure so tests don't import Obsidian.
 */

/**
 * Divergence picker (DESIGN §5): new installs default off. Existing
 * vaults already saw the picker on every divergent grade, so a missing
 * key in saved data means "keep expert mode on."
 */
export function resolveShowDivergencePicker(
  saved: { showDivergencePicker?: boolean } | null | undefined,
): boolean {
  if (saved == null) return false;
  if (Object.prototype.hasOwnProperty.call(saved, "showDivergencePicker")) {
    return saved.showDivergencePicker === true;
  }
  return true;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function finite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value)) : fallback;
}

function action(value: unknown, fallback: ReprioritizationAction): ReprioritizationAction {
  return value === "off" || value === "suggest" || value === "pause" ? value : fallback;
}

export function resolveSettings(saved: Partial<IrSettings> | null | undefined): IrSettings {
  const defaults = cloneDefaultSettings();
  if (saved == null) return defaults;
  const result = { ...defaults, ...saved } as IrSettings;
  const sorting = record(saved.sortingPolicy);
  const fromReviewsPerReading = typeof saved.reviewsPerReading === "number"
    ? saved.reviewsPerReading <= 0 ? 0 : 1 / (saved.reviewsPerReading + 1)
    : defaults.sortingPolicy.readingProportion;
  const useReviewsPerReading =
    typeof saved.reviewsPerReading === "number" &&
    (sorting.readingProportion === undefined ||
      (sorting.readingProportion === defaults.sortingPolicy.readingProportion &&
        saved.reviewsPerReading !== defaults.reviewsPerReading));
  const fromInterleaveFlag = saved.interleaveSimilarPriority === false ? 0 : undefined;
  result.schemaVersion = 2;
  const hasSavedPrimary =
    saved.primaryScheduler === "sm20" || saved.primaryScheduler === "fsrs";
  result.primaryScheduler = hasSavedPrimary ? saved.primaryScheduler! : "fsrs";
  result.finalDrillMode =
    saved.finalDrillMode === "again" || saved.finalDrillMode === "off"
      ? saved.finalDrillMode
      : "again-and-hard";
  result.leechPolicy = normalizeLeechPolicy(saved.leechPolicy);
  result.randomizeDrill = saved.randomizeDrill === true;
  result.sortingPolicy = {
    version: 1,
    preset: sorting.preset === "strict" || sorting.preset === "discovery" ||
      sorting.preset === "custom" ? sorting.preset : defaults.sortingPolicy.preset,
    traversal: sorting.traversal === "priority" ? "priority" : "mixed",
    readingProportion: useReviewsPerReading
      ? finite(fromReviewsPerReading, defaults.sortingPolicy.readingProportion, 0, 1)
      : finite(sorting.readingProportion, fromReviewsPerReading, 0, 1),
    itemJitter: finite(sorting.itemJitter,
      fromInterleaveFlag ?? defaults.sortingPolicy.itemJitter, 0, 1),
    readingJitter: finite(sorting.readingJitter,
      fromInterleaveFlag ?? defaults.sortingPolicy.readingJitter, 0, 1),
    autoSort: sorting.autoSort === undefined ? defaults.sortingPolicy.autoSort : sorting.autoSort === true,
  };
  const postpone = record(saved.autoPostponePolicy);
  result.autoPostponePolicy = {
    version: 1,
    enabled: postpone.enabled === true,
    keepOverdue: Math.round(finite(postpone.keepOverdue,
      saved.mercyCeiling ?? defaults.autoPostponePolicy.keepOverdue, 0, 100_000)),
    priorityCutoff: finite(postpone.priorityCutoff,
      saved.mercyPriorityCutoff ?? defaults.autoPostponePolicy.priorityCutoff, 0, 100),
    advanced: postpone.advanced === true,
  };
  const scheduling = record(saved.prioritySchedulingPolicy);
  result.prioritySchedulingPolicy = {
    version: 1,
    enabled: scheduling.enabled === true,
    itemHighRetention: finite(scheduling.itemHighRetention, defaults.prioritySchedulingPolicy.itemHighRetention, 0.7, 0.99),
    itemLowRetention: finite(scheduling.itemLowRetention, defaults.prioritySchedulingPolicy.itemLowRetention, 0.7, 0.99),
    readingHighAFactor: finite(scheduling.readingHighAFactor, defaults.prioritySchedulingPolicy.readingHighAFactor, 1.05, 10),
    readingLowAFactor: finite(scheduling.readingLowAFactor, defaults.prioritySchedulingPolicy.readingLowAFactor, 1.05, 10),
  };
  const guidance = record(saved.reprioritizationPolicy);
  result.reprioritizationPolicy = {
    version: 1,
    repeatedFailure: action(guidance.repeatedFailure, defaults.reprioritizationPolicy.repeatedFailure),
    repeatedFailureThreshold: Math.round(finite(guidance.repeatedFailureThreshold, 3, 1, 100)),
    earlySuccess: action(guidance.earlySuccess, defaults.reprioritizationPolicy.earlySuccess),
    earlySuccessCount: Math.round(finite(guidance.earlySuccessCount, 1, 1, 100)),
    articleCompletion: action(guidance.articleCompletion, defaults.reprioritizationPolicy.articleCompletion),
    largeBatch: action(guidance.largeBatch, defaults.reprioritizationPolicy.largeBatch),
    largeBatchThreshold: Math.round(finite(guidance.largeBatchThreshold, 10, 1, 100_000)),
  };
  const mercy = record(saved.mercyWeights);
  result.mercyWeights = {
    importance: Math.round(finite(mercy.importance, defaults.mercyWeights.importance, 0, 10)),
    lateness: Math.round(finite(mercy.lateness, defaults.mercyWeights.lateness, 0, 10)),
    easiness: Math.round(finite(mercy.easiness, defaults.mercyWeights.easiness, 0, 10)),
    investment: Math.round(finite(mercy.investment, defaults.mercyWeights.investment, 0, 10)),
    recency: Math.round(finite(mercy.recency, defaults.mercyWeights.recency, 0, 10)),
    mode: Math.round(finite(mercy.mode, defaults.mercyWeights.mode ?? 3, 0, 3)),
  };
  const arena = record(saved.sm20ArenaWeights);
  result.sm20ArenaWeights = {
    sm2: finite(arena.sm2, defaults.sm20ArenaWeights.sm2, 0, 100),
    sm15: finite(arena.sm15, defaults.sm20ArenaWeights.sm15, 0, 100),
    sm19: finite(arena.sm19, defaults.sm20ArenaWeights.sm19, 0, 100),
    sm20: finite(arena.sm20, defaults.sm20ArenaWeights.sm20, 0, 100),
    fsrs: finite(arena.fsrs, defaults.sm20ArenaWeights.fsrs, 0, 100),
  };
  result.sm20AutoAdaptArena =
    saved.sm20AutoAdaptArena === undefined ? true : saved.sm20AutoAdaptArena === true;
  const savedNotices = record(saved.notices);
  result.notices = {
    ...defaults.notices,
    ...savedNotices,
    sm20SchedulerOffer: hasSavedPrimary
      ? savedNotices.sm20SchedulerOffer !== false
      : savedNotices.sm20SchedulerOffer === true,
  } as IrSettings["notices"];
  const rawMode = saved.treeDisplayMode as string | undefined;
  result.treeDisplayMode = rawMode === "sources" || rawMode === "hierarchy" ? "sources" : "priority";
  result.mobileCaptureFab = saved.mobileCaptureFab !== false;
  result.mobileReviewFab = saved.mobileReviewFab !== false;
  result.mobileShell = saved.mobileShell !== false;
  result.mobileShellCollapsed = saved.mobileShellCollapsed === true;
  result.mobileReviewLayout = saved.mobileReviewLayout === "minimal" ? "minimal" : "full";
  result.mobileReviewFontSize = finite(saved.mobileReviewFontSize, 1, 0.75, 1.5);
  result.mobileReviewButtons = saved.mobileReviewButtons === "compact" ? "compact" : "comfortable";
  result.neuralUseLexicalLinks = saved.neuralUseLexicalLinks !== false;
  result.neuralDueOnly = saved.neuralDueOnly === true;
  result.occlusionDefaultMode = normalizeOcclusionMode(saved.occlusionDefaultMode);
  // Span separator: normalize like the other unions so a hand-edited
  // `data.json` cannot park `null`, an array, or an unknown mode in them.
  result.spanSeparatorMode =
    saved.spanSeparatorMode === "custom" || saved.spanSeparatorMode === "ellipsis"
      ? saved.spanSeparatorMode
      : defaults.spanSeparatorMode;
  result.spanSeparatorCustom =
    typeof saved.spanSeparatorCustom === "string"
      ? saved.spanSeparatorCustom
      : defaults.spanSeparatorCustom;
  result.debugLogging = saved.debugLogging === true;
  result.universalSelectionFallback = saved.universalSelectionFallback !== false;
  result.intervalAlertMinDays = Math.round(
    finite(saved.intervalAlertMinDays, defaults.intervalAlertMinDays, 1, 3650),
  );
  result.intervalAlertDiffPct = finite(
    saved.intervalAlertDiffPct,
    defaults.intervalAlertDiffPct,
    5,
    500,
  );
  result.intervalAlertFactor = finite(
    saved.intervalAlertFactor,
    defaults.intervalAlertFactor,
    1.05,
    50,
  );
  if (typeof saved.extractFolder === "string") {
    const cleanFolder = saved.extractFolder
      .replace(/\\/g, "/")
      .replace(/\/{2,}/g, "/")
      .replace(/^\/+|\/+$/g, "")
      .trim();
    result.extractFolder =
      cleanFolder && isSafeVaultRelativePath(cleanFolder) ? cleanFolder : "";
  } else {
    result.extractFolder = "";
  }
  result.lastSeenVersion =
    typeof saved.lastSeenVersion === "string" ? saved.lastSeenVersion : "";
  return result;
}

export function shouldShowSm20SchedulerOffer(
  primaryScheduler: "sm20" | "fsrs",
  offerAlreadyShown: boolean,
): boolean {
  if (offerAlreadyShown) return false;
  return primaryScheduler !== "sm20";
}
