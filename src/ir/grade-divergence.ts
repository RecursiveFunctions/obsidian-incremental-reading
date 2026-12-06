import type { StoredCard } from "./model";
import { compareCodeUnit } from "./model";
import { cardToStored, schedule, storedToCard, type Grade } from "../fsrs";
import { sm2, type Sm2State } from "../scheduler";
import { predict as predictDsr, type SchedulerStatePrimitive } from "../sm18-scheduler";
import { roundHalfToEven } from "../sm18-ir-mechanics";
import {
  buildDivergenceModal,
  type DivergenceModalConfig,
  type SchedulerMember,
} from "./divergence-modal";
import {
  computeIntervalChoiceEnsemble,
  type IntervalChoiceEnsembleResult,
} from "./sm20-analytics";
import {
  computeSm20ArenaOutcomes,
  hashSm20DispersionSeed,
  scheduleSm20Item,
  type SmGrade,
} from "./sm20-scheduler";
import type { Sm20Matrix } from "./sm20-matrix";
import type { PrimaryItemScheduler } from "./item-scheduler";

const MS_PER_DAY = 86_400_000;
const DEFAULT_THRESHOLD = 1.5;
const DEFAULT_FLOOR_DAYS = 7;

/**
 * Default SuperMemo 20 `Algorithm SM-20 Alerts` thresholds (`0x00cf4d70` / `[Interval alert]`):
 * - `minDays` (`Length` `DAT_012ae7d8`): 14 days
 * - `diffPct` (`Difference` `DAT_012ae7d0`): 40%
 * - `factor` (`Factor` `DAT_012ae7e0`): 2.5x previous interval
 */
export interface Sm20IntervalAlertThresholds {
  minDays: number;
  diffPct: number;
  factor: number;
}

export const SM20_DEFAULT_INTERVAL_ALERTS: Sm20IntervalAlertThresholds = {
  minDays: 14,
  diffPct: 40,
  factor: 2.5,
};

/**
 * SuperMemo 20 `btnAskLessClick` -> `Str_YouCanSetTheseValuesIn` (`0x00cf2330`):
 * relaxes Difference (`x1.9`), Factor (`x1.25`), and Minimum interval (`x1.65` rounded).
 */
export function relaxSm20AlertThresholds(
  cur: Sm20IntervalAlertThresholds,
): Sm20IntervalAlertThresholds {
  return {
    diffPct: Math.min(500, Math.round(Math.max(5, cur.diffPct) * 1.9 * 10) / 10),
    factor: Math.min(50, Math.round(Math.max(1.05, cur.factor) * 1.25 * 100) / 100),
    minDays: Math.min(3650, Math.max(1, Math.round(Math.max(1, cur.minDays) * 1.65))),
  };
}

export interface DivergenceCheck {
  config: DivergenceModalConfig;
  primaryScheduler: PrimaryItemScheduler;
  sm20Card: StoredCard;
  sm20IntervalDays: number;
  sm20Due: number;
  fsrsCard: StoredCard;
  fsrsIntervalDays: number;
  fsrsDue: number;
  sm2IntervalDays: number;
  sm2Due: number;
  sm15IntervalDays: number;
  sm15Due: number;
  sm19IntervalDays: number;
  sm19Due: number;
  sm19Stability: number;
  sm19Difficulty: number;
  /** Alias preserved for legacy callers referring to the SM-19 3D DSR slot. */
  dsrIntervalDays: number;
  dsrDue: number;
  dsrStability: number;
  dsrDifficulty: number;
  ensemble: IntervalChoiceEnsembleResult;
  weightedAverageDue: number;
  minIntervalDue: number;
  triggerReason?: "discrepancy" | "factor" | "spread";
}

export interface DivergenceOptions {
  primaryScheduler?: PrimaryItemScheduler;
  effectiveRetention?: number;
  sm20Matrix?: Sm20Matrix;
  elementId?: string;
  explicitSmGrade?: SmGrade;
  /** When set, evaluates SuperMemo 20's 3-parameter Algorithm SM-20 Alerts (`0x00cf3ce0`). */
  sm20Alerts?: Sm20IntervalAlertThresholds;
}

function approximateSm2State(card: StoredCard): Sm2State {
  const easeFactor = Math.max(1.3, 2.5 - (card.difficulty - 5) * 0.15);
  return {
    repetitions: card.reps,
    easeFactor,
    intervalDays: card.scheduledDays || 1,
  };
}

function gradeToSmGrade(grade: Grade): SmGrade {
  switch (grade) {
    case "again":
      return 1;
    case "hard":
      return 3;
    case "good":
      return 4;
    case "easy":
      return 5;
  }
}

function stabilityToIntervalDays(stability: number, retention: number): number {
  const clampedR = Math.min(0.99, Math.max(0.7, retention));
  const factor = (Math.pow(clampedR, -2) - 1) / (19 / 81);
  return Math.max(1, Math.min(36500, roundHalfToEven(Math.max(0.1, stability) * factor)));
}

