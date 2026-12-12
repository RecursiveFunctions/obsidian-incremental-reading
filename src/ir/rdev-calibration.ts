/**
 * R-dev (retention deviation) calibration for the 5-model Algorithm Arena
 * (#167): for each scheduler and each priority decile, compare
 *
 * - observed retention: share of reviews graded Good/Easy (grade 3-4 on the
 *   4-point scale, SM grade 4-5 on the 0-5 scale), and
 * - predicted retention: the mean retrievability `R` that scheduler predicted
 *   at review time.
 *
 * `R-dev = observed - predicted`. Positive means the model underestimates
 * retention (cards are easier than expected); negative means it overestimates.
 *
 * Observations replay the event log exactly like the calibration benchmark in
 * `sm20-analytics.ts`: undone grades are dropped, overridden (divergence
 * picker) grades update card state but are not scored, and the initial
 * learning repetition is excluded because no interval prediction preceded it
 * (the same exclusion `rollingTrueRetention` makes in `stats.ts`). Each scored
 * review is scored counterfactually against all five Arena models via
 * `computeSm20ArenaOutcomes`, whatever scheduler actually ran, so users can
 * see which model fits their memory best.
 *
 * Pure: no Obsidian imports, no I/O.
 */

import type { ElementId } from "./ids";
import type { IrEvent, StoredCard } from "./model";
import { gradeToSmGrade, resolveEffectiveArenaWeights, type Sm20Matrix } from "./sm20-matrix";
import {
  computeSm20ArenaOutcomes,
  SM20_STABILITY_MIN,
  type Sm20ArenaWeights,
  type SmGrade,
} from "./sm20-scheduler";

const MS_PER_DAY = 86_400_000;

/** Reviews below this count cannot support a calibration verdict. */
export const RDEV_THIN_DATA_MIN_REVIEWS = 50;
/** `|R-dev| <= 0.05` (5 percentage points) counts as calibrated. */
export const RDEV_CALIBRATED_TOLERANCE = 0.05;
/**
 * Population variance of predicted R below this (sd under 1 percentage point)
 * leaves too little predictor spread to fit a calibration offset.
 */
export const RDEV_MIN_PREDICTED_VARIANCE = 0.0001;
/** A review counts as extrapolating when it arrives after 2x prev stability. */
export const RDEV_EXTRAPOLATING_ELAPSED_RATIO = 2;
/** At/above this share of extrapolating reviews, flagged on the verdict. */
export const RDEV_EXTRAPOLATING_SHARE = 0.25;

export type ArenaSchedulerId = "sm2" | "sm15" | "sm19" | "sm20" | "fsrs";

export const ARENA_SCHEDULER_IDS: readonly ArenaSchedulerId[] = [
  "sm2",
  "sm15",
  "sm19",
  "sm20",
  "fsrs",
];

export const ARENA_SCHEDULER_LABELS: Record<ArenaSchedulerId, string> = {
  sm2: "SM-2",
  sm15: "SM-15",
  sm19: "SM-19",
  sm20: "SM-20",
  fsrs: "FSRS",
};

export type CalibrationVerdict =
  | "calibrated"
  | "thin data"
  | "extrapolating"
  | "unidentified"
  | "miscalibrated";

export interface RdevObservation {
  elementId: ElementId;
  eventId: string;
  /** Epoch ms of the graded review (when the observed grade was given). */
  reviewTs: number;
  /** Epoch ms of the previous review of this card, when recoverable. */
  lastReviewTs: number | null;
  /** 1-4 grade (Again/Hard/Good/Easy), derived from `smGrade` when absent. */
  grade: number | null;
  /** 0-5 SM grade, derived from `grade` when absent. */
  smGrade: number | null;
  gradeLabel: string;
  /** True when graded Good/Easy (4-point 3-4, or SM grade 4-5). */
  observedGoodEasy: boolean;
  /** Priority at review time, when recoverable. */
  priority: number | null;
  elapsedDays: number;
  prevStability: number;
  prevScheduledDays: number;
  /** Counterfactual predicted R per Arena scheduler at review time. */
  predictions: Record<ArenaSchedulerId, number>;
  /** True when `elapsedDays > 2 * prevStability`. */
  extrapolated: boolean;
}

