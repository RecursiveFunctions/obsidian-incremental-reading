/**
 * Plugin settings shape and new-vault defaults. Pure: no Obsidian import,
 * so tests can clone defaults without loading the settings tab.
 */

import { DEFAULT_MERCY_WEIGHTS, type MercyWeights } from "./mercy";
import type { FinalDrillMode } from "./drill";
import type { LeechHandlingPolicy } from "./leech";
import type { SpanSeparatorMode } from "./separator";
export type { MercyWeights } from "./mercy";
export type { FinalDrillMode } from "./drill";
export type { LeechHandlingPolicy } from "./leech";
export type { SpanSeparatorMode } from "./separator";

export interface IrSettings {
  schemaVersion: 2;
  primaryScheduler: "sm20" | "fsrs";
  /** Item grading buttons: "4-point" (Again/Hard/Good/Easy) or "sm20-6-point" (0..5). */
  gradingScale: "4-point" | "sm20-6-point";
  finalDrillMode: FinalDrillMode;
  leechPolicy: LeechHandlingPolicy;
  randomizeDrill: boolean;
  sortingPolicy: SortingPolicySettings;
  autoPostponePolicy: AutoPostponePolicy;
  prioritySchedulingPolicy: PrioritySchedulingPolicy;
  reprioritizationPolicy: ReprioritizationPolicy;
  mercyWeights: MercyWeights;
  notices: NoticeAcknowledgements;
  /**
   * Plugin version last announced through the in-app "What's new" notice.
   * Empty until the first run stamps it (nothing to compare against).
   */
  lastSeenVersion: string;
  treeDisplayMode: "priority" | "sources";
  /** Priority assigned to a note when it's first marked as a topic. */
  defaultPriority: number;
  /** Folder new extracts go in. Empty means beside their source note. */
  extractFolder: string;
  /**
   * When true, Extract creates a standalone note (GitHub #1).
   * Default false keeps DESIGN §2: extracts stay anchored in the source.
   */
  extractCreatesStandaloneNote: boolean;
  /**
   * Separator between text items of a multi-span extract or bundle. Images
   * and regions are always separated by a block break, whatever this is.
   */
  spanSeparatorMode: SpanSeparatorMode;
  /** Custom separator when `spanSeparatorMode` is "custom". Escapes: \n, \t. */
  spanSeparatorCustom: string;
  /** Review items between each reading element in a session. 0 disables. */
  reviewsPerReading: number;
  /** Days until a topic's first scheduled reread (SM first interval). */
  topicFirstInterval: number;
  /** Default interval multiplier (A-Factor) seeded onto new topics. */
  topicAFactor: number;
  /** Hard cap on a topic's interval in days. */
  topicMaxInterval: number;
  /** Anki deck name written into the TSV header on export. */
  ankiDeckName: string;
  /** Daily ceiling on due elements before mercy starts postponing. */
  mercyCeiling: number;
  /** Priority at or below which mercy never postpones. */
  mercyPriorityCutoff: number;
  /**
   * When you run Extract or Cloze on a plain markdown note (not yet an IR
   * element), mark it as a topic automatically instead of refusing. Off
   * brings back the explicit "Mark as IR topic first" prompt.
   */
  autoMarkSourceAsTopic: boolean;
  /**
   * When a source note is deleted, orphaned highlights can become their
   * own files (true) or stay as review cards with no new file (false).
   * The prompt still offers both; this chooses the emphasized button.
   */
  makeNotesWhenSourceDeleted: boolean;
  /**
   * For imported or malformed tied priorities, shuffle the order of due items
   * so positional memory doesn't leak into recall. Seed
   * is the calendar day, so resuming a session mid-day keeps the same
   * order; a new day produces a fresh permutation. Off restores the
   * pre-feature deterministic order (priority, then due time).
   */
  interleaveSimilarPriority: boolean;
  /**
   * When true, after grading an item, if FSRS and SM-2 disagree enough on
   * the next interval, show an inline picker. Off (default for new
   * installs) silently follows FSRS. Existing vaults without this key
   * are grandfathered on — see resolveShowDivergencePicker.
   */
  showDivergencePicker: boolean;
  /** SuperMemo 20 Interval Alert minimum interval (`Length`, default 14 days). */
  intervalAlertMinDays: number;
  /** SuperMemo 20 Interval Alert model discrepancy percentage (`Difference`, default 40%). */
  intervalAlertDiffPct: number;
  /** SuperMemo 20 Interval Alert jump factor vs previous interval (`Factor`, default 2.5x). */
  intervalAlertFactor: number;
  /**
   * After a cloze answer is revealed, Space grades this rating (Anki/SM
   * muscle memory). First Space still reveals. Reading cards keep Space
   * as Next. Off leaves Space as reveal-only.
   */
  spaceAfterReveal: "again" | "hard" | "good" | "easy" | "off";
  /**
   * Default mask mode for new image-occlusion cards. "hide-all" masks every
   * rect and tests one (Anki's hide-all-guess-one); "hide-one" masks only
   * the tested rect so the others stay visible as context; "click-reveal"
   * creates a single card where shapes can be revealed one at a time.
   */
  occlusionDefaultMode: "hide-all" | "hide-one" | "click-reveal";
  /**
   * FSRS target recall probability at review time (request_retention).
   * Exposed in the stats panel's scheduler section.
   */
  desiredRetention: number;
  /** Fitted FSRS-6 weights driving the scheduler. Absent = defaults. */
  fsrsParams?: FittedParams;
  /**
   * One-deep revert slot: the parameter set active before the last
   * Apply. `null` means "the defaults were active"; absent means no
   * Apply has happened yet (no revert offered).
   */
  fsrsPreviousParams?: FittedParams | null;
  /** Unified mobile floating IR button + Bottom Sheet Hub visibility (#65). */
  mobileWorkspaceFab?: boolean;
  /** Mobile capture FAB visibility (legacy; migrated to mobileWorkspaceFab). */
  mobileCaptureFab: boolean;
  /** Mobile review FAB visibility (legacy; migrated to mobileWorkspaceFab). */
  mobileReviewFab: boolean;
  /** Mobile shell (bottom bar) visibility (legacy; migrated to mobileWorkspaceFab). */
  mobileShell: boolean;
  /** Whether the mobile shell is collapsed to a pill. */
  mobileShellCollapsed: boolean;
  /** Mobile review layout: "full" or "minimal". */
  mobileReviewLayout: "full" | "minimal";
  /** Mobile review font size multiplier. */
  mobileReviewFontSize: number;
  /** Mobile review button size: "compact" or "comfortable". */
  mobileReviewButtons: "compact" | "comfortable";
  /** Include title-mention and rare-term lexical edges in Neural Queue spreading activation. */
  neuralUseLexicalLinks: boolean;
  /** Filter Neural Queue review slots to elements due today (preserving seed & associative bridges). */
  neuralDueOnly: boolean;
  /** 5-algorithm SM-20 Algorithm Arena baseline weights (`0x00d8b990`: 6:14:45:25:10). */
  sm20ArenaWeights: {
    sm2: number;
    sm15: number;
    sm19: number;
    sm20: number;
    fsrs: number;
  };
  /** Automatically adapt Algorithm Arena weights from live recall prediction accuracy (`LSRM`). */
  sm20AutoAdaptArena: boolean;
  /**
   * Opt-in verbose tracing into the in-memory diagnostics ring (the ring
   * behind the Report bug button). Off by default; errors are always
   * captured whether or not this is on. Nothing is written to disk.
   */
  debugLogging: boolean;
  /**
   * Universal selection snapshot fallback: when exact source anchoring is
   * unavailable (generated/transcluded/ambiguous/external DOM), create a valid
   * detached snapshot extract/cloze instead of failing. Default on.
   */
  universalSelectionFallback: boolean;
}