export function predictPowerLawDsr(
  card: StoredCard,
  grade: Grade,
  now: number,
  priority = 33,
): { intervalDays: number; due: number; stability: number; difficulty: number } {
  const elapsedDays =
    card.lastReview !== undefined && card.lastReview > 0
      ? Math.max(1, (now - card.lastReview) / MS_PER_DAY)
      : Math.max(1, card.elapsedDays || card.scheduledDays || 1);
  const state: SchedulerStatePrimitive = {
    stability: Math.max(0.7, card.stability || card.scheduledDays || 1),
    difficulty: Math.min(1, Math.max(0, ((card.difficulty || 5) - 1) / 9)),
    retrievability: 0.9,
    interval: card.scheduledDays || 0,
    next_interval: card.scheduledDays || 0,
    elapsed: elapsedDays,
    lapses: card.lapses || 0,
    repetition: card.reps || 0,
    a_factor: Math.max(1.2, 5.0 - ((card.difficulty || 5) - 1) * 0.35),
    graded: card.reps > 0,
    has_history: card.reps > 0,
    priority_position: Math.max(1, Math.round((priority / 100) * 1000)),
    kind: 1,
    postpones: 0,
  };
  const smGrade = gradeToSmGrade(grade);
  const next = predictDsr(state, smGrade);
  const gradeBonus = smGrade >= 3 ? 1 + 0.08 * (smGrade - 3) : 1;
  const intervalDays = Math.max(1, Math.round(next.next_interval * gradeBonus));
  return {
    intervalDays,
    due: now + intervalDays * MS_PER_DAY,
    stability: next.stability,
    difficulty: Math.min(10, Math.max(1, 1 + next.difficulty * 9)),
  };
}

function buildSm20AlertConfig(input: {
  members: SchedulerMember[];
  primaryId: string;
  sm19Days: number;
  fsrsDays: number;
  sm15Days: number;
  sm20Days: number;
  prevIntervalDays: number;
  alerts: Sm20IntervalAlertThresholds;
}): { config: DivergenceModalConfig; reason: "discrepancy" | "factor" } | null {
  const {
    members,
    primaryId,
    sm19Days,
    fsrsDays,
    sm15Days,
    sm20Days,
    prevIntervalDays,
    alerts,
  } = input;
  const usable = members.filter((m) => Number.isFinite(m.intervalDays) && m.intervalDays > 0);
  if (usable.length < 2) return null;
  const primary = usable.find((m) => m.id === primaryId);
  if (!primary) return null;

  const maxProposal = Math.max(...usable.map((m) => m.intervalDays));
  const minProposal = Math.min(...usable.map((m) => m.intervalDays));
  // Str_IsAtOrBelowTheMinimum (`0x00cf3ce0`): suppress when proposals stay at or below Length.
  if (sm19Days <= alerts.minDays && maxProposal <= alerts.minDays) {
    return null;
  }

  const diffFsrsPct = (Math.abs(sm19Days - fsrsDays) / Math.max(1, sm19Days)) * 100;
  const diffSm15Pct = (Math.abs(sm19Days - sm15Days) / Math.max(1, sm19Days)) * 100;
  const diffSm20FsrsPct = (Math.abs(sm20Days - fsrsDays) / Math.max(1, sm20Days)) * 100;
  const maxDiffPct = Math.max(diffFsrsPct, diffSm15Pct, diffSm20FsrsPct);
  const discrepancyFired = maxDiffPct > alerts.diffPct;

  const prevDenom = Math.max(0, Math.trunc(prevIntervalDays));
  const maxJumpRatio =
    prevDenom > 0
      ? Math.max(sm19Days, fsrsDays, sm15Days, sm20Days) / prevDenom
      : 0;
  const factorFired = prevDenom > 0 && maxJumpRatio > alerts.factor;

  if (!discrepancyFired && !factorFired) {
    return null;
  }

  const sortedMembers = [...usable].sort((a, b) => compareCodeUnit(a.id, b.id));
  const primaryInterval = primary.intervalDays;
  const reason: "discrepancy" | "factor" = discrepancyFired ? "discrepancy" : "factor";
  const message = discrepancyFired
    ? `Discrepancy alert: models differ by ${Math.round(maxDiffPct)}% across ${minProposal}d-${maxProposal}d (limit ${alerts.diffPct}%).`
    : `Jump alert: ${maxJumpRatio.toFixed(1)}x previous ${prevDenom}d interval across ${minProposal}d-${maxProposal}d (limit ${alerts.factor}x).`;

  return {
    reason,
    config: {
      primaryId,
      primaryInterval,
      members: sortedMembers.map((m) => ({
        id: m.id,
        intervalDays: m.intervalDays,
        ratioVsPrimary: m.intervalDays / primaryInterval,
      })),
      message,
    },
  };
}