export interface RdevCollectOptions {
  matrix?: Sm20Matrix;
  arenaWeights?: Sm20ArenaWeights;
  autoAdaptArena?: boolean;
  desiredRetention?: number;
  /** Fallback priorities (e.g. current element priorities) for old logs. */
  priorityByElement?: ReadonlyMap<string, number>;
}

export interface RdevSummaryOptions {
  matrix?: Sm20Matrix;
  arenaWeights?: Sm20ArenaWeights;
  autoAdaptArena?: boolean;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function round4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

const SM_GRADE_LABELS: readonly string[] = ["Null", "Bad", "Fail", "Pass", "Good", "Bright"];
const FOUR_POINT_LABELS: readonly string[] = ["Again", "Hard", "Good", "Easy"];

/** Priority decile 0-9 for a 0-100 priority (100 lands in decile 9), or null. */
export function decileForPriority(priority: number | null | undefined): number | null {
  if (priority === null || priority === undefined || !Number.isFinite(priority)) return null;
  return Math.min(9, Math.max(0, Math.floor(clamp(priority, 0, 100) / 10)));
}

function gradeFromSmGrade(smGrade: number): number {
  if (smGrade <= 2) return 1;
  if (smGrade === 3) return 2;
  if (smGrade === 4) return 3;
  return 4;
}

/**
 * One R-dev observation per scored follow-up review, in event order.
 * See the module header for what is scored and what is skipped.
 */
export function collectRdevObservations(
  events: readonly IrEvent[],
  opts: RdevCollectOptions = {},
): RdevObservation[] {
  const undone = new Set<string>();
  for (const ev of events) {
    if (ev.kind === "grade-undone" && typeof ev.payload.eventId === "string") {
      undone.add(ev.payload.eventId);
    }
  }
  const sorted = [...events].sort(
    (a, b) => a.lamport - b.lamport || a.id.localeCompare(b.id),
  );
  const cardByTarget = new Map<string, StoredCard>();
  const priorityByTarget = new Map<string, number>();
  const out: RdevObservation[] = [];

  for (const ev of sorted) {
    if (ev.kind === "grade-undone" || undone.has(ev.id)) continue;

    if (ev.kind === "element-created") {
      const el = ev.payload.element as
        | { card?: StoredCard; priority?: unknown }
        | undefined;
      if (el?.card) cardByTarget.set(ev.target, el.card);
      if (typeof el?.priority === "number" && Number.isFinite(el.priority)) {
        priorityByTarget.set(ev.target, el.priority);
      }
      continue;
    }
    if (ev.kind === "priority-set") {
      const p = ev.payload.priority;
      if (typeof p === "number" && Number.isFinite(p)) priorityByTarget.set(ev.target, p);
      continue;
    }
    if (
      ev.kind === "card-reset" ||
      (ev.kind === "mercy-postponed" && ev.payload.operation === "forget-reset")
    ) {
      const resetCard = ev.payload.card as StoredCard | undefined;
      if (resetCard) cardByTarget.set(ev.target, resetCard);
      else cardByTarget.delete(ev.target);
      continue;
    }
    if (ev.kind !== "graded") continue;

    const nextCard = ev.payload.card as StoredCard | undefined;
    if (!nextCard) continue;
    const prevCard = cardByTarget.get(ev.target);
    // Always advance tracked state, even for grades we do not score.
    cardByTarget.set(ev.target, nextCard);

    const snap = ev.payload.prioritySnapshot;
    if (typeof snap === "number" && Number.isFinite(snap)) {
      priorityByTarget.set(ev.target, snap);
    }
    if (ev.payload.overridden === true) continue;
    if (!prevCard || prevCard.reps <= 0 || !(prevCard.stability > 0)) continue;

    const rawGrade = ev.payload.grade;
    const grade1to4 =
      typeof rawGrade === "number" && Number.isFinite(rawGrade) && rawGrade >= 1 && rawGrade <= 4
        ? Math.round(rawGrade)
        : null;
    const rawSm = ev.payload.smGrade;
    const explicitSm =
      typeof rawSm === "number" && Number.isFinite(rawSm)
        ? clamp(Math.round(rawSm), 0, 5)
        : null;
    if (grade1to4 === null && explicitSm === null) continue;

    const smGrade = explicitSm ?? gradeToSmGrade(grade1to4!);
    const grade = grade1to4 ?? gradeFromSmGrade(smGrade);
    // Good/Easy only: SM 4-5 when an explicit SM grade was recorded,
    // otherwise 4-point Good/Easy (3-4). Hard/Pass does not count.
    const observedGoodEasy = explicitSm !== null ? explicitSm >= 4 : grade >= 3;
    const gradeLabel =
      explicitSm !== null
        ? SM_GRADE_LABELS[explicitSm]!
        : FOUR_POINT_LABELS[grade - 1]!;

    let predictions: Record<ArenaSchedulerId, number>;
    try {
      predictions = computeSm20ArenaOutcomes({
        card: prevCard,
        smGrade: smGrade as SmGrade,
        nowMs: ev.ts,
        requestRetention: opts.desiredRetention,
        matrix: opts.matrix,
        arenaWeights: opts.arenaWeights,
        autoAdaptArena: opts.autoAdaptArena,
      }).predictions;
    } catch {
      // One malformed historical card must not blank the whole grid.
      continue;
    }

    const prevStability = Math.max(
      SM20_STABILITY_MIN,
      Number.isFinite(prevCard.stability) && prevCard.stability > 0
        ? prevCard.stability
        : Math.max(1, prevCard.scheduledDays || 1),
    );
    const lastReviewTs =
      prevCard.lastReview !== undefined && Number.isFinite(prevCard.lastReview)
        ? prevCard.lastReview
        : prevCard.due !== undefined && Number.isFinite(prevCard.due) && prevCard.scheduledDays > 0
          ? prevCard.due - prevCard.scheduledDays * MS_PER_DAY
          : null;
    const elapsedDays =
      lastReviewTs !== null && Number.isFinite(ev.ts)
        ? Math.max(0, (ev.ts - lastReviewTs) / MS_PER_DAY)
        : Math.max(0, nextCard.elapsedDays ?? prevCard.scheduledDays ?? 1);

    const trackedPriority = priorityByTarget.get(ev.target);
    const priority =
      trackedPriority !== undefined ? trackedPriority : (opts.priorityByElement?.get(ev.target) ?? null);

    out.push({
      elementId: ev.target,
      eventId: ev.id,
      reviewTs: ev.ts,
      lastReviewTs,
      grade,
      smGrade,
      gradeLabel,
      observedGoodEasy,
      priority,
      elapsedDays: round4(elapsedDays),
      prevStability: round4(prevStability),
      prevScheduledDays: prevCard.scheduledDays ?? 0,
      predictions,
      extrapolated: elapsedDays > RDEV_EXTRAPOLATING_ELAPSED_RATIO * prevStability,
    });
  }
  return out;
}

/**
 * Calibration verdict for one scheduler summary. Precedence: `thin data`
 * (under 50 reviews) masks everything; then `unidentified` (predictions do
 * not vary enough to fit); then `extrapolating` (a quarter or more of
 * reviews arrived long past stability); then `calibrated` when
 * `|R-dev| <= 5%`, else `miscalibrated`.
 */
export function calibrationVerdictFor(input: {
  count: number;
  rDev: number | null;
  predictedVariance: number;
  extrapolatingShare: number;
}): CalibrationVerdict {
  if (input.count < RDEV_THIN_DATA_MIN_REVIEWS) return "thin data";
  if (!Number.isFinite(input.predictedVariance) || input.predictedVariance < RDEV_MIN_PREDICTED_VARIANCE) {
    return "unidentified";
  }
  if (input.extrapolatingShare >= RDEV_EXTRAPOLATING_SHARE) return "extrapolating";
  if (input.rDev !== null && Math.abs(input.rDev) <= RDEV_CALIBRATED_TOLERANCE) return "calibrated";
  return "miscalibrated";
}

export interface SchedulerRdevSummary {
  scheduler: ArenaSchedulerId;
  label: string;
  count: number;
  observedCount: number;
  observedRetention: number | null;
  predictedRetention: number | null;
  /** Observed minus predicted; positive means the model underestimates. */
  rDev: number | null;
  predictedVariance: number;
  extrapolatingShare: number;
  verdict: CalibrationVerdict;
}

export interface DecileRdevSummary {
  decile: number;
  start: number;
  end: number;
  label: string;
  count: number;
  observedCount: number;
  observedRetention: number | null;
  /** Mean Arena-blend predicted R in this decile. */
  predictedRetention: number | null;
  rDev: number | null;
}

function blendedWeights(opts: RdevSummaryOptions): Sm20ArenaWeights {
  return resolveEffectiveArenaWeights(opts.matrix, opts.arenaWeights, opts.autoAdaptArena ?? true);
}

/** Arena-blend predicted R for one observation under the given weights. */
export function blendedPrediction(
  obs: RdevObservation,
  weights: Sm20ArenaWeights,
): number {
  const total = weights.sm2 + weights.sm15 + weights.sm19 + weights.sm20 + weights.fsrs;
  if (!(total > 0)) {
    const mean = ARENA_SCHEDULER_IDS.reduce((s, id) => s + obs.predictions[id], 0) / ARENA_SCHEDULER_IDS.length;
    return clamp(mean, 0, 1);
  }
  const sum = ARENA_SCHEDULER_IDS.reduce((s, id) => s + obs.predictions[id] * weights[id], 0);
  return clamp(sum / total, 0, 1);
}

function summarizeScheduler(
  observations: readonly RdevObservation[],
  scheduler: ArenaSchedulerId,
): SchedulerRdevSummary {
  const count = observations.length;
  const observedCount = observations.reduce((s, o) => s + (o.observedGoodEasy ? 1 : 0), 0);
  if (count === 0) {
    return {
      scheduler,
      label: ARENA_SCHEDULER_LABELS[scheduler],
      count: 0,
      observedCount: 0,
      observedRetention: null,
      predictedRetention: null,
      rDev: null,
      predictedVariance: 0,
      extrapolatingShare: 0,
      verdict: calibrationVerdictFor({ count: 0, rDev: null, predictedVariance: 0, extrapolatingShare: 0 }),
    };
  }
  const observedRetention = observedCount / count;
  const predictedRetention =
    observations.reduce((s, o) => s + o.predictions[scheduler], 0) / count;
  const predictedVariance =
    observations.reduce((s, o) => s + (o.predictions[scheduler] - predictedRetention) ** 2, 0) / count;
  const extrapolatingShare =
    observations.reduce((s, o) => s + (o.extrapolated ? 1 : 0), 0) / count;
  const rDev = observedRetention - predictedRetention;
  return {
    scheduler,
    label: ARENA_SCHEDULER_LABELS[scheduler],
    count,
    observedCount,
    observedRetention: round4(observedRetention),
    predictedRetention: round4(predictedRetention),
    rDev: round4(rDev),
    predictedVariance: Math.round(predictedVariance * 1e6) / 1e6,
    extrapolatingShare: round4(extrapolatingShare),
    verdict: calibrationVerdictFor({ count, rDev, predictedVariance, extrapolatingShare }),
  };
}

function summarizeDecile(
  observations: readonly RdevObservation[],
  decile: number,
  weights: Sm20ArenaWeights,
): DecileRdevSummary {
  const start = decile * 10;
  const end = decile === 9 ? 100 : start + 9;
  const inDecile = observations.filter((o) => decileForPriority(o.priority) === decile);
  const count = inDecile.length;
  const observedCount = inDecile.reduce((s, o) => s + (o.observedGoodEasy ? 1 : 0), 0);
  if (count === 0) {
    return {
      decile,
      start,
      end,
      label: `P${start}-${end}`,
      count: 0,
      observedCount: 0,
      observedRetention: null,
      predictedRetention: null,
      rDev: null,
    };
  }
  const observedRetention = observedCount / count;
  const predictedRetention =
    inDecile.reduce((s, o) => s + blendedPrediction(o, weights), 0) / count;
  return {
    decile,
    start,
    end,
    label: `P${start}-${end}`,
    count,
    observedCount,
    observedRetention: round4(observedRetention),
    predictedRetention: round4(predictedRetention),
    rDev: round4(observedRetention - predictedRetention),
  };
}

export interface RdevCalibrationSummaries {
  byScheduler: SchedulerRdevSummary[];
  byDecile: DecileRdevSummary[];
}

/** Per-scheduler and per-priority-decile R-dev summaries over observations. */
export function summarizeRdevObservations(
  observations: readonly RdevObservation[],
  opts: RdevSummaryOptions = {},
): RdevCalibrationSummaries {
  const weights = blendedWeights(opts);
  return {
    byScheduler: ARENA_SCHEDULER_IDS.map((id) => summarizeScheduler(observations, id)),
    byDecile: Array.from({ length: 10 }, (_, d) => summarizeDecile(observations, d, weights)),
  };
}

export interface RdevCalibrationGrid extends RdevCalibrationSummaries {
  sampleCount: number;
  observations: RdevObservation[];
}

/** Full grid: replay scored reviews from the event log, then summarize. */
export function computeRdevCalibration(
  events: readonly IrEvent[],
  opts: RdevCollectOptions & RdevSummaryOptions = {},
): RdevCalibrationGrid {
  const observations = collectRdevObservations(events, opts);
  return {
    sampleCount: observations.length,
    observations,
    ...summarizeRdevObservations(observations, opts),
  };
}

export type RdevDrillDownFilter =
  | { kind: "scheduler"; scheduler: ArenaSchedulerId }
  | { kind: "decile"; decile: number };

export interface RdevDrillDownRow {
  elementId: ElementId;
  eventId: string;
  /** Date the observed grade was given (the last review in this row). */
  reviewTs: number;
  lastReviewTs: number | null;
  grade: number | null;
  smGrade: number | null;
  gradeLabel: string;
  observedGoodEasy: boolean;
  priority: number | null;
  predictedR: number;
  elapsedDays: number;
  prevStability: number;
}

/**
 * Raw reviews behind one grid cell, most recent first. Scheduler drill-down
 * shows that scheduler's predicted R; decile drill-down shows the
 * Arena-blend predicted R.
 */
export function rdevDrillDown(
  observations: readonly RdevObservation[],
  filter: RdevDrillDownFilter,
  opts: RdevSummaryOptions = {},
): RdevDrillDownRow[] {
  const weights = filter.kind === "decile" ? blendedWeights(opts) : null;
  const rows: RdevDrillDownRow[] = [];
  for (const o of observations) {
    const predictedR =
      filter.kind === "scheduler"
        ? o.predictions[filter.scheduler]
        : decileForPriority(o.priority) === filter.decile
          ? blendedPrediction(o, weights!)
          : null;
    if (predictedR === null || predictedR === undefined) continue;
    rows.push({
      elementId: o.elementId,
      eventId: o.eventId,
      reviewTs: o.reviewTs,
      lastReviewTs: o.lastReviewTs,
      grade: o.grade,
      smGrade: o.smGrade,
      gradeLabel: o.gradeLabel,
      observedGoodEasy: o.observedGoodEasy,
      priority: o.priority,
      predictedR: round4(predictedR),
      elapsedDays: o.elapsedDays,
      prevStability: o.prevStability,
    });
  }
  rows.sort(
    (a, b) => b.reviewTs - a.reviewTs || a.elementId.localeCompare(b.elementId),
  );
  return rows;
}