export interface SortingPolicySettings {
  version: 1;
  preset: "strict" | "balanced" | "discovery" | "custom";
  traversal: "mixed" | "priority";
  readingProportion: number;
  itemJitter: number;
  readingJitter: number;
  autoSort: boolean;
}

export interface AutoPostponePolicy {
  version: 1;
  enabled: boolean;
  keepOverdue: number;
  priorityCutoff: number;
  advanced: boolean;
}

export interface PrioritySchedulingPolicy {
  version: 1;
  enabled: boolean;
  itemHighRetention: number;
  itemLowRetention: number;
  readingHighAFactor: number;
  readingLowAFactor: number;
}

export type ReprioritizationAction = "off" | "suggest" | "pause";

export interface ReprioritizationPolicy {
  version: 1;
  repeatedFailure: ReprioritizationAction;
  repeatedFailureThreshold: number;
  earlySuccess: ReprioritizationAction;
  earlySuccessCount: number;
  articleCompletion: ReprioritizationAction;
  largeBatch: ReprioritizationAction;
  largeBatchThreshold: number;
}

export interface NoticeAcknowledgements {
  prioritySuite: boolean;
  advancedPostponeRisk: boolean;
  randomReviewRisk: boolean;
  collectionRedesign: boolean;
  sm20SchedulerOffer: boolean;
}