export function checkGradeDivergence(
  card: StoredCard,
  primaryNextCard: StoredCard,
  grade: Grade,
  now: number,
  threshold?: number,
  floorDays?: number,
  priority = 33,
  options: DivergenceOptions = {},
): DivergenceCheck | null {
  const primaryScheduler = options.primaryScheduler ?? "fsrs";
  const effectiveRetention = options.effectiveRetention ?? 0.9;
  const primaryId = primaryScheduler === "sm20" ? "SM-20" : "FSRS";
  const smGrade = options.explicitSmGrade ?? gradeToSmGrade(grade);

  const sm20Card =
    primaryScheduler === "sm20"
      ? primaryNextCard
      : scheduleSm20Item(card, smGrade, now, {
          requestRetention: effectiveRetention,
          matrix: options.sm20Matrix,
          dispersionSeed: options.elementId
            ? hashSm20DispersionSeed(options.elementId, card.reps, card.lapses, smGrade, 0)
            : undefined,
        });
  const sm20IntervalDays = sm20Card.scheduledDays;
  const sm20Due = sm20Card.due;

  const fsrsCard =
    primaryScheduler === "fsrs"
      ? primaryNextCard
      : cardToStored(schedule(storedToCard(card), grade, new Date(now), effectiveRetention));
  const fsrsIntervalDays = fsrsCard.scheduledDays;
  const fsrsDue = fsrsCard.due;

  const arena = computeSm20ArenaOutcomes({
    card,
    smGrade,
    nowMs: now,
    requestRetention: effectiveRetention,
    matrix: options.sm20Matrix,
  });

  const sm2State = approximateSm2State(card);
  const sm2Prediction = sm2.predict(sm2State, grade, now);
  const sm2IntervalDays = Math.max(1, arena.sm2Interval || sm2Prediction.intervalDays);
  const sm2Due = now + sm2IntervalDays * MS_PER_DAY;

  const sm15Pred = predictPowerLawDsr(card, grade, now, priority);
  const sm15IntervalDays = Math.max(1, arena.sm15Interval || sm15Pred.intervalDays);
  const sm15Due = now + sm15IntervalDays * MS_PER_DAY;

  const sm19IntervalDays =
    smGrade < 3
      ? 1
      : stabilityToIntervalDays(arena.sm19Stability, effectiveRetention);
  const sm19Due = now + sm19IntervalDays * MS_PER_DAY;
  const sm19Stability = arena.sm19Stability;
  const sm19Difficulty = Math.min(10, Math.max(1, 1 + arena.nextDifficulty01 * 9));

  const members: SchedulerMember[] = [
    { id: "SM-2", intervalDays: sm2IntervalDays, due: sm2Due },
    { id: "SM-15", intervalDays: sm15IntervalDays, due: sm15Due },
    { id: "SM-19", intervalDays: sm19IntervalDays, due: sm19Due },
    { id: "SM-20", intervalDays: sm20IntervalDays, due: sm20Due },
    { id: "FSRS", intervalDays: fsrsIntervalDays, due: fsrsDue },
  ];

  let config: DivergenceModalConfig | null = null;
  let triggerReason: "discrepancy" | "factor" | "spread" = "spread";

  if (options.sm20Alerts && threshold === undefined && floorDays === undefined) {
    const built = buildSm20AlertConfig({
      members,
      primaryId,
      sm19Days: sm19IntervalDays,
      fsrsDays: fsrsIntervalDays,
      sm15Days: sm15IntervalDays,
      sm20Days: sm20IntervalDays,
      prevIntervalDays: card.reps > 0 ? card.scheduledDays : 0,
      alerts: options.sm20Alerts,
    });
    if (!built) return null;
    config = built.config;
    triggerReason = built.reason;
  } else {
    config = buildDivergenceModal({
      members,
      primaryId,
      threshold: threshold ?? DEFAULT_THRESHOLD,
      floorDays: floorDays ?? DEFAULT_FLOOR_DAYS,
    });
    if (!config) return null;
  }

  const ensemble = computeIntervalChoiceEnsemble({
    sm2Days: sm2IntervalDays,
    sm15Days: sm15IntervalDays,
    sm18Days: sm19IntervalDays,
    sm20Days: sm20IntervalDays,
    fsrsDays: fsrsIntervalDays,
  });

  return {
    config,
    primaryScheduler,
    sm20Card,
    sm20IntervalDays,
    sm20Due,
    fsrsCard,
    fsrsIntervalDays,
    fsrsDue,
    sm2IntervalDays,
    sm2Due,
    sm15IntervalDays,
    sm15Due,
    sm19IntervalDays,
    sm19Due,
    sm19Stability,
    sm19Difficulty,
    dsrIntervalDays: sm19IntervalDays,
    dsrDue: sm19Due,
    dsrStability: sm19Stability,
    dsrDifficulty: sm19Difficulty,
    ensemble,
    weightedAverageDue: now + ensemble.weightedAverageDays * MS_PER_DAY,
    minIntervalDue: now + ensemble.minIntervalDays * MS_PER_DAY,
    triggerReason,
  };
}