/** A fitted FSRS parameter set, as persisted in plugin data. */
export interface FittedParams {
  /** 21 FSRS-6 weights. */
  w: number[];
  fsrsVersion: 6;
  /** Epoch ms of the fit. */
  fittedAt: number;
  /** Rated reviews included in the fit. */
  reviewCount: number;
  /** Mean held-out log-loss of this vector at fit time. */
  heldOutLogLoss: number;
  /** Fit ran on under 400 rated reviews. */
  lowData: boolean;
}

export const DEFAULT_SETTINGS: IrSettings = {
  schemaVersion: 2,
  primaryScheduler: "sm20",
  finalDrillMode: "again-and-hard",
  leechPolicy: "manual",
  randomizeDrill: false,
  sortingPolicy: {
    version: 1,
    preset: "balanced",
    traversal: "mixed",
    readingProportion: 0.25,
    itemJitter: 0.2,
    readingJitter: 0.3,
    autoSort: true,
  },
  autoPostponePolicy: {
    version: 1,
    enabled: false,
    keepOverdue: 40,
    priorityCutoff: 10,
    advanced: false,
  },
  prioritySchedulingPolicy: {
    version: 1,
    enabled: false,
    itemHighRetention: 0.95,
    itemLowRetention: 0.85,
    readingHighAFactor: 1.5,
    readingLowAFactor: 2.5,
  },
  reprioritizationPolicy: {
    version: 1,
    repeatedFailure: "suggest",
    repeatedFailureThreshold: 3,
    earlySuccess: "off",
    earlySuccessCount: 1,
    articleCompletion: "suggest",
    largeBatch: "suggest",
    largeBatchThreshold: 10,
  },
  mercyWeights: { ...DEFAULT_MERCY_WEIGHTS },
  notices: {
    prioritySuite: false,
    advancedPostponeRisk: false,
    randomReviewRisk: false,
    collectionRedesign: false,
    sm20SchedulerOffer: true,
  },
  lastSeenVersion: "",
  treeDisplayMode: "priority",
  defaultPriority: 33,
  extractFolder: "",
  extractCreatesStandaloneNote: false,
  spanSeparatorMode: "paragraph",
  spanSeparatorCustom: "{...} ",
  reviewsPerReading: 3,
  topicFirstInterval: 1,
  topicAFactor: 2,
  topicMaxInterval: 1825,
  ankiDeckName: "IR",
  mercyCeiling: 40,
  mercyPriorityCutoff: 10,
  autoMarkSourceAsTopic: true,
  makeNotesWhenSourceDeleted: true,
  interleaveSimilarPriority: true,
  showDivergencePicker: false,
  intervalAlertMinDays: 14,
  intervalAlertDiffPct: 40,
  intervalAlertFactor: 2.5,
  spaceAfterReveal: "good",
  occlusionDefaultMode: "hide-all",
  desiredRetention: 0.9,
  mobileWorkspaceFab: true,
  mobileCaptureFab: true,
  mobileReviewFab: true,
  mobileShell: true,
  mobileShellCollapsed: false,
  mobileReviewLayout: "full",
  mobileReviewFontSize: 1,
  mobileReviewButtons: "comfortable",
  neuralUseLexicalLinks: true,
  neuralDueOnly: false,
  gradingScale: "4-point",
  sm20ArenaWeights: {
    sm2: 6,
    sm15: 14,
    sm19: 45,
    sm20: 25,
    fsrs: 10,
  },
  sm20AutoAdaptArena: true,
  debugLogging: false,
  universalSelectionFallback: true,
};

/** Fresh copy so restoring defaults cannot mutate the constant. */
export function cloneDefaultSettings(): IrSettings {
  return structuredClone(DEFAULT_SETTINGS);
}
