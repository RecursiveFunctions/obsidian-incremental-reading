/**
 * Non-modal review surface: same card loop as ReviewModal, hosted in a
 * workspace leaf (Phase C2 of docs/SCOPE-MODAL-REMOVAL.md). Registration
 * lives in main.ts (C3).
 */

import {
  App,
  Component,
  ItemView,
  MarkdownRenderer,
  Menu,
  Notice,
  Platform,
  Scope,
  setIcon,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import {
  trackLabel,
  trackSegments,
  type DivergenceScale,
} from "./ir/divergence-track";
import {
  diagnostics,
  formatActionBreadcrumb,
  type BugReportReviewSessionMeta,
} from "./ir/diagnostics";
import {
  computeSixPointDrillPreview,
  formatIntervalShort,
  previewGradeDelays,
  previewSmGradeDelays,
  PREVIEW_GRADES,
  PREVIEW_SM_GRADES,
} from "./ir/grade-preview";
import { hasOcclusion } from "./ir/occlusion";
import {
  QuizSessionStore,
  computeCardQuizSuggestedSmGrade,
  diffTypedAnswer,
  extractTypedClozes,
  formatTypedClozeHtml,
  hasInteractiveQuiz,
  hasTypedCloze,
  transformTypedClozes,
} from "./ir/interactive-items";
import { fuzzyLocateInBody } from "./ir/fuzzy-text";
import type { CapturedReviewSelection } from "./ir/priority-extract-target";
import type { MultiSelectController } from "./ir/multi-select-dom";
import {
  formatHeldSelectionConflictNotice,
  mergeWithLive,
  selectionSourcePath,
  type BodyHeldSelection,
  type HeldSelection,
} from "./ir/multi-select";
import {
  bundleTextLength,
  filterBundleItemsByExtractedRanges,
  resolveBundleBodyAnchor,
  reviewBundleCoverageElements,
  resolvedExtractRangesForSource,
} from "./ir/bundle";
import { resolveSpanSeparator } from "./ir/separator";
import { findImageEmbedRange } from "./ir/image-embed";
import { joinSelectionTexts } from "./ir/pdf-canvas";
import {
  createClozeFromText,
  getIrType,
  quietFrontmatterWrite,
  setDismissed,
  setPriority,
  type IrNoteResult,
} from "./ir-note";
import {
  escapeClozeHtmlFragment,
  hasCloze,
  listClozeGroups,
  nextClozeNumber,
  spliceClozeIntoText,
  transformClozes,
} from "./cloze";
import {
  Grade,
  gradeNumber,
  storedToCard,
  writeCardToFrontmatter,
} from "./fsrs";
import { scheduleItem, type PrimaryItemScheduler } from "./ir/item-scheduler";
import {
  advanceTopic,
  laterToday,
  newTopicState,
  writeTopicToFrontmatter,
  type TopicState,
} from "./topic";
import type { IrSettings } from "./settings";
import type { IrLedger } from "./ir/ledger";
import { planLeechReviewIntervention } from "./ir/leech";
import { selectSoonestFutureBatch } from "./ir/manual-schedule";
import { elementIdForPath } from "./ir/migrate";
import { buildRecordedNoteEvents } from "./ir/record-note";
import {
  clampPriority,
  isReadType,
  type Anchor,
  type IrElement,
  type IrEventKind,
} from "./ir/model";
import {
  applyPriorityPlacement,
  buildPriorityPlacement,
  collectionSortOrder,
  formatPriority,
  projectRelativePriorities,
  type PriorityPlacementPreview,
} from "./ir/relative-priority";
import { mountPriorityEditor } from "./priority-prompt";
import { rebuildQueueTail } from "./queue";
import {
  effectiveItemRetention,
  effectiveReadingAFactor,
  PRIORITY_SCHEDULING_POLICY_VERSION,
} from "./ir/priority-scheduling";
import { laterTodayUndoPayload, scheduleToTopicState, topicStateToSchedule } from "./ir/queue-adapter";
import type { Sm20Matrix } from "./ir/sm20-matrix";
import { describeNextDue, type UpcomingLoad } from "./status-bar";
import {
  ancestorBreadcrumbLabel,
  ancestorChain,
  labelFor,
  reviewHeadlineLabel,
  treeRowLabel,
} from "./ir/labels";
import { buildExtractEvent, buildTextEditedEvent } from "./ir/extract";
import {
  adjustTopicPriorityAfterCommit,
  computeExtractAFactorPair,
  getPriorityDeltaForItemGrade,
  spreadExtractPriority,
} from "./sm18-ir-mechanics";
import { newElementId, newEventId, type ElementId } from "./ir/ids";
import { neuralViaLabel } from "./ir/neural";
import { shouldShowReanchorBanner } from "./ir/tree-nav";
import type { ReviewSlot, SessionBarPhase } from "./review";
import {
  buildReversibleUndoEvent,
  computeSessionTrackSegments,
  contextSourceParentId,
  drillReviewQueue,
  EMPTY_COLLECTION_COPY,
  sessionBarLabel,
  slotFromElement,
  refreshQueuedSlot,
} from "./review";
import {
  applyDrillGrade,
  enqueueDrillElement,
  gradePassesDrill,
  removeDrillElement,
  shouldEnqueueForDrill,
} from "./ir/drill";
import { repetitionDayKey, shouldPersistSessionPhase } from "./ir/session-snapshot";
import { setBookmark, getBookmark, type BookmarkMap } from "./ir/bookmark";
import {
  applyScrollProgress,
  formatReadLabel,
  readScrollProgress,
  scrollFits,
} from "./ir/reading-progress";
import { findExtractRange } from "./ir/extract-range";
import { resolveAnchor } from "./ir/anchor";
import {
  canAdvanceReadingInSession,
  canGradeInSession,
  digitGradeAllowed,
  GRADES,
  isSpaceAfterReveal,
  resolveSm20SixPointDigit,
  resolveSpaceConfirmGrade,
  restoreDismissedSlot,
  SM20_SIX_POINT_GRADES,
  spacebarReviewAction,
  spliceDismissedSlot,
} from "./ir/review-keys";
import {
  gradeInputToSmGrade,
  smGradeToFsrsGrade,
  type SmGrade,
} from "./ir/sm20-scheduler";
import { applyMobileReviewLayout } from "./ir/mobile-review";
import {
  buildExtractChildClozeAnchor,
  buildTextQuoteAnchor,
  reviewSourceSplices,
  type SourceMarkKind,
  type SourceMarkRange,
} from "./ir/cloze-marks";
import {
  occurrenceIndexInSource,
  paintIrSourceMarksInElement,
  sourceMarkContext,
  type DomSourceMark,
} from "./ir/extract-reading-marks";
import {
  stripFrontmatter,
  saveBody,
  stripExtractMarks,
} from "./ir/frontmatter-body";
import { mapRenderedSelectionToRaw, resolveHostRenderedSelection, locateTextInBody, SWITCH_TO_EDIT_COPY, mapRenderedCaretToRaw, caretOffsetInRendered, renderedPlainText, previewScrollNeedle, uniqueIndex, alignRawOffsetToRendered, textPointAtTextOffset, expandSelectionAroundLinks, expandSelectionAroundHeadingPrefix } from "./ir/selection-map";
import { captureFromReview, newOperationId } from "./ir/selection-capture";
import { SelectionActionService } from "./ir/selection-action";
import { openSelectionRecoveryModal } from "./selection-recovery-view";
import {
  canUseReviewLivePreview,
  type ReviewEditorKind,
} from "./ir/review-live-preview";
import { escapeReviewAction } from "./ir/review-escape";
import {
  mountReviewLiveEditor,
  type ReviewLiveEditor,
} from "./ir/review-live-editor";
import { promptClozeHintInline } from "./cloze-hint-bar";
import {
  checkGradeDivergence,
  relaxSm20AlertThresholds,
  type DivergenceCheck,
} from "./ir/grade-divergence";
import {
  attachReviewSwipeGestures,
  reviewSwipeMode,
  type SwipeOutcome,
} from "./ir/review-touch-gestures";
import {
  bodyOffsetFromLineCh,
  discoverStructuralExtractSpans,
  type Span,
} from "./ir/extract-spans";
import type { IrHubEntry } from "./ir-actions-radial";
import {
  applyKeyboardAwareBottomSheet,
  keyboardCoverInsetPx,
  readEffectiveVisibleBottom,
  resetMobileKeyboardBaseline,
  resolveMobileReviewKeyboardFocus,
} from "./ir/mobile-viewport";
import {
  applyMobileEditLayout,
  clearMobileEditLayout,
  computeMobileEditHostHeightPx,
  isMobileEditViewportCompressed,
  resetMobileEditLayoutBaseline,
} from "./ir/mobile-edit-layout";
import { isPdfPath } from "./ir/pdf-fragment";
import {
  buildMediaExtractEvent,
  buildMediaResumedEvent,
  formatMediaClipRangeLabel,
  formatMediaTimestamp,
  isExternalMediaRef,
  isMediaPath,
  isVideoPath,
  resolveClipBounds,
  type MediaSelector as MediaAnchorSelector,
} from "./ir/media";
import {
  buildYouTubeIframeAttrs,
  parseYouTubeVideoId,
  removeYouTubeEmbedLines,
} from "./ir/youtube";
import { YouTubePlayerClient } from "./ir/youtube-player";
import { DropWhileBusyGate } from "./ir/action-gate";
import {
  getPdfPageForPath,
  openPdfAt,
  resolveReviewPdfAutoOpenPolicy,
} from "./ir/pdf-view";
import {
  isTabletViewport,
  resolveViewportCapability,
  shouldUseCompactReviewDock,
  type ViewportCapability,
} from "./ir/viewport-tiers";
import {
  attachLeafCapabilityController,
  type LeafCapabilityHandle,
} from "./ui/leaf-capability";
import {
  SELECTION_COLLAPSE_GRACE_MS,
  TouchSelectionModel,
  resolveReviewSelectionUiPolicy,
  type SelectionSurface,
  type TouchSelectionSnapshot,
} from "./ir/touch-selection";
import { computeElementTelemetry } from "./ir/element-telemetry";
import {
  findConceptByNameOrId,
  slugifyConceptId,
  upsertConceptGroup,
  writeConceptToFrontmatter,
  writeReferenceToFrontmatter,
  type ConceptRegistryState,
} from "./ir/concepts-references";
import { renderElementTelemetryDrawer } from "./ui/telemetry-drawer";
import {
  closeMobileActionSheet,
  openMobileActionSheet,
  partitionOverflowActionsForSheet,
  type MobileSheetActionItem,
} from "./ui/mobile-action-sheet";
import {
  resolvePostUndoCursor,
  type PreDrillUndoMeta,
} from "./ir/review-undo";

export const IR_REVIEW_VIEW_TYPE = "ir-review-view";

const IR_SWIPE_LEGEND_KEY = "incremental-reading:swipe-legend-seen";
/**
 * How many times the swipe coach mark may ever fire for a user who never
 * swipes. `IR_SWIPE_LEGEND_KEY` is only written once an actual swipe lands,
 * so a mobile user who taps the dock buttons was getting an 8-second Notice
 * at the top of every single session, forever.
 */
const IR_SWIPE_COACH_COUNT_KEY = "incremental-reading:swipe-coach-shown";
const IR_SWIPE_COACH_MAX_SHOWS = 3;
const IR_CONTEXT_COL_WIDTH_KEY = "incremental-reading:context-col-width";
const DEFAULT_CONTEXT_COL_WIDTH_PCT = 38;

/** How the divergence bar sizes its segments. "log" keeps a 5-year and a
 *  47-year proposal both visible; "linear" is proportional but hides the small one. */
const DIVERGENCE_TRACK_SCALE: DivergenceScale = "log";

export interface IrReviewViewHost {
  plugin: Component;
  settings: IrSettings;
  ledger: IrLedger;
  queue: ReviewSlot[];
  elementsById: Map<ElementId, IrElement>;
  isNeural?: boolean;
  phase?: SessionBarPhase;
  onChange?: () => void;
  openIrHub?: () => void;
  onSlotChange?: (id: ElementId | null) => void;
  onMobileChromeChange?: () => void;
  commitUndoLastGrade?: () => Promise<
    { targetId: ElementId; targetLabel: string } | null
  >;
  getSourceExtractRanges?: (
    path: string,
  ) => ReadonlyArray<{
    start: number;
    end: number;
    text?: string;
    kind?: SourceMarkKind;
  }>;
  refreshDecorations?: () => Promise<void>;
  commitPromoteExtract?: (id: ElementId, element: IrElement) => Promise<void>;
  restoreEmptySession?: () => Promise<{
    queue: ReviewSlot[];
    elementsById: Map<ElementId, IrElement>;
    isNeural: boolean;
    cursor?: number;
  } | null>;
  commitReanchor?: (id: ElementId, element: IrElement) => Promise<boolean>;
  commitDetachAnchor?: (id: ElementId, element: IrElement) => Promise<void>;
  startOutstandingDue?: () => void;
  emptyVault?: boolean;
  commitPdfExtract?: (opts?: {
    promote?: boolean;
    priorityOverride?: number;
  }) => Promise<IrElement | undefined>;
  commitBundle?: (
    live?: HeldSelection | null,
    opts?: { promote?: boolean },
  ) => Promise<void>;
  nothingDue?: UpcomingLoad | null;
  getUpcoming?: () => Promise<UpcomingLoad | null>;
  openTreeFromIdlePane?: () => void;
  openHelpFromIdlePane?: () => void;
  commitPriority?: (
    id: ElementId,
    file: TFile | null,
    priority: number,
  ) => Promise<void>;
  commitPriorityPreview?: (
    preview: PriorityPlacementPreview,
    file: TFile | null,
  ) => Promise<void>;
  commitJumpInterval?: (
    id: ElementId,
    file: TFile | null,
    rawInput: string,
  ) => Promise<boolean>;
  commitAdvance?: (
    ids: ElementId[],
    rawHorizon: string,
  ) => Promise<boolean>;
  duplicateSibling?: (id: ElementId) => Promise<void>;
  onSessionState?: (
    orderedIds: ElementId[],
    cursor: number,
    progress?: {
      processedIds: ElementId[];
      skippedIds: ElementId[];
      remainingIds: ElementId[];
    },
  ) => void;
  onNeuralExcite?: (
    elementId: ElementId,
    visitedPrefixIds: ReadonlySet<ElementId>,
  ) => Promise<ReviewSlot[]>;
  onNeuralRefreshSlots?: (
    visitedPrefixIds: ReadonlySet<ElementId>,
  ) => Promise<ReviewSlot[]>;
  saveSettings?: () => Promise<void>;
  getSm20Matrix?: () => Sm20Matrix | undefined;
  quizStore?: QuizSessionStore;
  onSm20Grade?: (
    eventId: string,
    prevCard: import("./ir/model").StoredCard | undefined,
    nextCard: import("./ir/model").StoredCard,
    grade: Grade,
    overridden?: boolean,
    smGrade?: SmGrade,
  ) => Promise<void>;
}

/**
 * Synchronous read/control shape shared by local media elements and the
 * youtube postMessage client. The local implementation reads the element
 * directly; the youtube one returns the last position the embed player
 * volunteered, so Set Start/Stop, resume saving, and clip extraction
 * share one code path for both sources.
 */
interface MediaPlayerAdapter {
  getCurrentTime(): number;
  getDuration(): number;
  seekTo(seconds: number): void;
  play(): void;
  pause(): void;
  destroy(): void;
}

class LocalMediaPlayerAdapter implements MediaPlayerAdapter {
  constructor(private readonly el: HTMLMediaElement) {}

  getCurrentTime(): number {
    return Number.isFinite(this.el.currentTime) ? this.el.currentTime : 0;
  }

  getDuration(): number {
    return Number.isFinite(this.el.duration) ? this.el.duration : 0;
  }

  seekTo(seconds: number): void {
    try {
      this.el.currentTime = seconds;
    } catch {
      /* ignore seek before buffer */
    }
  }

  play(): void {
    void this.el.play().catch(() => {});
  }

  pause(): void {
    this.el.pause();
  }

  destroy(): void {
    // The element's lifetime is owned by the card DOM teardown.
  }
}

export class IrReviewView extends ItemView {
  /** Drop repeated taps rather than queuing a mutation for the next card. */
  private readonly actionGate = new DropWhileBusyGate();
  /** Removes the divergence bar's key listener, when one is installed. */
  private divergenceKeyCleanup: (() => void) | null = null;
  /** A failed save leaves the current card and its editable buffer intact. */
  private editSaveError: string | null = null;
  private index = 0;
  private revealed = false;

  /** True when the body is shown as an editor (Live Preview, source, or textarea). */
  private editing = false;
  /** Live Preview vs raw markdown. Ignored when the textarea fallback is used. */
  private editKind: ReviewEditorKind = "live";
  /** Nested Live Preview for vault-backed markdown; parked across re-renders. */
  private liveEditor: ReviewLiveEditor | null = null;
  /** Per-card DOM host; `renderCard` empties this, not `contentEl`. */
  private cardHostEl?: HTMLElement;
  /** Mobile swipe hint overlay; sibling of `cardHostEl`, survives re-renders. */
  private swipeHintEl?: HTMLElement;
  private selectionPillEl?: HTMLElement;
  private heldSpanBadgeEl?: HTMLElement;
  private selectionChangeCleanup?: () => void;
  private splitterDragCleanup?: () => void;
  private swipeGestureCleanup?: () => void;
  private mobileKeyboardCleanup?: () => void;
  private mobileOrientationCleanup?: () => void;
  private mobileLayoutCleanup?: () => void;
  /** Re-measures edit pane when the viewport or leaf size changes. */
  private mobileEditResizeObserver?: ResizeObserver;
  private selectionActionService: SelectionActionService | null = null;

  private getSelectionActionService(): SelectionActionService {
    if (!this.selectionActionService) {
      this.selectionActionService = new SelectionActionService({
        getDeviceId: () => this.ledger.getDeviceId(),
        nextLamport: () => this.ledger.nextLamport(),
        now: () => Date.now(),
        appendEvent: async (ev) => {
          if (ev.kind === "element-created") {
            const el = ev.payload.element as IrElement | undefined;
            if (el) {
              if (el.parentId) {
                const parent = this.elementsById.get(el.parentId);
                if (parent) {
                  if (!el.conceptId && parent.conceptId) {
                    el.conceptId = parent.conceptId;
                  }
                  if (!el.reference && parent.reference) {
                    el.reference = parent.reference;
                  }
                }
              }
              if (ev.payload.placement === undefined) {
                const placement = buildPriorityPlacement(
                  this.elementsById.values(),
                  el.id,
                  el.priority,
                );
                if (placement) {
                  ev.payload.placement = placement;
                }
              }
            }
          }
          await this.ledger.appendEvent(ev);
        },
      });
    }
    return this.selectionActionService;
  }
  /** Working text for the current slot; updated live by the textarea. */
  private currentRaw = "";
  /** Last known on-disk body for the current slot (for dirty-check). */
  private rawOnDisk = "";
  /** Which slot id `currentRaw`/`rawOnDisk` correspond to, if any. */
  private loadedSlotId: ElementId | null = null;
  /** True if the current slot's source note is missing from the vault. */
  private bodyMissing = false;
  /** Open the PDF viewer once per slot so re-renders do not steal focus. */
  private pendingPdfOpen = false;

  /** Compact-tier: parent source panel is open (default collapsed = zero layout space). */
  private mobileSourceExpanded = false;
  /** Medium/Expanded-tier: parent source side rail / split is open (default open). */
  private desktopSourceExpanded = true;
  /** On-demand Element Info (`I`) telemetry drawer open state (#62). */
  private telemetryOpen = false;
  /** Dirty element IDs mutated during this review session for incremental reconcileIds(). */
  private readonly dirtyElementIds = new Set<ElementId>();
  /** Container width + pointer + hardware-keyboard capability tracker (#65). */
  private leafCapHandle?: LeafCapabilityHandle;
  /** Touch selection snapshot & multi-span hold state machine (#65). */
  private readonly touchSelection = new TouchSelectionModel();
  private touchSelectionBarEl?: HTMLElement;
  private touchSelectionGraceTimer?: number;
  private currentSourceMeta: {
    raw: string;
    path: string;
    parentId: ElementId;
  } | null = null;

  private get capability(): ViewportCapability {
    return (
      this.leafCapHandle?.getCapability() ??
      resolveViewportCapability({
        inlineWidthPx: this.contentEl?.clientWidth || 800,
        coarsePointer: Platform.isMobile,
        latchedHardwareKeyboard: false,
      })
    );
  }

  /** Mobile-only: dismiss swipe coaching once the user has actually swiped.
   * Persisted in localStorage so the one-time Notice does not repeat. */
  private swipeLegendDismissed = false;

  /** Avoid showing the swipe coach Notice on every `renderCard` re-render. */
  private swipeCoachShownThisSession = false;

  /** Priority / schedule metadata stays collapsed behind one concise trigger. */
  private priorityMetaExpanded = false;

  /** Reading-position bookmarks loaded once on open, saved incrementally. */
  private bookmarks: BookmarkMap = {};
  /** False until loadBookmarksResult() succeeds — persistBookmarks must not clobber .ir/bookmarks.json. */
  private bookmarksLoaded = false;
  /** True once onOpen has finished initializing the review session. */
  private sessionOpened = false;
  /** In-dock success line; survives the next renderCard until it fades. */
  private pendingFlash: string | null = null;
  private pendingFlashUndo = false;
  private preDrillUndoSnapshot: {
    meta: PreDrillUndoMeta<SessionBarPhase>;
    queue: ReviewSlot[];
  } | null = null;
  private flashClearTimer: number | null = null;
  private async runAction<T>(action: () => Promise<T>): Promise<T | undefined> {
    return this.actionGate.run(async () => {
      this.contentEl.setAttr("aria-busy", "true");
      this.setReviewControlsDisabled(true);
      try {
        return await action();
      } catch (err) {
        console.error("Incremental Reading: review action failed", err);
        new Notice(
          `Incremental Reading: review action failed — ${err instanceof Error ? err.message : String(err)}`,
        );
        return undefined;
      } finally {
        this.contentEl.removeAttribute("aria-busy");
        this.setReviewControlsDisabled(false);
      }
    });
  }

  private setReviewControlsDisabled(disabled: boolean): void {
    for (const el of Array.from(this.contentEl.querySelectorAll<
      HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >("button, input, textarea:not(.ir-review-textarea), select"))) {
      el.disabled = disabled;
    }
    for (const ta of Array.from(this.contentEl.querySelectorAll<HTMLTextAreaElement>(".ir-review-textarea"))) {
      ta.readOnly = disabled;
    }
  }

  private renderEditSaveRecovery(parent: HTMLElement): void {
    if (!this.editSaveError) return;
    const recovery = parent.createDiv({ cls: "ir-review-save-recovery" });
    recovery.setAttr("role", "alert");
    recovery.createSpan({ text: this.editSaveError });
    recovery
      .createEl("button", { text: "Retry", type: "button", cls: "mod-cta" })
      .addEventListener("click", () =>
        void this.runAction(async () => {
          await this.flushEdits();
          await this.renderCard();
        }),
      );
    recovery
      .createEl("button", { text: "Discard", type: "button" })
      .addEventListener("click", () => {
        this.currentRaw = this.rawOnDisk;
        this.editSaveError = null;
        void this.renderCard();
      });
  }

  /**
   * The most recent reversible non-grade action in this session (Later
   * today or Dismiss), with the element as it was before the action.
   *
   * Session-local on purpose. The log-based `undoLastGrade` path in the
   * host plugin retracts a grade by appending `grade-undone`; there is no
   * equivalent fold rule for `topic-advanced` or `dismiss-set`, so the
   * reversal here appends a normal forward event carrying the snapshotted
   * prior state. That is append-only and safe, but it only reads as
   * "undo" while we still hold the snapshot, hence one level and no
   * persistence across sessions.
   */
  private lastReversible: {
    kind: "later" | "dismiss";
    index: number;
    slot: ReviewSlot;
    slotId: ElementId;
    prevElement: IrElement;
    label: string;
  } | null = null;
  /** Slots already graded in this session; prevents duplicate grading after Previous (#33). */
  private gradedSlotIds = new Set<ElementId>();
  /** Reading slots already advanced via Next/Space in this session; prevents repeated interval multiplication after Previous (`[`). */
  private advancedSlotIds = new Set<ElementId>();
  private processedSlotIds = new Set<ElementId>();
  private skippedSlotIds = new Set<ElementId>();
  private drillEnqueuedByGrade = new Set<ElementId>();
  private renderSeq = 0;
  private renderInFlight: Promise<void> | null = null;
  private sessionPhase: SessionBarPhase = "due";
  private cachedTopicAdvance: {
    key: string;
    interval: number;
    aFactor: number;
  } | null = null;

  /** Thin session chrome; sibling of cardHost so it survives card re-renders. */
  private sessionBarEl?: HTMLElement;
  /** Visually hidden politeness region; announces the card under review. */
  private liveRegionEl?: HTMLElement;
  /** True after the last card is graded/advanced; show complete state, don't detach. */
  private sessionComplete = false;
  /** Esc ended neural mid-pass (distinct copy from finishing the queue). */
  private neuralEndedEarly = false;
  /**
   * A restored leaf found no queue AND no elements at all. Same surface as
   * the first-run `emptyVault` pane; separate flag because `emptyVault` is
   * a constructor fact and this one is discovered in `onOpen`.
   */
  private emptyCollectionRestore = false;
  /** Frozen label of the first card (neural seed / session identity). */
  private sessionSeedLabel = "";
  /** Latest source-context availability, for the mobile Source chip. */
  private hasSourceContext = false;
  /** User chose "From the top" on these reading cards; skip bookmark restore. */
  private resumeFromTop = new Set<ElementId>();
  /** After a failed preview-map, restore this range in the edit textarea. */
  private pendingEditSelection: { start: number; end: number } | null = null;
  /**
   * Body offset from click-to-edit. Survives `renderCard` so the nested
   * editor can land the caret there instead of the start of the note.
   */
  private clickToEditCaret: number | null = null;
  /** When true, resume-bookmark must not steal the click caret. */
  private skipBookmarkCursor = false;

  private readonly plugin: Component;
  private settings: IrSettings;
  private ledger: IrLedger;
  private queue: ReviewSlot[];
  private elementsById: Map<ElementId, IrElement>;
  private isNeural: boolean;
  private onChange?: () => void;
  private readonly openIrHub?: () => void;
  private readonly onSlotChange?: (id: ElementId | null) => void;
  private readonly onMobileChromeChange?: () => void;
  private readonly commitUndoLastGrade?: IrReviewViewHost["commitUndoLastGrade"];
  private readonly getSourceExtractRanges?: IrReviewViewHost["getSourceExtractRanges"];
  private readonly refreshDecorations?: () => Promise<void>;
  private readonly commitPromoteExtract?: (
    id: ElementId,
    element: IrElement,
  ) => Promise<void>;
  private readonly restoreEmptySession?: IrReviewViewHost["restoreEmptySession"];
  private readonly commitReanchor?: (
    id: ElementId,
    element: IrElement,
  ) => Promise<boolean>;
  private readonly commitDetachAnchor?: (
    id: ElementId,
    element: IrElement,
  ) => Promise<void>;
  private startOutstandingDue?: () => void;
  private emptyVault: boolean;
  private readonly commitPdfExtract?: (opts?: {
    promote?: boolean;
    priorityOverride?: number;
  }) => Promise<IrElement | undefined>;
  private readonly commitBundleHost?: (
    live?: HeldSelection | null,
    opts?: { promote?: boolean },
  ) => Promise<void>;
  private nothingDue: UpcomingLoad | null;
  private readonly getUpcoming?: () => Promise<UpcomingLoad | null>;
  private readonly openTreeFromIdlePane?: () => void;
  private readonly openHelpFromIdlePane?: () => void;
  private readonly commitPriority?: (
    id: ElementId,
    file: TFile | null,
    priority: number,
  ) => Promise<void>;
  private readonly commitPriorityPreview?: (
    preview: PriorityPlacementPreview,
    file: TFile | null,
  ) => Promise<void>;
  private readonly commitJumpInterval?: (
    id: ElementId,
    file: TFile | null,
    rawInput: string,
  ) => Promise<boolean>;
  private readonly commitAdvance?: (
    ids: ElementId[],
    rawHorizon: string,
  ) => Promise<boolean>;
  private readonly duplicateSibling?: (id: ElementId) => Promise<void>;
  private readonly onSessionState?: (
    orderedIds: ElementId[],
    cursor: number,
    progress?: {
      processedIds: ElementId[];
      skippedIds: ElementId[];
      remainingIds: ElementId[];
    },
  ) => void;
  private readonly onNeuralExcite?: (
    elementId: ElementId,
    visitedPrefixIds: ReadonlySet<ElementId>,
  ) => Promise<ReviewSlot[]>;
  private readonly onNeuralRefreshSlots?: (
    visitedPrefixIds: ReadonlySet<ElementId>,
  ) => Promise<ReviewSlot[]>;
  private readonly saveSettings?: () => Promise<void>;
  private readonly getSm20Matrix?: () => Sm20Matrix | undefined;
  private readonly quizStore: QuizSessionStore;
  private cachedConcepts: ConceptRegistryState | null = null;
  private cachedEvents: import("./ir/model").IrEvent[] | null = null;
  private readonly onSm20Grade?: IrReviewViewHost["onSm20Grade"];

  constructor(leaf: WorkspaceLeaf, host: IrReviewViewHost) {
    super(leaf);
    this.plugin = host.plugin;
    this.settings = host.settings;
    this.ledger = host.ledger;
    this.queue = host.queue;
    this.elementsById = host.elementsById;
    this.isNeural = host.isNeural ?? false;
    this.sessionPhase = host.phase ?? (this.isNeural ? "neural" : "due");
    this.onChange = host.onChange;
    this.openIrHub = host.openIrHub;
    this.onSlotChange = host.onSlotChange;
    this.onMobileChromeChange = host.onMobileChromeChange;
    this.commitUndoLastGrade = host.commitUndoLastGrade;
    this.getSourceExtractRanges = host.getSourceExtractRanges;
    this.refreshDecorations = host.refreshDecorations;
    this.commitPromoteExtract = host.commitPromoteExtract;
    this.restoreEmptySession = host.restoreEmptySession;
    this.commitReanchor = host.commitReanchor;
    this.commitDetachAnchor = host.commitDetachAnchor;
    this.startOutstandingDue = host.startOutstandingDue;
    this.emptyVault = host.emptyVault ?? false;
    this.commitPdfExtract = host.commitPdfExtract;
    this.commitBundleHost = host.commitBundle;
    this.nothingDue = host.nothingDue ?? null;
    this.getUpcoming = host.getUpcoming;
    this.openTreeFromIdlePane = host.openTreeFromIdlePane;
    this.openHelpFromIdlePane = host.openHelpFromIdlePane;
    this.commitPriority = host.commitPriority;
    this.commitPriorityPreview = host.commitPriorityPreview;
    this.commitJumpInterval = host.commitJumpInterval;
    this.commitAdvance = host.commitAdvance;
    this.duplicateSibling = host.duplicateSibling;
    this.onSessionState = host.onSessionState;
    this.onNeuralExcite = host.onNeuralExcite;
    this.onNeuralRefreshSlots = host.onNeuralRefreshSlots;
    this.saveSettings = host.saveSettings;
    this.getSm20Matrix = host.getSm20Matrix;
    this.quizStore = host.quizStore ?? new QuizSessionStore();
    this.onSm20Grade = host.onSm20Grade;
  }

  private currentSuggestedSmGrade(slot: ReviewSlot | undefined): SmGrade | null {
    if (!slot || this.isReading(slot) || !this.revealed) return null;
    return computeCardQuizSuggestedSmGrade(this.currentRaw, {
      slotId: slot.id,
      sourcePath: slot.file?.path ?? "",
      daySeed: Math.floor(Date.now() / 86_400_000),
      typedAnswers: this.lastTypedAnswerBySlot,
      quizStore: this.quizStore,
    });
  }

  /** Whether the review dock is on screen (FAB sits above it). */
  mobileFabAboveDock(): boolean {
    return !this.editing;
  }

  /** Layout root for FAB keyboard inset (review leaf bounds). */
  mobileFabLayoutRoot(): HTMLElement {
    return this.contentEl;
  }

  getViewType(): string {
    return IR_REVIEW_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "IR review";
  }

  getIcon(): string {
    return "graduation-cap";
  }

  async onOpen(): Promise<void> {
    this.register(() => this.destroyMediaPlayers());
    if (this.queue.length === 0 && !this.emptyVault) {
      const restored = await this.restoreEmptySession?.();
      if (restored && restored.queue.length > 0) {
        this.queue = restored.queue;
        this.elementsById = restored.elementsById;
        this.isNeural = restored.isNeural;
        this.index = Math.min(restored.cursor ?? 0, restored.queue.length - 1);
        for (let i = 0; i < this.index; i++) {
          const past = this.queue[i];
          if (!past) continue;
          this.processedSlotIds.add(past.id);
          if (this.isReading(past)) {
            this.advancedSlotIds.add(past.id);
          } else {
            this.gradedSlotIds.add(past.id);
          }
        }
      } else {
        // A restored leaf with nothing due used to detach itself on a
        // timeout, so the tab the user reopened Obsidian to just vanished.
        // Explain instead: nothing due, and when to come back.
        this.nothingDue = this.nothingDue ?? (await this.getUpcoming?.()) ?? null;
        if (!this.nothingDue) {
          this.emptyCollectionRestore = true;
        }
      }
    }

    const [bookmarkLoad, conceptsLoad, eventsLoad] = await Promise.all([
      this.ledger.loadBookmarksResult(),
      this.ledger.readConcepts().catch(() => null),
      this.ledger.loadEvents().catch(() => null),
    ]);
    this.cachedConcepts = conceptsLoad;
    this.cachedEvents = eventsLoad;
    this.bookmarks = bookmarkLoad.bookmarks;
    this.bookmarksLoaded = bookmarkLoad.ok;
    this.sessionOpened = true;
    if (!bookmarkLoad.ok) {
      new Notice(
        "Incremental Reading: could not read saved reading positions; bookmark updates are paused for this session to avoid overwriting .ir/bookmarks.json.",
      );
    }
    this.sessionSeedLabel = this.queue[0]
      ? labelFor(this.queue[0].element)
      : "";
    this.contentEl.addClass("ir-review-modal");
    this.contentEl.addClass("ir-review-layout");
    this.sessionBarEl = this.contentEl.createDiv({
      cls: "ir-review-session-bar",
    });
    // Card changes are a visual-only event today: the pane re-renders and a
    // screen reader is told nothing. One polite live region carries
    // "card N of M" plus the element's label on every render.
    this.liveRegionEl = this.contentEl.createDiv({
      cls: "ir-review-live",
      attr: { role: "status", "aria-live": "polite" },
    });
    this.heldSpanBadgeEl = this.contentEl.createDiv({
      cls: "ir-review-held-badge is-hidden",
    });
    this.selectionPillEl = this.contentEl.createDiv({
      cls: "ir-review-selection-pill is-hidden",
    });
    this.cardHostEl = this.contentEl.createDiv({ cls: "ir-review-card-host" });
    this.leafCapHandle?.destroy();
    this.leafCapHandle = attachLeafCapabilityController(this.contentEl, () => {
      if (this.sessionOpened) void this.renderCard();
    });
    this.attachSelectionAffordances();
    if (Platform.isMobile) {
      this.contentEl.addClass("ir-review--mobile");
      if (isTabletViewport(Platform.isMobile, Platform.isTablet, window.innerWidth, window.innerHeight)) {
        this.contentEl.addClass("ir-review--tablet");
      }
      this.mobileLayoutCleanup?.();
      this.mobileLayoutCleanup = applyMobileReviewLayout(this.contentEl, {
        layout: this.settings.mobileReviewLayout,
        fontSize: this.settings.mobileReviewFontSize,
        buttons: this.settings.mobileReviewButtons,
      });
      try {
        if (window.localStorage.getItem(IR_SWIPE_LEGEND_KEY) === "1") {
          this.swipeLegendDismissed = true;
        }
      } catch {
        // localStorage can be blocked or missing on niche WebViews; treat as
        // "show legend" and move on.
      }
      // CSS `@media (orientation: landscape)` is unreliable inside the
      // Obsidian webview on some devices (the height check at the heart of
      // the original landscape rule failed on roomier displays). Detect
      // landscape directly in JS and toggle a class instead.
      this.mobileOrientationCleanup = this.attachOrientationClass();
      this.swipeHintEl = this.contentEl.createDiv({
        cls: "ir-review-swipe-hint",
      });
      this.swipeGestureCleanup = attachReviewSwipeGestures(
        this.contentEl,
        this.swipeHintEl,
        {
          getMode: () => {
            const slot = this.current;
            if (!slot) return "reading";
            const reading = this.isReading(slot);
            const isCloze = !reading && this.isClozeLike(this.currentRaw);
            return reviewSwipeMode(reading, isCloze, this.revealed);
          },
          isBlocked: () =>
            !this.current ||
            this.sessionComplete ||
            this.editing ||
            this.isTypingInInput(),
          onOutcome: (outcome) => this.handleSwipeOutcome(outcome),
        },
      );
      this.mobileKeyboardCleanup = this.attachMobileKeyboardGuard();
    }

    // Escape needs to go through Obsidian's keymap (Scope), not DOM keydown:
    // Obsidian's keymap dispatcher runs in document capture phase, so it
    // resolves Escape before our textarea/contentEl listeners get a chance,
    // and unbound Escape can close the active leaf. Registering on the view's
    // scope makes Escape ours whenever the review view is focused.
    // Live Preview also captures Escape on its host (see mountReviewLiveEditor)
    // because the nested MarkdownView can win the scope race.
    const scope = new Scope(this.app.scope);
    this.scope = scope;
    scope.register([], "Escape", (evt) => {
      evt.preventDefault();
      this.handleEscapeKey();
      return false;
    });

    this.registerDomEvent(this.contentEl, "keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        this.handleEscapeKey();
        return;
      }

      // Use `code` so Alt+X / Alt+Z work across layouts (Alt often changes `key`).
      // Skip when Obsidian's global hotkey command already handled the event in
      // capture phase (`evt.defaultPrevented`), and stop propagation when handled
      // here so a bubble-phase command listener never double-commits.
      if (
        !evt.defaultPrevented &&
        evt.altKey &&
        !evt.ctrlKey &&
        !evt.metaKey &&
        (evt.code === "KeyX" || (!evt.shiftKey && evt.code === "KeyZ"))
      ) {
        if (evt.code === "KeyX" && this.canCommitBundle()) {
          evt.preventDefault();
          evt.stopPropagation();
          this.extractOrCommitBundle(evt.shiftKey ? { promote: true } : undefined);
        } else if (evt.code === "KeyZ" && this.canMakeClozeChild()) {
          evt.preventDefault();
          evt.stopPropagation();
          void this.handleCloze();
        }
        return;
      }
      if (evt.altKey) return;

      const slot = this.current;
      const typing = this.isTypingInInput();

      // Ctrl+Enter / Cmd+Enter: advance reading elements even when editing.
      if (
        evt.code === "Enter" &&
        (evt.ctrlKey || evt.metaKey) &&
        slot &&
        this.isReading(slot)
      ) {
        evt.preventDefault();
        void this.next();
        return;
      }

      // Space: reading = Next; cloze = reveal, then confirm highlighted/suggested grade.
      if (evt.key === " ") {
        if (!slot) return;
        const spacePolicy = isSpaceAfterReveal(this.settings.spaceAfterReveal)
          ? this.settings.spaceAfterReveal
          : "good";
        const action = spacebarReviewAction({
          isReading: this.isReading(slot),
          revealed: this.revealed,
          typing,
          spaceAfterReveal: spacePolicy,
        });
        if (action.kind === "none") return;
        evt.preventDefault();
        if (action.kind === "next") void this.next();
        else if (action.kind === "reveal") {
          this.revealed = true;
          void this.renderCard();
        } else if (action.kind === "grade") {
          const confirmGrade = resolveSpaceConfirmGrade({
            gradingScale: this.settings.gradingScale === "sm20-6-point" ? "sm20-6-point" : "4-point",
            spaceAfterReveal: spacePolicy,
            suggestedSmGrade: this.currentSuggestedSmGrade(slot),
          });
          if (confirmGrade !== null) {
            void this.grade(confirmGrade);
          }
        }
        return;
      }
      // `[` / BracketLeft: go to prior queue item (session only; does not undo
      // schedules). Matches the Previous button; avoids Alt+P (global priority).
      if (
        evt.code === "BracketLeft" &&
        !evt.altKey &&
        !evt.ctrlKey &&
        !evt.metaKey
      ) {
        if (!typing) {
          evt.preventDefault();
          void this.previous();
        }
        return;
      }
      if (evt.key === "Enter") {
        if (slot && !typing) {
          if (this.isReading(slot)) {
            evt.preventDefault();
            void this.next();
          } else if (this.revealed && this.currentSuggestedSmGrade(slot) !== null) {
            const spacePolicy = isSpaceAfterReveal(this.settings.spaceAfterReveal)
              ? this.settings.spaceAfterReveal
              : "good";
            const confirmGrade = resolveSpaceConfirmGrade({
              gradingScale: this.settings.gradingScale === "sm20-6-point" ? "sm20-6-point" : "4-point",
              spaceAfterReveal: spacePolicy,
              suggestedSmGrade: this.currentSuggestedSmGrade(slot),
            });
            if (confirmGrade !== null) {
              evt.preventDefault();
              void this.grade(confirmGrade);
            }
          }
        }
        return;
      }

      // L / D: later today / dismiss. When editing, only fire with Ctrl held
      // so bare keystrokes still type into the textarea.
      if (evt.key === "l" || evt.key === "L") {
        if (slot && this.isReading(slot) && !typing) {
          evt.preventDefault();
          void this.later();
        }
        return;
      }
      if (evt.key === "d" || evt.key === "D") {
        if (this.current && !typing) {
          evt.preventDefault();
          void this.dismiss();
        }
        return;
      }

      // I: toggle on-demand Element Info telemetry drawer (#62).
      if (
        (evt.key === "i" || evt.key === "I") &&
        !evt.ctrlKey &&
        !evt.metaKey &&
        !evt.altKey
      ) {
        if (this.current && !this.sessionComplete && !typing) {
          evt.preventDefault();
          this.telemetryOpen = !this.telemetryOpen;
          void this.renderCard();
        }
        return;
      }

      // Before reveal on an MCQ or click-to-reveal occlusion card, keys 1..9
      // toggle the corresponding choice button or occlusion mask.
      if (
        !this.revealed &&
        !typing &&
        slot &&
        !this.isReading(slot) &&
        /^[1-9]$/.test(evt.key)
      ) {
        const idx = Number(evt.key) - 1;
        const mcqBtns = this.contentEl.querySelectorAll<HTMLButtonElement>(".ir-quiz-mcq button");
        const targetBtn = mcqBtns[idx];
        if (targetBtn) {
          evt.preventDefault();
          targetBtn.click();
          return;
        }
        const occTargets = Array.from(
          this.contentEl.querySelectorAll<HTMLElement | SVGElement>(
            '.ir-occlusion[data-ir-occlusion-mode="click-reveal"] [data-ir-occlusion-n]',
          ),
        ).sort(
          (a, b) =>
            Number(a.getAttribute("data-ir-occlusion-n") ?? 0) -
            Number(b.getAttribute("data-ir-occlusion-n") ?? 0),
        );
        const targetMask = occTargets[idx];
        if (targetMask) {
          evt.preventDefault();
          targetMask.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
          return;
        }
      }

      // Grade keys: 0-5 in SuperMemo 6-point mode, 1-4 in standard 4-point mode.
      if (this.settings.gradingScale === "sm20-6-point") {
        const smDigit = resolveSm20SixPointDigit(evt.key);
        if (smDigit !== null) {
          const activeTag =
            this.contentEl.ownerDocument.activeElement?.tagName ?? null;
          if (
            digitGradeAllowed(typing, activeTag) &&
            slot &&
            !this.isReading(slot) &&
            this.revealed
          ) {
            evt.preventDefault();
            void this.grade(smDigit);
          }
          return;
        }
      } else {
        for (const { grade, key } of GRADES) {
          if (evt.key === key) {
            const activeTag =
              this.contentEl.ownerDocument.activeElement?.tagName ?? null;
            if (
              digitGradeAllowed(typing, activeTag) &&
              slot &&
              !this.isReading(slot) &&
              this.revealed
            ) {
              evt.preventDefault();
              void this.grade(grade);
            }
            return;
          }
        }
      }
    });

    this.contentEl.tabIndex = -1;
    this.contentEl.focus();

    await this.renderCard();
  }

  private reportSessionState(): void {
    if (!shouldPersistSessionPhase(this.sessionPhase)) return;
    const orderedIds = this.queue.map((slot) => slot.id);
    this.onSessionState?.(orderedIds, this.index, {
      processedIds: [...this.processedSlotIds],
      skippedIds: [...this.skippedSlotIds],
      remainingIds: orderedIds.slice(Math.max(0, this.index)),
    });
  }

  public getCurrentSlotFile(): TFile | null {
    return this.current?.file ?? null;
  }

  private activePriorityBackdrop: HTMLElement | null = null;
  private prioritySheetViewportCleanup: (() => void) | null = null;
  private activeSourceSheetBackdrop: HTMLElement | null = null;
  private sourceSheetViewportCleanup: (() => void) | null = null;

  private closePrioritySheet(): void {
    this.prioritySheetViewportCleanup?.();
    this.prioritySheetViewportCleanup = null;
    this.activePriorityBackdrop?.remove();
    this.activePriorityBackdrop = null;
  }

  private closeSourceContextSheet(): void {
    this.sourceSheetViewportCleanup?.();
    this.sourceSheetViewportCleanup = null;
    this.activeSourceSheetBackdrop?.remove();
    this.activeSourceSheetBackdrop = null;
  }

  async onClose(): Promise<void> {
    this.renderSeq += 1;
    closeMobileActionSheet();
    this.closePrioritySheet();
    this.closeSourceContextSheet();
    this.reportSessionState();
    if (this.flashClearTimer != null) {
      window.clearTimeout(this.flashClearTimer);
      this.flashClearTimer = null;
    }
    this.captureBookmark();
    try {
      await this.persistMediaResumeIfChanged(this.current);
      await this.flushEdits();
    } finally {
      this.destroyMediaPlayers();
      this.mediaExternalStreamApproved.clear();
      this.divergenceKeyCleanup?.();
      this.divergenceKeyCleanup = null;
      this.selectionChangeCleanup?.();
      this.selectionChangeCleanup = undefined;
      this.leafCapHandle?.destroy();
      this.leafCapHandle = undefined;
      if (this.touchSelectionGraceTimer !== undefined) {
        window.clearTimeout(this.touchSelectionGraceTimer);
        this.touchSelectionGraceTimer = undefined;
      }
      this.touchSelection.clearAll();
      this.touchSelectionBarEl = undefined;
      this.currentSourceMeta = null;
      this.splitterDragCleanup?.();
      this.splitterDragCleanup = undefined;
      this.teardownLiveEditorSync();
      this.swipeGestureCleanup?.();
      this.swipeGestureCleanup = undefined;
      this.mobileKeyboardCleanup?.();
      this.mobileKeyboardCleanup = undefined;
      this.mobileOrientationCleanup?.();
      this.mobileOrientationCleanup = undefined;
      this.mobileLayoutCleanup?.();
      this.mobileLayoutCleanup = undefined;
      this.swipeHintEl = undefined;
      this.selectionPillEl = undefined;
      this.heldSpanBadgeEl = undefined;
      this.sessionBarEl = undefined;
      this.cardHostEl = undefined;
      this.contentEl.empty();
      this.onSlotChange?.(null);
      if (!this.sessionOpened) {
        this.onChange?.();
      } else {
        const dirty = new Set(this.dirtyElementIds);
        this.dirtyElementIds.clear();
        void this.persistBookmarks()
          .then(() => (dirty.size > 0 ? this.ledger.reconcileIds(dirty) : undefined))
          .catch((e) => {
            console.error("Incremental Reading: reconcile after review failed", e);
          })
          .finally(() => this.onChange?.());
      }
    }
  }

  private get current(): ReviewSlot | undefined {
    return this.queue[this.index];
  }

  /** Element id under review right now, or null if the queue is empty. */
  getCurrentElementId(): ElementId | null {
    return this.current?.id ?? null;
  }

  /**
   * Parent for a new PDF extract: the card under review when it belongs to
   * this PDF's tree, otherwise null so the host uses the PDF topic.
   */
  pdfExtractParentId(pdfPath: string): ElementId | null {
    const slot = this.current;
    if (!slot || !this.isReading(slot)) return null;
    if (this.pdfSourcePath(slot) === pdfPath) return slot.id;
    return null;
  }

  /**
   * Anchored extract currently under review, if it has not been promoted
   * to a standalone note yet. Used by the Promote command.
   */
  getCurrentExtractForPromote(): {
    id: ElementId;
    element: IrElement;
  } | null {
    const slot = this.current;
    if (!slot) return null;
    if (slot.element.type !== "extract" || slot.element.notePath) return null;
    return { id: slot.id, element: slot.element };
  }

  /** A reading element (topic/extract) is read and advanced, never graded. */
  private isReading(slot: ReviewSlot): boolean {
    return isReadType(slot.element.type);
  }

  /**
   * Mobile swipe on the card body (Option B). Pre-reveal: navigate / show
   * answer. Post-reveal: grade cardinals. Reading: prev / next only.
   */
  /**
   * Keep the edit textarea above the on-screen keyboard. Uses
   * `visualViewport` when available (iOS/Android WebView) and scrolls the
   * card column so the caret stays visible while selecting text.
   */
  /**
   * Toggle `.ir-review--landscape` based on the actual window aspect.
   * Drives the compact landscape dock without relying on CSS media queries,
   * which proved flaky in the Obsidian webview across devices (the original
   * `max-height: 500px` gate failed on phones with 510+ CSS px landscape
   * height, leaving the portrait stack in place).
   */
  private attachOrientationClass(): () => void {
    const update = () => {
      const landscape = window.innerWidth > window.innerHeight;
      this.contentEl.toggleClass("ir-review--landscape", landscape);
      const tablet = isTabletViewport(
        Platform.isMobile,
        Platform.isTablet,
        window.innerWidth,
        window.innerHeight,
      );
      this.contentEl.toggleClass("ir-review--tablet", tablet);
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      this.contentEl.removeClass("ir-review--landscape");
      this.contentEl.removeClass("ir-review--tablet");
    };
  }

  private attachMobileKeyboardGuard(): () => void {
    const vv = window.visualViewport;
    let settleTimer: number | null = null;
    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };
    const adjust = () => {
      this.syncMobileEditChrome();
    };
    const onFocusChange = () => {
      clearSettle();
      requestAnimationFrame(() => this.syncMobileEditChrome());
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        this.syncMobileEditChrome();
      }, 160);
    };
    if (vv) {
      vv.addEventListener("resize", adjust);
      vv.addEventListener("scroll", adjust);
    }
    window.addEventListener("resize", adjust);
    this.contentEl.addEventListener("focusin", onFocusChange);
    this.contentEl.addEventListener("focusout", onFocusChange);
    return () => {
      clearSettle();
      if (vv) {
        vv.removeEventListener("resize", adjust);
        vv.removeEventListener("scroll", adjust);
      }
      window.removeEventListener("resize", adjust);
      this.contentEl.removeEventListener("focusin", onFocusChange);
      this.contentEl.removeEventListener("focusout", onFocusChange);
      this.detachMobileEditResizeObserver();
      this.clearMobileEditPaneLayout();
    };
  }

  private attachMobileEditResizeObserver(): void {
    if (!Platform.isMobile || typeof ResizeObserver === "undefined") return;
    this.detachMobileEditResizeObserver();
    this.mobileEditResizeObserver = new ResizeObserver(() => {
      this.syncMobileEditChrome();
    });
    if (this.cardHostEl) {
      this.mobileEditResizeObserver.observe(this.cardHostEl);
    }
    this.mobileEditResizeObserver.observe(this.contentEl);
  }

  private detachMobileEditResizeObserver(): void {
    this.mobileEditResizeObserver?.disconnect();
    this.mobileEditResizeObserver = undefined;
  }

  private syncMobileEditChrome(): void {
    const phoneEdit =
      this.editing &&
      Platform.isMobile &&
      !canUseReviewLivePreview(this.current?.file, Platform.isMobile, Platform.isTablet);
    this.contentEl.toggleClass("ir-review--editing", phoneEdit);
    if (!Platform.isMobile) return;

    const doc = this.contentEl.ownerDocument;
    const active =
      doc.activeElement instanceof HTMLElement &&
      this.contentEl.contains(doc.activeElement)
        ? doc.activeElement
        : null;
    const isEditableActive = Boolean(
      active &&
        (active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active.isContentEditable ||
          active.closest(".cm-editor")),
    );
    const kbFocus = resolveMobileReviewKeyboardFocus({
      editing: this.editing,
      inHintOrInlinePrompt: Boolean(
        isEditableActive &&
          active?.closest(
            ".ir-hint-bar, .ir-jump-interval-bar, .ir-jump-bar, .ir-advance-bar",
          ),
      ),
      inPriorityInput: Boolean(
        isEditableActive && active?.closest(".ir-priority-row"),
      ),
      inTelemetryDrawer: Boolean(
        isEditableActive && active?.closest(".ir-telemetry-drawer"),
      ),
      inCardBodyInput: Boolean(
        isEditableActive && active?.closest(".ir-review-scroll"),
      ),
    });
    if (kbFocus) {
      this.contentEl.setAttr("data-ir-kb-focus", kbFocus);
    } else {
      this.contentEl.removeAttribute("data-ir-kb-focus");
    }

    if (phoneEdit) {
      this.layoutMobileEditPane();
    } else {
      this.detachMobileEditResizeObserver();
      const coverPx = keyboardCoverInsetPx(this.contentEl);
      const compressed =
        isMobileEditViewportCompressed(this.contentEl) ||
        coverPx >= 100 ||
        kbFocus !== null;
      this.contentEl.toggleClass("ir-review--keyboard-open", compressed);
      if (this.cardHostEl) {
        if (compressed && coverPx >= 60) {
          const layoutRect = this.contentEl.getBoundingClientRect();
          const visibleBottom = readEffectiveVisibleBottom(this.contentEl);
          const h = computeMobileEditHostHeightPx(
            Math.round(layoutRect.top),
            visibleBottom,
            0,
            140,
          );
          this.cardHostEl.style.height = `${h}px`;
          this.cardHostEl.style.maxHeight = `${h}px`;
          this.cardHostEl.style.flex = "none";
        } else {
          clearMobileEditLayout(this.cardHostEl);
        }
      }
      if (kbFocus === "card-input" && active) {
        active.scrollIntoView({ block: "nearest" });
      }
    }
    this.onMobileChromeChange?.();
  }

  /** Size edit UI from layout-root bounds every frame — vv alone lies on Android. */
  private layoutMobileEditPane(): void {
    if (
      !Platform.isMobile ||
      canUseReviewLivePreview(this.current?.file, Platform.isMobile, Platform.isTablet) ||
      !this.editing ||
      !this.cardHostEl
    ) {
      return;
    }

    applyMobileEditLayout(this.cardHostEl, this.contentEl);
    this.contentEl.toggleClass(
      "ir-review--keyboard-open",
      isMobileEditViewportCompressed(this.contentEl) ||
        keyboardCoverInsetPx(this.contentEl) >= 100,
    );
  }

  private clearMobileEditPaneLayout(): void {
    if (this.cardHostEl) clearMobileEditLayout(this.cardHostEl);
    this.contentEl.removeClass("ir-review--keyboard-open");
    this.contentEl.removeAttribute("data-ir-kb-focus");
    resetMobileEditLayoutBaseline();
  }

  private scrollTextareaCaretIntoView(ta: HTMLTextAreaElement): void {
    const pos = ta.selectionStart ?? 0;
    const lineHeight =
      parseFloat(getComputedStyle(ta).lineHeight) ||
      parseFloat(getComputedStyle(ta).fontSize) * 1.4 ||
      22;
    const lineIndex = ta.value.slice(0, pos).split("\n").length - 1;
    const caretY = lineIndex * lineHeight;
    const margin = lineHeight * 1.5;
    const viewTop = ta.scrollTop;
    const viewBottom = viewTop + ta.clientHeight;

    if (caretY < viewTop + margin) {
      ta.scrollTop = Math.max(0, caretY - margin);
    } else if (caretY + lineHeight > viewBottom - margin) {
      ta.scrollTop = caretY + lineHeight - ta.clientHeight + margin;
    }
  }

  private adjustReviewPaneForKeyboard(): void {
    if (!Platform.isMobile || !this.editing) return;
    this.layoutMobileEditPane();
    this.onMobileChromeChange?.();

    const ta = this.cardHostEl?.querySelector<HTMLTextAreaElement>(
      ".ir-review-textarea",
    );
    if (!ta || !isMobileEditViewportCompressed(this.contentEl)) return;
    this.scrollTextareaCaretIntoView(ta);
  }

  /**
   * Mobile edit mode: Preview lives in a top bar (native Done/check pattern),
   * not a bottom dock that fights the gesture nav and Obsidian's floating bar.
   */
  private renderMobileEditDock(host: HTMLElement): void {
    const topbar = host.createDiv({ cls: "ir-review-edit-topbar" });
    this.renderEditToggle(topbar);

    const dock = host.createDiv({
      cls: "ir-review-dock ir-review-dock--edit-mobile",
    });
    const bar = dock.createEl("div", {
      cls: "ir-review-buttons ir-review-buttons--edit-mobile",
    });
    this.renderChildButtons(bar);
  }

  private handleSwipeOutcome(outcome: SwipeOutcome): void {
    if (!this.swipeLegendDismissed) {
      this.swipeLegendDismissed = true;
      try {
        window.localStorage.setItem(IR_SWIPE_LEGEND_KEY, "1");
      } catch {
        // Best-effort: in-memory dismissal still applies for the session.
      }
    }
    if (outcome.kind === "nav") {
      if (outcome.action === "previous") {
        void this.previous();
        return;
      }
      if (outcome.action === "next") {
        void this.next();
        return;
      }
      this.revealed = true;
      void this.renderCard();
      return;
    }
    void this.grade(outcome.grade);
  }

  /** Whether typing characters should go to the editor, not to hotkeys. */
  private isTypingInInput(): boolean {
    const active = this.contentEl.ownerDocument.activeElement;
    if (this.liveEditor?.contains(active)) return true;
    return (
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement
    );
  }

  /**
   * Cloze items reveal the answer in raw form, so editing or making children
   * from them before reveal would leak it. Topics and extracts have no such
   * gate.
   */
  private canEdit(): boolean {
    const slot = this.current;
    if (!slot || this.bodyMissing) return false;
    if (slot.file && (isPdfPath(slot.file.path) || isMediaPath(slot.file.path))) {
      return false;
    }
    // Anchored elements (no backing file) edit through a "text-edited" ledger
    // event; file-backed elements edit through `saveBody`. Both paths are
    // wired through `flushEdits`.
    if (this.isReading(slot)) return true;
    return this.revealed;
  }

  /**
   * Extract and cloze creation share an extra constraint with edit: the
   * source must be a topic or extract (items cannot have children), and for
   * items we'd be back to leaking the answer.
   *
   * File-backed topics/extracts are the common case. Anchored extracts (ledger
   * body, no `notePath`) still need children: resolve a vault note for
   * provenance (`buildExtractEvent.sourcePath`) and for cloze placement +
   * migration (`createChildNote`).
   */
  private canMakeChild(): boolean {
    const slot = this.current;
    if (!slot || this.bodyMissing || !this.isReading(slot)) return false;
    if (this.pdfSourcePath(slot)) return true;
    if (this.mediaSelectorForSlot(slot)) return true;
    if (slot.file) return true;
    const body = slot.element.text?.trim() ?? "";
    if (!body) return false;
    if (this.settings.universalSelectionFallback !== false) return true;
    return (
      this.resolveProvenanceSourcePath(slot) !== null &&
      this.resolvePlacementFile(slot) !== null
    );
  }

  /**
   * Like {@link canMakeChild} but also allows creating a *sibling* cloze
   * from a revealed cloze item: the new note is placed under the item's
   * ir-parent reading source, mirroring the editor-mode "new cloze from
   * item" path. Gated on `revealed` so the answer is not still hidden when
   * the user picks a span.
   */
  private canMakeClozeChild(): boolean {
    if (this.current && this.pdfSourcePath(this.current)) return false;
    if (this.canMakeChild()) return true;
    const slot = this.current;
    if (!slot || this.bodyMissing) return false;
    if (slot.element.type !== "item" || !this.revealed) return false;
    if (this.settings.universalSelectionFallback !== false) return true;
    return this.resolvePlacementFile(slot) !== null;
  }

  /** First vault path on the ancestor chain (for anchor provenance). */
  private resolveProvenanceSourcePath(slot: ReviewSlot): string | null {
    let cur: IrElement | undefined = slot.element;
    const seen = new Set<ElementId>();
    let provenanceHint: string | null = null;
    while (cur) {
      if (seen.has(cur.id)) break;
      seen.add(cur.id);
      if (cur.notePath) return cur.notePath;
      if (!provenanceHint && cur.anchor?.sourcePath) {
        provenanceHint = cur.anchor.sourcePath;
      }
      if (!provenanceHint && cur.captureProvenance?.sourcePath) {
        provenanceHint = cur.captureProvenance.sourcePath;
      }
      if (!cur.parentId) break;
      cur = this.elementsById.get(cur.parentId);
    }
    return provenanceHint;
  }

  /** Cards with a hidden answer: text clozes, typed clozes, MCQ/order blocks, and image occlusions. */
  private isClozeLike(raw: string): boolean {
    return hasCloze(raw) || hasOcclusion(raw) || hasInteractiveQuiz(raw);
  }
  private lastTypedAnswerBySlot = new Map<string, string>();
  private undoRollCountBySlot = new Map<string, number>();

  /**
   * Ctrl-multi-select controller, injected by the host plugin. Held spans
   * are keyed by the slot id (`slot:<id>`) because their offsets index the
   * card body, not a vault note.
   */
  multiSelect?: MultiSelectController;

  private heldKey(slot: ReviewSlot): string {
    return `slot:${slot.id}`;
  }

  /** Hold the current card-body selection (Ctrl+mouseup). */
  holdCurrentSelection(): boolean {
    const slot = this.current;
    const ms = this.multiSelect;
    if (!slot || !ms || this.editing || !this.canMakeChild()) return false;
    if (this.pdfSourcePath(slot)) return false;
    const sel = this.resolveSelection({ includeHeadingPrefix: true });
    if (!sel.ok) return false;
    const doc = this.contentEl.ownerDocument;
    const live = doc.getSelection();
    const range = live && live.rangeCount > 0 ? live.getRangeAt(0) : null;
    const res = ms.holdWithTarget(
      {
        kind: "body",
        sourcePath: this.heldKey(slot),
        text: sel.text,
        start: sel.start,
        end: sel.end,
      },
      {
        key: this.heldKey(slot),
        kind: "slot",
        slotId: slot.id,
        notePath: this.getProvenancePathForChildren() ?? undefined,
        placementPath: this.getPlacementFileForChildren()?.path,
        provenancePath: this.getProvenancePathForChildren() ?? undefined,
      },
      range,
    );
    if (!res.ok && res.reason === "source-mismatch" && res.heldSourcePath) {
      new Notice(formatHeldSelectionConflictNotice(res.heldSourcePath));
    } else if (!res.ok && res.reason === "busy") {
      new Notice(
        "Incremental Reading: the bundle is being committed. Add items once it finishes.",
      );
    }
    this.updateHeldSpanBadge();
    return res.ok;
  }

  public updateHeldSpanBadge(): void {
    const badge = this.heldSpanBadgeEl;
    if (!badge) return;
    const slot = this.current;
    const heldCount = slot
      ? (this.multiSelect?.pending
          .list()
          .filter((s) => selectionSourcePath(s) === this.heldKey(slot)).length ??
        0)
      : 0;
    if (heldCount <= 0 || this.sessionComplete) {
      badge.empty();
      badge.addClass("is-hidden");
      return;
    }
    badge.empty();
    badge.removeClass("is-hidden");
    badge.createSpan({
      cls: "ir-review-held-badge-text",
      text: `${heldCount} span${heldCount === 1 ? "" : "s"} held · Alt+X to join · Esc to clear`,
    });
    const joinBtn = badge.createEl("button", {
      cls: "ir-review-held-badge-btn mod-cta",
      type: "button",
      text: "Join (Alt+X)",
    });
    this.preventClickStealingFocus(joinBtn);
    joinBtn.addEventListener("click", () => this.extractOrCommitBundle());
    const clearBtn = badge.createEl("button", {
      cls: "ir-review-held-badge-btn",
      type: "button",
      text: "Clear",
    });
    this.preventClickStealingFocus(clearBtn);
    clearBtn.addEventListener("click", () => {
      this.multiSelect?.clear();
      this.updateHeldSpanBadge();
    });
  }

  private applySavedContextColWidth(ctxCol: HTMLElement): void {
    try {
      const raw = window.localStorage.getItem(IR_CONTEXT_COL_WIDTH_KEY);
      if (!raw) return;
      const pct = Number(raw);
      if (Number.isFinite(pct) && pct >= 18 && pct <= 65) {
        ctxCol.style.flex = `0 0 ${pct}%`;
        ctxCol.style.maxWidth = `${pct}%`;
      }
    } catch {
      /* ignore localStorage failures */
    }
  }

  private mountContextSplitter(columns: HTMLElement, ctxCol: HTMLElement): void {
    this.splitterDragCleanup?.();
    this.splitterDragCleanup = undefined;
    const splitter = columns.createDiv({
      cls: "ir-review-context-splitter",
      attr: {
        role: "separator",
        "aria-orientation": "vertical",
        "aria-label": "Resize source column (double-click to reset)",
        title: "Drag to resize source column · Double-click to reset to 38%",
        tabindex: "0",
      },
    });
    const applyPct = (pct: number, persist: boolean) => {
      const clamped = Math.min(65, Math.max(18, Math.round(pct * 10) / 10));
      ctxCol.style.flex = `0 0 ${clamped}%`;
      ctxCol.style.maxWidth = `${clamped}%`;
      if (persist) {
        try {
          window.localStorage.setItem(IR_CONTEXT_COL_WIDTH_KEY, String(clamped));
        } catch {
          /* ignore */
        }
      }
    };
    const resetPct = () => {
      ctxCol.style.removeProperty("flex");
      ctxCol.style.removeProperty("max-width");
      try {
        window.localStorage.removeItem(IR_CONTEXT_COL_WIDTH_KEY);
      } catch {
        /* ignore */
      }
    };
    splitter.addEventListener("dblclick", (e) => {
      e.preventDefault();
      resetPct();
    });
    splitter.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const rect = columns.getBoundingClientRect();
      const curPct =
        rect.width > 0
          ? (ctxCol.getBoundingClientRect().width / rect.width) * 100
          : DEFAULT_CONTEXT_COL_WIDTH_PCT;
      applyPct(curPct + (e.key === "ArrowRight" ? 3 : -3), true);
    });
    let detachMove: (() => void) | null = null;
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      splitter.addClass("is-dragging");
      try {
        splitter.setPointerCapture(e.pointerId);
      } catch {
        /* ignore unsupported pointer capture */
      }
      const onMove = (moveEvt: PointerEvent) => {
        const rect = columns.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = ((moveEvt.clientX - rect.left) / rect.width) * 100;
        applyPct(pct, false);
      };
      const onUp = (upEvt: PointerEvent) => {
        splitter.removeClass("is-dragging");
        const rect = columns.getBoundingClientRect();
        if (rect.width > 0) {
          const pct = ((upEvt.clientX - rect.left) / rect.width) * 100;
          applyPct(pct, true);
        }
        detachMove?.();
        detachMove = null;
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      detachMove = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
    };
    splitter.addEventListener("pointerdown", onPointerDown);
    this.splitterDragCleanup = () => {
      detachMove?.();
      detachMove = null;
    };
  }

  private attachSelectionAffordances(): void {
    this.selectionChangeCleanup?.();
    const doc = this.contentEl.ownerDocument;
    const onSelectionChange = () => {
      this.captureTouchSelectionSnapshot();
      this.updateSelectionPill();
      this.updateTouchSelectionBar();
      this.updateHeldSpanBadge();
    };
    doc.addEventListener("selectionchange", onSelectionChange);
    this.selectionChangeCleanup = () => {
      doc.removeEventListener("selectionchange", onSelectionChange);
    };
  }

  /**
   * Resolve a DOM Range inside `.ir-review-main-body` or `.ir-review-context-markdown`,
   * clamping endpoints into the body container when touch selection handles
   * drag slightly into `.ir-review-progress`, `.ir-review-breadcrumb`, or
   * `.ir-review-scroll` (where `commonAncestorContainer` lands above the body).
   */
  private resolveSelectionContainerAndRange(range: Range): {
    surface: SelectionSurface;
    container: HTMLElement;
    clampedRange: Range;
  } | null {
    const anc = range.commonAncestorContainer;
    const ancEl = anc instanceof HTMLElement ? anc : anc.parentElement;
    if (!ancEl || !this.contentEl.contains(ancEl)) return null;

    const directMain = ancEl.closest<HTMLElement>(".ir-review-main-body");
    if (directMain) {
      return { surface: "main", container: directMain, clampedRange: range };
    }
    const directCtx = ancEl.closest<HTMLElement>(".ir-review-context-markdown");
    if (directCtx) {
      return { surface: "context", container: directCtx, clampedRange: range };
    }

    const tryClamp = (
      surface: SelectionSurface,
      container: HTMLElement | null,
    ): {
      surface: SelectionSurface;
      container: HTMLElement;
      clampedRange: Range;
    } | null => {
      if (!container || !container.firstChild || !container.lastChild) {
        return null;
      }
      const doc = container.ownerDocument;
      const bounds = doc.createRange();
      bounds.selectNodeContents(container);
      // Strict interior overlap: reject selections that merely touch the start
      // or end boundary of `container` from outside (e.g. triple-clicking the
      // breadcrumb header right above `.ir-review-main-body`).
      if (
        range.compareBoundaryPoints(Range.END_TO_START, bounds) >= 0 ||
        range.compareBoundaryPoints(Range.START_TO_END, bounds) <= 0
      ) {
        return null;
      }
      const clamped = range.cloneRange();
      if (clamped.compareBoundaryPoints(Range.START_TO_START, bounds) < 0) {
        clamped.setStart(bounds.startContainer, bounds.startOffset);
      }
      if (clamped.compareBoundaryPoints(Range.END_TO_END, bounds) > 0) {
        clamped.setEnd(bounds.endContainer, bounds.endOffset);
      }
      if (clamped.collapsed || !clamped.toString().trim()) return null;
      return { surface, container, clampedRange: clamped };
    };

    const mainEl = this.contentEl.querySelector<HTMLElement>(".ir-review-main-body");
    const ctxEl = this.contentEl.querySelector<HTMLElement>(".ir-review-context-markdown");
    return tryClamp("main", mainEl) ?? tryClamp("context", ctxEl);
  }

  private captureTouchSelectionSnapshot(): void {
    const slot = this.current;
    const now = Date.now();
    if (!slot || this.sessionComplete) {
      this.touchSelection.notifySelectionCollapsed(now);
      return;
    }
    if (this.editing) {
      if (this.liveEditor) {
        this.currentRaw = this.liveEditor.getBody();
        const live = this.liveEditor.getSelection();
        if (live && live.end > live.start) {
          const snapped = expandSelectionAroundLinks(
            this.currentRaw,
            live.start,
            live.end,
          );
          const text = this.currentRaw.slice(snapped.start, snapped.end);
          if (text.trim()) {
            this.touchSelection.updateLiveSelection({
              slotId: slot.id,
              surface: "main",
              text,
              offsets: { start: snapped.start, end: snapped.end },
              sourcePath: slot.file?.path ?? this.resolveProvenanceSourcePath(slot),
              parentId: slot.id,
              capturedAtMs: now,
            });
            return;
          }
        }
      } else {
        const ta = this.contentEl.querySelector<HTMLTextAreaElement>(
          ".ir-review-textarea",
        );
        if (ta && (ta.selectionEnd ?? 0) > (ta.selectionStart ?? 0)) {
          const snapped = expandSelectionAroundLinks(
            ta.value,
            ta.selectionStart ?? 0,
            ta.selectionEnd ?? 0,
          );
          const text = ta.value.slice(snapped.start, snapped.end);
          if (text.trim()) {
            this.touchSelection.updateLiveSelection({
              slotId: slot.id,
              surface: "main",
              text,
              offsets: { start: snapped.start, end: snapped.end },
              sourcePath: slot.file?.path ?? this.resolveProvenanceSourcePath(slot),
              parentId: slot.id,
              capturedAtMs: now,
            });
            return;
          }
        }
      }
      this.touchSelection.notifySelectionCollapsed(now);
      return;
    }
    const doc = this.contentEl.ownerDocument;
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !sel.toString().trim()) {
      this.touchSelection.notifySelectionCollapsed(now);
      return;
    }
    const resolvedTarget = this.resolveSelectionContainerAndRange(sel.getRangeAt(0));
    if (!resolvedTarget) {
      this.touchSelection.notifySelectionCollapsed(now);
      return;
    }
    const { surface, container, clampedRange } = resolvedTarget;
    const rawSelectionText = clampedRange.toString().trim();
    if (!rawSelectionText) {
      this.touchSelection.notifySelectionCollapsed(now);
      return;
    }
    const targetRaw =
      surface === "main" ? this.currentRaw : (this.currentSourceMeta?.raw ?? "");
    const hostRes = targetRaw
      ? resolveHostRenderedSelection(targetRaw, container, clampedRange, {
          rawSelectionText,
        })
      : null;
    const resolved = hostRes?.kind === "mapped" ? hostRes : null;
    const nonHostDom =
      hostRes?.kind === "blocked-non-host" ? hostRes.domClassification.kind : null;
    this.touchSelection.updateLiveSelection({
      slotId: slot.id,
      surface,
      text: resolved?.text ?? rawSelectionText,
      offsets: resolved ? { start: resolved.start, end: resolved.end } : null,
      nonHostDom,
      sourcePath:
        surface === "context"
          ? this.currentSourceMeta?.path ?? null
          : slot.file?.path ?? this.resolveProvenanceSourcePath(slot),
      parentId:
        surface === "context" ? (this.currentSourceMeta?.parentId ?? slot.id) : slot.id,
      capturedAtMs: now,
    });
  }

  private syncDockSelectionReadyState(hasMainSelection: boolean): void {
    const extBtn = this.contentEl.querySelector<HTMLButtonElement>(
      ".ir-review-dock .ir-review-action-btn--extract",
    );
    const clzBtn = this.contentEl.querySelector<HTMLButtonElement>(
      ".ir-review-dock .ir-review-action-btn--cloze",
    );
    extBtn?.toggleClass("is-selection-ready", hasMainSelection && !extBtn.disabled);
    clzBtn?.toggleClass("is-selection-ready", hasMainSelection && !clzBtn.disabled);
  }

  private updateTouchSelectionBar(): void {
    if (this.touchSelectionGraceTimer !== undefined) {
      window.clearTimeout(this.touchSelectionGraceTimer);
      this.touchSelectionGraceTimer = undefined;
    }
    const bar = this.touchSelectionBarEl;
    const slot = this.current;
    const isMobileOrTouch = Platform.isMobile || this.capability.touchTargets;
    const now = Date.now();
    const doc = this.contentEl.ownerDocument;
    const sel = doc.getSelection();
    const liveCollapsed = !Boolean(
      sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.toString().trim(),
    );
    const snap = slot
      ? this.touchSelection.getVisibleSnapshot(slot.id, now, liveCollapsed)
      : null;
    const heldCount = slot ? this.touchSelection.getHeldCount(slot.id) : 0;

    if (snap && liveCollapsed) {
      const remaining = Math.max(
        25,
        SELECTION_COLLAPSE_GRACE_MS - (now - snap.capturedAtMs) + 20,
      );
      this.touchSelectionGraceTimer = window.setTimeout(() => {
        this.touchSelectionGraceTimer = undefined;
        this.updateTouchSelectionBar();
      }, remaining);
    }

    this.syncDockSelectionReadyState(
      Boolean((snap && snap.surface === "main") || heldCount > 0),
    );

    if (!bar) return;
    if (!slot || this.sessionComplete || !isMobileOrTouch) {
      bar.empty();
      bar.addClass("is-hidden");
      return;
    }

    const heldMeta = this.touchSelection.getHeldContextMeta(slot.id);
    const activeSurface: SelectionSurface =
      snap?.surface ?? heldMeta.surface ?? "main";
    const dockShowsExtract = Boolean(
      this.contentEl.querySelector(".ir-review-dock .ir-review-action-btn--extract"),
    );
    const dockShowsCloze = Boolean(
      this.contentEl.querySelector(".ir-review-dock .ir-review-action-btn--cloze"),
    );
    const policy = resolveReviewSelectionUiPolicy({
      isMobileOrTouch,
      dockShowsExtract,
      dockShowsCloze,
      surface: activeSurface,
      canExtract: activeSurface === "context" || this.canCommitBundle(),
      canCloze: this.canMakeClozeChild(),
      hasSnap: Boolean(snap),
      heldCount,
    });

    if (!policy.showTouchBar) {
      bar.empty();
      bar.addClass("is-hidden");
      return;
    }

    bar.empty();
    bar.removeClass("is-hidden");

    const bindTouchBtn = (
      btn: HTMLButtonElement,
      handler: () => void,
    ) => {
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        handler();
      });
    };

    if (policy.barShowsExtract) {
      const totalSpans = heldCount + (snap ? 1 : 0);
      const extBtn = bar.createEl("button", {
        cls: "ir-review-touch-sel-btn mod-cta",
        type: "button",
        text: totalSpans > 1 ? `Extract (${totalSpans} spans)` : "Extract",
      });
      bindTouchBtn(extBtn, () => {
        if ((this.multiSelect?.pending.size ?? 0) > 0) {
          this.extractOrCommitBundle();
        } else {
          void this.handleTouchExtract();
        }
      });
    }

    if (policy.barShowsCloze) {
      const clzBtn = bar.createEl("button", {
        cls: "ir-review-touch-sel-btn",
        type: "button",
        text: "Cloze",
      });
      bindTouchBtn(clzBtn, () => void this.handleTouchCloze());
    }

    if (snap && policy.barShowsExtract) {
      const holdCheck = this.touchSelection.canHoldSnapshot(snap);
      const holdBtn = bar.createEl("button", {
        cls: "ir-review-touch-sel-btn",
        type: "button",
        text: heldCount > 0 ? `+ Hold (${heldCount})` : "+ Hold span",
      });
      if (!holdCheck.ok) {
        holdBtn.disabled = true;
        if (holdCheck.reason) holdBtn.title = holdCheck.reason;
      }
      bindTouchBtn(holdBtn, () => {
        const curSnap = this.touchSelection.resolveForAction(
          slot.id,
          Date.now(),
          Boolean(doc.getSelection()?.isCollapsed ?? true),
        );
        if (!curSnap) return;
        if (this.touchSelection.holdSnapshot(curSnap)) {
          doc.getSelection()?.removeAllRanges();
          this.updateTouchSelectionBar();
        }
      });
    }

    const clearBtn = bar.createEl("button", {
      cls: "ir-review-touch-sel-btn ir-review-touch-sel-clear",
      type: "button",
      text: heldCount > 0 ? `× Clear (${heldCount})` : "×",
      attr: { "aria-label": "Clear selection and held spans" },
    });
    bindTouchBtn(clearBtn, () => {
      this.touchSelection.clearAll();
      doc.getSelection()?.removeAllRanges();
      this.updateTouchSelectionBar();
    });
  }

  private async handleTouchExtract(): Promise<void> {
    const slot = this.current;
    if (!slot) return;
    const doc = this.contentEl.ownerDocument;
    const liveCollapsed = Boolean(doc.getSelection()?.isCollapsed ?? true);
    const snap = this.touchSelection.resolveForAction(slot.id, Date.now(), liveCollapsed);
    const heldMeta = this.touchSelection.getHeldContextMeta(slot.id);
    if (!snap && heldMeta.spans.length === 0) return;

    const surface: SelectionSurface = snap?.surface ?? heldMeta.surface ?? "main";
    const spans = [...heldMeta.spans];
    if (snap?.offsets) {
      const { start, end } = snap.offsets;
      if (!spans.some((s) => s.start === start && s.end === end)) {
        spans.push({ text: snap.text, start, end });
        spans.sort((a, b) => a.start - b.start || a.end - b.end);
      }
    }

    const sourceRaw =
      surface === "context" ? (this.currentSourceMeta?.raw ?? "") : this.currentRaw;
    const sourcePath =
      surface === "context"
        ? (snap?.sourcePath ?? heldMeta.sourcePath ?? this.currentSourceMeta?.path ?? null)
        : (slot.file?.path ?? this.resolveProvenanceSourcePath(slot));
    const parentId =
      surface === "context"
        ? (snap?.parentId ?? heldMeta.parentId ?? this.currentSourceMeta?.parentId ?? slot.id)
        : slot.id;

    if (spans.length === 0 && snap?.text.trim() && !snap.nonHostDom && sourceRaw) {
      const located = fuzzyLocateInBody(sourceRaw, snap.text);
      if (located) spans.push(located);
    }
    if (spans.length === 0 || !sourcePath || !sourceRaw) {
      if (
        snap?.text.trim() &&
        this.settings.universalSelectionFallback !== false
      ) {
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "extract",
          surface: surface === "context" ? "review-source-context" : "review-body",
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          sourcePath: sourcePath ?? undefined,
          selectedText: snap.text,
          domClassification: snap.nonHostDom
            ? {
                kind: snap.nonHostDom as
                  | "generated"
                  | "transclusion"
                  | "backlinks"
                  | "math"
                  | "cross-file"
                  | "external",
              }
            : undefined,
        });
        if (cap.ok) {
          await this.runAction(async () => {
            const svc = this.getSelectionActionService();
            let outcome = await svc.execute(cap.capture, {
              parentId,
              priority: slot.element.priority,
              resolveOptions: {
                currentBody: sourceRaw,
                isLedgerOnlyReview: !sourcePath,
              },
            });
            if (outcome.kind === "needs-recovery") {
              outcome = await openSelectionRecoveryModal(this.app, {
                service: svc,
                action: "extract",
                reason: outcome.reason,
                prefillText: outcome.prefillText ?? snap.text,
                sourcePath: outcome.sourcePath ?? sourcePath ?? undefined,
                parentId,
                priority: slot.element.priority,
              });
            }
            if (outcome.kind === "created") {
              this.adoptElement(outcome.element);
              this.touchSelection.clearAll();
              doc.getSelection()?.removeAllRanges();
              this.flash(outcome.noticeText);
              this.onChange?.();
              return;
            }
            if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
              new Notice(outcome.noticeText);
            }
          });
          return;
        }
      }
      new Notice("Incremental Reading: could not resolve selection offsets in source text.");
      return;
    }

    await this.runAction(async () => {
      if (surface === "main" && !(await this.flushEdits())) return;
      const now = Date.now();
      const elementId = newElementId();
      const first = spans[0]!;
      const textOverride =
        spans.length > 1
          ? joinSelectionTexts(spans.map((s) => s.text), this.spanSeparator())
          : undefined;
      const extractText = textOverride ?? sourceRaw.slice(first.start, first.end);
      const parentSlotEl = this.elementsById.get(parentId) ?? slot.element;
      const { childSchedule, childPriority, parentAFactorAfter } =
        this.prepareExtractScheduleAndPriority(
          { ...slot, id: parentId, element: parentSlotEl },
          extractText.length,
          now,
        );
      const ev = buildExtractEvent({
        sourcePath,
        sourceText: sourceRaw,
        selStart: first.start,
        selEnd: first.end,
        textOverride,
        spans: spans.map((sp) => ({ start: sp.start, end: sp.end })),
        parentId,
        priority: childPriority,
        elementId,
        eventId: newEventId(),
        device: await this.ledger.getDeviceId(),
        lamport: await this.allocLamport(now),
        now,
        schedule: childSchedule,
        placement: buildPriorityPlacement(
          this.elementsById.values(),
          elementId,
          childPriority,
        ),
      });
      await this.ledger.appendEvent(ev);
      const created = ev.payload.element as IrElement;
      this.dirtyElementIds.add(created.id);
      this.elementsById.set(created.id, created);
      if (parentId === slot.id) {
        await this.decaySlotParentAFactor(slot, parentAFactorAfter);
      }
      if (this.settings.extractCreatesStandaloneNote && this.commitPromoteExtract) {
        await this.commitPromoteExtract(created.id, created);
      }
      this.adoptElement(created);
      this.touchSelection.clearAll();
      doc.getSelection()?.removeAllRanges();
      this.flash(
        spans.length > 1
          ? `Extracted ${spans.length} spans · ${this.remainingInSession()} left`
          : `Extracted · ${this.remainingInSession()} left`,
      );
      this.onChange?.();
      await this.reloadCurrentRaw();
      await this.refreshDecorations?.();
      await this.renderCard();
    });
  }

  private async handleTouchCloze(): Promise<void> {
    const slot = this.current;
    if (!slot || !this.canMakeClozeChild()) return;
    const doc = this.contentEl.ownerDocument;
    const liveCollapsed = Boolean(doc.getSelection()?.isCollapsed ?? true);
    const snap = this.touchSelection.resolveForAction(slot.id, Date.now(), liveCollapsed);
    if (!snap || snap.surface !== "main" || !snap.offsets) {
      await this.handleCloze();
      return;
    }
    const dock = this.contentEl.querySelector(".ir-review-dock");
    if (!(dock instanceof HTMLElement)) return;
    const sel = {
      text: snap.text,
      start: snap.offsets.start,
      end: snap.offsets.end,
    };
    this.touchSelection.clearAll();
    doc.getSelection()?.removeAllRanges();
    this.updateTouchSelectionBar();
    const hintR = await promptClozeHintInline(dock);
    if (!hintR.ok) return;
    await this.runAction(() => this.commitCloze(slot, sel, hintR.hint));
  }

  private updateSelectionPill(): void {
    const pill = this.selectionPillEl;
    if (!pill) return;
    const isMobileOrTouch = Platform.isMobile || this.capability.touchTargets;
    if (isMobileOrTouch || this.sessionComplete || !this.current) {
      pill.empty();
      pill.addClass("is-hidden");
      return;
    }
    const doc = this.contentEl.ownerDocument;
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !sel.toString().trim()) {
      pill.empty();
      pill.addClass("is-hidden");
      return;
    }
    const range = sel.getRangeAt(0);
    const anc = range.commonAncestorContainer;
    const ancEl = anc instanceof HTMLElement ? anc : anc.parentElement;
    if (!ancEl || !this.contentEl.contains(ancEl)) {
      pill.empty();
      pill.addClass("is-hidden");
      return;
    }
    const resolvedContainer = this.resolveSelectionContainerAndRange(range);
    const inEditor = !!ancEl.closest(".ir-review-textarea, .ir-review-live-editor");
    const inMainBody = resolvedContainer?.surface === "main" || inEditor;
    const inContextBody = resolvedContainer?.surface === "context";
    if (!inMainBody && !inContextBody) {
      pill.empty();
      pill.addClass("is-hidden");
      return;
    }
    const dockShowsExtract = Boolean(
      this.contentEl.querySelector(".ir-review-dock .ir-review-action-btn--extract"),
    );
    const dockShowsCloze = Boolean(
      this.contentEl.querySelector(".ir-review-dock .ir-review-action-btn--cloze"),
    );
    const policy = resolveReviewSelectionUiPolicy({
      isMobileOrTouch: false,
      dockShowsExtract,
      dockShowsCloze,
      surface: inContextBody ? "context" : "main",
      canExtract: this.canCommitBundle(),
      canCloze: inMainBody && this.canMakeClozeChild(),
      hasSnap: true,
      heldCount: 0,
    });
    if (!policy.showFloatingPill) {
      pill.empty();
      pill.addClass("is-hidden");
      return;
    }
    const targetRange = resolvedContainer?.clampedRange ?? range;
    const rect = targetRange.getBoundingClientRect();
    const hostRect = this.contentEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      pill.empty();
      pill.addClass("is-hidden");
      return;
    }
    pill.empty();
    pill.removeClass("is-hidden");
    if (policy.barShowsExtract) {
      const extBtn = pill.createEl("button", {
        cls: "ir-review-selection-pill-btn",
        type: "button",
        text: "Extract (Alt+X)",
      });
      this.preventClickStealingFocus(extBtn);
      extBtn.addEventListener("click", () => this.extractOrCommitBundle());
    }
    if (policy.barShowsCloze) {
      const clzBtn = pill.createEl("button", {
        cls: "ir-review-selection-pill-btn",
        type: "button",
        text: "Cloze (Alt+Z)",
      });
      this.preventClickStealingFocus(clzBtn);
      clzBtn.addEventListener("click", () => void this.handleCloze());
    }
    const top = Math.max(8, rect.top - hostRect.top - 34);
    const left = Math.max(
      8,
      Math.min(hostRect.width - 180, rect.left - hostRect.left),
    );
    pill.style.top = `${Math.round(top)}px`;
    pill.style.left = `${Math.round(left)}px`;
  }

  /** Nearest topic/extract note new child notes should be filed under. */
  getPlacementFileForChildren(): TFile | null {
    const slot = this.current;
    return slot ? this.resolvePlacementFile(slot) : null;
  }

  /** Vault path used for link resolution / provenance of the current card. */
  getProvenancePathForChildren(): string | null {
    const slot = this.current;
    if (!slot) return null;
    return slot.file?.path ?? this.resolveProvenanceSourcePath(slot);
  }

  /** Vault path of the PDF this card was extracted from, if any. */
  private pdfSourcePath(slot: ReviewSlot): string | null {
    if (slot.file && isPdfPath(slot.file.path)) return slot.file.path;
    if (slot.element.anchor?.pdf) return slot.element.anchor.sourcePath;
    const p = this.resolveProvenanceSourcePath(slot);
    return p && isPdfPath(p) ? p : null;
  }

  private activeMediaPlayer: MediaPlayerAdapter | null = null;
  /** Every live media player from the current render (card + source pane). */
  private mediaPlayers = new Set<MediaPlayerAdapter>();
  private mediaDraftStartSec: number | null = null;
  private mediaDraftStopSec: number | null = null;
  private mediaExternalStreamApproved = new Set<ElementId>();

  private trackMediaPlayer(player: MediaPlayerAdapter): MediaPlayerAdapter {
    this.mediaPlayers.add(player);
    return player;
  }

  /**
   * Tear down every player from the current render. Youtube players hold
   * a window message listener and a polling timer that must not outlive
   * their card DOM; local adapters are no-ops. Idempotent.
   */
  private destroyMediaPlayers(): void {
    for (const player of this.mediaPlayers) player.destroy();
    this.mediaPlayers.clear();
    this.activeMediaPlayer = null;
  }

  private mediaSelectorForSlot(slot: ReviewSlot): MediaAnchorSelector | null {
    if (slot.element.anchor?.media) return slot.element.anchor.media;
    if (slot.file && isMediaPath(slot.file.path)) {
      return {
        mediaPathOrUrl: slot.file.path,
        startSec: 0,
        resumeSec: 0,
      };
    }
    return null;
  }

  private async persistMediaResumeIfChanged(slot: ReviewSlot | null | undefined): Promise<void> {
    if (!slot) return;
    const media = slot.element.anchor?.media;
    const player = this.activeMediaPlayer;
    if (!media || !player) return;
    const nowSec = player.getCurrentTime();
    if (!Number.isFinite(nowSec)) return;
    const curSec = Math.max(
      media.startSec,
      media.stopSec !== undefined ? Math.min(media.stopSec, nowSec) : nowSec,
    );
    if (Math.abs(curSec - media.resumeSec) < 0.5) return;
    try {
      const now = Date.now();
      const ev = buildMediaResumedEvent({
        elementId: slot.id,
        resumeSec: curSec,
        eventId: newEventId(),
        device: await this.ledger.getDeviceId(),
        lamport: await this.allocLamport(now),
        now,
      });
      await this.ledger.appendEvent(ev);
      this.dirtyElementIds.add(slot.id);
      const updatedMedia: MediaAnchorSelector = {
        ...media,
        resumeSec: Math.round(curSec * 100) / 100,
      };
      slot.element = {
        ...slot.element,
        anchor: slot.element.anchor
          ? { ...slot.element.anchor, media: updatedMedia }
          : undefined,
      };
      this.elementsById.set(slot.id, slot.element);
    } catch (err) {
      console.warn("Incremental Reading: could not persist media resume timestamp", err);
      this.flash("Playback position not saved");
    }
  }

  /**
   * Nearest vault-backed topic/extract file for operations that still create
   * a real `.md` (cloze items) or validate IR frontmatter.
   */
  private resolvePlacementFile(slot: ReviewSlot): TFile | null {
    let cur: IrElement | undefined = slot.element;
    const seen = new Set<ElementId>();
    while (cur) {
      if (seen.has(cur.id)) break;
      seen.add(cur.id);
      if (cur.notePath) {
        const af = this.app.vault.getAbstractFileByPath(cur.notePath);
        if (af instanceof TFile) {
          const t = getIrType(this.app, af);
          if (cur.type === "topic" || cur.type === "extract" || t === "topic" || t === "extract") {
            return af;
          }
        }
      }
      if (!cur.parentId) break;
      cur = this.elementsById.get(cur.parentId);
    }
    return null;
  }

  private async allocLamport(_now = Date.now()): Promise<number> {
    return this.ledger.nextLamport();
  }

  /** Append a ledger event for the current element's state change. */
  private async emit(
    kind: IrEventKind,
    target: ElementId,
    payload: Record<string, unknown>,
  ): Promise<string> {
    this.dirtyElementIds.add(target);
    const id = newEventId();
    const now = Date.now();
    await this.ledger.appendEvent({
      id,
      ts: now,
      lamport: await this.allocLamport(now),
      device: await this.ledger.getDeviceId(),
      kind,
      target,
      payload,
    });
    return id;
  }

  /**
   * Button copy: shows hotkey hints when a fine pointer is active OR when a
   * physical hardware keyboard has been observed on a touch/tablet device (#65).
   */
  private labelWithHotkey(base: string, hint: string): string {
    return this.capability.showHotkeys ? `${base} (${hint})` : base;
  }

  /** Hide hub when Extract/Cloze already sit in the dock, or on mobile (FAB). */
  private shouldShowHubInDock(): boolean {
    if (!this.openIrHub || Platform.isMobile) return false;
    const slot = this.current;
    if (
      slot &&
      this.isReading(slot) &&
      (this.canMakeChild() || this.canMakeClozeChild())
    ) {
      return false;
    }
    return true;
  }

  private maybeShowSwipeCoachMark(slot: ReviewSlot): void {
    if (
      !Platform.isMobile ||
      this.swipeLegendDismissed ||
      this.swipeCoachShownThisSession
    ) {
      return;
    }
    this.swipeCoachShownThisSession = true;
    const shown = this.readSwipeCoachShows();
    if (shown >= IR_SWIPE_COACH_MAX_SHOWS) return;
    this.writeSwipeCoachShows(shown + 1);
    const reading = this.isReading(slot);
    const clozeHint =
      !reading && this.isClozeLike(this.currentRaw) && !this.revealed;
    const text = reading
      ? "Swipe the card: ← previous · → or ↑ next"
      : clozeHint
        ? "Swipe the card: ← previous · → next · ↑ show answer"
        : "Swipe the card: ← Again · ↓ Hard · → Good · ↑ Easy";
    new Notice(`Incremental Reading: ${text}`, 8000);
  }

  /**
   * Lifetime coach-mark show count. Best-effort: a blocked or missing
   * localStorage degrades to "show it again", which is the old behavior and
   * strictly better than throwing inside a render path.
   */
  private readSwipeCoachShows(): number {
    try {
      const raw = window.localStorage.getItem(IR_SWIPE_COACH_COUNT_KEY);
      const n = raw === null ? 0 : Number.parseInt(raw, 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  private writeSwipeCoachShows(n: number): void {
    try {
      window.localStorage.setItem(IR_SWIPE_COACH_COUNT_KEY, String(n));
    } catch {
      // Same as above: no persistence, no crash.
    }
  }

  private renderHubButton(parent: HTMLElement): void {
    if (!this.shouldShowHubInDock()) return;
    const hubRow = parent.createDiv({ cls: "ir-review-hub-row" });
    const hubBtn = hubRow.createEl("button", {
      text: "Quick actions",
      cls: "ir-review-hub-btn",
      type: "button",
      attr: {
        "aria-label":
          "IR quick actions radial (same as Alt+Shift+U). Shows cloze, split, or fork when your card matches.",
        title:
          "IR radial: new cloze / split / fork when this context supports it (Alt+Shift+U)",
      },
    });
    this.preventClickStealingFocus(hubBtn);
    hubBtn.addEventListener("click", () => this.openIrHub?.());
  }

  private renderOverflowButton(
    parent: HTMLElement,
    items: { label: string; disabled?: boolean; run: () => void }[],
  ): void {
    if (items.length === 0) return;
    const btn = parent.createEl("button", {
      cls: "ir-review-overflow-btn",
      type: "button",
      attr: { "aria-label": "More review actions" },
    });
    setIcon(btn, "more-horizontal");
    this.preventClickStealingFocus(btn);
    btn.addEventListener("click", (ev) => {
      if (Platform.isMobile || this.capability.touchTargets) {
        const sheetItems: MobileSheetActionItem[] = [];
        if (this.openIrHub) {
          sheetItems.push({
            label: "Quick actions",
            icon: "sparkles",
            run: () => this.openIrHub?.(),
          });
        }
        for (const item of items) {
          sheetItems.push({
            label: item.label,
            disabled: item.disabled,
            run: item.run,
          });
        }
        const partitioned = partitionOverflowActionsForSheet(sheetItems, 4);
        openMobileActionSheet({
          title: "Review actions",
          subtitle: this.current ? reviewHeadlineLabel(this.current.element, false) : undefined,
          primaryGrid: partitioned.primaryGrid,
          listItems: partitioned.listItems,
          dangerItems: partitioned.dangerItems,
          renderIcon: setIcon,
          restoreFocus: btn,
        });
        return;
      }
      const menu = new Menu();
      for (const item of items) {
        menu.addItem((mi) =>
          mi
            .setTitle(item.label)
            .setDisabled(!!item.disabled)
            .onClick(() => item.run()),
        );
      }
      menu.showAtMouseEvent(ev);
    });
  }

  private readingOverflowItems(): {
    label: string;
    disabled?: boolean;
    run: () => void;
  }[] {
    const items: { label: string; disabled?: boolean; run: () => void }[] =
      [];
    if (this.canEdit()) {
      const liveOk = canUseReviewLivePreview(
        this.current?.file,
        Platform.isMobile,
        Platform.isTablet,
      );
      if (this.editing) {
        items.push({
          label: "Preview",
          run: () => this.exitEdit(),
        });
        if (liveOk) {
          items.push(
            this.editKind === "source"
              ? {
                  label: "Live Preview",
                  run: () => this.enterEdit("live"),
                }
              : {
                  label: "Source",
                  run: () => this.enterEdit("source"),
                },
          );
        }
      } else {
        items.push({
          label: "Edit",
          run: () => this.enterEdit("live"),
        });
        if (liveOk) {
          items.push({
            label: "Source",
            run: () => this.enterEdit("source"),
          });
        }
      }
    }
    items.push({
      label: this.labelWithHotkey("Previous", "["),
      disabled: this.index === 0,
      run: () => void this.previous(),
    });
    items.push({
      label: this.labelWithHotkey("Later today", "L"),
      run: () => void this.later(),
    });
    if (this.commitJumpInterval) {
      items.push({
        label: "Jump interval…",
        run: () => this.openJumpIntervalBar(),
      });
    }
    if (this.commitAdvance) {
      items.push({
        label: "Advance…",
        run: () => this.openAdvanceBar(),
      });
    }
    items.push({
      label: this.labelWithHotkey("Dismiss", "D"),
      run: () => void this.dismiss(),
    });
    if (this.canUndo()) {
      items.push({
        label: this.undoLabel(),
        run: () => void this.tryUndoLast(),
      });
    }
    return items;
  }

  private gradeOverflowItems(): {
    label: string;
    disabled?: boolean;
    run: () => void;
  }[] {
    const items: { label: string; disabled?: boolean; run: () => void }[] =
      [];
    items.push({
      label: this.labelWithHotkey("Previous", "["),
      disabled: this.index === 0,
      run: () => void this.previous(),
    });
    if (this.canEdit()) {
      const liveOk = canUseReviewLivePreview(
        this.current?.file,
        Platform.isMobile,
        Platform.isTablet,
      );
      if (this.editing) {
        items.push({
          label: "Done editing",
          run: () => this.exitEdit(),
        });
        if (liveOk) {
          items.push(
            this.editKind === "source"
              ? {
                  label: "Live Preview",
                  run: () => this.enterEdit("live"),
                }
              : {
                  label: "Source",
                  run: () => this.enterEdit("source"),
                },
          );
        }
      } else {
        items.push({
          label: "Edit",
          run: () => this.enterEdit("live"),
        });
        if (liveOk) {
          items.push({
            label: "Source",
            run: () => this.enterEdit("source"),
          });
        }
      }
    }
    if (this.commitJumpInterval) {
      items.push({
        label: "Jump interval…",
        run: () => this.openJumpIntervalBar(),
      });
    }
    if (this.commitAdvance) {
      items.push({
        label: "Advance…",
        run: () => this.openAdvanceBar(),
      });
    }
    items.push({
      label: this.labelWithHotkey("Dismiss", "D"),
      run: () => void this.dismiss(),
    });
    if (this.canUndo()) {
      items.push({
        label: this.undoLabel(),
        run: () => void this.tryUndoLast(),
      });
    }
    return items;
  }

  private desktopScheduleOverflowItems(): {
    label: string;
    disabled?: boolean;
    run: () => void;
  }[] {
    const items: { label: string; disabled?: boolean; run: () => void }[] = [];
    if (this.commitJumpInterval) {
      items.push({
        label: "Jump interval…",
        run: () => this.openJumpIntervalBar(),
      });
    }
    if (this.commitAdvance) {
      items.push({
        label: "Advance…",
        run: () => this.openAdvanceBar(),
      });
    }
    return items;
  }

  /** Compact priority editor; reordering is a first-class IR action. */
  private renderPriorityRow(parent: HTMLElement, slot: ReviewSlot) {
    if (!this.priorityMetaExpanded) {
      const chip = parent.createEl("button", {
        cls: "ir-priority-chip",
        type: "button",
      });
      const rank = [...this.elementsById.values()]
        .filter((e) => !e.dismissed)
        .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
        .findIndex((element) => element.id === slot.id) + 1;
      chip.setText(`#${Math.max(1, rank)} · Priority ${formatPriority(slot.element.priority)}`);
      chip.setAttr("aria-label", "Edit collection priority");
      chip.addEventListener("click", () => this.openPriorityEditor(chip, parent, slot));
      return;
    }

    const wrap = parent.createDiv({ cls: "ir-priority-meta" });
    wrap
      .createEl("button", {
        cls: "ir-priority-collapse",
        type: "button",
        text: "Done",
      })
      .addEventListener("click", () => {
        this.priorityMetaExpanded = false;
        void this.renderCard();
      });
    this.renderPriorityInputs(wrap, slot);
  }

  private openPriorityEditor(trigger: HTMLElement, parent: HTMLElement, slot: ReviewSlot): void {
    this.closePrioritySheet();
    let hostParent = parent;
    if (Platform.isMobile) {
      const backdrop = parent.ownerDocument.body.createDiv({ cls: "ir-adaptive-sheet-backdrop" });
      backdrop.addEventListener("click", (evt) => {
        if (evt.target === backdrop) this.closePrioritySheet();
      });
      this.activePriorityBackdrop = backdrop;
      hostParent = backdrop;
    }
    const surface = hostParent.createDiv({
      cls: Platform.isMobile
        ? "ir-priority-surface ir-adaptive-sheet is-mobile"
        : "ir-priority-surface ir-adaptive-popover",
    });
    if (Platform.isMobile) {
      this.prioritySheetViewportCleanup = applyKeyboardAwareBottomSheet(
        surface,
        12,
      );
    }
    const closeSurface = () => {
      surface.remove();
      this.closePrioritySheet();
    };
    mountPriorityEditor(surface, {
      targetId: slot.id,
      elements: [...this.elementsById.values()],
      labelFor: (element) => treeRowLabel(element, true),
      restoreFocus: trigger,
      autoFocusInput: !Platform.isMobile && !this.capability.touchTargets,
      onCancel: closeSurface,
      onCommit: (preview) => {
        closeSurface();
        void (async () => {
          if (this.commitPriorityPreview) {
            await this.commitPriorityPreview(preview, slot.file);
          } else if (this.commitPriority) {
            await this.commitPriority(slot.id, slot.file, preview.intent.requestedPriority);
          }
          slot.element = { ...slot.element, priority: preview.intent.requestedPriority };
          await this.renderCard();
        })();
      },
    });
    if (this.isReading(slot) && slot.element.schedule) {
      const schedule = surface.createEl("details", { cls: "ir-priority-schedule" });
      schedule.createEl("summary", { text: "Schedule" });
      this.renderAFactorRow(schedule, slot);
    }
  }

  private renderPriorityInputs(parent: HTMLElement, slot: ReviewSlot) {
    const row = parent.createEl("div", { cls: "ir-priority-row" });
    row.createEl("span", { text: "Priority" });
    const input = row.createEl("input", { cls: "ir-priority-input" });
    input.type = "number";
    input.min = "0";
    input.max = "100";
    input.step = "0.0001";
    input.value = formatPriority(slot.element.priority);
    const commit = async () => {
      const n = Number(input.value);
      if (!Number.isFinite(n)) return;
      if (this.commitPriority) {
        await this.commitPriority(slot.id, slot.file, n);
      } else {
        await this.emit("priority-set", slot.id, { priority: n });
        slot.element = { ...slot.element, priority: clampPriority(n) };
        if (slot.file) {
          await quietFrontmatterWrite(
            () => setPriority(this.app, slot.file!, n).then(() => undefined),
            "priority",
          );
        }
      }
    };
    input.addEventListener("change", () => void commit());
    row.createEl("span", {
      cls: "ir-priority-hint",
      text: "0 = most important",
    });

    if (this.isReading(slot) && slot.element.schedule) {
      parent.createEl("div", { cls: "ir-priority-section-title", text: "Schedule" });
      this.renderAFactorRow(parent, slot);
    }
  }

  private renderAFactorRow(parent: HTMLElement, slot: ReviewSlot) {
    const sched = slot.element.schedule;
    if (!sched) return;

    const row = parent.createEl("div", { cls: "ir-priority-row" });
    row.createEl("span", { text: "A-Factor" });
    const input = row.createEl("input", { cls: "ir-priority-input" });
    input.type = "number";
    input.min = "1.1";
    input.max = "10";
    input.step = "0.1";
    input.value = String(Math.round(sched.aFactor * 100) / 100);
    const commit = async () => {
      const n = Number(input.value);
      if (!Number.isFinite(n) || n <= 1) return;
      const currentSched = slot.element.schedule ?? sched;
      const clamped = Math.min(10, Math.max(1.1, n));
      const newSchedule = { ...currentSched, aFactor: clamped };
      await this.emit("topic-advanced", slot.id, {
        schedule: newSchedule,
        operation: "a-factor-edit",
      });
      slot.element = {
        ...slot.element,
        schedule: newSchedule,
      };
      this.elementsById.set(slot.id, slot.element);
      if (slot.file && slot.element.type === "item" && getIrType(this.app, slot.file) === "item") {
        const topicState = scheduleToTopicState(newSchedule);
        if (topicState) {
          await quietFrontmatterWrite(async () => {
            await this.app.fileManager.processFrontMatter(slot.file!, (f) => {
              writeTopicToFrontmatter(f, topicState);
            });
          }, "a-factor");
        }
      }
      this.onChange?.();
    };
    input.addEventListener("change", () => void commit());
    row.createEl("span", {
      cls: "ir-priority-hint",
      text: "interval multiplier",
    });
  }

  /**
   * Load the current slot's body from disk on first sight, and reset edit
   * state. Re-renders of the same slot (e.g., after pressing Show answer or
   * toggling edit) reuse `currentRaw` so unsaved edits survive.
   */
  private async ensureLoaded(slot: ReviewSlot): Promise<void> {
    if (this.loadedSlotId === slot.id) return;
    this.priorityMetaExpanded = false;
    this.mobileSourceExpanded = false;
    this.editSaveError = null;
    this.contentEl.removeClass("ir-review--reading-fits");
    this.pendingPdfOpen = true;
    this.skipBookmarkCursor = false;
    this.destroyMediaPlayers();
    this.mediaDraftStartSec = null;
    this.mediaDraftStopSec = null;
    if (slot.file && (isPdfPath(slot.file.path) || isMediaPath(slot.file.path))) {
      this.rawOnDisk = slot.element.text
        ? stripExtractMarks(slot.element.text)
        : "";
      this.bodyMissing = false;
    } else if (slot.file) {
      try {
        this.rawOnDisk = stripFrontmatter(
          await this.app.vault.cachedRead(slot.file),
        );
        this.bodyMissing = false;
      } catch (error) {
        console.error("Incremental Reading: could not load review source", error);
        this.rawOnDisk = slot.element.text
          ? stripExtractMarks(slot.element.text)
          : "";
        this.bodyMissing = !this.rawOnDisk;
      }
    } else if (slot.element.text) {
      // Strip any `<mark class="ir-extract-source">` chrome that may have
      // leaked into the stored text for extracts created before the
      // creation-time strip landed. Without this, the chrome renders as
      // escaped HTML in the body and breadcrumb.
      this.rawOnDisk = stripExtractMarks(slot.element.text);
      this.bodyMissing = false;
    } else {
      this.rawOnDisk =
        "_The source note for this element is no longer in the vault._";
      this.bodyMissing = true;
    }
    this.currentRaw = this.rawOnDisk;
    this.loadedSlotId = slot.id;
    // Reading topics/extracts: start in rendered markdown (same pipeline as
    // Preview). **Edit** or a click on the card body (outside links) opens
    // Live Preview for vault notes. **Source** opens raw markdown. Ledger-only
    // extracts and phones use a textarea. Extract/cloze from the preview use
    // DOM selection → source offsets; if that map fails we switch to Source
    // and keep the selection.
    this.editing = false;
  }

  /**
   * Parent note body or stored parent text for the side column (UI
   * commitment #2 — source context in the same review surface).
   * When the current element has an anchor or verbatim text that can be
   * located in the source, `highlightRange` marks the span to highlight.
   */
  private async loadSourceContext(
    slot: ReviewSlot,
  ): Promise<{
    title: string;
    raw: string;
    path: string;
    highlightRange?: { start: number; end: number };
    /**
     * All OTHER extract anchor ranges in `raw` from the same source — i.e.
     * siblings of the focused card. Clozes use `ir-cloze-source`; extracts
     * use `ir-extract-source`.
     */
    siblingRanges: ReadonlyArray<SourceMarkRange>;
    pdf?: {
      path: string;
      page: number;
      selection?: [number, number, number, number];
    };
    media?: MediaAnchorSelector;
  } | null> {
    const pdfPath = this.pdfSourcePath(slot);
    if (pdfPath) {
      const pdfSel = slot.element.anchor?.pdf;
      const bm = getBookmark(this.bookmarks, slot.id);
      return {
        title: labelFor(
          this.elementsById.get(
            contextSourceParentId(slot.element, this.elementsById) ?? slot.id,
          ) ?? slot.element,
        ),
        raw: "",
        path: pdfPath,
        siblingRanges: [],
        pdf: {
          path: pdfPath,
          page: pdfSel?.page ?? bm?.page ?? 1,
          selection: pdfSel?.selection,
        },
      };
    }
    const pid = contextSourceParentId(slot.element, this.elementsById);
    if (!pid) return null;
    const parent = this.elementsById.get(pid);
    if (!parent) return null;
    const parentMedia =
      parent.anchor?.media ??
      (parent.notePath && isMediaPath(parent.notePath)
        ? { mediaPathOrUrl: parent.notePath, startSec: 0, resumeSec: 0 }
        : null);
    if (parentMedia) {
      return {
        title: labelFor(parent),
        raw: parent.text ?? "",
        path: parent.notePath ?? parent.anchor?.sourcePath ?? "",
        siblingRanges: [],
        media: parentMedia,
      };
    }
    let raw: string | null = null;
    let path = "";
    if (parent.notePath) {
      const af = this.app.vault.getAbstractFileByPath(parent.notePath);
      if (af instanceof TFile) {
        raw = stripFrontmatter(await this.app.vault.cachedRead(af));
        path = parent.notePath;
      }
    }
    if (raw === null) {
      const t = parent.text.trim();
      if (t.length === 0) return null;
      raw = t;
      path = slot.file?.path ?? parent.notePath ?? "";
    }

    const highlightRange = findExtractRange(slot.element, raw);
    // Decoration cache stores body-relative resolved ranges; drop the
    // focused extract so we can re-add it as the highlight class. Cloze
    // marks that share those offsets stay — they paint as ir-cloze-source.
    const allRanges = path
      ? this.sourceMarksForPath(path)
      : [];
    const siblingRanges = highlightRange
      ? allRanges.filter(
          (r) =>
            r.kind === "cloze" ||
            !(
              r.start === highlightRange.start && r.end === highlightRange.end
            ),
        )
      : allRanges;
    return {
      title: labelFor(parent),
      raw,
      path,
      highlightRange,
      siblingRanges,
    };
  }


  /**
   * The scrollport that actually moves: CodeMirror while Live Preview is
   * open, the textarea on phone/ledger-only, otherwise the reading pane.
   */
  private readingScroller(): HTMLElement | null {
    const live = this.liveEditor?.getScroller();
    if (live) return live;
    const ta = this.contentEl.querySelector<HTMLTextAreaElement>(
      ".ir-review-textarea",
    );
    if (ta) return ta;
    return this.contentEl.querySelector<HTMLElement>(
      ".ir-review-main-col .ir-review-scroll",
    );
  }

  /**
   * Snapshot the current scroll position and cursor for the active reading
   * slot. No-op for non-reading elements (items have no meaningful position
   * to resume). Returns silently when nothing is visible yet.
   *
   * Reader and editor use different scroll elements, so we keep a 0–1
   * `progress` fraction and apply it to whichever view is showing.
   */
  private captureBookmark(): void {
    const slot = this.current;
    if (!slot || !this.isReading(slot)) return;

    const prev = getBookmark(this.bookmarks, slot.id);
    let charOffset = prev?.line ?? 0;
    const live = this.liveEditor;
    if (live) {
      charOffset = live.getCaretOffset();
    } else {
      const ta = this.contentEl.querySelector<HTMLTextAreaElement>(
        ".ir-review-textarea",
      );
      if (ta) charOffset = ta.selectionStart ?? 0;
    }

    const parked = !!(live && !live.hostEl.isConnected);
    const scroller = parked ? null : this.readingScroller();
    const progress = scroller
      ? readScrollProgress(scroller)
      : (prev?.progress ?? 0);
    const scrollTop = scroller?.scrollTop ?? prev?.scrollTop ?? 0;

    const pdfPath = this.pdfSourcePath(slot);
    const pdfPage = pdfPath ? getPdfPageForPath(this.app, pdfPath) : null;

    this.bookmarks = setBookmark(this.bookmarks, {
      elementId: slot.id,
      line: charOffset,
      ch: 0,
      scrollTop,
      progress,
      updatedAt: Date.now(),
      ...(pdfPage != null ? { page: pdfPage } : {}),
    });
  }

  /**
   * After the DOM for a reading slot has been painted, restore the
   * previously-saved scroll position (and cursor when editing). A click
   * into the preview wins over the bookmark so the caret stays where
   * the user clicked.
   */
  private restoreBookmark(slot: ReviewSlot): void {
    if (!this.isReading(slot)) return;
    if (this.resumeFromTop.has(slot.id)) return;
    if (this.skipBookmarkCursor) {
      this.skipBookmarkCursor = false;
      return;
    }
    const bm = getBookmark(this.bookmarks, slot.id);
    if (!bm) return;

    requestAnimationFrame(() => {
      if (this.skipBookmarkCursor) {
        this.skipBookmarkCursor = false;
        return;
      }
      const scroll = this.contentEl.querySelector<HTMLElement>(
        ".ir-review-main-col .ir-review-scroll",
      );
      const hasProgress = typeof bm.progress === "number";

      if (this.editing) {
        const apply = () => {
          if (this.liveEditor) {
            if (hasProgress) this.liveEditor.setScrollProgress(bm.progress!);
            if (bm.line > 0) {
              this.liveEditor.setSelection(bm.line, bm.line, { scroll: !hasProgress });
            }
            return;
          }
          const ta = this.contentEl.querySelector<HTMLTextAreaElement>(
            ".ir-review-textarea",
          );
          if (ta) {
            if (hasProgress) applyScrollProgress(ta, bm.progress!);
            else ta.scrollTop = bm.scrollTop;
            if (bm.line > 0) {
              const pos = Math.min(bm.line, ta.value.length);
              ta.setSelectionRange(pos, pos);
            }
          }
        };
        apply();
        requestAnimationFrame(() => {
          apply();
          requestAnimationFrame(apply);
        });
        return;
      }

      if (hasProgress && scroll) {
        applyScrollProgress(scroll, bm.progress!);
        return;
      }
      if (bm.line > 0 && this.scrollPreviewToBodyOffset(scroll, bm.line)) {
        return;
      }
      if (scroll) scroll.scrollTop = bm.scrollTop;
    });
  }

  /**
   * Scroll the reading preview so `rawOffset` in the markdown body is in view.
   * Editor `scrollTop` is not the same viewport as preview `scrollTop`.
   */
  private scrollPreviewToBodyOffset(
    scroll: HTMLElement | null,
    rawOffset: number,
  ): boolean {
    if (!scroll) return false;
    const body = scroll.querySelector<HTMLElement>(".ir-review-main-body");
    if (!body) return false;
    const plain = body.textContent ?? "";
    if (!plain) return false;

    let renderedOff: number | null = null;
    const needle = previewScrollNeedle(this.currentRaw, rawOffset);
    if (needle) renderedOff = uniqueIndex(plain, needle);
    if (renderedOff == null) {
      renderedOff = alignRawOffsetToRendered(plain, this.currentRaw, rawOffset);
    }
    const point = textPointAtTextOffset(body, renderedOff);
    if (!point) return false;
    const el =
      point.node.parentElement ??
      (point.node.parentNode instanceof HTMLElement
        ? point.node.parentNode
        : null);
    if (!el) return false;
    const sRect = scroll.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    scroll.scrollTop += eRect.top - sRect.top - Math.min(72, scroll.clientHeight * 0.2);
    return true;
  }

  private placeEditorCaret(clickPos: number): void {
    if (this.liveEditor) {
      this.liveEditor.setSelection(clickPos, clickPos);
      return;
    }
    const ta = this.contentEl.querySelector<HTMLTextAreaElement>(
      ".ir-review-textarea",
    );
    if (!ta) return;
    const pos = Math.min(clickPos, ta.value.length);
    ta.setSelectionRange(pos, pos);
    const line = ta.value.slice(0, pos).split("\n").length;
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    ta.scrollTop = Math.max(0, (line - 4) * lh);
  }

  private async maybeOpenPdfSource(slot: ReviewSlot): Promise<void> {
    if (!this.pendingPdfOpen) return;
    this.pendingPdfOpen = false;
    const path = this.pdfSourcePath(slot);
    if (!path) return;
    const policy = resolveReviewPdfAutoOpenPolicy({
      isMobile: Platform.isMobile,
      sourceLayout: this.capability.sourceLayout,
      hasPdfSource: true,
      hasCardText: Boolean(this.currentRaw.trim()),
    });
    if (!policy.shouldOpenPdf) return;
    const pdf = slot.element.anchor?.pdf;
    const bm = getBookmark(this.bookmarks, slot.id);
    const page = pdf?.page ?? bm?.page ?? 1;
    await openPdfAt(this.app, path, page, pdf?.selection, {
      focus: policy.focusPdf,
    });
  }

  private async persistBookmarks(): Promise<void> {
    if (!this.bookmarksLoaded) return;
    try {
      await this.ledger.saveBookmarks(this.bookmarks);
    } catch (e) {
      console.error("Incremental Reading: saving bookmarks failed", e);
      new Notice(
        "Incremental Reading: could not save your bookmark. It will retry on your next bookmark change.",
      );
    }
  }

  /**
   * Attach the "X% read" widget that lives at the bottom of the reading
   * pane. Hooks a scroll listener (rAF-throttled) to keep the fill in
   * step with the body's `scrollTop`; on short documents that fit in the
   * viewport, the widget flips to a "Fits in view" mode so the user
   * doesn't see a stuck-at-0% bar.
   *
   * The listener lives for as long as `scroll` does. Because
   * `renderCard()` rebuilds the contentEl on every transition, the
   * element (and its listeners) gets garbage-collected automatically;
   * no manual teardown needed.
   */
  private attachDocProgress(mainCol: HTMLElement, scroll: HTMLElement): void {
    const wrap = mainCol.createDiv({ cls: "ir-reading-doc-progress" });
    // Track is the flex-grow column; the fill inside takes the actual %.
    // Without this split the fill itself was the flex-grow child, so the
    // inline `width: N%` was overridden by flex-grow and the bar always
    // visually filled the row regardless of progress.
    const track = wrap.createDiv({ cls: "ir-reading-doc-progress-track" });
    const fill = track.createDiv({ cls: "ir-reading-doc-progress-fill" });
    const label = wrap.createSpan({ cls: "ir-reading-doc-progress-label" });

    const scrollerOf = (): HTMLElement => this.readingScroller() ?? scroll;

    const update = () => {
      const el = scrollerOf();
      const fits = scrollFits(el.scrollHeight, el.clientHeight);
      if (fits) {
        wrap.addClass("ir-reading-doc-progress--fits");
        this.contentEl.addClass("ir-review--reading-fits");
        fill.style.width = "100%";
        label.setText(formatReadLabel(1, true));
        return;
      }
      wrap.removeClass("ir-reading-doc-progress--fits");
      this.contentEl.removeClass("ir-review--reading-fits");
      const progress = readScrollProgress(el);
      fill.style.width = `${progress * 100}%`;
      label.setText(formatReadLabel(progress, false));
    };

    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        update();
      });
    };

    // Initial paint needs to wait for layout so scrollHeight is meaningful.
    // restoreBookmark also fires after a frame, so a second rAF tick lines
    // up the first measurement with the restored scroll.
    requestAnimationFrame(() => {
      update();
      requestAnimationFrame(update);
    });

    let raf = 0;
    scroll.addEventListener("scroll", onScroll);
    const inner = this.readingScroller();
    if (inner && inner !== scroll) inner.addEventListener("scroll", onScroll);
  }

  /**
   * Persist any pending edit before advancing or creating a child.
   * Idempotent: re-flushing is a no-op when the buffer matches the last
   * saved state. File-backed elements save the whole body via `saveBody`;
   * anchored elements (no file) record a `text-edited` event in the ledger
   * so the change survives across folds without rewriting the parent note.
   */
  private async flushEdits(): Promise<boolean> {
    this.captureBookmark();
    const slot = this.current;
    if (!slot || this.bodyMissing) return true;
    if (this.liveEditor) {
      this.currentRaw = this.liveEditor.getBody();
      try {
        await this.liveEditor.save();
        this.rawOnDisk = this.currentRaw;
        this.editSaveError = null;
        await this.exciteIfNeural(slot.id);
      } catch (e) {
        console.error("Incremental Reading: saving edits failed", e);
        this.editSaveError = "Could not save your edits. Retry or discard the unsaved changes.";
        void this.renderCard();
        return false;
      }
      return true;
    }
    if (this.currentRaw === this.rawOnDisk) return true;
    try {
      if (slot.file && (isPdfPath(slot.file.path) || isMediaPath(slot.file.path))) {
        this.rawOnDisk = this.currentRaw;
        return true;
      }
      if (slot.file) {
        await saveBody(this.app, slot.file, this.currentRaw);
      } else {
        const now = Date.now();
        const ev = buildTextEditedEvent({
          elementId: slot.id,
          text: this.currentRaw,
          eventId: newEventId(),
          device: await this.ledger.getDeviceId(),
          lamport: await this.allocLamport(now),
          now,
        });
        await this.ledger.appendEvent(ev);
        this.dirtyElementIds.add(slot.id);
        const updated = { ...slot.element, text: this.currentRaw };
        slot.element = updated;
        this.elementsById.set(slot.id, updated);
        this.onChange?.();
      }
      this.rawOnDisk = this.currentRaw;
      this.editSaveError = null;
      await this.exciteIfNeural(slot.id);
      return true;
    } catch (e) {
      console.error("Incremental Reading: saving edits failed", e);
      this.editSaveError = "Could not save your edits. Retry or discard the unsaved changes.";
      void this.renderCard();
      return false;
    }
  }

  private async renderCard(): Promise<void> {
    const seq = ++this.renderSeq;
    while (this.renderInFlight) {
      await this.renderInFlight;
      if (seq !== this.renderSeq) return;
    }
    const run = this.renderCardNow(seq);
    this.renderInFlight = run;
    try {
      await run;
    } finally {
      if (this.renderInFlight === run) {
        this.renderInFlight = null;
      }
    }
  }

  private async renderCardNow(seq: number): Promise<void> {
    const slotNow = this.current;
    if (slotNow && this.loadedSlotId === slotNow.id) {
      this.captureBookmark();
      if ((this.editing || this.sessionComplete) && this.activeMediaPlayer) {
        await this.persistMediaResumeIfChanged(slotNow);
      }
    }
    this.parkLiveEditor();
    if (!this.editing && this.liveEditor) {
      if (await this.flushEdits()) {
        this.teardownLiveEditorSync();
      } else {
        this.editing = true;
      }
    }
    if (seq !== this.renderSeq) return;
    this.closeSourceContextSheet();
    // Previous render's players go away with its DOM (see below).
    this.destroyMediaPlayers();
    const host = this.cardHostEl ?? this.contentEl;
    host.empty();
    this.syncMobileEditChrome();

    const slot = this.current;
    if (this.isEmptyCollection()) {
      this.hasSourceContext = false;
      this.contentEl.removeClass("ir-review-has-context");
      this.onSlotChange?.(null);
      this.paintSessionBar();
      this.renderEmptyCollection(host);
      return;
    }
    if (this.nothingDue && !slot) {
      this.hasSourceContext = false;
      this.contentEl.removeClass("ir-review-has-context");
      this.onSlotChange?.(null);
      this.paintSessionBar();
      this.renderNothingDue(host, this.nothingDue);
      return;
    }
    if (this.sessionComplete) {
      this.hasSourceContext = false;
      this.contentEl.removeClass("ir-review-has-context");
      this.onSlotChange?.(null);
      this.paintSessionBar();
      this.renderSessionComplete(host);
      return;
    }
    this.onSlotChange?.(slot ? slot.id : null);
    if (!slot) {
      this.hasSourceContext = false;
      this.contentEl.removeClass("ir-review-has-context");
      window.setTimeout(() => this.leaf.detach(), 0);
      return;
    }

    // Loading feedback while the source note (and source context) resolve;
    // the card repaint below clears it via host.empty().
    const loadingEl = host.createDiv({ cls: "ir-review-loading" });
    loadingEl.setAttr("role", "status");
    loadingEl.createSpan({ text: "Loading card…" });

    await this.ensureLoaded(slot);
    if (seq !== this.renderSeq) return;
    if (this.bodyMissing) {
      host.empty();
      const recovery = host.createDiv({ cls: "ir-review-read-recovery" });
      recovery.setAttr("role", "alert");
      recovery.createEl("p", {
        text: "Could not load this card's source. It has not been changed.",
      });
      recovery
        .createEl("button", { text: "Retry", type: "button", cls: "mod-cta" })
        .addEventListener("click", () => {
          this.loadedSlotId = null;
          void this.renderCard();
        });
      recovery
        .createEl("button", { text: "Skip for this pass", type: "button" })
        .addEventListener("click", () => void this.advance());
      return;
    }
    this.announceSlot(slot);
    this.touchSelection.resetForSlot(slot.id);

    const sourceCtx = await this.loadSourceContext(slot);
    if (seq !== this.renderSeq) return;
    this.parkLiveEditor();
    host.empty();
    this.hasSourceContext = !!sourceCtx;
    this.currentSourceMeta =
      sourceCtx && !sourceCtx.pdf
        ? {
            raw: sourceCtx.raw,
            path: sourceCtx.path,
            parentId:
              contextSourceParentId(slot.element, this.elementsById) ?? slot.id,
          }
        : null;
    this.paintSessionBar();
    if (sourceCtx) this.contentEl.addClass("ir-review-has-context");
    else this.contentEl.removeClass("ir-review-has-context");

    const cap = this.capability;
    const compactDock = shouldUseCompactReviewDock(cap.tier, Platform.isMobile);
    const columns = host.createDiv({
      cls: `ir-review-columns ir-review-columns--${cap.tier}`,
    });
    if (Platform.isMobile) {
      this.mobileLayoutCleanup?.();
      this.mobileLayoutCleanup = applyMobileReviewLayout(this.contentEl, {
        layout: this.settings.mobileReviewLayout,
        fontSize: this.settings.mobileReviewFontSize,
        buttons: this.settings.mobileReviewButtons,
      });
    }
    const reading = this.isReading(slot);
    const isCloze = !reading && this.isClozeLike(this.currentRaw);
    const maskClozeChrome = !reading && isCloze && !this.revealed;
    const mobileCompactEdit =
      Platform.isMobile &&
      !canUseReviewLivePreview(slot.file, Platform.isMobile, Platform.isTablet) &&
      this.editing &&
      this.canEdit();

    const sourceExpanded =
      cap.sourceLayout === "sheet"
        ? this.mobileSourceExpanded && this.settings.mobileReviewLayout !== "minimal"
        : this.desktopSourceExpanded;

    if (sourceCtx && sourceExpanded) {
      let ctxHostParent: HTMLElement = columns;
      if (cap.sourceLayout === "sheet") {
        const backdrop = this.contentEl.ownerDocument.body.createDiv({
          cls: "ir-adaptive-sheet-backdrop ir-review-source-sheet-backdrop",
        });
        backdrop.addEventListener("click", (ev) => {
          if (ev.target === backdrop) {
            this.mobileSourceExpanded = false;
            this.closeSourceContextSheet();
            void this.renderCard();
          }
        });
        this.activeSourceSheetBackdrop = backdrop;
        ctxHostParent = backdrop;
      }
      const ctxCol = ctxHostParent.createDiv({
        cls: `ir-review-context-col ir-review-context-col--${cap.sourceLayout}${cap.sourceLayout === "sheet" ? " ir-adaptive-sheet is-mobile" : ""}`,
      });
      if (cap.sourceLayout === "sheet") {
        this.sourceSheetViewportCleanup = applyKeyboardAwareBottomSheet(
          ctxCol,
          16,
        );
        ctxCol.createDiv({
          cls: "ir-mobile-hub-handle",
          attr: { "aria-hidden": "true" },
        });
      }
      if (cap.sourceLayout === "resizable-split") {
        this.applySavedContextColWidth(ctxCol);
      }
      const sourceHeaderText = maskClozeChrome
        ? "Source (hidden until reveal)"
        : `Source · ${sourceCtx.title}`;
      const header = ctxCol.createEl(
        cap.sourceLayout === "sheet" || cap.sourceLayout === "collapsible-rail"
          ? "button"
          : "div",
        {
          cls: "ir-review-context-header",
        },
      );
      header.createEl("span", {
        cls: "ir-review-context-header-label",
        text: sourceHeaderText,
      });
      if (cap.sourceLayout === "sheet" || cap.sourceLayout === "collapsible-rail") {
        header.setAttr("type", "button");
        header.setAttr("aria-label", "Hide source");
        header.setAttr("aria-expanded", "true");
        const chevron = header.createSpan({
          cls: "ir-review-context-header-chevron",
        });
        setIcon(chevron, cap.sourceLayout === "sheet" ? "chevron-down" : "panel-left-close");
        const dismissSourceSheet = () => {
          if (cap.sourceLayout === "sheet") {
            this.mobileSourceExpanded = false;
            this.closeSourceContextSheet();
          } else {
            this.desktopSourceExpanded = false;
          }
          void this.renderCard();
        };
        header.addEventListener("click", (ev) => {
          ev.preventDefault();
          dismissSourceSheet();
        });
        if (cap.sourceLayout === "sheet") {
          let touchStartY: number | null = null;
          header.addEventListener(
            "touchstart",
            (ev: Event) => {
              const te = ev as TouchEvent;
              touchStartY = te.touches?.[0]?.clientY ?? null;
            },
            { passive: true },
          );
          header.addEventListener(
            "touchend",
            (ev: Event) => {
              if (touchStartY === null) return;
              const te = ev as TouchEvent;
              const endY = te.changedTouches?.[0]?.clientY ?? touchStartY;
              if (endY - touchStartY >= 40) {
                dismissSourceSheet();
              }
              touchStartY = null;
            },
            { passive: true },
          );
        }
      }
      const ctxScroll = ctxCol.createDiv({ cls: "ir-review-context-scroll" });
      if (maskClozeChrome) {
        ctxScroll.createEl("p", {
          cls: "ir-review-context-placeholder",
          text:
            "Parent note text is hidden until you reveal this card so titles " +
            "and excerpts cannot spoil the answer.",
        });
      } else if (sourceCtx.media) {
        this.renderMediaSurface(ctxScroll, slot, sourceCtx.media, false);
      } else if (sourceCtx.pdf) {
        ctxScroll.createEl("p", {
          cls: "ir-review-context-placeholder",
          text:
            "PDF source — extracts highlight in the built-in viewer. " +
            "Select text there and press Alt+X. Cloze is markdown-only: " +
            "extract first, then cloze the extract.",
        });
        const openBtn = ctxScroll.createEl("button", {
          type: "button",
          cls: "mod-cta ir-review-open-pdf",
          text: `Focus PDF (page ${sourceCtx.pdf.page})`,
        });
        const pdf = sourceCtx.pdf;
        openBtn.addEventListener("click", () => {
          void openPdfAt(this.app, pdf.path, pdf.page, pdf.selection);
        });
      } else {
        const ctxBody = ctxScroll.createDiv({
          cls: "ir-review-context-markdown ir-review-body",
        });
        // §Q3 review-pane decorations: splice a `<mark>` for every extract
        // and cloze on this source. Clozes win overlapping bytes (no nested
        // HTML). The focused card keeps `ir-extract-highlight` for scroll.
        const focused = sourceCtx.highlightRange;
        const toPack: SourceMarkRange[] = [...sourceCtx.siblingRanges];
        if (focused) {
          toPack.push({
            start: focused.start,
            end: focused.end,
            text: sourceCtx.raw.slice(focused.start, focused.end),
            kind: "extract",
          });
        }
        const marks = reviewSourceSplices(toPack, focused).sort(
          (a, b) => a.start - b.start,
        );
        // Prefer clean markdown + DOM paint. HTML-in-source splicing is kept
        // as a best-effort for themes that preserve raw <mark>, but Obsidian
        // often strips those tags in ItemView renders — DOM paint is the
        // reliable path for "already extracted" feedback.
        await MarkdownRenderer.render(
          this.app,
          sourceCtx.raw,
          ctxBody,
          sourceCtx.path,
          this,
        );
        if (seq !== this.renderSeq) {
          if (cap.sourceLayout === "sheet") this.closeSourceContextSheet();
          return;
        }
        paintIrSourceMarksInElement(
          ctxBody,
          marks.map((m) => {
            const text = sourceCtx.raw.slice(m.start, m.end);
            return {
              text,
              cls: m.cls,
              occurrence: occurrenceIndexInSource(sourceCtx.raw, m.start, text),
              ...sourceMarkContext(sourceCtx.raw, m.start, m.end),
            };
          }),
        );
        this.wireMarkdownLinks(ctxBody, sourceCtx.path);
        if (sourceCtx.highlightRange) {
          requestAnimationFrame(() => {
            const mark = ctxBody.querySelector<HTMLElement>(".ir-extract-highlight");
            if (mark) {
              mark.addClass("ir-extract-highlight--pulse");
              mark.scrollIntoView({ block: "center", behavior: "smooth" });
            }
          });
        }
      }
      if (cap.sourceLayout === "resizable-split") {
        this.mountContextSplitter(columns, ctxCol);
      }
    }

    this.updateHeldSpanBadge();
    this.updateSelectionPill();
    const mainCol = columns.createDiv({ cls: "ir-review-main-col" });
    const scroll = mainCol.createDiv({
      cls: "ir-review-scroll ir-review-swipe-zone",
    });

    if (mobileCompactEdit) {
      await this.renderEditor(scroll);
    } else {
      const label = reviewHeadlineLabel(slot.element, maskClozeChrome);
      const kind = reading ? "Reading" : "Review";
      scroll.createEl("div", {
        cls: "ir-review-progress",
        text: `${kind}  ·  ${label}`,
      });
      this.renderResumeChrome(scroll, slot);
      this.renderReanchorBanner(scroll, slot);

      const ancestors = ancestorChain(slot.element, this.elementsById);
      if (ancestors.length > 0) {
        scroll.createEl("div", {
          cls: "ir-review-breadcrumb",
          text: ancestors
            .map((a) => ancestorBreadcrumbLabel(a, maskClozeChrome))
            .join("  /  "),
        });
      }

      const pdfSrcPath = !maskClozeChrome ? this.pdfSourcePath(slot) : null;
      if (pdfSrcPath && !(this.editing && this.canEdit())) {
        const pdfAnchor = slot.element.anchor?.pdf;
        const pdfBm = getBookmark(this.bookmarks, slot.id);
        const pdfPage = pdfAnchor?.page ?? pdfBm?.page ?? 1;
        const locRow = scroll.createDiv({ cls: "ir-review-locator" });
        const openPdfBtn = locRow.createEl("button", {
          type: "button",
          cls: "ir-review-pdf-jump-btn",
          text: `Open PDF · page ${pdfPage}`,
          attr: {
            "aria-label": `Open source PDF at page ${pdfPage}`,
          },
        });
        openPdfBtn.addEventListener("click", () => {
          void openPdfAt(this.app, pdfSrcPath, pdfPage, pdfAnchor?.selection, {
            focus: true,
          });
        });
      }

      const slotMedia = this.mediaSelectorForSlot(slot);
      if (slotMedia && !(this.editing && this.canEdit())) {
        this.renderMediaSurface(scroll, slot, slotMedia, reading);
      }
      if (this.editing && this.canEdit()) {
        await this.renderEditor(scroll);
      } else if (
        slot.file &&
        isPdfPath(slot.file.path) &&
        !this.currentRaw.trim()
      ) {
        scroll.createEl("p", {
          cls: "ir-review-context-placeholder",
          text:
            "This topic is a PDF. Select text in the viewer and press Alt+X " +
            "to extract. Scanned pages without a text layer cannot be extracted.",
        });
      } else if (
        !(slot.file && isMediaPath(slot.file.path) && !this.currentRaw.trim())
      ) {
        // A youtube body embed would mount a second, uncontrolled player
        // (and load youtube before consent); the media surface above is
        // the only player for youtube slots.
        const bodyRaw =
          slotMedia && parseYouTubeVideoId(slotMedia.mediaPathOrUrl)
            ? removeYouTubeEmbedLines(this.currentRaw)
            : this.currentRaw;
        await this.renderBody(scroll, bodyRaw, isCloze);
      }

      if (reading) {
        this.attachDocProgress(mainCol, scroll);
      }
    }
    if (seq !== this.renderSeq) return;

    if (mobileCompactEdit) {
      resetMobileKeyboardBaseline();
      resetMobileEditLayoutBaseline();
      this.renderMobileEditDock(host);
      this.attachMobileEditResizeObserver();
      if (reading) {
        this.restoreBookmark(slot);
        void this.maybeOpenPdfSource(slot);
      }
      requestAnimationFrame(() => {
        scroll
          .querySelector<HTMLTextAreaElement>(".ir-review-textarea")
          ?.focus();
        requestAnimationFrame(() => this.adjustReviewPaneForKeyboard());
      });
      return;
    }

    const dock = host.createDiv({ cls: "ir-review-dock" });
    if (this.telemetryOpen && !maskClozeChrome) {
      this.renderTelemetrySurface(dock, slot, cap.tier);
    }
    this.touchSelectionBarEl = dock.createDiv({
      cls: "ir-review-touch-sel-bar is-hidden",
    });
    this.updateTouchSelectionBar();
    const controls = dock.createEl("div", { cls: "ir-review-controls" });
    this.renderEditSaveRecovery(controls);

    this.maybeShowSwipeCoachMark(slot);

    this.renderHubButton(controls);

    if (reading) {
      if (!compactDock) {
        this.renderPriorityRow(controls, slot);
      }
      const bar = controls.createEl("div", {
        cls: compactDock
          ? "ir-review-buttons ir-review-buttons--reading-primary"
          : "ir-review-buttons",
      });
      this.renderChildButtons(bar);
      if (compactDock) {
        const nextBtn = bar.createEl("button", {
          cls: "mod-cta ir-review-grade-btn",
        });
        this.renderGradePreviewLabel(nextBtn, this.topicNextPreview(slot));
        nextBtn.createSpan({ cls: "ir-review-grade-label", text: "Next" });
        nextBtn.addEventListener("click", () => void this.next());
        this.renderOverflowButton(bar, this.readingOverflowItems());
      } else {
        this.renderEditToggle(bar);
        const prevRead = bar.createEl("button", {
          text: this.labelWithHotkey("Previous", "["),
          cls: "ir-review-util-btn",
        });
        if (this.index === 0) prevRead.disabled = true;
        prevRead.addEventListener("click", () => void this.previous());
        const nextRead = bar.createEl("button", {
          cls: "mod-cta ir-review-grade-btn",
        });
        this.renderGradePreviewLabel(nextRead, this.topicNextPreview(slot));
        nextRead.createSpan({
          cls: "ir-review-grade-label",
          text: this.labelWithHotkey("Next", "Space"),
        });
        nextRead.addEventListener("click", () => void this.next());
        bar
          .createEl("button", {
            text: this.labelWithHotkey("Later today", "L"),
            cls: "ir-review-util-btn",
          })
          .addEventListener("click", () => void this.later());
        bar
          .createEl("button", {
            text: this.labelWithHotkey("Dismiss", "D"),
            cls: "ir-review-util-btn",
          })
          .addEventListener("click", () => void this.dismiss());
        if (this.canUndo()) {
          bar
            .createEl("button", {
              cls: "ir-review-undo ir-review-util-btn",
              text: this.undoLabel(),
            })
            .addEventListener("click", () => void this.tryUndoLast());
        }
        this.renderOverflowButton(bar, this.desktopScheduleOverflowItems());
      }
      this.restoreBookmark(slot);
      const keepCardFocus =
        Boolean(this.currentRaw.trim()) || !this.pdfSourcePath(slot);
      void this.maybeOpenPdfSource(slot).then(() => {
        if (keepCardFocus) this.ensureFocus();
      });
      if (keepCardFocus) this.ensureFocus();
      return;
    }

    if (isCloze && !this.revealed) {
      const preBar = controls.createEl("div", {
        cls: compactDock
          ? "ir-review-buttons ir-review-buttons--cloze-reveal"
          : "ir-review-buttons",
      });
      if (compactDock) {
        preBar
          .createEl("button", {
            text: "Show answer",
            cls: "mod-cta ir-review-grade-btn",
          })
          .addEventListener("click", () => {
            this.revealed = true;
            void this.renderCard();
          });
        this.renderOverflowButton(preBar, [
          {
            label: this.labelWithHotkey("Previous", "["),
            disabled: this.index === 0,
            run: () => void this.previous(),
          },
        ]);
      } else {
        const prevPre = preBar.createEl("button", {
          text: this.labelWithHotkey("Previous", "["),
          cls: "ir-review-util-btn",
        });
        if (this.index === 0) prevPre.disabled = true;
        prevPre.addEventListener("click", () => void this.previous());
        preBar
          .createEl("button", {
            text: this.labelWithHotkey("Show answer", "Space"),
            cls: "mod-cta ir-review-grade-btn",
          })
          .addEventListener("click", () => {
            this.revealed = true;
            void this.renderCard();
          });
      }
      this.ensureFocus();
      return;
    }

    if (!compactDock) {
      this.renderPriorityRow(controls, slot);
    }
    // What each grade would do, shown before the grade is given (see
    // grade-preview.ts). Empty when the element has no card yet.
    const sixPoint = this.settings.gradingScale === "sm20-6-point";
    const gradePreview = sixPoint ? null : this.itemGradePreview(slot);
    const smGradePreview = sixPoint ? this.itemSmGradePreview(slot) : null;
    const quizSuggested = this.currentSuggestedSmGrade(slot);
    const spacePolicy = isSpaceAfterReveal(this.settings.spaceAfterReveal)
      ? this.settings.spaceAfterReveal
      : "good";
    const confirmTarget = resolveSpaceConfirmGrade({
      gradingScale: sixPoint ? "sm20-6-point" : "4-point",
      spaceAfterReveal: spacePolicy,
      suggestedSmGrade: quizSuggested,
    });
    const barCls = [
      "ir-review-buttons",
      compactDock ? "ir-review-buttons--grade" : "",
      sixPoint ? "ir-review-buttons--six-point" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const bar = controls.createEl("div", { cls: barCls });
    if (compactDock) {
      if (this.editing) {
        const editRow = controls.createDiv({
          cls: "ir-review-buttons ir-review-buttons--edit-mobile",
        });
        this.renderEditToggle(editRow);
        this.renderChildButtons(editRow);
      }
      if (sixPoint) {
        for (const { smGrade, compactLabel, description, group } of SM20_SIX_POINT_GRADES) {
          const fsrsCls = smGradeToFsrsGrade(smGrade);
          const isSuggested = quizSuggested !== null && confirmTarget === smGrade;
          const btn = bar.createEl("button", {
            cls: `ir-review-grade-btn ir-review-grade-btn--${fsrsCls}${isSuggested ? " ir-review-grade-btn--suggested" : ""}`,
            attr: { "data-sm-group": group, title: description },
          });
          if (this.sessionPhase !== "drill" && !canGradeInSession(slot.id, this.gradedSlotIds)) {
            btn.disabled = true;
            btn.title = "Already graded in this session — use Undo to re-grade";
          }
          this.renderGradePreviewLabel(btn, smGradePreview?.[smGrade]);
          btn.createSpan({ cls: "ir-review-grade-label", text: compactLabel });
          btn.addEventListener("click", () => void this.grade(smGrade));
        }
      } else {
        for (const { grade, label: gLabel } of GRADES) {
          const isSuggested = quizSuggested !== null && confirmTarget === grade;
          const btn = bar.createEl("button", {
            cls: `ir-review-grade-btn ir-review-grade-btn--${grade}${isSuggested ? " ir-review-grade-btn--suggested" : ""}`,
          });
          if (this.sessionPhase !== "drill" && !canGradeInSession(slot.id, this.gradedSlotIds)) {
            btn.disabled = true;
            btn.title = "Already graded in this session — use Undo to re-grade";
          }
          this.renderGradePreviewLabel(btn, gradePreview?.[grade]);
          btn.createSpan({ cls: "ir-review-grade-label", text: gLabel });
          btn.addEventListener("click", () => void this.grade(grade));
        }
      }
      this.renderOverflowButton(bar, this.gradeOverflowItems());
    } else {
      const prevGrade = bar.createEl("button", {
        text: this.labelWithHotkey("Previous", "["),
        cls: "ir-review-util-btn",
      });
      if (this.index === 0) prevGrade.disabled = true;
      prevGrade.addEventListener("click", () => void this.previous());
      this.renderEditToggle(bar);
      if (sixPoint) {
        for (const { smGrade, label: smLabel, key, description, group } of SM20_SIX_POINT_GRADES) {
          const fsrsCls = smGradeToFsrsGrade(smGrade);
          const isConfirm = confirmTarget === smGrade;
          const isSuggested = quizSuggested !== null && isConfirm;
          const spaceHint = cap.showHotkeys && isConfirm ? ", Space" : "";
          const text = cap.showHotkeys ? `${smLabel} (${key}${spaceHint})` : smLabel;
          const btn = bar.createEl("button", {
            cls: `ir-review-grade-btn ir-review-grade-btn--${fsrsCls}${isSuggested ? " ir-review-grade-btn--suggested" : ""}`,
            attr: {
              "data-sm-group": group,
              title: isSuggested ? `Suggested from quiz — ${description}` : description,
            },
          });
          if (this.sessionPhase !== "drill" && !canGradeInSession(slot.id, this.gradedSlotIds)) {
            btn.disabled = true;
            btn.title = "Already graded in this session — use Undo to re-grade";
          }
          this.renderGradePreviewLabel(btn, smGradePreview?.[smGrade]);
          btn.createSpan({ cls: "ir-review-grade-label", text });
          btn.addEventListener("click", () => void this.grade(smGrade));
        }
      } else {
        for (const { grade, label: gLabel, key } of GRADES) {
          const isConfirm = confirmTarget === grade;
          const isSuggested = quizSuggested !== null && isConfirm;
          const spaceHint = cap.showHotkeys && isConfirm ? ", Space" : "";
          const text = cap.showHotkeys
            ? `${gLabel} (${key}${spaceHint})`
            : gLabel;
          const btn = bar.createEl("button", {
            cls: `ir-review-grade-btn ir-review-grade-btn--${grade}${isSuggested ? " ir-review-grade-btn--suggested" : ""}`,
            attr: isSuggested ? { title: "Suggested from quiz — press Space or Enter to confirm" } : {},
          });
          if (this.sessionPhase !== "drill" && !canGradeInSession(slot.id, this.gradedSlotIds)) {
            btn.disabled = true;
            btn.title = "Already graded in this session — use Undo to re-grade";
          }
          this.renderGradePreviewLabel(btn, gradePreview?.[grade]);
          btn.createSpan({ cls: "ir-review-grade-label", text });
          btn.addEventListener("click", () => void this.grade(grade));
        }
      }
      bar
        .createEl("button", {
          text: this.labelWithHotkey("Dismiss", "D"),
          cls: "ir-review-util-btn",
        })
        .addEventListener("click", () => void this.dismiss());
      if (this.canUndo()) {
        bar
          .createEl("button", {
            cls: "ir-review-undo ir-review-util-btn",
            text: this.undoLabel(),
          })
          .addEventListener("click", () => void this.tryUndoLast());
      }
      this.renderOverflowButton(bar, this.desktopScheduleOverflowItems());
    }
    this.paintFlash();
    this.ensureFocus();
  }

  /** Cards still in this session, including the current one. */
  private remainingInSession(): number {
    return this.sessionComplete
      ? 0
      : Math.max(0, this.queue.length - this.index);
  }

  /**
   * Adopt an element for rendering and refresh it only when it is already in
   * this session snapshot. Newly created children remain for the next pass.
   */
  adoptElement(el: IrElement): void {
    const slot = slotFromElement(this.app, el);
    if (!slot) return;
    this.elementsById.set(el.id, el);
    const currentId = this.current?.id;
    this.queue = refreshQueuedSlot(this.queue, slot);
    if (currentId === el.id) {
      this.loadedSlotId = null;
      void this.renderCard();
    } else {
      this.paintSessionBar();
    }
  }

  /** Refresh cached state without changing session membership or slot order. */
  refreshElementsInPlace(elements: ReadonlyMap<ElementId, IrElement>): void {
    const currentId = this.current?.id;
    for (const [id, element] of elements) {
      if (this.elementsById.has(id)) this.elementsById.set(id, element);
    }
    this.queue = this.queue.map((slot) => {
      const element = elements.get(slot.id);
      return element ? { ...slot, element } : slot;
    });
    if (currentId && elements.has(currentId)) {
      this.loadedSlotId = null;
      void this.renderCard();
    } else {
      this.paintSessionBar();
    }
  }

  async sortNow(fresh: readonly ReviewSlot[]): Promise<void> {
    if (!(await this.flushEdits())) return;
    const byId = new Map(fresh.map((slot) => [slot.id, slot]));
    for (const slot of this.queue.slice(0, this.index + 1)) byId.set(slot.id, slot);
    const ids = rebuildQueueTail(
      this.queue.map((slot) => slot.id),
      this.index,
      fresh.map((slot) => slot.id),
    );
    this.queue = ids.map((id) => byId.get(id as ElementId)).filter((slot): slot is ReviewSlot => slot !== undefined);
    this.reportSessionState();
    await this.renderCard();
  }

  /** Remove postponed cards from the current and remaining session tail. */
  removePostponed(ids: ReadonlySet<ElementId>): void {
    if (ids.size === 0 || this.sessionComplete) return;
    const currentId = this.current?.id;
    const kept = this.queue.filter((slot, i) => i < this.index || !ids.has(slot.id));
    this.queue = kept;
    if (this.index >= this.queue.length) {
      this.destroyMediaPlayers();
      this.sessionComplete = true;
      this.revealed = false;
      this.editing = false;
      this.loadedSlotId = null;
      void this.renderCard();
      return;
    }
    if (currentId && ids.has(currentId)) {
      this.destroyMediaPlayers();
      this.revealed = false;
      this.editing = false;
      this.loadedSlotId = null;
      void this.renderCard();
    } else {
      this.paintSessionBar();
    }
  }

  /** Re-paint after the host plugin mutates the session (bulk extract). */
  refreshView(): void {
    void this.renderCard();
  }

  /** Append slots not already in the session tail without synthetic reviews. */
  appendSlots(slots: readonly ReviewSlot[]): number {
    if (slots.length === 0) return 0;
    const existingIds = new Set(this.queue.map((s) => s.id));
    let added = 0;
    for (const slot of slots) {
      this.elementsById.set(slot.id, slot.element);
      if (existingIds.has(slot.id)) continue;
      existingIds.add(slot.id);
      this.queue.push(slot);
      added += 1;
    }
    if (added > 0) {
      if (this.sessionComplete && this.index < this.queue.length) {
        this.sessionComplete = false;
        void this.renderCard();
      } else {
        this.paintSessionBar();
      }
      this.reportSessionState();
    }
    return added;
  }

  /** Non-modal inline bar for JumpInterval (days or YYYY-MM-DD). */
  openJumpIntervalBar(): void {
    const slot = this.current;
    if (!slot || !this.commitJumpInterval) return;
    this.contentEl.querySelector(".ir-jump-interval-bar")?.remove();
    const dock = this.contentEl.querySelector(".ir-review-dock") ?? this.contentEl;
    const bar = createDiv({ cls: "ir-jump-interval-bar" });
    dock.prepend(bar);

    bar.createSpan({ cls: "ir-jump-interval-label", text: "Jump interval:" });
    const input = bar.createEl("input", {
      cls: "ir-jump-interval-input",
      type: "text",
      placeholder: "Days (e.g. 14) or YYYY-MM-DD",
    });
    const closeBar = () => {
      bar.remove();
      this.syncMobileEditChrome();
    };
    const submit = async () => {
      const ok = await this.commitJumpInterval!(slot.id, slot.file, input.value);
      if (ok) closeBar();
    };
    bar
      .createEl("button", { text: "Jump", cls: "mod-cta", type: "button" })
      .addEventListener("click", () => void submit());
    bar
      .createEl("button", { text: "Cancel", type: "button" })
      .addEventListener("click", () => closeBar());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeBar();
      }
    });
    input.focus();
  }

  /** Non-modal inline bar for SM-20 Advance (0 / today, or N days). */
  openAdvanceBar(): void {
    const slot = this.current;
    if (!slot || !this.commitAdvance) return;
    this.contentEl.querySelector(".ir-jump-interval-bar")?.remove();
    const dock = this.contentEl.querySelector(".ir-review-dock") ?? this.contentEl;
    const bar = createDiv({ cls: "ir-jump-interval-bar ir-advance-bar" });
    dock.prepend(bar);

    bar.createSpan({ cls: "ir-jump-interval-label", text: "Advance:" });
    const input = bar.createEl("input", {
      cls: "ir-jump-interval-input",
      type: "text",
      placeholder: "0 / today, or N days",
    });
    const closeBar = () => {
      bar.remove();
      this.syncMobileEditChrome();
    };
    const submit = async () => {
      const ok = await this.commitAdvance!([slot.id], input.value);
      if (ok) closeBar();
    };
    bar
      .createEl("button", { text: "Advance", cls: "mod-cta", type: "button" })
      .addEventListener("click", () => void submit());
    bar
      .createEl("button", { text: "Cancel", type: "button" })
      .addEventListener("click", () => closeBar());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeBar();
      }
    });
    input.focus();
  }

  /**
   * Adopt a new review session in place when a review leaf is already open,
   * avoiding detaching the sole tab in the workspace.
   */
  async adoptSession(session: {
    queue: ReviewSlot[];
    elementsById: Map<ElementId, IrElement>;
    isNeural?: boolean;
    phase?: SessionBarPhase;
    emptyVault?: boolean;
    nothingDue?: UpcomingLoad;
  }): Promise<void> {
    this.captureBookmark();
    await this.persistMediaResumeIfChanged(this.current);
    await this.flushEdits();
    if (this.bookmarksLoaded) {
      await this.persistBookmarks();
    }
    this.destroyMediaPlayers();
    this.teardownLiveEditorSync();
    this.queue = session.queue;
    this.elementsById = session.elementsById;
    this.isNeural = session.isNeural ?? false;
    this.sessionPhase = session.phase ?? (this.isNeural ? "neural" : "due");
    this.emptyVault = session.emptyVault ?? false;
    this.nothingDue = session.nothingDue ?? null;
    this.emptyCollectionRestore = false;
    this.index = 0;
    this.revealed = false;
    this.editing = false;
    this.editSaveError = null;
    this.loadedSlotId = null;
    this.sessionComplete = false;
    this.neuralEndedEarly = false;
    this.lastReversible = null;
    this.preDrillUndoSnapshot = null;
    this.gradedSlotIds.clear();
    this.advancedSlotIds.clear();
    this.processedSlotIds.clear();
    this.skippedSlotIds.clear();
    this.drillEnqueuedByGrade.clear();
    this.resumeFromTop.clear();
    this.mediaExternalStreamApproved.clear();
    this.pendingEditSelection = null;
    this.clickToEditCaret = null;
    this.skipBookmarkCursor = false;
    this.sessionSeedLabel = this.queue[0]
      ? labelFor(this.queue[0].element)
      : "";
    const bookmarkLoad = await this.ledger.loadBookmarksResult();
    this.bookmarks = bookmarkLoad.bookmarks;
    this.bookmarksLoaded = bookmarkLoad.ok;
    if (!bookmarkLoad.ok) {
      new Notice(
        "Incremental Reading: could not read saved reading positions; bookmark updates are paused for this session to avoid overwriting .ir/bookmarks.json.",
      );
    }
    this.contentEl.focus();
    diagnostics.action("review", "review.session", {
      phase: this.sessionPhase,
      queue: this.queue.length,
      empty: this.emptyVault,
      nothingDue: Boolean(this.nothingDue),
    });
    await this.renderCard();
  }

  /** Coarse, privacy-safe snapshot of the active review session for bug reports. */
  getDiagnosticState(): BugReportReviewSessionMeta {
    return {
      phase: this.sessionPhase,
      ...(this.current ? { cardType: this.current.element.type } : {}),
      editing: this.editing,
      revealed: this.revealed,
      sessionComplete: this.sessionComplete,
      queueLength: this.queue.length,
      cursor: this.index,
    };
  }

  /**
   * Jump the session cursor to `id` if that card is in this queue.
   * Used by the element tree's click policy.
   */
  jumpToElement(id: ElementId): boolean {
    const i = this.queue.findIndex((s) => s.id === id);
    if (i < 0) return false;
    if (i === this.index && !this.sessionComplete) return true;
    void (async () => {
      if (!(await this.flushEdits())) return;
      void this.persistBookmarks();
      this.index = i;
      this.revealed = false;
      this.editing = false;
      this.loadedSlotId = null;
      this.sessionComplete = false;
      void this.renderCard();
    })();
    return true;
  }

  private paintSessionBar(): void {
    const bar = this.sessionBarEl;
    if (!bar) return;
    bar.empty();
    const remaining = this.remainingInSession();
    const donePct =
      this.queue.length === 0
        ? 100
        : Math.round((this.index / this.queue.length) * 100);
    const pct = this.sessionComplete ? 100 : donePct;

    // Idle panes (no collection / nothing due) get their own chip + label so
    // the bar never reads "0 left" as if a session were running.
    const idleChip = this.isEmptyCollection()
      ? "IR"
      : this.nothingDue && !this.current
        ? "Clear"
        : null;
    const idleLabel = this.isEmptyCollection()
      ? "No topics yet"
      : this.nothingDue && !this.current
        ? "Nothing due"
        : null;
    const idleAria = this.isEmptyCollection()
      ? "No Incremental Reading topics yet"
      : this.nothingDue && !this.current
        ? "Nothing due for review right now"
        : null;

    const row = bar.createDiv({ cls: "ir-review-session-row" });
    const modeText =
      this.sessionPhase === "drill"
        ? `Final Drill (${remaining} left)`
        : this.sessionPhase === "branch"
          ? "via branch"
          : this.sessionPhase === "subset"
            ? "via subset"
            : this.sessionPhase === "search"
              ? "via search"
              : this.isNeural
                ? "Neural"
                : "Due";
    const chipMod =
      this.sessionPhase === "drill"
        ? "ir-review-mode-chip--drill"
        : this.sessionPhase === "branch" ||
            this.sessionPhase === "subset" ||
            this.sessionPhase === "search"
          ? "ir-review-mode-chip--provenance"
          : this.isNeural
            ? "ir-review-mode-chip--neural"
            : "ir-review-mode-chip--due";
    const chip = row.createSpan({
      cls: `ir-review-mode-chip ${chipMod}`,
      text: idleChip ?? (this.sessionComplete ? "Done" : modeText),
    });
    chip.setAttr("aria-hidden", "true");
    if (this.isNeural && !this.emptyVault && !this.sessionComplete) {
      const dueBtn = row.createEl("button", {
        cls: `ir-review-neural-due-chip${this.settings.neuralDueOnly ? " is-active" : ""}`,
        text: "Due today",
        attr: {
          type: "button",
          "aria-pressed": String(this.settings.neuralDueOnly),
          title: "Filter remaining Neural queue to elements due today",
        },
      });
      dueBtn.addEventListener("click", () => void this.toggleNeuralDueOnly());
    }
    row.createSpan({
      cls: "ir-review-session-label",
      text:
        idleLabel ??
        (this.sessionComplete
          ? this.neuralEndedEarly
            ? "Neural session ended"
            : "Session complete"
          : (this.isNeural || this.sessionPhase === "branch") && this.sessionSeedLabel
            ? `${remaining} left · ${this.sessionSeedLabel}`
            : `${remaining} left`),
    });
    bar.setAttr(
      "aria-label",
      idleAria ??
        sessionBarLabel({
            done: this.sessionComplete,
            isNeural: this.isNeural,
            remaining,
            seedLabel:
              this.isNeural || this.sessionPhase === "branch"
                ? this.sessionSeedLabel
                : undefined,
            phase: this.sessionPhase,
          }),
    );
    const cap = this.capability;
    const compactDockForBar = shouldUseCompactReviewDock(
      cap.tier,
      Platform.isMobile,
    );
    if (
      compactDockForBar &&
      this.current &&
      !this.sessionComplete
    ) {
      const slot = this.current;
      const isUnrevealedCloze =
        !this.isReading(slot) &&
        this.isClozeLike(this.currentRaw) &&
        !this.revealed;
      if (!isUnrevealedCloze && (this.commitPriority || this.commitPriorityPreview)) {
        const rank =
          [...this.elementsById.values()]
            .filter((e) => !e.dismissed)
            .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
            .findIndex((element) => element.id === slot.id) + 1;
        const priChip = row.createEl("button", {
          cls: "ir-review-session-priority",
          type: "button",
          text: `#${Math.max(1, rank)} · P${Math.round(slot.element.priority)}`,
          attr: {
            "aria-label": `Priority ${formatPriority(slot.element.priority)} (tap to adjust)`,
          },
        });
        priChip.addEventListener("click", () =>
          this.openPriorityEditor(priChip, bar, slot),
        );
      }
    }
    if (this.hasSourceContext && !this.sessionComplete) {
      const isOpen =
        cap.sourceLayout === "sheet"
          ? this.mobileSourceExpanded
          : this.desktopSourceExpanded;
      if (cap.sourceLayout !== "resizable-split" || !isOpen) {
        const btn = row.createEl("button", {
          cls: "ir-review-session-source",
          type: "button",
          text: isOpen ? "Hide source" : "Source",
        });
        btn.setAttr("aria-expanded", isOpen ? "true" : "false");
        btn.addEventListener("click", () => {
          if (cap.sourceLayout === "sheet") {
            this.mobileSourceExpanded = !this.mobileSourceExpanded;
          } else {
            this.desktopSourceExpanded = !this.desktopSourceExpanded;
          }
          void this.renderCard();
        });
      }
    }

    if (this.current && !this.sessionComplete) {
      const infoBtn = row.createEl("button", {
        cls: `ir-review-session-info${this.telemetryOpen ? " is-active" : ""}`,
        type: "button",
        text: this.labelWithHotkey("Info", "I"),
        attr: {
          "aria-expanded": this.telemetryOpen ? "true" : "false",
          "aria-label": "Toggle element scheduling telemetry (I)",
        },
      });
      infoBtn.addEventListener("click", () => {
        this.telemetryOpen = !this.telemetryOpen;
        void this.renderCard();
      });
    }

    if (this.isNeural && !this.sessionComplete) {
      const via = this.current?.neuralVia;
      if (via) {
        const fromEl = this.elementsById.get(via.fromId as ElementId);
        const fromLabel = fromEl ? labelFor(fromEl) : via.fromId;
        bar.createDiv({
          cls: "ir-review-neural-via",
          text: neuralViaLabel(via, fromLabel),
        });
      }
    }

    const track = bar.createDiv({ cls: "ir-review-session-track" });
    const segments = computeSessionTrackSegments({
      done: this.sessionComplete,
      phase: this.sessionPhase,
      index: this.index,
      queueLength: this.queue.length,
      drillPendingCount: this.drillEnqueuedByGrade.size,
    });
    const fill = track.createDiv({ cls: "ir-review-session-fill" });
    fill.style.width = `${this.sessionPhase === "drill" ? 0 : segments.primaryPct}%`;
    if (segments.drillPct > 0 || this.sessionPhase === "drill") {
      const drillFill = track.createDiv({
        cls: "ir-review-session-fill ir-review-session-fill--drill",
      });
      drillFill.style.width = `${this.sessionPhase === "drill" ? pct : segments.drillPct}%`;
    }
  }

  private endNeuralMode(): void {
    void (async () => {
      if (!(await this.flushEdits())) return;
      this.neuralEndedEarly = true;
      this.sessionComplete = true;
      this.editing = false;
      void this.persistBookmarks();
      void this.renderCard();
    })();
  }

  /**
   * First run: nothing is in the collection yet.
   *
   * This is the screen a brand-new user reaches from the ribbon icon, and
   * it used to be two sentences and a Close button, which assumes they
   * already know what Alt+T does. Numbered steps and a way into the help
   * panel, so the first screen can teach the loop instead of naming keys.
   */
  private renderEmptyCollection(host: HTMLElement): void {
    const scroll = host.createDiv({ cls: "ir-review-scroll" });
    scroll.createEl("h3", { text: "Nothing in Incremental Reading yet" });
    scroll.createEl("p", {
      text: "Incremental reading means reading a little of many things over time, pulling out the parts that matter, and turning the keepers into items.",
    });

    const steps = scroll.createEl("ol", { cls: "ir-review-steps" });
    steps.createEl("li", {
      text: "Open a note you want to read and press Alt+T to mark it a topic.",
    });
    steps.createEl("li", {
      text: "Press Alt+R to start a review pass. Read a bit, then move on.",
    });
    steps.createEl("li", {
      text: "Select a sentence worth keeping and press Alt+X to extract it, or Alt+Z to turn it into a cloze item.",
    });

    scroll.createEl("p", {
      cls: "ir-review-complete-hint",
      text: "Escape or Close leaves this tab.",
    });

    const row = scroll.createDiv({ cls: "ir-review-buttons" });
    if (this.openHelpFromIdlePane) {
      row
        .createEl("button", {
          text: "All shortcuts (Alt+H)",
          cls: "mod-cta",
        })
        .addEventListener("click", () => this.openHelpFromIdlePane?.());
    }
    row
      .createEl("button", {
        text: "Close",
        cls: this.openHelpFromIdlePane ? "" : "mod-cta",
      })
      .addEventListener("click", () => this.leaf.detach());
  }

  /**
   * Nothing is due right now, but the collection is not empty.
   *
   * This used to be a Notice and an early return, which answered "why did
   * nothing happen" but not "when do I come back" — the question the user
   * actually has. Panel, not modal (UI commitment #6), and the tab stays
   * open so Alt+R is not a dead keystroke.
   *
   * Deliberately not here: an ahead-of-schedule queue. Pulling future
   * cards forward is a scheduler decision with its own semantics, not a
   * consolation prize for an empty queue.
   */
  private advanceBatchLimit(): number {
    const ceiling = this.settings.mercyCeiling;
    return Number.isFinite(ceiling) && ceiling > 0 ? Math.trunc(ceiling) : 50;
  }

  public async advanceNextFutureBatch(): Promise<boolean> {
    if (!this.commitAdvance) return false;
    const batch = selectSoonestFutureBatch(
      this.elementsById.values(),
      Date.now(),
      this.advanceBatchLimit(),
    );
    if (batch.selectedIds.length === 0) {
      new Notice("Incremental Reading: no future-scheduled elements to advance.");
      return false;
    }
    const ok = await this.commitAdvance(batch.selectedIds, "0");
    if (ok) {
      this.startOutstandingDue?.();
    }
    return ok;
  }

  private renderNothingDue(host: HTMLElement, info: UpcomingLoad): void {
    const scroll = host.createDiv({ cls: "ir-review-scroll" });
    scroll.createEl("h3", { text: "Nothing due right now" });

    if (info.nextDueMs !== undefined) {
      scroll.createEl("p", {
        text: `Next up: ${describeNextDue(info.nextDueMs, Date.now())}.`,
      });
    } else {
      scroll.createEl("p", {
        text: "Nothing is scheduled ahead either. Extract something, or restore a dismissed element from the tree.",
      });
    }

    if (info.dueTomorrow > 0 || info.due7d > 0) {
      const parts: string[] = [];
      if (info.dueTomorrow > 0) {
        parts.push(
          info.dueTomorrow === 1
            ? "1 due tomorrow"
            : `${info.dueTomorrow} due tomorrow`,
        );
      }
      if (info.due7d > 0) {
        parts.push(`${info.due7d} in the next 7 days`);
      }
      scroll.createEl("p", {
        cls: "ir-review-complete-hint",
        text: parts.join(" · "),
      });
    }

    scroll.createEl("p", {
      cls: "ir-review-complete-hint",
      text: "Escape or Close leaves this tab.",
    });

    const futureBatch = this.commitAdvance
      ? selectSoonestFutureBatch(
          this.elementsById.values(),
          Date.now(),
          this.advanceBatchLimit(),
        )
      : { selectedIds: [], totalFutureCount: 0 };
    const canAdvanceBatch = futureBatch.selectedIds.length > 0;

    const row = scroll.createDiv({ cls: "ir-review-buttons" });
    if (canAdvanceBatch) {
      row
        .createEl("button", {
          text: `Advance next ${futureBatch.selectedIds.length} due soonest (Alt+Shift+A)`,
          cls: "mod-cta",
        })
        .addEventListener("click", () => {
          void this.advanceNextFutureBatch();
        });
    }
    row
      .createEl("button", {
        text: "Open Collection (Alt+I)",
        cls: canAdvanceBatch ? "" : "mod-cta",
      })
      .addEventListener("click", () => this.openTreeFromIdlePane?.());
    row
      .createEl("button", { text: "Close" })
      .addEventListener("click", () => this.leaf.detach());
  }

  private renderSessionComplete(host: HTMLElement): void {
    const scroll = host.createDiv({ cls: "ir-review-scroll" });
    const neural = this.isNeural;
    scroll.createEl("h3", {
      text: this.neuralEndedEarly ? "Neural session ended" : "Session complete",
    });
    // The dock (and its flash line) is gone on this screen, so carry the last
    // confirmation here instead of dropping it.
    if (this.pendingFlash) {
      const done = scroll.createDiv({ cls: "ir-review-flash" });
      done.setAttr("role", "status");
      done.createSpan({ cls: "ir-review-flash-text", text: this.pendingFlash });
      if (this.pendingFlashUndo && this.canUndo()) {
        const undoBtn = done.createEl("button", {
          cls: "ir-review-flash-undo",
          type: "button",
          text: "Undo",
        });
        undoBtn.addEventListener("click", () => {
          this.pendingFlash = null;
          this.pendingFlashUndo = false;
          void this.tryUndoLast();
        });
      }
    }
    if (!this.neuralEndedEarly) {
      const n = this.queue.length;
      scroll.createEl("p", {
        text:
          n === 1
            ? "You finished 1 element in this pass."
            : `You finished ${n} elements in this pass.`,
      });
    }
    scroll.createEl("p", {
      cls: "ir-review-complete-hint",
      text: neural
        ? "Start outstanding (Alt+R) for today's due queue. Escape or Close leaves this tab."
        : "Alt+R starts remaining due · Alt+Shift+A advances next batch · Escape leaves this tab.",
    });
    const futureBatch =
      !neural && this.commitAdvance
        ? selectSoonestFutureBatch(
            this.elementsById.values(),
            Date.now(),
            this.advanceBatchLimit(),
          )
        : { selectedIds: [], totalFutureCount: 0 };
    const canAdvanceBatch = futureBatch.selectedIds.length > 0;
    const row = scroll.createDiv({ cls: "ir-review-buttons" });
    if (neural && this.startOutstandingDue) {
      row
        .createEl("button", {
          text: "Start outstanding (Alt+R)",
          cls: "mod-cta",
        })
        .addEventListener("click", () => this.startOutstandingDue?.());
    } else if (canAdvanceBatch) {
      row
        .createEl("button", {
          text: `Advance next ${futureBatch.selectedIds.length} due soonest (Alt+Shift+A)`,
          cls: "mod-cta",
        })
        .addEventListener("click", () => {
          void this.advanceNextFutureBatch();
        });
    }
    row
      .createEl("button", {
        text: "Close",
        cls:
          (neural && this.startOutstandingDue) || canAdvanceBatch
            ? ""
            : "mod-cta",
      })
      .addEventListener("click", () => this.leaf.detach());
  }

  /**
   * Build the youtube player adapter for one media surface. The iframe
   * is created only here — after the per-card consent click — with a
   * src built from the validated video ID, and the returned adapter's
   * destroy() removes the message listener and polling timer with it.
   */
  private createYouTubePlayerAdapter(args: {
    parent: HTMLElement;
    host: HTMLElement;
    videoId: string;
    startSec: number;
    media: MediaAnchorSelector;
    applyDuration: (durationSec: number) => void;
  }): MediaPlayerAdapter {
    const iframeAttrs = buildYouTubeIframeAttrs(args.videoId, {
      startSec: args.startSec,
    });
    const origin = new URL(iframeAttrs.src).origin;
    const iframe = args.host.createEl("iframe", {
      cls: "ir-review-media-iframe",
      attr: iframeAttrs,
    }) as HTMLIFrameElement;

    const errorEl = args.parent.createDiv({
      cls: "ir-review-context-placeholder ir-review-media-error",
    });
    errorEl.style.display = "none";
    const showError = (detail: string): void => {
      errorEl.setText(
        `YouTube player unavailable ${detail} — the video may have been removed or embedding disabled.`,
      );
      errorEl.style.display = "";
      // Clip controls are meaningless without a playable player; hide
      // them rather than letting them fail confusingly on click.
      for (const selector of [
        ".ir-review-media-actions",
        ".ir-review-media-note-input",
      ]) {
        const el = args.parent.querySelector<HTMLElement>(selector);
        if (el) el.style.display = "none";
      }
    };

    let readyTimer: number | undefined;
    // Posts before the embed navigation commits are lost and log
    // target-origin errors in the console; hold them until load, which
    // also fires the first handshake. The client's interval is the
    // backstop if a load event is ever missed.
    let iframeLoaded = false;
    const client = new YouTubePlayerClient({
      origin,
      isSource: (source) => source === iframe.contentWindow,
      post: (message) => {
        if (!iframeLoaded) return;
        try {
          iframe.contentWindow?.postMessage(message, origin);
        } catch {
          /* window between navigations: the handshake interval retries */
        }
      },
      subscribe: (handler) => {
        const listener = (event: MessageEvent): void => {
          handler({ origin: event.origin, data: event.data, source: event.source });
        };
        window.addEventListener("message", listener);
        return () => window.removeEventListener("message", listener);
      },
      onReady: () => {
        if (readyTimer !== undefined) window.clearTimeout(readyTimer);
        args.applyDuration(client.getDuration());
      },
      onStateChange: () => {
        args.applyDuration(client.getDuration());
      },
      onInfo: () => {
        if (readyTimer !== undefined) window.clearTimeout(readyTimer);
        args.applyDuration(client.getDuration());
      },
      onError: (code) => {
        if (readyTimer !== undefined) window.clearTimeout(readyTimer);
        showError(typeof code === "number" ? `(error ${code})` : "");
      },
    });
    iframe.addEventListener("load", () => {
      iframeLoaded = true;
      client.requestHandshake();
    });
    readyTimer = window.setTimeout(() => {
      if (!client.isReady()) showError("(timed out)");
    }, 10_000);

    let stoppedAtEnd = false;
    const pollTimer = window.setInterval(() => {
      if (!client.isReady()) return;
      args.applyDuration(client.getDuration());
      client.requestInfo();
      const stopSec = args.media.stopSec;
      if (stopSec !== undefined) {
        const nowSec = client.getCurrentTime();
        if (nowSec >= stopSec && !stoppedAtEnd) {
          stoppedAtEnd = true;
          client.pause();
          client.seekTo(stopSec);
        } else if (nowSec < stopSec - 0.5) {
          stoppedAtEnd = false;
        }
      }
    }, 250);

    return {
      getCurrentTime: () => client.getCurrentTime(),
      getDuration: () => client.getDuration(),
      seekTo: (seconds) => client.seekTo(seconds),
      play: () => client.play(),
      pause: () => client.pause(),
      destroy: () => {
        window.clearInterval(pollTimer);
        if (readyTimer !== undefined) window.clearTimeout(readyTimer);
        client.destroy();
      },
    };
  }

  private renderMediaSurface(
    parent: HTMLElement,
    slot: ReviewSlot,
    media: MediaAnchorSelector,
    interactiveExtract: boolean,
  ): void {
    const wrap = parent.createDiv({ cls: "ir-review-media-player" });
    const header = wrap.createDiv({ cls: "ir-review-media-header" });
    header.createSpan({
      cls: "ir-review-media-range",
      text: `Clip ${formatMediaClipRangeLabel(media)} · Resume ${formatMediaTimestamp(media.resumeSec)}`,
    });

    const isExternal = isExternalMediaRef(media.mediaPathOrUrl);
    let srcUrl: string | null = null;
    if (!isExternal) {
      const af = this.app.vault.getAbstractFileByPath(media.mediaPathOrUrl);
      if (af instanceof TFile) {
        srcUrl = this.app.vault.getResourcePath(af);
      }
    } else if (this.mediaExternalStreamApproved.has(slot.id)) {
      srcUrl = media.mediaPathOrUrl;
    }

    if (!srcUrl) {
      if (isExternal) {
        const shownUrl =
          media.mediaPathOrUrl.length > 120
            ? `${media.mediaPathOrUrl.slice(0, 117)}…`
            : media.mediaPathOrUrl;
        const consent = wrap.createDiv({ cls: "ir-review-media-consent" });
        consent.createEl("p", {
          cls: "ir-review-context-placeholder",
          text: `External media stream (${shownUrl}) — kept offline until you explicitly start playback.`,
        });
        const loadBtn = consent.createEl("button", {
          type: "button",
          cls: "mod-cta",
          text: "Load external media stream",
        });
        loadBtn.addEventListener("click", () => {
          this.mediaExternalStreamApproved.add(slot.id);
          void this.renderCard();
        });
      } else {
        wrap.createEl("p", {
          cls: "ir-review-context-placeholder",
          text: `Media file "${media.mediaPathOrUrl}" was not found in the vault.`,
        });
      }
      return;
    }

    const playerHost = wrap.createDiv({ cls: "ir-review-media-host" });
    const timeline = wrap.createDiv({ cls: "ir-review-media-timeline" });
    const clipWindowEl = timeline.createDiv({ cls: "ir-review-media-window" });
    const siblingClips = Array.from(this.elementsById.values()).filter(
      (el) =>
        !el.dismissed &&
        el.id !== slot.id &&
        el.anchor?.media?.mediaPathOrUrl === media.mediaPathOrUrl &&
        el.anchor?.media?.stopSec !== undefined,
    );

    const targetStartSec = (): number =>
      this.resumeFromTop.has(slot.id)
        ? media.startSec
        : media.resumeSec > media.startSec
          ? media.resumeSec
          : media.startSec;

    let durationApplied = false;
    const applyDuration = (dur: number): void => {
      if (durationApplied || !Number.isFinite(dur) || dur <= 0) return;
      durationApplied = true;
      const leftPct = Math.min(100, Math.max(0, (media.startSec / dur) * 100));
      const endSec = media.stopSec !== undefined ? Math.min(dur, media.stopSec) : dur;
      const widthPct = Math.max(1, ((endSec - media.startSec) / dur) * 100);
      clipWindowEl.style.left = `${leftPct}%`;
      clipWindowEl.style.width = `${Math.min(100 - leftPct, widthPct)}%`;
      for (const sib of siblingClips) {
        const sm = sib.anchor!.media!;
        const mEl = timeline.createDiv({
          cls: "ir-review-media-sibling-mark",
          attr: { title: `Extracted clip ${formatMediaClipRangeLabel(sm)}` },
        });
        const sLeft = Math.min(100, Math.max(0, (sm.startSec / dur) * 100));
        const sWidth = Math.max(1, (((sm.stopSec ?? sm.startSec) - sm.startSec) / dur) * 100);
        mEl.style.left = `${sLeft}%`;
        mEl.style.width = `${Math.min(100 - sLeft, sWidth)}%`;
      }
    };

    const youtubeId = isExternal
      ? parseYouTubeVideoId(media.mediaPathOrUrl)
      : null;
    let adapter: MediaPlayerAdapter;
    if (youtubeId) {
      adapter = this.trackMediaPlayer(
        this.createYouTubePlayerAdapter({
          parent: wrap,
          host: playerHost,
          videoId: youtubeId,
          startSec: targetStartSec(),
          media,
          applyDuration,
        }),
      );
    } else {
      const player = playerHost.createEl(
        isVideoPath(media.mediaPathOrUrl) ? "video" : "audio",
        {
          cls: "ir-review-media-el",
          attr: { controls: "true", preload: "metadata" },
        },
      ) as HTMLMediaElement;
      player.src = srcUrl;
      adapter = this.trackMediaPlayer(new LocalMediaPlayerAdapter(player));
      player.addEventListener("loadedmetadata", () => {
        const targetStart = targetStartSec();
        if (Number.isFinite(targetStart) && targetStart > 0) {
          adapter.seekTo(targetStart);
        }
        applyDuration(player.duration);
      });
      player.addEventListener("timeupdate", () => {
        if (media.stopSec !== undefined && player.currentTime >= media.stopSec) {
          adapter.pause();
          adapter.seekTo(media.stopSec);
        }
      });
    }
    if (interactiveExtract) {
      this.activeMediaPlayer = adapter;
    }

    if (!interactiveExtract) return;

    const controls = wrap.createDiv({ cls: "ir-review-media-actions" });
    const draftBadge = controls.createSpan({
      cls: "ir-review-media-draft",
      text: this.formatMediaDraftLabel(media),
    });

    const markInBtn = controls.createEl("button", {
      type: "button",
      cls: "ir-review-util-btn",
      text: "Set Start",
    });
    markInBtn.addEventListener("click", () => {
      this.mediaDraftStartSec = Math.max(media.startSec, adapter.getCurrentTime() || 0);
      draftBadge.setText(this.formatMediaDraftLabel(media));
    });

    const markOutBtn = controls.createEl("button", {
      type: "button",
      cls: "ir-review-util-btn",
      text: "Set Stop",
    });
    markOutBtn.addEventListener("click", () => {
      this.mediaDraftStopSec = adapter.getCurrentTime() || 0;
      draftBadge.setText(this.formatMediaDraftLabel(media));
    });

    const replayBtn = controls.createEl("button", {
      type: "button",
      cls: "ir-review-util-btn",
      text: "From clip start",
    });
    replayBtn.addEventListener("click", () => {
      adapter.seekTo(media.startSec);
      adapter.play();
    });

    const noteInput = wrap.createEl("input", {
      type: "text",
      cls: "ir-review-media-note-input",
      attr: {
        placeholder: "Optional clip note / transcript summary before Alt+X…",
      },
    });

    const extractClipBtn = controls.createEl("button", {
      type: "button",
      cls: "mod-cta ir-review-util-btn",
      text: "Extract Clip (Alt+X)",
    });
    extractClipBtn.addEventListener("click", () => {
      void this.extractMediaClipFromSlot(slot, media, noteInput.value);
    });
  }

  private formatMediaDraftLabel(media: MediaAnchorSelector): string {
    const s =
      this.mediaDraftStartSec !== null
        ? formatMediaTimestamp(this.mediaDraftStartSec)
        : formatMediaTimestamp(media.resumeSec);
    const e =
      this.mediaDraftStopSec !== null
        ? formatMediaTimestamp(this.mediaDraftStopSec)
        : "now";
    return `Range: ${s} → ${e}`;
  }

  private async extractMediaClipFromSlot(
    slot: ReviewSlot,
    media: MediaAnchorSelector,
    noteText = "",
    opts?: { priorityOverride?: number; silent?: boolean },
  ): Promise<IrElement | undefined> {
    const curSec = this.activeMediaPlayer?.getCurrentTime() ?? this.mediaDraftStopSec ?? 0;
    const bounds = resolveClipBounds({
      currentTimeSec: curSec,
      draftStartSec: this.mediaDraftStartSec,
      draftStopSec: this.mediaDraftStopSec,
      parentMedia: media,
    });
    if (!bounds) {
      new Notice(
        "Incremental Reading: play forward or click Set Start and Set Stop so clip end is after start.",
      );
      return undefined;
    }
    const now = Date.now();
    const device = await this.ledger.getDeviceId();
    const elementId = newElementId();
    const sourcePath =
      slot.element.anchor?.sourcePath ?? slot.file?.path ?? media.mediaPathOrUrl;
    const approxChars = Math.max(80, Math.round((bounds.stopSec - bounds.startSec) * 12));
    const { childSchedule, childPriority, parentAFactorAfter } =
      this.prepareExtractScheduleAndPriority(
        slot,
        approxChars,
        now,
        opts?.priorityOverride,
      );
    const ev = buildMediaExtractEvent({
      sourcePath,
      mediaPathOrUrl: media.mediaPathOrUrl,
      startSec: bounds.startSec,
      stopSec: bounds.stopSec,
      note: noteText,
      parentId: slot.id,
      priority: childPriority,
      elementId,
      eventId: newEventId(),
      device,
      lamport: await this.allocLamport(now),
      now,
      schedule: childSchedule,
      placement: buildPriorityPlacement(
        this.elementsById.values(),
        elementId,
        childPriority,
      ),
    });
    await this.ledger.appendEvent(ev);
    const created = ev.payload.element as IrElement;
    this.dirtyElementIds.add(created.id);
    this.elementsById.set(created.id, created);
    await this.decaySlotParentAFactor(slot, parentAFactorAfter);

    // Advance parent resumeSec to the end of the extracted clip
    if (slot.element.anchor?.media) {
      const resumeEv = buildMediaResumedEvent({
        elementId: slot.id,
        resumeSec: bounds.stopSec,
        eventId: newEventId(),
        device,
        lamport: await this.allocLamport(now + 1),
        now: now + 1,
      });
      await this.ledger.appendEvent(resumeEv);
      slot.element = {
        ...slot.element,
        anchor: {
          ...slot.element.anchor,
          media: { ...slot.element.anchor.media, resumeSec: bounds.stopSec },
        },
      };
      this.elementsById.set(slot.id, slot.element);
    }

    this.mediaDraftStartSec = null;
    this.mediaDraftStopSec = null;
    this.adoptElement(created);
    if (!opts?.silent) {
      this.flash(
        `Clip ${formatMediaTimestamp(bounds.startSec)}–${formatMediaTimestamp(bounds.stopSec)} extracted · ${this.remainingInSession()} left`,
      );
    }
    this.onChange?.();
    await this.renderCard();
    return created;
  }

  private renderResumeChrome(parent: HTMLElement, slot: ReviewSlot): void {
    if (!this.isReading(slot)) return;
    if (this.resumeFromTop.has(slot.id)) return;
    const bm = getBookmark(this.bookmarks, slot.id);
    if (!bm || (bm.scrollTop <= 0 && bm.line <= 0 && !(bm.progress && bm.progress > 0.02))) return;
    const row = parent.createDiv({ cls: "ir-review-resume" });
    row.createSpan({
      cls: "ir-review-resume-msg",
      text: "Resumed from last time",
    });
    row
      .createEl("button", {
        cls: "ir-review-resume-btn",
        type: "button",
        text: "From the top",
      })
      .addEventListener("click", () => {
        this.resumeFromTop.add(slot.id);
        const scroll = this.contentEl.querySelector<HTMLElement>(
          ".ir-review-main-col .ir-review-scroll",
        );
        if (scroll) scroll.scrollTop = 0;
        this.liveEditor?.setScrollProgress(0);
        const ta = this.contentEl.querySelector<HTMLTextAreaElement>(
          ".ir-review-textarea",
        );
        if (ta) {
          ta.setSelectionRange(0, 0);
          ta.scrollTop = 0;
        }
        const prev = getBookmark(this.bookmarks, slot.id);
        this.bookmarks = setBookmark(this.bookmarks, {
          elementId: slot.id,
          line: 0,
          ch: 0,
          scrollTop: 0,
          progress: 0,
          updatedAt: Date.now(),
          ...(prev?.page != null ? { page: prev.page } : {}),
        });
        row.remove();
      });
  }

  private renderReanchorBanner(parent: HTMLElement, slot: ReviewSlot): void {
    if (!shouldShowReanchorBanner(slot.element.anchorState)) return;
    const detached = slot.element.anchorState === "detached";
    const banner = parent.createDiv({
      cls: detached
        ? "ir-review-reanchor-banner ir-review-reanchor-banner--detached"
        : "ir-review-reanchor-banner",
    });
    banner.createSpan({
      cls: "ir-review-reanchor-msg",
      text: detached
        ? "Source is gone. This extract survives on stored text."
        : "This extract’s place in the source has drifted.",
    });
    const actions = banner.createDiv({ cls: "ir-review-reanchor-actions" });
    if (!detached && this.commitReanchor) {
      actions
        .createEl("button", {
          cls: "mod-cta",
          type: "button",
          text: "Re-anchor",
        })
        .addEventListener("click", () => {
          void (async () => {
            const ok = await this.commitReanchor!(slot.id, slot.element);
            if (!ok) {
              new Notice("Could not re-anchor: text not found in source.");
              return;
            }
            const state = await this.ledger.load();
            const updated = state.elements.get(slot.id);
            if (updated) {
              slot.element = updated;
              this.elementsById.set(slot.id, updated);
            }
            this.flash("Anchor repaired");
            void this.renderCard();
          })();
        });
    }
    if (!detached && this.commitDetachAnchor) {
      actions
        .createEl("button", { type: "button", text: "Detach" })
        .addEventListener("click", () => {
          void (async () => {
            await this.commitDetachAnchor!(slot.id, slot.element);
            const state = await this.ledger.load();
            const updated = state.elements.get(slot.id);
            if (updated) {
              slot.element = updated;
              this.elementsById.set(slot.id, updated);
            }
            void this.renderCard();
          })();
        });
    }
    const sourcePath = slot.element.anchor?.sourcePath;
    if (sourcePath) {
      actions
        .createEl("button", { type: "button", text: "Open source" })
        .addEventListener("click", () => {
          const file = this.app.vault.getAbstractFileByPath(sourcePath);
          if (!(file instanceof TFile)) {
            new Notice(`Incremental Reading: source "${sourcePath}" not found.`);
            return;
          }
          if (isPdfPath(sourcePath)) {
            const pdf = slot.element.anchor?.pdf;
            void openPdfAt(
              this.app,
              sourcePath,
              pdf?.page ?? 1,
              pdf?.selection,
            );
            return;
          }
          void this.app.workspace.getLeaf(false).openFile(file);
        });
    }
  }

  /**
   * One-line success feedback in the review dock. Notices are reserved
   * for failures the user has to act on.
   */
  private flash(text: string, opts?: { showUndo?: boolean }): void {
    this.pendingFlash = text;
    this.pendingFlashUndo = Boolean(opts?.showUndo);
    this.paintFlash();
  }

  private paintFlash(): void {
    const dock = this.contentEl.querySelector(".ir-review-dock");
    if (!dock || !this.pendingFlash) return;
    let el = dock.querySelector<HTMLElement>(".ir-review-flash");
    if (!el) {
      el = dock.createDiv({ cls: "ir-review-flash" });
      el.setAttr("role", "status");
      el.setAttr("aria-live", "polite");
      dock.prepend(el);
    }
    el.empty();
    el.createSpan({ cls: "ir-review-flash-text", text: this.pendingFlash });
    const showUndo = this.pendingFlashUndo && this.canUndo();
    if (showUndo) {
      const undoBtn = el.createEl("button", {
        cls: "ir-review-flash-undo",
        type: "button",
        text: "Undo",
      });
      this.preventClickStealingFocus(undoBtn);
      undoBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (this.flashClearTimer != null) {
          window.clearTimeout(this.flashClearTimer);
          this.flashClearTimer = null;
        }
        this.pendingFlash = null;
        this.pendingFlashUndo = false;
        el?.remove();
        void this.tryUndoLast();
      });
    }
    el.removeClass("ir-review-flash--out");
    if (this.flashClearTimer != null) window.clearTimeout(this.flashClearTimer);
    const text = this.pendingFlash;
    const durationMs = showUndo ? 4500 : 2500;
    this.flashClearTimer = window.setTimeout(() => {
      if (this.pendingFlash === text) {
        el?.addClass("ir-review-flash--out");
        this.pendingFlash = null;
        this.pendingFlashUndo = false;
      }
    }, durationMs);
  }

  /**
   * Append a `grade-undone` event for the most recent grade in the log
   * and, when that grade was the card we just left in this session, step
   * the in-pane cursor back so the user can re-grade it immediately.
   *
   * Why we don't always step back: the user may have undone a grade made
   * earlier (different card, different session). Forcing the cursor to
   * leap to the rewound card mid-queue would lose their place in the
   * current run. The "previous slot id matches the undone target" guard
   * keeps the in-pane rewind tightly scoped to the obvious "I just got
   * that one wrong" gesture; everything else gets a notice and a
   * re-render in place.
   */
  private async tryUndoLastGrade(): Promise<void> {
    if (!this.commitUndoLastGrade) return;
    const result = await this.commitUndoLastGrade();
    if (!result) {
      new Notice("Incremental Reading: nothing to undo.");
      return;
    }
    this.gradedSlotIds.delete(result.targetId);
    this.processedSlotIds.delete(result.targetId);
    diagnostics.action("review", "review.step", {
      action: "undo-grade",
      phase: this.sessionPhase,
    });
    this.undoRollCountBySlot.set(
      result.targetId,
      (this.undoRollCountBySlot.get(result.targetId) ?? 0) + 1,
    );
    if (this.drillEnqueuedByGrade.delete(result.targetId)) {
      try {
        const dayKey = repetitionDayKey();
        const curDrill = await this.ledger.readDrill(dayKey, this.elementsById);
        await this.ledger.writeDrill(removeDrillElement(curDrill, result.targetId));
      } catch (e) {
        console.warn("Incremental Reading: could not prune drill on undo", e);
      }
    }
    this.flash(`Undid grade for "${result.targetLabel}"`);
    try {
      const state = await this.ledger.load();
      const updated = state.elements.get(result.targetId);
      if (updated) {
        this.elementsById.set(result.targetId, updated);
        for (const slot of this.queue) {
          if (slot.element.id === result.targetId) {
            slot.element = updated;
          }
        }
      }
    } catch (err) {
      console.error(
        "Incremental Reading: refresh after undo failed",
        err,
      );
      new Notice(
        "Incremental Reading: undo applied, but the queue could not refresh. Reopen Review if the counts look stale.",
      );
    }
    const decision = resolvePostUndoCursor({
      targetId: result.targetId,
      queueIds: this.queue.map((s) => s.element.id),
      index: this.index,
      sessionComplete: this.sessionComplete,
      sessionPhase: this.sessionPhase,
      preDrill: this.preDrillUndoSnapshot?.meta ?? null,
    });
    if (decision.kind === "step-back") {
      await this.previousNow();
      return;
    }
    if (decision.kind === "restore-pre-drill" && this.preDrillUndoSnapshot) {
      const preQueue = this.preDrillUndoSnapshot.queue;
      const updated = this.elementsById.get(result.targetId);
      if (updated) {
        for (const s of preQueue) {
          if (s.element.id === result.targetId) s.element = updated;
        }
      }
      this.queue = preQueue;
      this.index = decision.nextIndex;
      this.sessionPhase = decision.sessionPhase;
      this.isNeural = decision.isNeural;
      this.sessionComplete = false;
      this.revealed = false;
      this.editing = false;
      this.loadedSlotId = null;
      this.preDrillUndoSnapshot = null;
      this.reportSessionState();
      await this.renderCard();
      return;
    }
    await this.renderCard();
  }

  /** True when there is no collection to review (first run or restore). */
  private isEmptyCollection(): boolean {
    return this.emptyVault || this.emptyCollectionRestore;
  }

  /**
   * Announce the card under review. Kept separate from `flash()`: that is a
   * transient confirmation of something you just did, this is the answer to
   * "where am I", which a screen reader otherwise never hears.
   */
  private announceSlot(slot: ReviewSlot): void {
    if (!this.liveRegionEl) return;
    const position = `Card ${this.index + 1} of ${this.queue.length}`;
    const kind = this.isReading(slot) ? "reading" : "item";
    this.liveRegionEl.setText(
      `${position}, ${kind}: ${labelFor(slot.element)}`,
    );
  }

  /** Cards left after the one currently on screen. */
  private remainingAfterCurrent(): number {
    return Math.max(0, this.queue.length - this.index - 1);
  }

  /**
   * Record a one-level session undo for Later today / Dismiss. Called after
   * the forward write succeeds, so a failed action never leaves a
   * reversal pointing at state that was never committed.
   */
  private rememberReversible(
    kind: "later" | "dismiss",
    slot: ReviewSlot,
    prevElement: IrElement,
  ): void {
    this.lastReversible = {
      kind,
      index: this.index,
      slot,
      slotId: slot.id,
      prevElement,
      label: labelFor(prevElement),
    };
  }

  /** True when Undo has anything to do (session action or logged grade). */
  private canUndo(): boolean {
    return this.lastReversible !== null || !!this.commitUndoLastGrade;
  }

  /**
   * Undo affordance shared by the dock button, the mobile overflow menu and
   * the command palette. Prefers the session action (Later today / Dismiss)
   * because it is always the more recent of the two: `lastReversible` is
   * cleared the moment a grade lands.
   */
  private async tryUndoLast(): Promise<void> {
    await this.runAction(() => this.tryUndoLastNow());
  }

  private async tryUndoLastNow(): Promise<void> {
    if (this.lastReversible) {
      await this.undoLastReversible();
      return;
    }
    await this.tryUndoLastGrade();
  }

  /** Label for the Undo control, so the user knows what it will take back. */
  private undoLabel(): string {
    if (!this.lastReversible) return "Undo last grade";
    return this.lastReversible.kind === "later"
      ? "Undo later today"
      : "Undo dismiss";
  }

  /**
   * Reverse the last Later today / Dismiss by appending a forward event that
   * carries the snapshotted prior state, then rewind the cursor to the card
   * so the user can act on it again.
   *
   * Why append rather than retract: the fold has no `*-undone` rule for
   * `topic-advanced` or `dismiss-set`, and inventing one would change how
   * every historical log replays. Writing the prior value forward keeps the
   * log append-only and the fold unchanged.
   */
  private async undoLastReversible(): Promise<void> {
    const undo = this.lastReversible;
    if (!undo) return;
    this.lastReversible = null;

    const slot = undo.slot ?? this.queue[undo.index];
    const restored = undo.prevElement;
    const file = slot?.file;

    try {
      if (undo.kind === "dismiss") {
        const undoEv = buildReversibleUndoEvent("dismiss", restored);
        await this.emit(undoEv.kind, undo.slotId, undoEv.payload);
        if (file) {
          await quietFrontmatterWrite(
            () => setDismissed(this.app, file, false).then(() => undefined),
            "dismiss-undone",
          );
        }
      } else {
        const prior = scheduleToTopicState(restored.schedule);
        const undoEv = buildReversibleUndoEvent("later", restored);
        await this.emit(undoEv.kind, undo.slotId, undoEv.payload);
        if (file && restored.type === "item" && prior && getIrType(this.app, file) === "item") {
          await quietFrontmatterWrite(async () => {
            await this.app.fileManager.processFrontMatter(file, (f) => {
              writeTopicToFrontmatter(f, prior);
            });
          }, "later-undone");
        }
      }
    } catch (err) {
      console.error("Incremental Reading: undo failed", err);
      new Notice("Incremental Reading: could not undo that.");
      return;
    }

    if (slot) {
      slot.element = restored;
      this.elementsById.set(undo.slotId, restored);
    }
    if (undo.kind === "dismiss" && slot) {
      const reinsert = restoreDismissedSlot(this.queue, undo.index, slot);
      this.queue = reinsert.queue;
      this.index = reinsert.restoredIndex;
    } else {
      this.index = undo.index;
    }
    this.processedSlotIds.delete(undo.slotId);
    this.skippedSlotIds.delete(undo.slotId);
    diagnostics.action("review", "review.step", {
      action: undo.kind === "later" ? "undo-later" : "undo-dismiss",
      phase: this.sessionPhase,
    });
    this.reportSessionState();
    this.onChange?.();
    this.flash(
      undo.kind === "later"
        ? `Restored "${undo.label}" to its earlier due time`
        : `Restored "${undo.label}"`,
    );

    // Rewind to the card we just put back, so Undo lands you on the thing
    // you undid instead of leaving it behind in the queue.
    this.revealed = false;
    this.editing = false;
    this.loadedSlotId = null;
    this.sessionComplete = false;
    await this.renderCard();
  }

  /**
   * After rendering a card, make sure the view can receive keyboard events.
   * If editing, the textarea already got focus via renderEditor; otherwise
   * focus the contentEl so the keydown handler fires.
   */
  private ensureFocus(): void {
    if (this.editing) return;
    requestAnimationFrame(() => {
      if (!this.isTypingInInput()) {
        this.contentEl.focus();
      }
    });
  }

  /**
   * Make `[[wikilinks]]` clickable in a `MarkdownRenderer.render` output.
   * The review pane is a custom `ItemView`, not a `MarkdownView`, so it
   * doesn't get Obsidian's default link-click handler — left alone, the
   * `<a class="internal-link">` Obsidian emits is a dead link.
   *
   * Listens in the capture phase so it fires before the body's edit-toggle
   * click handler (which already returns early on `<a>` targets, but a
   * capture-phase preventDefault is cheaper to reason about than relying
   * on attach order). Internal links route through `openLinkText` with
   * the current source path so relative resolution works; ctrl/cmd-click
   * opens in a new pane to match Obsidian's editor convention. External
   * links fall through to the browser's default.
   */
  private wireMarkdownLinks(root: HTMLElement, sourcePath: string): void {
    root.addEventListener(
      "click",
      (evt: MouseEvent) => {
        const target = evt.target as HTMLElement | null;
        const a = target?.closest("a") as HTMLAnchorElement | null;
        if (!a) return;
        if (a.classList.contains("external-link")) return;
        const href = a.dataset.href ?? a.getAttribute("href") ?? "";
        if (!href) return;
        evt.preventDefault();
        evt.stopPropagation();
        const newLeaf = evt.ctrlKey || evt.metaKey;
        void this.app.workspace.openLinkText(href, sourcePath, newLeaf);
      },
      true,
    );
  }

  private async renderBody(
    parent: HTMLElement,
    raw: string,
    isCloze: boolean,
  ): Promise<void> {
    const slot = this.current;
    // Cloze cards still transform the body; extract highlights are painted
    // onto the rendered DOM after MarkdownRenderer (DESIGN §Q3). Splicing
    // <mark> into the markdown source is unreliable in ItemView renders.
    const baseWithTyped = hasTypedCloze(raw)
      ? transformTypedClozes(raw, (grp, inCodeSpan) =>
          formatTypedClozeHtml(grp, this.revealed, inCodeSpan),
        )
      : raw;
    const shown =
      isCloze && !this.revealed
        ? transformClozes(baseWithTyped, ({ hint }, inCodeSpan) => {
            const hintPart = hint
              ? ` <span class="ir-cloze-hint">(${escapeClozeHtmlFragment(hint)})</span>`
              : "";
            const html = `<mark class="ir-cloze-elision"><span class="ir-cloze-gap">[ ... ]</span>${hintPart}</mark>`;
            return inCodeSpan ? `<code>${html}</code>` : html;
          })
        : isCloze
          ? transformClozes(baseWithTyped, ({ answer }, inCodeSpan) => {
              const html = `<mark class="ir-cloze-answer">${escapeClozeHtmlFragment(answer)}</mark>`;
              return inCodeSpan ? `<code>${html}</code>` : html;
            })
          : baseWithTyped;
    const body = parent.createEl("div", {
      cls: "ir-review-body ir-review-main-body",
    });
    // The `ir-occlusion` code-block processor reads this to decide whether
    // the tested mask is uncovered (the pane owns reveal, not the mask).
    body.toggleClass("ir-review-revealed", this.revealed);
    const renderSourcePath =
      slot?.file?.path ??
      (slot ? this.resolveProvenanceSourcePath(slot) : null) ??
      "";
    await MarkdownRenderer.render(
      this.app,
      shown,
      body,
      renderSourcePath,
      this,
    );

    if (slot && hasTypedCloze(raw)) {
      const typedGroups = extractTypedClozes(raw);
      if (typedGroups.length > 0) {
        const spellBar = body.createDiv({ cls: "ir-spell-bar ir-telemetry-controls" });
        if (!this.revealed) {
          const spellInputs: HTMLInputElement[] = [];
          typedGroups.forEach((grp, gIdx) => {
            const stateKey = `${slot.id}:${gIdx}`;
            const spellIn = spellBar.createEl("input", {
              cls: "ir-priority-input ir-spell-input",
              attr: {
                type: "text",
                placeholder: grp.hint
                  ? `Type answer ${typedGroups.length > 1 ? `#${gIdx + 1} ` : ""}(${grp.hint})…`
                  : `Type answer${typedGroups.length > 1 ? ` #${gIdx + 1}` : ""}…`,
                "aria-label": `Typed cloze answer ${gIdx + 1}`,
              },
            });
            spellInputs.push(spellIn);
            spellIn.value = this.lastTypedAnswerBySlot.get(stateKey) ?? "";
            spellIn.addEventListener("input", () => {
              this.lastTypedAnswerBySlot.set(stateKey, spellIn.value);
            });
            spellIn.addEventListener("keydown", (ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                ev.stopPropagation();
                this.lastTypedAnswerBySlot.set(stateKey, spellIn.value);
                this.revealed = true;
                void this.renderCard();
              }
            });
          });
          const checkBtn = spellBar.createEl("button", {
            cls: "ir-review-util-btn mod-cta",
            type: "button",
            text: "Check (Enter)",
          });
          checkBtn.addEventListener("click", () => {
            this.revealed = true;
            void this.renderCard();
          });
          if (!Platform.isMobile && spellInputs.length > 0 && !this.editing) {
            const targetIn = spellInputs[0]!;
            requestAnimationFrame(() => {
              if (targetIn.isConnected) targetIn.focus();
            });
          }
        } else {
          typedGroups.forEach((grp, gIdx) => {
            const stateKey = `${slot.id}:${gIdx}`;
            const typedVal = this.lastTypedAnswerBySlot.get(stateKey) ?? "";
            const evalRes = diffTypedAnswer(grp.answer, typedVal);
            const diffRow = spellBar.createDiv({ cls: "ir-spell-diff" });
            const prefix = typedGroups.length > 1 ? `#${gIdx + 1} ` : "";
            const badgeText = !typedVal
              ? "No answer typed"
              : evalRes.exactMatch
                ? "✓ Exact match"
                : evalRes.normalizedMatch
                  ? "✓ Matched (case/punctuation)"
                  : `${Math.round(evalRes.accuracy * 100)}% match`;
            diffRow.createSpan({
              cls: `ir-spell-status ${evalRes.suggestedSmGrade >= 4 ? "is-pass" : evalRes.suggestedSmGrade === 3 ? "is-warn" : "is-fail"}`,
              text: `${prefix}${badgeText} · Space confirms highlighted grade`,
            });
            if (typedVal && !evalRes.exactMatch) {
              const segWrap = diffRow.createSpan({ cls: "ir-spell-segments" });
              for (const seg of evalRes.segments) {
                segWrap.createSpan({
                  cls: `ir-spell-seg ir-spell-seg--${seg.kind}`,
                  text: seg.text,
                });
              }
            }
          });
        }
      }
    }
    // Topic (or file-backed extract) as source: show every anchored extract
    // / cloze on this note so reading → extract has immediate visual feedback.
    if (!isCloze && slot?.file) {
      const ranges = this.sourceMarksForPath(slot.file.path);
      paintIrSourceMarksInElement(
        body,
        ranges.map((r) => {
          const text = r.text || raw.slice(r.start, r.end);
          return {
            text,
            cls: r.kind === "cloze" ? "ir-cloze-source" : "ir-extract-source",
            // Which twin to paint comes from the offsets + surrounding context,
            // not from the order these ranges happen to arrive in.
            occurrence: occurrenceIndexInSource(raw, r.start, text),
            ...sourceMarkContext(raw, r.start, r.end),
          };
        }),
      );
    } else if (!isCloze && slot && !slot.file) {
      // Ledger-only card (e.g. a PDF or markdown anchored extract): its
      // children are anchored in this card's own text, so paint them from
      // the element tree with exact occurrence and context disambiguation.
      const kids: DomSourceMark[] = [];
      for (const e of this.elementsById.values()) {
        if (e.parentId !== slot.id) continue;
        const cls = e.type === "item" ? "ir-cloze-source" : "ir-extract-source";
        if (e.anchor) {
          const r = resolveAnchor(e.anchor, raw);
          if (r.status === "ok") {
            const text = e.anchor.quote.exact || raw.slice(r.start, r.end);
            if (!text.trim()) continue;
            kids.push({
              text,
              cls,
              occurrence: occurrenceIndexInSource(raw, r.start, text),
              ...sourceMarkContext(raw, r.start, r.end),
            });
            continue;
          }
          const fallbackText = e.anchor.quote.exact || e.text;
          if (fallbackText.trim()) {
            kids.push({
              text: fallbackText,
              cls,
              leftContext: e.anchor.quote.prefix,
              rightContext: e.anchor.quote.suffix,
            });
          }
          continue;
        }
        if (e.type === "item") {
          for (const g of listClozeGroups(e.text)) {
            const needle = g.answer.trim();
            if (needle.length >= 2) {
              kids.push({ text: needle, cls: "ir-cloze-source" });
            }
          }
        }
      }
      if (kids.length > 0) paintIrSourceMarksInElement(body, kids);
    }
    this.wireMarkdownLinks(body, renderSourcePath);

    // Reading mode is for highlight → extract/cloze. No single-click gesture
    // leaves it: plain clicks, drag-select, and Ctrl/Cmd-drag (multi-select)
    // all stay in preview. Enter the editor via double-click or Edit.
    if (slot && this.canEdit() && !this.editing) {
      body.addClass("ir-review-main-body--click-to-edit");
      body.addEventListener("dblclick", (evt: MouseEvent) => {
        if (evt.metaKey || evt.ctrlKey) return;
        // Double-click on the review body is an unambiguous "enter edit
        // here" gesture. Preserve the browser's default word-select by
        // translating it into raw-body offsets and carrying it through as
        // `pendingEditSelection`, so the textarea / live editor lands with
        // the same word selected. Alt+X and Alt+Z then extract or cloze
        // that word via `resolveSelection`'s editing branch — no need to
        // re-select in edit mode.
        const doc = body.ownerDocument;
        const domSel = doc.getSelection();
        const hasWord =
          !!domSel &&
          !domSel.isCollapsed &&
          domSel.rangeCount > 0 &&
          !!domSel.anchorNode &&
          body.contains(domSel.anchorNode);
        const mapped = hasWord
          ? mapRenderedSelectionToRaw(
              this.currentRaw,
              body,
              domSel!.getRangeAt(0),
            )
          : null;
        evt.preventDefault();
        domSel?.removeAllRanges();
        if (mapped) {
          // Carry the word-selection into the editor. `clickToEditCaret`
          // wins over `pendingEditSelection` in `renderEditor`, so clear
          // it explicitly to let the range apply.
          this.clickToEditCaret = null;
          this.skipBookmarkCursor = true;
          this.pendingEditSelection = { start: mapped.start, end: mapped.end };
          this.editing = true;
          this.editKind = "live";
          void this.renderCard();
          return;
        }
        // No mappable word-selection (link atom, whitespace, etc.):
        // fall back to caret-at-click.
        this.beginEditFromPreviewClick(body, evt, slot);
      });
    }
  }

  /**
   * Switch the reading card into the live editor, landing the caret near
   * the preview click when the offset map succeeds.
   */
  private beginEditFromPreviewClick(
    body: HTMLElement,
    evt: MouseEvent,
    slot: ReviewSlot,
  ): void {
    const caret = this.rawOffsetFromPreviewClick(body, evt);
    this.clickToEditCaret = caret;
    this.skipBookmarkCursor = caret != null;
    this.pendingEditSelection =
      caret != null ? { start: caret, end: caret } : null;
    if (caret != null) {
      const scroller = body.closest(".ir-review-scroll");
      const scrollEl = scroller instanceof HTMLElement ? scroller : null;
      const prev = getBookmark(this.bookmarks, slot.id);
      this.bookmarks = setBookmark(this.bookmarks, {
        elementId: slot.id,
        line: caret,
        ch: 0,
        scrollTop: scrollEl?.scrollTop ?? 0,
        progress: scrollEl ? readScrollProgress(scrollEl) : prev?.progress,
        updatedAt: Date.now(),
        ...(prev?.page != null ? { page: prev.page } : {}),
      });
    }
    this.editing = true;
    this.editKind = "live";
    void this.renderCard();
  }

  /**
   * Map a click in the rendered preview onto a markdown body offset.
   */
  private rawOffsetFromPreviewClick(
    root: HTMLElement,
    evt: MouseEvent,
  ): number | null {
    const doc = root.ownerDocument as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (
        x: number,
        y: number,
      ) => { offsetNode: Node; offset: number } | null;
    };
    let container: Node | null = null;
    let offset = 0;
    if (typeof doc.caretRangeFromPoint === "function") {
      const range = doc.caretRangeFromPoint(evt.clientX, evt.clientY);
      if (!range) return null;
      container = range.startContainer;
      offset = range.startOffset;
    } else if (typeof doc.caretPositionFromPoint === "function") {
      const pos = doc.caretPositionFromPoint(evt.clientX, evt.clientY);
      if (!pos) return null;
      container = pos.offsetNode;
      offset = pos.offset;
    } else {
      return null;
    }
    if (!container || !root.contains(container)) return null;
    const renderedOff = caretOffsetInRendered(root, container, offset);
    if (renderedOff === null) return null;
    return mapRenderedCaretToRaw(
      this.currentRaw,
      renderedPlainText(root),
      renderedOff,
    );
  }

  /**
   * Resolved extract/cloze ranges for a source path, for DOM painting and
   * bulk-extract idempotency helpers.
   */
  private sourceMarksForPath(path: string): SourceMarkRange[] {
    return (this.getSourceExtractRanges?.(path) ?? []).map((r) => ({
      start: r.start,
      end: r.end,
      text: r.text ?? "",
      kind: r.kind ?? "extract",
    }));
  }

  private parkLiveEditor(): void {
    this.liveEditor?.hostEl.detach();
  }

  private teardownLiveEditorSync(): void {
    if (!this.liveEditor) return;
    this.liveEditor.destroy();
    this.liveEditor = null;
  }

  private async attachLiveEditor(
    parent: HTMLElement,
    file: TFile,
  ): Promise<boolean> {
    if (this.liveEditor && this.liveEditor.filePath === file.path) {
      parent.appendChild(this.liveEditor.hostEl);
      await this.flushEdits();
      await this.liveEditor.setKind(this.editKind);
      void this.refreshDecorations?.();
      return true;
    }
    this.teardownLiveEditorSync();
    const mounted = await mountReviewLiveEditor(
      this.app,
      file,
      this.leaf,
      parent,
      this.editKind,
      () => this.handleEscapeKey(),
    );
    if (!mounted) return false;
    this.liveEditor = mounted;
    void this.refreshDecorations?.();
    return true;
  }

  private async renderEditor(parent: HTMLElement) {
    const slot = this.current;
    const file = slot?.file ?? null;
    if (canUseReviewLivePreview(file, Platform.isMobile, Platform.isTablet) && file) {
      const ok = await this.attachLiveEditor(parent, file);
      if (ok) {
        const pending = this.pendingEditSelection;
        this.pendingEditSelection = null;
        const click = this.clickToEditCaret;
        this.clickToEditCaret = null;
        if (click != null) {
          const apply = () => this.placeEditorCaret(click);
          apply();
          requestAnimationFrame(() => {
            apply();
            requestAnimationFrame(apply);
          });
          return;
        }
        if (pending) this.liveEditor?.setSelection(pending.start, pending.end);
        return;
      }
    }
    const ta = parent.createEl("textarea", { cls: "ir-review-textarea" });
    ta.value = this.currentRaw;
    ta.spellcheck = true;
    ta.addEventListener("input", () => {
      this.currentRaw = ta.value;
    });
    // Plain `addEventListener`: textarea is recreated each `renderCard`; avoid
    // stacking `registerDomEvent` cleanups on the view for every card.
    ta.addEventListener("keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        this.handleEscapeKey();
        return;
      }
      const slot = this.current;
      if (!slot || !this.isReading(slot)) return;
      if (evt.code === "Enter" && (evt.ctrlKey || evt.metaKey)) {
        evt.preventDefault();
        void this.next();
        return;
      }
      if (
        !evt.defaultPrevented &&
        evt.altKey &&
        !evt.ctrlKey &&
        !evt.metaKey &&
        (evt.code === "KeyX" || (!evt.shiftKey && evt.code === "KeyZ")) &&
        this.canCommitBundle()
      ) {
        evt.preventDefault();
        evt.stopPropagation();
        if (evt.code === "KeyX") {
          this.extractOrCommitBundle(evt.shiftKey ? { promote: true } : undefined);
        } else {
          void this.handleCloze();
        }
      }
    });
    if (Platform.isMobile) {
      const onKeyboard = () => {
        requestAnimationFrame(() => this.adjustReviewPaneForKeyboard());
      };
      ta.addEventListener("focus", onKeyboard);
      ta.addEventListener("click", onKeyboard);
      ta.addEventListener("blur", () => {
        resetMobileEditLayoutBaseline();
        requestAnimationFrame(() => {
          if (this.editing) this.layoutMobileEditPane();
        });
      });
    } else {
      requestAnimationFrame(() => {
        ta.focus();
        const click = this.clickToEditCaret;
        this.clickToEditCaret = null;
        if (click != null) {
          this.placeEditorCaret(click);
          return;
        }
        const pending = this.pendingEditSelection;
        this.pendingEditSelection = null;
        if (pending) {
          const start = Math.max(0, Math.min(pending.start, ta.value.length));
          const end = Math.max(start, Math.min(pending.end, ta.value.length));
          ta.setSelectionRange(start, end);
        } else {
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
      });
    }
  }

  private enterEdit(kind: ReviewEditorKind): void {
    this.editing = true;
    this.editKind = kind;
    void this.renderCard();
  }

  private exitEdit(): void {
    this.editing = false;
    void this.renderCard();
  }

  /**
   * Escape: edit → reading; reading / done → leave IR; neural → end pass.
   * Guarded so Scope + DOM + live-editor capture cannot exit-edit then
   * immediately detach in the same keypress.
   */
  private escapeHandling = false;
  private renderTelemetrySurface(
    parent: HTMLElement,
    slot: ReviewSlot,
    tier: ViewportCapability["tier"],
  ): void {
    const now = Date.now();
    const policy = this.settings.prioritySchedulingPolicy;
    const retention = effectiveItemRetention(
      slot.element.priority,
      policy.enabled,
      this.settings.desiredRetention,
      policy.itemHighRetention,
      policy.itemLowRetention,
    );
    const topicAdvance = this.isReading(slot)
      ? this.resolveActiveTopicAdvance(slot, now)
      : undefined;
    const resolvedConcept =
      slot.element.conceptId && this.cachedConcepts
        ? findConceptByNameOrId(this.cachedConcepts, slot.element.conceptId)?.name ??
          slot.element.conceptId
        : null;
    const telemetry = computeElementTelemetry({
      element: slot.element,
      allElements: this.elementsById.values(),
      nowMs: now,
      rawBodyText: this.currentRaw,
      activeScheduler: this.activePrimaryScheduler(),
      requestRetention: retention,
      sm20Matrix: this.getSm20Matrix?.(),
      nextReadingIntervalDays: topicAdvance?.interval,
      effectiveAFactor: topicAdvance?.effectiveAFactor,
      defaultAFactor: this.settings.topicAFactor,
      recentEvents: this.cachedEvents ?? undefined,
      conceptName: resolvedConcept,
    });
    renderElementTelemetryDrawer(parent, telemetry, tier, {
      existingConcepts: this.cachedConcepts?.concepts.map((c) => c.name),
      onClose: () => {
        this.telemetryOpen = false;
        void this.renderCard();
      },
      onChangePriority: (newPrio) => {
        void (async () => {
          const clamped = clampPriority(newPrio);
          if (this.commitPriority) {
            await this.commitPriority(slot.id, slot.file, clamped);
          } else {
            await this.emit("priority-set", slot.id, { priority: clamped });
          }
          slot.element = { ...slot.element, priority: clamped };
          this.elementsById.set(slot.id, slot.element);
          await this.renderCard();
        })();
      },
      onOpenRelativePriority: (trigger) => {
        this.openPriorityEditor(trigger, parent, slot);
      },
      onChangeAFactor: this.isReading(slot)
        ? (newAFactor) => {
            void (async () => {
              const curSched = slot.element.schedule ?? {
                due: now,
                interval: 1,
                aFactor: newAFactor,
              };
              const newSchedule = { ...curSched, aFactor: newAFactor };
              await this.emit("topic-advanced", slot.id, {
                schedule: newSchedule,
                operation: "a-factor-edit",
              });
              slot.element = { ...slot.element, schedule: newSchedule };
              this.elementsById.set(slot.id, slot.element);
              if (slot.file && slot.element.type === "item" && getIrType(this.app, slot.file) === "item") {
                const topicState = scheduleToTopicState(newSchedule);
                if (topicState) {
                  await quietFrontmatterWrite(async () => {
                    await this.app.fileManager.processFrontMatter(slot.file!, (f) => {
                      writeTopicToFrontmatter(f, topicState);
                    });
                  }, "a-factor");
                }
              }
              this.onChange?.();
              await this.renderCard();
            })();
          }
        : undefined,
      onChangeMetadata: (conceptName, reference) => {
        void (async () => {
          let conceptId: string | null = null;
          if (conceptName) {
            const curReg = await this.ledger.readConcepts();
            const existing = findConceptByNameOrId(curReg, conceptName);
            conceptId = existing ? existing.id : slugifyConceptId(conceptName);
            if (!existing) {
              const nextReg = upsertConceptGroup(curReg, {
                id: conceptId,
                name: conceptName,
                updatedAt: Date.now(),
              });
              await this.ledger.writeConcepts(nextReg);
              this.cachedConcepts = nextReg;
            } else {
              this.cachedConcepts = curReg;
            }
          }
          await this.emit("metadata-set", slot.id, { conceptId, reference });
          slot.element = {
            ...slot.element,
            ...(conceptId ? { conceptId } : { conceptId: undefined }),
            ...(reference ? { reference } : { reference: undefined }),
          };
          this.elementsById.set(slot.id, slot.element);
          if (slot.file && slot.element.type === "item" && getIrType(this.app, slot.file) === "item") {
            await quietFrontmatterWrite(async () => {
              await this.app.fileManager.processFrontMatter(slot.file!, (f) => {
                writeConceptToFrontmatter(f, conceptName);
                writeReferenceToFrontmatter(f, reference);
              });
            }, "metadata-set");
          }
          this.onChange?.();
          await this.renderCard();
        })();
      },
    });
  }

  private handleEscapeKey(): void {
    if (this.escapeHandling) return;
    this.escapeHandling = true;
    try {
      const action = escapeReviewAction({
        sessionComplete: this.sessionComplete,
        emptyVault: this.emptyVault,
        editing: this.editing,
        isNeural: this.isNeural,
        telemetryOpen: this.telemetryOpen,
      });
      if (action.kind === "close-telemetry") {
        this.telemetryOpen = false;
        void this.renderCard();
        return;
      }
      if (action.kind === "exit-edit") {
        this.exitEdit();
        return;
      }
      if (action.kind === "end-neural") {
        this.endNeuralMode();
        return;
      }
      this.leaf.detach();
    } finally {
      queueMicrotask(() => {
        this.escapeHandling = false;
      });
    }
  }

  private renderEditToggle(parent: HTMLElement) {
    if (!this.canEdit()) return;
    const slot = this.current;
    const reading = !!(slot && this.isReading(slot));
    const liveOk = canUseReviewLivePreview(slot?.file, Platform.isMobile, Platform.isTablet);

    if (this.editing) {
      parent
        .createEl("button", {
          text: reading ? "Preview" : "Done editing",
          cls: "ir-review-edit-toggle",
        })
        .addEventListener("click", () => this.exitEdit());
      if (liveOk) {
        if (this.editKind === "source") {
          parent
            .createEl("button", {
              text: "Live Preview",
              cls: "ir-review-edit-toggle",
            })
            .addEventListener("click", () => this.enterEdit("live"));
        } else {
          parent
            .createEl("button", {
              text: "Source",
              cls: "ir-review-edit-toggle",
            })
            .addEventListener("click", () => this.enterEdit("source"));
        }
      }
      return;
    }

    parent
      .createEl("button", {
        text: "Edit",
        cls: "ir-review-edit-toggle",
      })
      .addEventListener("click", () => this.enterEdit("live"));
    if (liveOk) {
      parent
        .createEl("button", {
          text: "Source",
          cls: "ir-review-edit-toggle",
        })
        .addEventListener("click", () => this.enterEdit("source"));
    }
  }

  /**
   * Prevents the button from taking focus on pointer down so a textarea
   * selection survives until `click` runs (see `resolveSelection` when editing).
   * Plain `addEventListener` (not `registerDomEvent`): buttons are recreated on
   * every `renderCard`; listeners are dropped with the removed DOM nodes.
   */
  private preventClickStealingFocus(el: HTMLElement) {
    el.addEventListener(
      "pointerdown",
      (e: PointerEvent) => {
        this.captureTouchSelectionSnapshot();
        if (e.button === 0 || e.pointerType === "touch" || e.pointerType === "pen") {
          e.preventDefault();
        }
      },
      { capture: true },
    );
    el.addEventListener(
      "touchstart",
      () => {
        this.captureTouchSelectionSnapshot();
      },
      { capture: true, passive: true },
    );
    el.addEventListener("mousedown", (e: MouseEvent) => {
      if (e.button === 0) e.preventDefault();
    });
  }

  private renderChildButtons(parent: HTMLElement) {
    const slot = this.current;
    const reading = !!(slot && this.isReading(slot));
    const alwaysShow = Platform.isMobile && reading;
    const canExtract = this.canCommitBundle();
    const canCloze = this.canMakeClozeChild();
    if (!alwaysShow && !canExtract && !canCloze) return;

    if (alwaysShow || canExtract) {
      const extractBtn = parent.createEl("button", {
        text: this.labelWithHotkey("Extract", "Alt+X"),
        cls: "ir-review-action-btn ir-review-action-btn--extract",
      });
      if (!canExtract) extractBtn.disabled = true;
      this.preventClickStealingFocus(extractBtn);
      extractBtn.addEventListener("click", () => this.extractOrCommitBundle());
    }
    if (alwaysShow || canCloze) {
      const clozeBtn = parent.createEl("button", {
        text: this.labelWithHotkey("Cloze", "Alt+Z"),
        cls: "ir-review-action-btn ir-review-action-btn--cloze",
      });
      if (!canCloze) clozeBtn.disabled = true;
      this.preventClickStealingFocus(clozeBtn);
      clozeBtn.addEventListener("click", () => void this.handleCloze());
    }
  }

  private resolveSelection(opts?: { includeHeadingPrefix?: boolean }):
    | { ok: true; text: string; start: number; end: number; surface?: SelectionSurface }
    | {
        ok: false;
        reason: string;
        renderedText?: string;
        surface?: SelectionSurface;
        nonHostDom?: string;
      } {
    if (this.editing) {
      if (this.liveEditor) {
        this.currentRaw = this.liveEditor.getBody();
        const live = this.liveEditor.getSelection();
        if (!live) return { ok: false, reason: "Nothing selected." };
        // Same link-guard as the preview path: `[data.tf](#datatf)` must be
        // extracted or clozed as one token so the anchor round-trips.
        const snappedLinks = expandSelectionAroundLinks(
          this.currentRaw,
          live.start,
          live.end,
        );
        const snapped = opts?.includeHeadingPrefix
          ? expandSelectionAroundHeadingPrefix(
              this.currentRaw,
              snappedLinks.start,
              snappedLinks.end,
            )
          : snappedLinks;
        return {
          ok: true,
          text: this.currentRaw.slice(snapped.start, snapped.end),
          start: snapped.start,
          end: snapped.end,
          surface: "main",
        };
      }
      const active = this.contentEl.ownerDocument.activeElement;
      const textarea =
        active instanceof HTMLTextAreaElement
          ? active
          : this.contentEl.querySelector<HTMLTextAreaElement>(".ir-review-textarea");
      if (!(textarea instanceof HTMLTextAreaElement)) {
        return { ok: false, reason: "Click into the editor first." };
      }
      const rawStart = textarea.selectionStart ?? 0;
      const rawEnd = textarea.selectionEnd ?? 0;
      if (rawEnd <= rawStart) return { ok: false, reason: "Nothing selected." };
      this.currentRaw = textarea.value;
      const snappedLinks = expandSelectionAroundLinks(
        textarea.value,
        rawStart,
        rawEnd,
      );
      const { start, end } = opts?.includeHeadingPrefix
        ? expandSelectionAroundHeadingPrefix(
            textarea.value,
            snappedLinks.start,
            snappedLinks.end,
          )
        : snappedLinks;
      return {
        ok: true,
        text: textarea.value.slice(start, end),
        start,
        end,
        surface: "main",
      };
    }
    const sel = this.contentEl.ownerDocument.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      const slot = this.current;
      const buffered = slot
        ? this.touchSelection.resolveForAction(slot.id, Date.now(), true)
        : null;
      if (buffered && buffered.offsets) {
        const bufRaw =
          buffered.surface === "context"
            ? (this.currentSourceMeta?.raw ?? "")
            : this.currentRaw;
        if (bufRaw) {
          const snapped = opts?.includeHeadingPrefix
            ? expandSelectionAroundHeadingPrefix(
                bufRaw,
                buffered.offsets.start,
                buffered.offsets.end,
              )
            : buffered.offsets;
          return {
            ok: true,
            text: bufRaw.slice(snapped.start, snapped.end),
            start: snapped.start,
            end: snapped.end,
            surface: buffered.surface,
          };
        }
      }
      if (buffered && buffered.text.trim()) {
        return {
          ok: false,
          reason: SWITCH_TO_EDIT_COPY,
          renderedText: buffered.text,
          surface: buffered.surface,
          ...(buffered.nonHostDom ? { nonHostDom: buffered.nonHostDom } : {}),
        };
      }
      return { ok: false, reason: "Nothing selected." };
    }
    const resolvedContainer = this.resolveSelectionContainerAndRange(
      sel.getRangeAt(0),
    );
    if (!resolvedContainer) {
      return { ok: false, reason: "Selection must be inside the card body." };
    }
    const { surface, container: containerEl, clampedRange } = resolvedContainer;
    const targetRaw =
      surface === "context" ? (this.currentSourceMeta?.raw ?? "") : this.currentRaw;
    const renderedText = clampedRange.toString();
    const hostRes = targetRaw
      ? resolveHostRenderedSelection(targetRaw, containerEl, clampedRange, {
          includeHeadingPrefix: opts?.includeHeadingPrefix,
          rawSelectionText: renderedText,
        })
      : null;
    if (!hostRes || hostRes.kind !== "mapped") {
      return {
        ok: false,
        reason: SWITCH_TO_EDIT_COPY,
        renderedText,
        surface,
        ...(hostRes?.kind === "blocked-non-host"
          ? { nonHostDom: hostRes.domClassification.kind }
          : {}),
      };
    }
    return {
      ok: true,
      text: hostRes.text,
      start: hostRes.start,
      end: hostRes.end,
      surface,
    };
  }

  /** Preview map failed: open Edit and keep the selection when we can find it. */
  private async switchToEditForExactSelection(needle: string): Promise<void> {
    const located = locateTextInBody(this.currentRaw, needle);
    this.pendingEditSelection = located
      ? { start: located.start, end: located.end }
      : null;
    this.editing = true;
    this.editKind = "source";
    await this.renderCard();
    this.flash(SWITCH_TO_EDIT_COPY);
  }

  /** Configured separator between text items of a multi-span extract. */
  private spanSeparator(): string {
    return resolveSpanSeparator(
      this.settings.spanSeparatorMode,
      this.settings.spanSeparatorCustom,
    );
  }

  /** The card's live (not yet held) selection, for cart + live commits. */
  reviewLiveHeld(): HeldSelection | null {
    const slot = this.current;
    if (!slot || this.pdfSourcePath(slot)) return null;
    const sel = this.resolveSelection({ includeHeadingPrefix: true });
    if (!sel.ok) return null;
    return {
      kind: "body",
      sourcePath: this.heldKey(slot),
      text: sel.text,
      start: sel.start,
      end: sel.end,
    };
  }

  /** A non-empty bundle is committable even where a new child cannot be made. */
  private canCommitBundle(): boolean {
    return (this.multiSelect?.pending.size ?? 0) > 0 || this.canMakeChild();
  }

  /** Commit the bundle when it has items; otherwise do a single extract. */
  public extractOrCommitBundle(opts?: { promote?: boolean }): void {
    if ((this.multiSelect?.pending.size ?? 0) > 0 && this.commitBundleHost) {
      void this.commitBundleHost(this.reviewLiveHeld(), opts).catch((e) => {
        console.error("Incremental Reading: bundle commit failed", e);
        new Notice("Incremental Reading: could not commit the bundle.");
      });
      return;
    }
    void this.handleExtract(opts);
  }

  public async handleExtract(opts?: {
    silent?: boolean;
    promote?: boolean;
    priorityOverride?: number;
    capturedSelection?: CapturedReviewSelection;
  }): Promise<IrElement | undefined> {
    return this.runAction(() => this.handleExtractNow(opts));
  }

  /** Filter a slot bundle against fresh Review body and ledger state. */
  public async filterBundleItems(
    items: ReadonlyArray<HeldSelection>,
    slotId?: string,
  ): Promise<{ items: HeldSelection[]; skippedBodyCount: number } | null> {
    const slot = this.current;
    if (!slot || (slotId && slot.id !== slotId)) return null;
    const sourcePath = slot.file?.path ?? this.resolveProvenanceSourcePath(slot);
    if (!sourcePath) return null;
    const state = await this.ledger.load();
    const current = this.current;
    if (!current || current.id !== slot.id) return null;
    return filterBundleItemsByExtractedRanges(
      items,
      resolvedExtractRangesForSource(
        reviewBundleCoverageElements(
          state.elements.values(),
          slot.id,
          Boolean(slot.file),
        ),
        sourcePath,
        this.currentRaw,
      ),
    );
  }

  /**
   * Commit the selection bundle for the current card as one extract. Items
   * may mix card-body text, whole images, and rasterized regions; the card
   * body is the anchor and the first text span (or the card start) is the
   * quote. Region bytes are already written by the host and arrive as embed
   * markup.
   */
  public async commitBundle(
    body: string,
    slotId?: string,
    promote?: boolean,
    /**
     * The merged held+live list the host built `body` from. Defaults to the
     * held set alone; the host always passes it, because the live span is in
     * the body and must share its anchor and scheduling inputs.
     */
    items?: ReadonlyArray<HeldSelection>,
    priorityOverride?: number,
    hostSkippedBodyCount = 0,
  ): Promise<boolean> {
    const slot = this.current;
    if (!slot || !body.trim()) {
      new Notice("Incremental Reading: nothing to commit for this card.");
      return false;
    }
    if (slotId && slot.id !== slotId) {
      new Notice(
        "Incremental Reading: this bundle belongs to a card that is no longer under review. Press Previous to return to it, or Alt+Shift+C to clear.",
      );
      return false;
    }
    if (!(await this.flushEdits())) return false;
    const sourcePath =
      slot.file?.path ?? this.resolveProvenanceSourcePath(slot);
    if (!sourcePath) {
      if (
        this.settings.universalSelectionFallback !== false &&
        body.trim()
      ) {
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "extract",
          surface: "review-body",
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          selectedText: body,
        });
        if (cap.ok) {
          const svc = this.getSelectionActionService();
          const cartItems = [...(items ?? this.multiSelect?.pending.list() ?? [])];
          const textLength = bundleTextLength(cartItems) || body.length;
          const { childPriority } = this.prepareExtractScheduleAndPriority(
            slot,
            textLength,
            Date.now(),
            priorityOverride,
          );
          const outcome = await svc.execute(cap.capture, {
            parentId: slot.id,
            priority: childPriority,
            resolveOptions: { isLedgerOnlyReview: true },
          });
          if (outcome.kind === "created") {
            this.adoptElement(outcome.element);
            this.contentEl.ownerDocument?.getSelection()?.removeAllRanges();
            this.flash(outcome.noticeText);
            this.onChange?.();
            return true;
          }
          if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
            new Notice(outcome.noticeText);
            return false;
          }
        }
      }
      new Notice(
        "Incremental Reading: could not resolve a vault path for this extract.",
      );
      return false;
    }
    const bodyBeforeExtract = this.currentRaw;
    // The host passes the filtered snapshot used to build `body`; never re-read
    // pending state here or body/anchors can diverge across an await.
    const cartItems = [...(items ?? this.multiSelect?.pending.list() ?? [])];
    const skippedBodyCount = hostSkippedBodyCount;
    const anchorRes = resolveBundleBodyAnchor(bodyBeforeExtract, cartItems);
    if (anchorRes.kind === "downgraded") {
      diagnostics.warn(
        "extract",
        formatActionBreadcrumb("extract.blocked", {
          surface: "review",
          reason: anchorRes.reason,
        }),
      );
      if (
        this.settings.universalSelectionFallback !== false &&
        body.trim()
      ) {
        const snapSourcePath =
          slot.file?.path ?? this.resolveProvenanceSourcePath(slot) ?? undefined;
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "extract",
          surface: "review-body",
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          sourcePath: snapSourcePath,
          selectedText: body,
        });
        if (cap.ok) {
          const svc = this.getSelectionActionService();
          const textLength = bundleTextLength(cartItems);
          const { childPriority } = this.prepareExtractScheduleAndPriority(
            slot,
            textLength,
            Date.now(),
            priorityOverride,
          );
          const outcome = await svc.execute(cap.capture, {
            parentId: slot.id,
            priority: childPriority,
            resolveOptions: { isLedgerOnlyReview: true },
          });
          if (outcome.kind === "created") {
            this.adoptElement(outcome.element);
            this.contentEl.ownerDocument?.getSelection()?.removeAllRanges();
            this.flash(outcome.noticeText);
            this.onChange?.();
            return true;
          }
          if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
            new Notice(outcome.noticeText);
            return false;
          }
        }
      }
      new Notice(
        anchorRes.reason === "missing-image-anchor"
          ? "Incremental Reading: could not find the image this bundle starts with."
          : "Incremental Reading: could not locate the held text in this card any more. Clear the bundle and select again.",
      );
      return false;
    }
    const selStart = anchorRes.start;
    const selEnd = anchorRes.end;
    // Priority follows the text, so an image-only bundle is not treated as a
    // 14-character extract.
    const textLength = bundleTextLength(cartItems);
    try {
      const now = Date.now();
      const elementId = newElementId();
      const { childSchedule, childPriority, parentAFactorAfter } =
        this.prepareExtractScheduleAndPriority(
          slot,
          Math.max(1, textLength),
          now,
          priorityOverride,
        );
      const ev = buildExtractEvent({
        sourcePath,
        sourceText: bodyBeforeExtract,
        selStart,
        selEnd,
        textOverride: body,
        ...(anchorRes.spans.length > 1
          ? { spans: anchorRes.spans }
          : {}),
        parentId: slot.id,
        priority: childPriority,
        elementId,
        eventId: newEventId(),
        device: await this.ledger.getDeviceId(),
        lamport: await this.allocLamport(now),
        now,
        schedule: childSchedule,
        placement: buildPriorityPlacement(
          this.elementsById.values(),
          elementId,
          childPriority,
        ),
      });
      await this.ledger.appendEvent(ev);
      const created = ev.payload.element as IrElement;
      this.dirtyElementIds.add(created.id);
      this.elementsById.set(created.id, created);
      this.multiSelect?.clear();
      this.flash(
        skippedBodyCount > 0
          ? `Bundled · skipped ${skippedBodyCount} already extracted part${skippedBodyCount === 1 ? "" : "s"} · ${this.remainingInSession()} left`
          : `Bundled · ${this.remainingInSession()} left`,
      );
      this.onChange?.();
      // The extract is recorded; anything below is cosmetic and must not
      // make the host roll the extract's attachments back.
      try {
        await this.decaySlotParentAFactor(slot, parentAFactorAfter);
        if (
          (promote ?? this.settings.extractCreatesStandaloneNote) &&
          this.commitPromoteExtract
        ) {
          await this.commitPromoteExtract(created.id, created);
        }
        this.adoptElement(created);
        await this.refreshDecorations?.();
        await this.renderCard();
      } catch (post) {
        console.error("Incremental Reading: post-extract refresh failed", post);
        new Notice(
          "Incremental Reading: the extract was recorded, but the view could not refresh.",
        );
      }
      return true;
    } catch (e) {
      console.error("Incremental Reading: bundle extract failed", e);
      new Notice(
        "Incremental Reading: could not record the extract in the ledger. See the developer console.",
      );
      return false;
    }
  }

  private async handleExtractNow(opts?: {
    silent?: boolean;
    promote?: boolean;
    priorityOverride?: number;
    capturedSelection?: CapturedReviewSelection;
  }): Promise<IrElement | undefined> {
    const slot = this.current;
    if (!slot || !this.canMakeChild()) return;
    const preResolved = opts?.capturedSelection;
    // A PDF-sourced card: if the user selected text *on the card* (the
    // extract's own text), extract from that like any other card. Only a
    // selection in the PDF viewer goes through the PDF path.
    const cardHasSelection =
      !slot.file &&
      ((preResolved ? preResolved.ok : this.resolveSelection().ok) ||
        (this.multiSelect?.pending.body(this.heldKey(slot)).length ?? 0) > 0);
    const slotMedia = this.mediaSelectorForSlot(slot);
    const hasCardBodySelection =
      (preResolved ? preResolved.ok : this.resolveSelection().ok) ||
      (this.multiSelect?.pending.body(this.heldKey(slot)).length ?? 0) > 0;
    if (slotMedia && !hasCardBodySelection) {
      const noteInput = this.contentEl.querySelector<HTMLInputElement>(
        ".ir-review-media-note-input",
      );
      return await this.extractMediaClipFromSlot(
        slot,
        slotMedia,
        noteInput?.value ?? "",
        { priorityOverride: opts?.priorityOverride, silent: opts?.silent },
      );
    }
    if (this.pdfSourcePath(slot) && !cardHasSelection) {
      const created = await this.commitPdfExtract?.({
        promote: opts?.promote,
        priorityOverride: opts?.priorityOverride,
      });
      if (!created) {
        new Notice(
          "Incremental Reading: select text in the PDF, then Extract (Alt+X).",
        );
        return;
      }
      this.adoptElement(created);
      if (!opts?.silent) {
        this.flash(`Extracted · ${this.remainingInSession()} left`);
      }
      this.onChange?.();
      await this.refreshDecorations?.();
      await this.renderCard();
      return created;
    }
    const heldConflict = this.multiSelect?.pending.conflictSourcePath(
      this.heldKey(slot),
    );
    if (heldConflict && !this.pdfSourcePath(slot)) {
      new Notice(formatHeldSelectionConflictNotice(heldConflict));
      return;
    }
    const held = this.multiSelect?.pending.body(this.heldKey(slot)) ?? [];
    const liveRes =
      preResolved ?? this.resolveSelection({ includeHeadingPrefix: true });
    const isContextSurface = liveRes.surface === "context" && held.length === 0;
    const activeRaw = isContextSurface
      ? (this.currentSourceMeta?.raw ?? "")
      : this.currentRaw;
    let live: BodyHeldSelection | null = liveRes.ok
      ? {
          kind: "body",
          sourcePath: isContextSurface
            ? (this.currentSourceMeta?.path ?? this.heldKey(slot))
            : this.heldKey(slot),
          text: liveRes.text,
          start: liveRes.start,
          end: liveRes.end,
        }
      : null;
    // Preview map failed (selection crosses bold / links / code): fall
    // back to a formatting-tolerant match instead of dumping the user
    // into edit mode. Extract must never change the view mode.
    const renderedText = liveRes.ok ? "" : (liveRes.renderedText ?? "");
    const nonHostDom = liveRes.ok ? undefined : liveRes.nonHostDom;
    if (!live && renderedText.trim() && !nonHostDom && activeRaw) {
      const f = fuzzyLocateInBody(activeRaw, renderedText);
      if (f) {
        const snappedLinks = expandSelectionAroundLinks(activeRaw, f.start, f.end);
        const expanded = expandSelectionAroundHeadingPrefix(
          activeRaw,
          snappedLinks.start,
          snappedLinks.end,
        );
        live = {
          kind: "body",
          sourcePath: isContextSurface
            ? (this.currentSourceMeta?.path ?? this.heldKey(slot))
            : this.heldKey(slot),
          text: activeRaw.slice(expanded.start, expanded.end),
          start: expanded.start,
          end: expanded.end,
        };
      }
    }
    if (!live && held.length === 0) {
      const surfaceTag = isContextSurface ? "review-source-context" : "review-body";
      if (
        renderedText.trim() &&
        this.settings.universalSelectionFallback !== false
      ) {
        const snapSourcePath = isContextSurface
          ? (this.currentSourceMeta?.path ||
              slot.file?.path ||
              this.resolveProvenanceSourcePath(slot) ||
              undefined)
          : (slot.file?.path ??
              this.resolveProvenanceSourcePath(slot) ??
              undefined);
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "extract",
          surface: surfaceTag,
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          sourcePath: snapSourcePath,
          selectedText: renderedText,
          domClassification: nonHostDom
            ? { kind: nonHostDom as "generated" | "transclusion" | "backlinks" | "math" | "cross-file" | "external" }
            : undefined,
        });
        if (cap.ok) {
          const parentId = isContextSurface
            ? (this.currentSourceMeta?.parentId ?? slot.id)
            : slot.id;
          const svc = this.getSelectionActionService();
          let outcome = await svc.execute(cap.capture, {
            parentId,
            priority: opts?.priorityOverride ?? slot.element.priority,
            resolveOptions: {
              currentBody: activeRaw,
              isLedgerOnlyReview: !snapSourcePath,
            },
          });
          if (outcome.kind === "needs-recovery") {
            outcome = await openSelectionRecoveryModal(this.app, {
              service: svc,
              action: "extract",
              reason: outcome.reason,
              prefillText: outcome.prefillText ?? renderedText,
              sourcePath: outcome.sourcePath ?? snapSourcePath,
              parentId,
              priority: opts?.priorityOverride ?? slot.element.priority,
            });
          }
          if (outcome.kind === "created") {
            this.adoptElement(outcome.element);
            this.contentEl.ownerDocument?.getSelection()?.removeAllRanges();
            if (!opts?.silent) {
              this.flash(outcome.noticeText);
            }
            this.onChange?.();
            return outcome.element;
          }
          if (outcome.kind === "cancelled") {
            return;
          }
          if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
            new Notice(outcome.noticeText);
            return;
          }
        }
      }
      if (renderedText.trim()) {
        const reason = nonHostDom ?? "unmapped-selection";
        diagnostics.recordSelection({
          surface: surfaceTag,
          stage: "host-dom-gate",
          fallback: reason,
        });
        diagnostics.warn(
          "extract",
          formatActionBreadcrumb("extract.blocked", {
            surface: isContextSurface ? "review-context" : "review",
            reason,
            chars: renderedText.length,
          }),
        );
      } else {
        diagnostics.recordSelection({
          surface: surfaceTag,
          stage: "capture",
          noSelectionReason: "empty-selection",
        });
        diagnostics.action("extract", "extract.blocked", {
          surface: isContextSurface ? "review-context" : "review",
          reason: "empty-selection",
        });
      }
      new Notice(
        renderedText.trim()
          ? "Incremental Reading: could not map that selection to the source text. Select a little more or less and try again."
          : `Incremental Reading: ${liveRes.ok ? "Nothing selected." : liveRes.reason}`,
      );
      return;
    }
    const spans = mergeWithLive(held, live);
    const sel = spans[0]!;
    const textOverride =
      spans.length > 1
        ? joinSelectionTexts(spans.map((s) => s.text), this.spanSeparator())
        : undefined;
    const provenanceSourcePath = isContextSurface
      ? (this.currentSourceMeta?.path ||
          slot.file?.path ||
          this.resolveProvenanceSourcePath(slot))
      : (slot.file?.path ?? this.resolveProvenanceSourcePath(slot));
    const isDetachedCardBody =
      !isContextSurface &&
      !slot.file &&
      slot.element.anchorState === "detached";
    const sourcePath = isDetachedCardBody ? null : provenanceSourcePath;
    if (!sourcePath) {
      if (this.settings.universalSelectionFallback !== false) {
        if (!isContextSurface && !(await this.flushEdits())) return;
        const bodyBeforeExtract = isContextSurface ? activeRaw : this.currentRaw;
        const extractText =
          textOverride ?? bodyBeforeExtract.slice(sel.start, sel.end);
        const parentId = isContextSurface
          ? (this.currentSourceMeta?.parentId ?? slot.id)
          : slot.id;
        const parentSlotEl = this.elementsById.get(parentId) ?? slot.element;
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "extract",
          surface: isContextSurface ? "review-source-context" : "review-body",
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          ...(provenanceSourcePath ? { sourcePath: provenanceSourcePath } : {}),
          selectedText: extractText,
        });
        if (cap.ok) {
          const svc = this.getSelectionActionService();
          const { childPriority } = this.prepareExtractScheduleAndPriority(
            { ...slot, id: parentId, element: parentSlotEl },
            extractText.length,
            Date.now(),
            opts?.priorityOverride,
          );
          const outcome = await svc.execute(cap.capture, {
            parentId,
            priority: childPriority,
            resolveOptions: { isLedgerOnlyReview: true },
          });
          if (outcome.kind === "created") {
            this.adoptElement(outcome.element);
            this.contentEl.ownerDocument?.getSelection()?.removeAllRanges();
            if (!opts?.silent) {
              this.flash(outcome.noticeText);
            }
            this.onChange?.();
            return outcome.element;
          }
          if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
            new Notice(outcome.noticeText);
            return;
          }
        }
      }
      new Notice(
        "Incremental Reading: could not resolve a vault path for this extract.",
      );
      return;
    }
    if (!isContextSurface && !(await this.flushEdits())) return;
    const bodyBeforeExtract = isContextSurface ? activeRaw : this.currentRaw;
    const parentId = isContextSurface
      ? (this.currentSourceMeta?.parentId ?? slot.id)
      : slot.id;
    const parentSlotEl = this.elementsById.get(parentId) ?? slot.element;
    let created: IrElement | undefined;
    try {
      const now = Date.now();
      const elementId = newElementId();
      const extractText =
        textOverride ?? bodyBeforeExtract.slice(sel.start, sel.end);
      const { childSchedule, childPriority, parentAFactorAfter } =
        this.prepareExtractScheduleAndPriority(
          { ...slot, id: parentId, element: parentSlotEl },
          extractText.length,
          now,
          opts?.priorityOverride,
        );
      const ev = buildExtractEvent({
        sourcePath,
        sourceText: bodyBeforeExtract,
        selStart: sel.start,
        selEnd: sel.end,
        textOverride,
        spans: spans.map((sp) => ({ start: sp.start, end: sp.end })),
        parentId,
        priority: childPriority,
        elementId,
        eventId: newEventId(),
        device: await this.ledger.getDeviceId(),
        lamport: await this.allocLamport(now),
        now,
        schedule: childSchedule,
        placement: buildPriorityPlacement(
          this.elementsById.values(),
          elementId,
          childPriority,
        ),
      });
      await this.ledger.appendEvent(ev);
      created = ev.payload.element as IrElement;
      this.dirtyElementIds.add(created.id);
      this.elementsById.set(created.id, created);
      await this.decaySlotParentAFactor(slot, parentAFactorAfter);
      const promote =
        opts?.promote ?? this.settings.extractCreatesStandaloneNote;
      if (created && promote && this.commitPromoteExtract) {
        await this.commitPromoteExtract(created.id, created);
      }
      this.adoptElement(created);
      this.multiSelect?.clear();
      if (!opts?.silent) {
        this.flash(
          spans.length > 1
            ? `Extracted ${spans.length} spans · ${this.remainingInSession()} left`
            : `Extracted · ${this.remainingInSession()} left`,
        );
      }
      this.onChange?.();
    } catch (e) {
      console.error("Incremental Reading: anchored extract failed", e);
      new Notice(
        "Incremental Reading: could not record the extract in the ledger. See the developer console.",
      );
    }
    // On a plain <textarea> fallback (ledger-only extract or mobile), HTML
    // <mark> decorations can only paint in the rendered card view.
    if (this.editing && !this.liveEditor) {
      this.editing = false;
    }
    await this.reloadCurrentRaw();
    // Await the cache rebuild so the just-created extract's range is in
    // `getSourceExtractRanges` before the re-render reads from it; without
    // this the new highlight only appears after the next unrelated reconcile.
    await this.refreshDecorations?.();
    await this.renderCard();
    if (created) {
      diagnostics.action("extract", "extract.commit", {
        surface: isContextSurface ? "review-context" : "review",
        spans: spans.length,
      });
    }
    return created;
  }

  public stageExtractWithPriority(): {
    elementId: ElementId;
    capturedSelection: CapturedReviewSelection;
    computed: { priority: number; label: string };
  } | null {
    const slot = this.current;
    const pendingCount = this.multiSelect?.pending.size ?? 0;
    if (!slot || (!this.canMakeChild() && pendingCount === 0)) return null;
    const capturedSelection = this.resolveSelection({
      includeHeadingPrefix: true,
    });
    const held = this.multiSelect?.pending.body(this.heldKey(slot)) ?? [];
    const media = this.mediaSelectorForSlot(slot);
    const text = capturedSelection.ok
      ? capturedSelection.text
      : (capturedSelection.renderedText ?? "").trim() ||
        held.map((h) => h.text).join(" ").trim();
    if (!text && held.length === 0 && pendingCount === 0 && !media) {
      return null;
    }
    const len = text.length || 100;
    return {
      elementId: slot.id,
      capturedSelection,
      computed: {
        priority: clampPriority(
          spreadExtractPriority(slot.element.priority, len),
        ),
        label: (
          text ||
          slot.file?.basename ||
          slot.element.notePath ||
          "extract"
        ).slice(0, 40),
      },
    };
  }

  public previewExtractChildPriority(): {
    priority: number;
    label: string;
  } | null {
    return this.stageExtractWithPriority()?.computed ?? null;
  }

  private prepareExtractScheduleAndPriority(
    slot: ReviewSlot,
    extractTextLen: number,
    now: number,
    priorityOverride?: number,
  ) {
    const parentAf =
      slot.element.schedule?.aFactor ?? this.settings.topicAFactor;
    const { childAFactor, parentAFactorAfter } = computeExtractAFactorPair(
      parentAf,
      extractTextLen,
    );
    const childPriority = clampPriority(
      priorityOverride ??
        spreadExtractPriority(slot.element.priority, extractTextLen),
    );
    const childState = newTopicState(this.settings, new Date(now));
    childState.aFactor = childAFactor;
    return {
      childSchedule: topicStateToSchedule(childState),
      childPriority,
      parentAFactorAfter,
    };
  }

  private async decaySlotParentAFactor(
    slot: ReviewSlot,
    parentAFactorAfter: number,
  ): Promise<void> {
    if (!slot.element.schedule) return;
    const updatedParentSchedule = {
      ...slot.element.schedule,
      aFactor: parentAFactorAfter,
    };
    await this.emit("topic-advanced", slot.id, {
      schedule: updatedParentSchedule,
      operation: "extract-parent-decay",
    });
    slot.element = { ...slot.element, schedule: updatedParentSchedule };
    this.elementsById.set(slot.id, slot.element);
  }

  public async handleCloze() {
    await this.runAction(() => this.handleClozeNow());
  }

  private async handleClozeNow() {
    const slot = this.current;
    if (!slot || !this.canMakeClozeChild()) return;
    const rawRes = this.resolveSelection();
    const isContextSurface = rawRes.surface === "context";
    const targetRaw = isContextSurface
      ? (this.currentSourceMeta?.raw ?? "")
      : this.currentRaw;

    let resolved: {
      text: string;
      start: number;
      end: number;
      surface?: SelectionSurface;
    } | null = rawRes.ok
      ? {
          text: rawRes.text,
          start: rawRes.start,
          end: rawRes.end,
          surface: rawRes.surface,
        }
      : null;

    // Cloze from reading view must never flip the card into raw editor mode
    // (#153): apply the same formatting-tolerant fallback as Extract.
    const renderedText = rawRes.ok ? "" : (rawRes.renderedText ?? "");
    const nonHostDom = rawRes.ok ? undefined : rawRes.nonHostDom;
    if (!resolved && renderedText.trim() && !nonHostDom && targetRaw) {
      const f = fuzzyLocateInBody(targetRaw, renderedText);
      if (f) {
        const snapped = expandSelectionAroundLinks(targetRaw, f.start, f.end);
        resolved = {
          text: targetRaw.slice(snapped.start, snapped.end),
          start: snapped.start,
          end: snapped.end,
          surface: rawRes.surface,
        };
      }
    }
    if (!resolved) {
      const surfaceTag = isContextSurface ? "review-source-context" : "review-body";
      if (
        renderedText.trim() &&
        this.settings.universalSelectionFallback !== false
      ) {
        const snapSourcePath = isContextSurface
          ? (this.currentSourceMeta?.path ||
              slot.file?.path ||
              this.resolveProvenanceSourcePath(slot) ||
              undefined)
          : (slot.file?.path ??
              this.resolveProvenanceSourcePath(slot) ??
              undefined);
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "cloze",
          surface: surfaceTag,
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          sourcePath: snapSourcePath,
          selectedText: renderedText,
          domClassification: nonHostDom
            ? { kind: nonHostDom as "generated" | "transclusion" | "backlinks" | "math" | "cross-file" | "external" }
            : undefined,
        });
        if (cap.ok) {
          const hintR = await promptClozeHintInline(this.contentEl);
          if (!hintR.ok) return;
          const parentId = isContextSurface
            ? (this.currentSourceMeta?.parentId ?? slot.id)
            : slot.id;
          const svc = this.getSelectionActionService();
          let outcome = await svc.execute(cap.capture, {
            parentId,
            priority: slot.element.priority,
            clozeHint: hintR.hint,
            resolveOptions: {
              currentBody: targetRaw,
              isLedgerOnlyReview: !snapSourcePath,
            },
          });
          if (outcome.kind === "needs-recovery") {
            outcome = await openSelectionRecoveryModal(this.app, {
              service: svc,
              action: "cloze",
              reason: outcome.reason,
              prefillText: outcome.prefillText ?? renderedText,
              contextText: outcome.contextText,
              hint: hintR.hint,
              sourcePath: outcome.sourcePath ?? snapSourcePath,
              parentId,
              priority: slot.element.priority,
            });
          }
          if (outcome.kind === "created") {
            this.adoptElement(outcome.element);
            this.contentEl.ownerDocument?.getSelection()?.removeAllRanges();
            this.flash(outcome.noticeText);
            this.onChange?.();
            return;
          }
          if (outcome.kind === "cancelled") {
            return;
          }
          if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
            new Notice(outcome.noticeText);
            return;
          }
        }
      }
      if (renderedText.trim()) {
        const reason = nonHostDom ?? "unmapped-selection";
        diagnostics.recordSelection({
          surface: surfaceTag,
          stage: "host-dom-gate",
          fallback: reason,
        });
        diagnostics.warn(
          "cloze",
          formatActionBreadcrumb("cloze.blocked", {
            surface: isContextSurface ? "review-context" : "review",
            reason,
            chars: renderedText.length,
          }),
        );
      } else {
        diagnostics.recordSelection({
          surface: surfaceTag,
          stage: "capture",
          noSelectionReason: "empty-selection",
        });
        diagnostics.action("cloze", "cloze.blocked", {
          surface: isContextSurface ? "review-context" : "review",
          reason: "empty-selection",
        });
      }
      new Notice(
        renderedText.trim()
          ? "Incremental Reading: could not map that selection to the source text. Select a little more or less and try again."
          : `Incremental Reading: ${rawRes.ok ? "Nothing selected." : rawRes.reason}`,
      );
      return;
    }
    const dock = this.contentEl.querySelector(".ir-review-dock");
    if (!(dock instanceof HTMLElement)) {
      new Notice("Incremental Reading: review dock is not ready.");
      return;
    }
    const hintR = await promptClozeHintInline(dock);
    if (!hintR.ok) return;
    await this.commitCloze(slot, resolved, hintR.hint);
  }

  /** Vault file for the card under review, when the slot is file-backed. */
  getCurrentReviewFile(): TFile | null {
    return this.current?.file ?? null;
  }

  /**
   * Radial-menu entries while the IR review leaf is active (no MarkdownView).
   * Selection-based extract/cloze plus cursor/bulk helpers on the card body.
   */
  buildHubExtractEntries(
    onBulkExtract: (
      source: TFile,
      spans: Span[],
      headline: string,
    ) => Promise<void>,
    onExtractToNote?: () => Promise<void>,
  ): IrHubEntry[] {
    const out: IrHubEntry[] = [];
    const slot = this.current;
    if (!slot) return out;

    const selRes = this.resolveSelection();
    const hasSel = selRes.ok;

    // A pending bundle is committable even with no live selection, and it must
    // not fall through to the text-only promote path (which would drop images).
    const cartPending = (this.multiSelect?.pending.size ?? 0) > 0;
    if (this.canMakeChild() || cartPending) {
      if (hasSel || cartPending) {
        out.push({
          title: "Extract selection",
          description:
            cartPending && !hasSel
              ? "Commit the pending bundle as one extract (Alt+X)."
              : "Anchored extract from the selected span in this card.",
          icon: "scissors",
          run: () => this.extractOrCommitBundle(),
        });
        if (onExtractToNote && !this.settings.extractCreatesStandaloneNote) {
          out.push({
            title: "Extract to standalone note",
            description:
              "One-shot: create a standalone note without changing Settings (Alt+Shift+X).",
            icon: "file-plus",
            run: () => this.extractOrCommitBundle({ promote: true }),
          });
        }
      }
      if (this.canMakeClozeChild() && hasSel) {
        out.push({
          title: "Cloze selection",
          description: "New cloze item from the selected span.",
          icon: "brackets",
          run: () => void this.handleCloze(),
        });
      }
    }

    const reading = this.isReading(slot);
    if (!reading || !slot.file) return out;

    const sourceFile = slot.file;
    const body = this.currentRaw;
    const cursor = this.reviewBodyCursor(hasSel ? selRes : null);
    const range: Span | null =
      hasSel && selRes.ok
        ? { start: selRes.start, end: selRes.end }
        : null;

    for (const candidate of discoverStructuralExtractSpans(
      body,
      cursor,
      range,
    )) {
      const singleCursorExtract =
        candidate.kind === "paragraph" || candidate.kind === "heading";
      out.push({
        title: candidate.title,
        icon: candidate.icon,
        run: singleCursorExtract
          ? () => void this.extractSpanInReview(candidate.spans[0]!)
          : () =>
              void onBulkExtract(
                sourceFile,
                candidate.spans,
                candidate.headline,
              ),
      });
    }

    return out;
  }

  private reviewBodyCursor(
    sel: { start: number; end: number } | null,
  ): number {
    if (this.editing) {
      if (this.liveEditor) return this.liveEditor.getCaretOffset();
      const ta = this.cardHostEl?.querySelector<HTMLTextAreaElement>(
        ".ir-review-textarea",
      );
      if (ta) return ta.selectionStart ?? 0;
    }
    if (sel) return sel.start;
    const slot = this.current;
    if (slot && this.isReading(slot)) {
      const bm = getBookmark(this.bookmarks, slot.id);
      if (bm) {
        return bm.ch === 0
          ? Math.min(this.currentRaw.length, Math.max(0, bm.line))
          : bodyOffsetFromLineCh(this.currentRaw, bm.line, bm.ch);
      }
    }
    return 0;
  }

  private async extractSpanInReview(span: Span): Promise<void> {
    const slot = this.current;
    if (!slot || !this.canMakeChild()) return;
    const text = this.currentRaw.slice(span.start, span.end).trim();
    if (!text) {
      new Notice("Incremental Reading: nothing to extract.");
      return;
    }
    if (!(await this.flushEdits())) return;
    const bodyBeforeExtract = this.currentRaw;
    const provenanceSourcePath =
      slot.file?.path ?? this.resolveProvenanceSourcePath(slot);
    const isDetachedCardBody =
      !slot.file && slot.element.anchorState === "detached";
    const sourcePath = isDetachedCardBody ? null : provenanceSourcePath;
    if (!sourcePath) {
      if (this.settings.universalSelectionFallback !== false) {
        const extractText = bodyBeforeExtract.slice(span.start, span.end);
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "extract",
          surface: "review-body",
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          ...(provenanceSourcePath ? { sourcePath: provenanceSourcePath } : {}),
          selectedText: extractText,
        });
        if (cap.ok) {
          const svc = this.getSelectionActionService();
          const { childPriority } = this.prepareExtractScheduleAndPriority(
            slot,
            extractText.length,
            Date.now(),
          );
          const outcome = await svc.execute(cap.capture, {
            parentId: slot.id,
            priority: childPriority,
            resolveOptions: { isLedgerOnlyReview: true },
          });
          if (outcome.kind === "created") {
            this.adoptElement(outcome.element);
            this.flash(outcome.noticeText);
            this.onChange?.();
            await this.reloadCurrentRaw();
            await this.refreshDecorations?.();
            await this.renderCard();
            return;
          }
          if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
            new Notice(outcome.noticeText);
            return;
          }
        }
      }
      new Notice(
        "Incremental Reading: could not resolve a vault path for this extract.",
      );
      return;
    }
    try {
      const now = Date.now();
      const elementId = newElementId();
      const extractText = bodyBeforeExtract.slice(span.start, span.end);
      const { childSchedule, childPriority, parentAFactorAfter } =
        this.prepareExtractScheduleAndPriority(slot, extractText.length, now);
      const ev = buildExtractEvent({
        sourcePath,
        sourceText: bodyBeforeExtract,
        selStart: span.start,
        selEnd: span.end,
        parentId: slot.id,
        priority: childPriority,
        elementId,
        eventId: newEventId(),
        device: await this.ledger.getDeviceId(),
        lamport: await this.allocLamport(now),
        now,
        schedule: childSchedule,
        placement: buildPriorityPlacement(
          this.elementsById.values(),
          elementId,
          childPriority,
        ),
      });
      await this.ledger.appendEvent(ev);
      const created = ev.payload.element as IrElement;
      this.dirtyElementIds.add(created.id);
      this.elementsById.set(created.id, created);
      await this.decaySlotParentAFactor(slot, parentAFactorAfter);
      this.adoptElement(created);
      this.flash(`Extracted · ${this.remainingInSession()} left`);
      this.onChange?.();
    } catch (e) {
      console.error("Incremental Reading: anchored extract failed", e);
      new Notice(
        "Incremental Reading: could not record the extract. See the developer console.",
      );
    }
    await this.reloadCurrentRaw();
    await this.refreshDecorations?.();
    await this.renderCard();
  }

  private async commitCloze(
    slot: ReviewSlot,
    sel: { text: string; start: number; end: number; surface?: SelectionSurface },
    hint: string,
  ): Promise<void> {
    const fromContext = sel.surface === "context" && Boolean(this.currentSourceMeta?.raw);
    if (!fromContext && slot.element.type === "item" && slot.file) {
      await this.addClozeToCurrentItem(slot, slot.file, sel, hint);
      return;
    }
    let placement = slot.file ?? this.resolvePlacementFile(slot);
    if (fromContext && this.currentSourceMeta?.path) {
      const ctxAf = this.app.vault.getAbstractFileByPath(this.currentSourceMeta.path);
      if (ctxAf instanceof TFile) placement = ctxAf;
    }
    if (!placement) {
      if (this.settings.universalSelectionFallback !== false) {
        if (!fromContext && !(await this.flushEdits())) return;
        const sourceBody = fromContext
          ? (this.currentSourceMeta?.raw ?? this.currentRaw)
          : this.currentRaw;
        const paraStart = Math.max(0, sourceBody.lastIndexOf("\n\n", sel.start));
        const paraEndIdx = sourceBody.indexOf("\n\n", sel.end);
        const paraEnd = paraEndIdx === -1 ? sourceBody.length : paraEndIdx;
        const blockText = sourceBody
          .slice(paraStart === 0 ? 0 : paraStart + 2, paraEnd)
          .trim();
        const cap = captureFromReview({
          operationId: newOperationId(),
          action: "cloze",
          surface: fromContext ? "review-source-context" : "review-body",
          slotId: slot.id,
          renderGeneration: this.renderSeq,
          sourcePath: this.resolveProvenanceSourcePath(slot) ?? undefined,
          selectedText: sel.text,
          renderedContext: {
            left: sourceBody.slice(Math.max(0, sel.start - 120), sel.start),
            right: sourceBody.slice(sel.end, sel.end + 120),
            ...(blockText ? { blockText } : {}),
          },
        });
        if (cap.ok) {
          const parentId =
            fromContext && this.currentSourceMeta?.parentId
              ? this.currentSourceMeta.parentId
              : slot.id;
          const svc = this.getSelectionActionService();
          const outcome = await svc.execute(cap.capture, {
            parentId,
            priority: slot.element.priority,
            clozeHint: hint || undefined,
            clozeContextText: blockText || undefined,
            resolveOptions: { isLedgerOnlyReview: true },
          });
          if (outcome.kind === "created") {
            this.adoptElement(outcome.element);
            this.contentEl.ownerDocument?.getSelection()?.removeAllRanges();
            this.flash(outcome.noticeText);
            this.onChange?.();
            return;
          }
          if (outcome.kind === "error" || outcome.kind === "duplicate-blocked") {
            new Notice(outcome.noticeText);
            return;
          }
        }
      }
      new Notice(
        "Incremental Reading: could not find a vault-backed topic to place this cloze item.",
      );
      return;
    }
    if (!fromContext && !(await this.flushEdits())) return;
    const conceptRegistry = await this.ledger.readConcepts();
    const parentElement =
      fromContext && this.currentSourceMeta?.parentId
        ? this.elementsById.get(this.currentSourceMeta.parentId) ?? slot.element
        : slot.element.type === "topic" || slot.element.type === "extract"
          ? slot.element
          : slot.element.parentId
            ? this.elementsById.get(slot.element.parentId)
            : undefined;
    const sourceBody = fromContext
      ? (this.currentSourceMeta?.raw ?? this.currentRaw)
      : this.currentRaw;
    const result = await createClozeFromText(
      this.app,
      placement,
      sourceBody,
      sel.start,
      sel.end,
      { ...this.settings, conceptRegistry, parentElement },
      hint,
    );
    const created = await this.afterChildCreated(result);
    if (!slot.file && created) {
      const id = created.id;
      await this.emit("reparented", id, { parentId: slot.id });
      const el = this.elementsById.get(id);
      if (el) {
        this.elementsById.set(id, { ...el, parentId: slot.id });
      }
    }
    if (created) {
      const latest = this.elementsById.get(created.id) ?? created;
      await this.attachClozeSourceAnchor(latest, slot, sel);
      const withAnchor = this.elementsById.get(latest.id) ?? latest;
      this.adoptElement(withAnchor);
    }
    // Source remains pristine under DESIGN §Q3: the cloze item carries the
    // `{{cN::...}}` syntax in its own note and the queue records the new
    // element, so there is no source-mutation step here any more.
    if (this.editing && !this.liveEditor) {
      this.editing = false;
    }
    await this.reloadCurrentRaw();
    await this.refreshDecorations?.();
    await this.renderCard();
    if (created) {
      diagnostics.action("cloze", "cloze.commit", {
        surface: fromContext ? "review-context" : "review",
      });
      this.flash(`Cloze item created · ${this.remainingInSession()} left`);
    }
  }

  /**
   * Record a text-quote anchor on a new cloze item so source decorations
   * can paint the already-clozed span (SuperMemo coverage). Ledger-only
   * extracts map the selection through the extract's own anchor when the
   * extract text matches the parent slice, and fall back to the extract's
   * own text when the extract was edited in place.
   */
  private async attachClozeSourceAnchor(
    item: IrElement,
    slot: ReviewSlot,
    sel: { start: number; end: number; text: string },
  ): Promise<void> {
    const anchor = await this.clozeAnchorForSelection(slot, sel);
    if (!anchor) return;
    await this.emit("anchor-repaired", item.id, { anchor });
    this.elementsById.set(item.id, { ...item, anchor });
  }

  private async clozeAnchorForSelection(
    slot: ReviewSlot,
    sel: { start: number; end: number; text: string },
  ): Promise<Anchor | null> {
    if (sel.end <= sel.start) return null;
    if (slot.file && !isPdfPath(slot.file.path)) {
      return buildTextQuoteAnchor(
        slot.file.path,
        this.currentRaw,
        sel.start,
        sel.end,
      );
    }
    const a = slot.element.anchor;
    if (!a || a.pdf || isPdfPath(a.sourcePath)) {
      return buildExtractChildClozeAnchor(
        a?.sourcePath ?? slot.id,
        this.currentRaw,
        sel.start,
        sel.end,
      );
    }
    const file = this.app.vault.getAbstractFileByPath(a.sourcePath);
    if (!(file instanceof TFile)) {
      return buildExtractChildClozeAnchor(
        a.sourcePath,
        this.currentRaw,
        sel.start,
        sel.end,
      );
    }
    const body = stripFrontmatter(await this.app.vault.cachedRead(file));
    return buildExtractChildClozeAnchor(
      a.sourcePath,
      this.currentRaw,
      sel.start,
      sel.end,
      a,
      body,
    );
  }

  /**
   * Splice a new cloze deletion into the current item's body using the next
   * free `cN` group (preserves existing clozes as distinct cards), persist
   * the edit, and re-render the same slot so the new blank appears in place.
   */
  private async addClozeToCurrentItem(
    _slot: ReviewSlot,
    file: TFile,
    sel: { text: string; start: number; end: number },
    hint: string,
  ): Promise<void> {
    if (!(await this.flushEdits())) return;
    const groupN = nextClozeNumber(this.currentRaw);
    const { body, answer } = spliceClozeIntoText(
      this.currentRaw,
      sel.start,
      sel.end,
      hint,
      groupN,
    );
    if (!answer.trim()) {
      new Notice("Incremental Reading: nothing selected.");
      return;
    }
    await saveBody(this.app, file, body);
    this.currentRaw = body;
    this.rawOnDisk = body;
    this.flash(`Cloze c${groupN} added`);
    this.onChange?.();
    await this.renderCard();
  }

  /** Re-read the current slot's note body after a child was created from it. */
  private async reloadCurrentRaw(): Promise<void> {
    const slot = this.current;
    if (!slot) return;
    if (slot.file) {
      if (isPdfPath(slot.file.path) || isMediaPath(slot.file.path)) return;
      if (this.liveEditor && this.liveEditor.filePath === slot.file.path) {
        const body = this.liveEditor.getBody();
        this.currentRaw = body;
        this.rawOnDisk = body;
        return;
      }
      try {
        const body = stripFrontmatter(await this.app.vault.read(slot.file));
        this.currentRaw = body;
        this.rawOnDisk = body;
      } catch {
        /* file may have been deleted */
      }
      return;
    }
    if (slot.element.text) {
      this.currentRaw = stripExtractMarks(slot.element.text);
      this.rawOnDisk = this.currentRaw;
    }
  }

  private async afterChildCreated(
    result: IrNoteResult,
  ): Promise<IrElement | undefined> {
    if (!result.file) {
      new Notice(`Incremental Reading: ${result.error}`);
      return;
    }
    let created: IrElement | undefined;
    try {
      let fm: Record<string, unknown> = {};
      await this.app.fileManager.processFrontMatter(result.file, (f) => {
        fm = { ...f };
      });
      const now = Date.now();
      const snap = await this.ledger.loadSnapshot();
      const recorded = buildRecordedNoteEvents(
        { path: result.file.path, frontmatter: fm },
        now,
        {
          liveElements: snap.state.elements.values(),
          historicalEvents: snap.events,
          coveredEventIds: snap.coveredEventDigests,
          coveredElementIds: snap.coveredElementIds,
        },
      );
      if (recorded.events.length === 0 && recorded.element) {
        created = recorded.element;
        this.elementsById.set(created.id, created);
      }
      let lamport = await this.ledger.nextLamport();
      const device = await this.ledger.getDeviceId();
      for (const ev of recorded.events) {
        ev.lamport = lamport++;
        ev.device = device;
        if (ev.kind === "element-created") {
          const element = ev.payload.element as IrElement;
          ev.payload = {
            ...ev.payload,
            placement: buildPriorityPlacement(
              this.elementsById.values(),
              element.id,
              element.priority,
            ),
          };
        }
        await this.ledger.appendEvent(ev);
        this.dirtyElementIds.add(ev.target);
        if (ev.kind === "element-created") {
          created = ev.payload.element as IrElement;
          this.elementsById.set(created.id, created);
        }
      }
    } catch (e) {
      console.error("Incremental Reading: recording child element failed", e);
      new Notice(
        "Incremental Reading: could not record the new child element in the ledger. See the developer console.",
      );
    }
    if (created) {
      await this.exciteIfNeural(created.id);
    }
    return created;
  }

  private async toggleNeuralDueOnly(): Promise<void> {
    if (!this.isNeural) return;
    this.settings.neuralDueOnly = !this.settings.neuralDueOnly;
    await this.saveSettings?.();
    if (this.onNeuralRefreshSlots) {
      const prefix = this.queue.slice(0, this.index + 1);
      const prefixIds = new Set(prefix.map((s) => s.id));
      const refreshed = await this.onNeuralRefreshSlots(prefixIds);
      for (const s of refreshed) {
        this.elementsById.set(s.id, s.element);
      }
      const tail = refreshed.filter((s) => !prefixIds.has(s.id));
      this.queue = prefix.concat(tail).slice(0, 200);
      this.reportSessionState();
    }
    this.paintSessionBar();
  }

  private async exciteIfNeural(elementId: ElementId): Promise<void> {
    if (!this.isNeural || !this.onNeuralExcite) return;
    try {
      const prefix = this.queue.slice(0, this.index + 1);
      const prefixIds = new Set(prefix.map((s) => s.id));
      const frontierSlots = await this.onNeuralExcite(elementId, prefixIds);
      if (frontierSlots.length === 0) return;
      for (const s of frontierSlots) {
        this.elementsById.set(s.id, s.element);
      }
      const maxTotal = 200;
      const tail = frontierSlots.filter((s) => !prefixIds.has(s.id));
      this.queue = prefix.concat(tail).slice(0, maxTotal);
    } catch (e) {
      console.warn("Incremental Reading: dynamic neural excitation failed", e);
    }
  }

  /** Block advance/grade while the bundle still holds items. */
  private pendingBundleBlocksAdvance(): boolean {
    const n = this.multiSelect?.pending.size ?? 0;
    if (n === 0) return false;
    new Notice(
      `Incremental Reading: ${n} item${n === 1 ? "" : "s"} in the bundle. Alt+X commits; Alt+Shift+C clears.`,
    );
    return true;
  }

  private async advance(): Promise<void> {
    if (this.pendingBundleBlocksAdvance()) return;
    void this.persistBookmarks();
    this.index += 1;
    this.reportSessionState();
    this.revealed = false;
    this.editing = false;
    this.loadedSlotId = null;
    if (!this.current) {
      await this.transitionToDrillOrComplete();
      return;
    }
    await this.renderCard();
  }

  private async transitionToDrillOrComplete(): Promise<void> {
    if (this.sessionPhase !== "drill" && this.settings.finalDrillMode !== "off") {
      try {
        const dayKey = repetitionDayKey();
        const drill = await this.ledger.readDrill(dayKey, this.elementsById);
        const drillSlots = drillReviewQueue(
          this.app,
          { elements: this.elementsById },
          drill,
          this.settings.randomizeDrill,
        );
        if (drillSlots.length > 0) {
          const prevSlot =
            this.index > 0 ? this.queue[this.index - 1] : undefined;
          this.preDrillUndoSnapshot = prevSlot
            ? {
                meta: {
                  lastGradedId: prevSlot.element.id,
                  queueIds: this.queue.map((s) => s.element.id),
                  indexBeforeAdvance: this.index - 1,
                  sessionPhase: this.sessionPhase,
                  isNeural: this.isNeural,
                },
                queue: this.queue.slice(),
              }
            : null;
          this.sessionPhase = "drill";
          this.isNeural = false;
          this.queue = drillSlots;
          this.index = 0;
          this.sessionComplete = false;
          this.flash(`Final Drill · ${drillSlots.length} left`, {
            showUndo: Boolean(prevSlot),
          });
          await this.renderCard();
          return;
        }
      } catch (e) {
        console.warn("Incremental Reading: could not transition to Final Drill", e);
        new Notice(
          "Incremental Reading: could not start Final Drill, so the session will end instead.",
        );
      }
    }
    this.sessionComplete = true;
    await this.renderCard();
  }

  /**
   * Move to the prior element in this session's queue. Does not undo FSRS or
   * topic schedules already written for cards you moved past — it only
   * rewinds the in-session cursor (e.g. to add another cloze on a reading card).
   */
  private async previous() {
    await this.runAction(() => this.previousNow());
  }

  private async previousNow() {
    if (this.index === 0) return;
    if (!(await this.flushEdits())) return;
    await this.persistMediaResumeIfChanged(this.current);
    void this.persistBookmarks();
    this.index -= 1;
    diagnostics.action("review", "review.step", {
      action: "previous",
      phase: this.sessionPhase,
    });
    this.reportSessionState();
    this.revealed = false;
    this.editing = false;
    this.loadedSlotId = null;
    this.sessionComplete = false;
    await this.renderCard();
  }

  /**
   * The interval label each grade button shows, keyed by grade.
   *
   * Reads the same scheduler and the same effective retention the grade path
   * uses, so a button's label is what pressing it will do. Returns null when
   * there is nothing to show.
   */
  private activePrimaryScheduler(): PrimaryItemScheduler {
    return this.settings.primaryScheduler === "fsrs" ? "fsrs" : "sm20";
  }

  private effectiveUndoRollCount(slotId: string): number {
    const localCount = this.undoRollCountBySlot.get(slotId) ?? 0;
    if (!this.cachedEvents || this.cachedEvents.length === 0) return localCount;
    const undoneIds = new Set<string>();
    let trailingUndos = 0;
    for (const ev of this.cachedEvents) {
      if (ev.kind === "grade-undone" && typeof ev.payload.eventId === "string") {
        undoneIds.add(ev.payload.eventId);
      }
    }
    for (const ev of this.cachedEvents) {
      if (ev.target !== slotId) continue;
      if (ev.kind === "grade-undone") {
        trailingUndos += 1;
      } else if ((ev.kind === "graded" && !undoneIds.has(ev.id)) || ev.kind === "card-reset") {
        trailingUndos = 0;
      }
    }
    return Math.max(localCount, trailingUndos);
  }

  private itemGradePreview(slot: ReviewSlot): Record<Grade, string> | null {
    if (this.sessionPhase === "drill") {
      const mode = this.settings.finalDrillMode;
      return {
        again: "repeat",
        hard: gradePassesDrill("hard", mode) ? "pass" : "repeat",
        good: "pass",
        easy: "pass",
      };
    }
    const now = Date.now();
    const policy = this.settings.prioritySchedulingPolicy;
    const retention = effectiveItemRetention(
      slot.element.priority,
      policy.enabled,
      this.settings.desiredRetention,
      policy.itemHighRetention,
      policy.itemLowRetention,
    );
    const delays = previewGradeDelays(
      slot.element.card,
      now,
      retention,
      this.activePrimaryScheduler(),
      this.getSm20Matrix?.(),
      {
        elementId: slot.id,
        undoRollCount: this.effectiveUndoRollCount(slot.id),
        sm20ArenaWeights: this.settings.sm20ArenaWeights,
        sm20AutoAdaptArena: this.settings.sm20AutoAdaptArena,
      },
    );
    const out = {} as Record<Grade, string>;
    for (const grade of PREVIEW_GRADES) {
      out[grade] = formatIntervalShort(delays[grade], now);
    }
    return out;
  }

  private itemSmGradePreview(slot: ReviewSlot): Record<SmGrade, string> | null {
    if (!canGradeInSession(slot.id, this.gradedSlotIds) && this.sessionPhase !== "drill") {
      return null;
    }
    if (this.sessionPhase === "drill") {
      return computeSixPointDrillPreview(this.settings.finalDrillMode);
    }
    const now = Date.now();
    const policy = this.settings.prioritySchedulingPolicy;
    const retention = effectiveItemRetention(
      slot.element.priority,
      policy.enabled,
      this.settings.desiredRetention,
      policy.itemHighRetention,
      policy.itemLowRetention,
    );
    const delays = previewSmGradeDelays(
      slot.element.card,
      now,
      retention,
      this.activePrimaryScheduler(),
      this.getSm20Matrix?.(),
      {
        elementId: slot.id,
        undoRollCount: this.effectiveUndoRollCount(slot.id),
        sm20ArenaWeights: this.settings.sm20ArenaWeights,
        sm20AutoAdaptArena: this.settings.sm20AutoAdaptArena,
      },
    );
    const out = {} as Record<SmGrade, string>;
    for (const smGrade of PREVIEW_SM_GRADES) {
      out[smGrade] = formatIntervalShort(delays[smGrade], now);
    }
    return out;
  }

  /**
   * The interval label the reading Next button shows.
   *
   * Topics are scheduled by `advanceTopic`, not by the card scheduler, so the
   * preview runs the same call `nextNow` runs and reads the interval it
   * produces.
   */
  private resolveActiveTopicAdvance(
    slot: ReviewSlot,
    now: number,
  ): {
    cur: TopicState;
    effectiveAFactor: number;
    interval: number;
    aFactor: number;
    dueMs: number;
  } {
    const cur =
      scheduleToTopicState(slot.element.schedule) ??
      ({
        dueMs: now,
        interval: 0,
        aFactor: this.settings.topicAFactor,
      } as TopicState);
    const collectionSize = Math.max(1, this.elementsById.size);
    const policy = this.settings.prioritySchedulingPolicy;
    const effectiveAFactor = effectiveReadingAFactor(
      slot.element.priority,
      policy.enabled,
      cur.aFactor,
      policy.readingHighAFactor,
      policy.readingLowAFactor,
    );
    const key = `${slot.id}|${cur.dueMs}|${cur.interval}|${cur.aFactor}|${effectiveAFactor}|${collectionSize}`;
    if (this.cachedTopicAdvance?.key === key) {
      return {
        cur,
        effectiveAFactor,
        interval: this.cachedTopicAdvance.interval,
        aFactor: this.cachedTopicAdvance.aFactor,
        dueMs: now + this.cachedTopicAdvance.interval * 86_400_000,
      };
    }
    const advanced = advanceTopic(
      cur,
      this.settings,
      new Date(now),
      effectiveAFactor,
      slot.element.priority,
      policy.enabled,
      collectionSize,
      { sm20Commit: true, rng: Math.random },
    );
    this.cachedTopicAdvance = {
      key,
      interval: advanced.interval,
      aFactor: advanced.aFactor,
    };
    return {
      cur,
      effectiveAFactor,
      interval: advanced.interval,
      aFactor: advanced.aFactor,
      dueMs: now + advanced.interval * 86_400_000,
    };
  }

  private topicNextPreview(slot: ReviewSlot): string | null {
    if (!canAdvanceReadingInSession(slot.id, this.advancedSlotIds)) return null;
    if (!scheduleToTopicState(slot.element.schedule)) return null;
    const now = Date.now();
    const next = this.resolveActiveTopicAdvance(slot, now);
    return formatIntervalShort(next.interval * 86_400_000, now);
  }

  private renderGradePreviewLabel(
    btn: HTMLButtonElement,
    label: string | null | undefined,
  ): void {
    if (!label) return;
    btn.createSpan({ cls: "ir-review-grade-interval", text: label });
  }

  private async grade(g: Grade | SmGrade) {
    if (this.pendingBundleBlocksAdvance()) return;
    await this.runAction(() => this.gradeNow(g));
  }

  private async gradeNow(gradeInput: Grade | SmGrade) {
    const smGrade = gradeInputToSmGrade(gradeInput);
    const g: Grade = typeof gradeInput === "number" ? smGradeToFsrsGrade(smGrade) : gradeInput;
    const slot = this.current;
    if (!slot) return;
    if (this.sessionPhase === "drill") {
      if (!(await this.flushEdits())) return;
      await this.applyDrillExposure(slot, g);
      return;
    }
    if (!canGradeInSession(slot.id, this.gradedSlotIds)) {
      new Notice("Incremental Reading: already graded in this session — use Undo to re-grade.");
      return;
    }
    if (!(await this.flushEdits())) return;
    // A grade is newer than any pending Later/Dismiss snapshot, and the
    // logged `grade-undone` path owns undo from here.
    this.lastReversible = null;

    const nowMs = Date.now();
    const primaryScheduler = this.activePrimaryScheduler();
    const policy = this.settings.prioritySchedulingPolicy;
    const effectiveRetention = effectiveItemRetention(
      slot.element.priority,
      policy.enabled,
      this.settings.desiredRetention,
      policy.itemHighRetention,
      policy.itemLowRetention,
    );
    const sm20Matrix = this.getSm20Matrix?.();
    const scheduled = scheduleItem(slot.element.card, gradeInput, nowMs, {
      primaryScheduler,
      requestRetention: effectiveRetention,
      sm20Matrix,
      elementId: slot.id,
      undoRollCount: this.effectiveUndoRollCount(slot.id),
      sm20ArenaWeights: this.settings.sm20ArenaWeights,
      sm20AutoAdaptArena: this.settings.sm20AutoAdaptArena,
    });
    const next = scheduled.card;
    const stored = scheduled.stored;

    const div =
      this.settings.showDivergencePicker && slot.element.card
        ? checkGradeDivergence(
            slot.element.card,
            stored,
            g,
            nowMs,
            undefined,
            undefined,
            slot.element.priority,
            {
              primaryScheduler,
              effectiveRetention,
              sm20Matrix,
              elementId: slot.id,
              explicitSmGrade: smGrade,
              sm20Alerts: {
                minDays: this.settings.intervalAlertMinDays,
                diffPct: this.settings.intervalAlertDiffPct,
                factor: this.settings.intervalAlertFactor,
              },
            },
          )
        : null;

    if (div) {
      this.showDivergencePicker(slot, g, next, stored, div, effectiveRetention, smGrade);
      return;
    }

    await this.applyGrade(slot, next, stored, g, false, effectiveRetention, primaryScheduler, smGrade);
  }

  private async applyGrade(
    slot: ReviewSlot,
    next: import("ts-fsrs").Card,
    stored: import("./ir/model").StoredCard,
    g: Grade,
    intervalOverridden = false,
    effectiveRetention = this.settings.desiredRetention,
    scheduler: PrimaryItemScheduler = this.activePrimaryScheduler(),
    explicitSmGrade?: SmGrade,
  ) {
    const smGrade = explicitSmGrade ?? gradeInputToSmGrade(g);
    const priorityDelta = getPriorityDeltaForItemGrade(g, "fsrs");
    const nextPriority =
      priorityDelta > 0
        ? clampPriority(slot.element.priority + priorityDelta)
        : slot.element.priority;
    const priorityChanged = priorityDelta > 0 && nextPriority !== slot.element.priority;
    const placement = priorityChanged
      ? buildPriorityPlacement(this.elementsById.values(), slot.id, nextPriority)
      : undefined;
    const payload: Record<string, unknown> = {
      card: stored,
      grade: gradeNumber(g),
      smGrade,
      scheduler,
      prioritySnapshot: slot.element.priority,
      effectiveRetention,
      schedulingPolicyVersion: PRIORITY_SCHEDULING_POLICY_VERSION,
      ...(priorityChanged
        ? {
            newPriority: nextPriority,
            ...(placement ? { placement } : {}),
          }
        : {}),
    };
    if (intervalOverridden) payload.overridden = true;
    const prevCard = slot.element.card;
    const eventId = await this.emit("graded", slot.id, payload);
    if (this.onSm20Grade) {
      await this.onSm20Grade(eventId, prevCard, stored, g, intervalOverridden, smGrade).catch((e) => {
        console.warn("Incremental Reading: could not update SM-20 matrix", e);
      });
    }
    this.gradedSlotIds.add(slot.id);
    this.processedSlotIds.add(slot.id);
    this.skippedSlotIds.delete(slot.id);
    diagnostics.action("review", "review.grade", {
      phase: this.sessionPhase,
      scheduler,
      grade: g,
      overridden: intervalOverridden,
    });
    if (shouldEnqueueForDrill(g, this.settings.finalDrillMode)) {
      try {
        const dayKey = repetitionDayKey();
        const curDrill = await this.ledger.readDrill(dayKey, this.elementsById);
        const enqueued = enqueueDrillElement(curDrill, slot.id);
        if (enqueued.added) this.drillEnqueuedByGrade.add(slot.id);
        await this.ledger.writeDrill(enqueued.state);
      } catch (e) {
        console.warn("Incremental Reading: could not enqueue item for Final Drill", e);
      }
    }
    slot.element = {
      ...slot.element,
      card: stored,
      priority: nextPriority,
    };
    this.elementsById.set(slot.id, slot.element);
    if (placement) {
      const order = applyPriorityPlacement(
        collectionSortOrder(this.elementsById.values()),
        slot.id,
        placement,
      );
      const projected = projectRelativePriorities(order);
      for (const [id, p] of projected) {
        const el = this.elementsById.get(id);
        if (el && el.priority !== p) {
          this.elementsById.set(id, { ...el, priority: p });
        }
      }
      const updatedSlotEl = this.elementsById.get(slot.id);
      if (updatedSlotEl) {
        slot.element = updatedSlotEl;
      }
    }
    const leechIntervention = planLeechReviewIntervention({
      elementAfterGrade: slot.element,
      grade: gradeNumber(g),
      policy: this.settings.leechPolicy,
      nowMs: Date.now(),
    });
    if (leechIntervention.kind === "auto-forget") {
      await this.emit("card-reset", slot.id, {
        card: leechIntervention.resetCard,
      });
      slot.element = { ...slot.element, card: leechIntervention.resetCard };
      this.elementsById.set(slot.id, slot.element);
      this.flash(leechIntervention.message);
    } else if (leechIntervention.kind === "auto-postpone") {
      await this.emit("mercy-postponed", slot.id, {
        newDue: leechIntervention.postponedCard.due,
        batchId: `leech_${Date.now()}`,
      });
      slot.element = { ...slot.element, card: leechIntervention.postponedCard };
      this.elementsById.set(slot.id, slot.element);
      this.flash(leechIntervention.message);
    } else if (leechIntervention.kind === "warn-semi-leech") {
      this.flash(leechIntervention.message);
    }
    if (slot.file) {
      await quietFrontmatterWrite(async () => {
        await this.app.fileManager.processFrontMatter(slot.file!, (f) => {
          writeCardToFrontmatter(f, next);
          if (priorityChanged) {
            f["ir-priority"] = slot.element.priority;
          }
        });
      }, "grade");
    }
    await this.exciteIfNeural(slot.id);
    if (
      !this.pendingFlash &&
      (Platform.isMobile || this.capability.touchTargets)
    ) {
      const gName = g.charAt(0).toUpperCase() + g.slice(1);
      this.flash(`Graded ${gName} · ${this.remainingAfterCurrent()} left`, {
        showUndo: true,
      });
    }
    this.onChange?.();
    await this.advance();
  }

  private async applyDrillExposure(slot: ReviewSlot, g: Grade): Promise<void> {
    this.preDrillUndoSnapshot = null;
    const dayKey = repetitionDayKey();
    const curDrill = await this.ledger.readDrill(dayKey, this.elementsById);
    const { state: nextDrill, passed } = applyDrillGrade(
      curDrill,
      slot.id,
      g,
      this.settings.finalDrillMode,
    );
    await this.ledger.writeDrill(nextDrill);
    diagnostics.action("review", "review.grade", {
      phase: "drill",
      grade: g,
      outcome: passed ? "pass" : "repeat",
    });

    const nextQueue = this.queue.slice();
    nextQueue.splice(this.index, 1);
    if (!passed) {
      nextQueue.push(slot);
    }
    this.queue = nextQueue;
    this.revealed = false;
    this.editing = false;
    this.loadedSlotId = null;

    if (this.queue.length === 0) {
      this.index = 0;
      this.sessionComplete = true;
      this.flash("Final Drill complete");
      await this.renderCard();
      return;
    }
    if (this.index >= this.queue.length) {
      this.index = 0;
    }
    this.flash(
      passed
        ? `Drill pass · ${this.queue.length} left`
        : `Drill repeat · ${this.queue.length} left`,
    );
    await this.renderCard();
  }

  private showDivergencePicker(
    slot: ReviewSlot,
    g: Grade,
    primaryCard: import("ts-fsrs").Card,
    primaryStored: import("./ir/model").StoredCard,
    div: DivergenceCheck,
    effectiveRetention: number,
    explicitSmGrade?: SmGrade,
  ) {
    const existing = this.contentEl.querySelector(".ir-divergence-bar");
    if (existing) existing.remove();

    const dock = this.contentEl.querySelector(".ir-review-dock");
    if (!dock) {
      void this.applyGrade(
        slot,
        primaryCard,
        primaryStored,
        g,
        false,
        effectiveRetention,
        div.primaryScheduler,
        explicitSmGrade,
      );
      return;
    }

    const bar = createDiv({ cls: "ir-divergence-bar" });
    dock.prepend(bar);

    const choose = (id: string) => {
      cleanupKeys();
      bar.remove();
      if (id === div.config.primaryId) {
        void this.runAction(() =>
          this.applyGrade(
            slot,
            primaryCard,
            primaryStored,
            g,
            false,
            effectiveRetention,
            div.primaryScheduler,
            explicitSmGrade,
          ),
        );
        return;
      }
      let overridden: import("./ir/model").StoredCard;
      if (id === "SM-20") {
        overridden = div.sm20Card;
      } else if (id === "FSRS") {
        overridden = div.fsrsCard;
      } else if (id === "WEIGHTED") {
        overridden = {
          ...primaryStored,
          due: div.weightedAverageDue,
          scheduledDays: div.ensemble.weightedAverageDays,
        };
      } else if (id === "MIN") {
        overridden = {
          ...primaryStored,
          due: div.minIntervalDue,
          scheduledDays: div.ensemble.minIntervalDays,
        };
      } else if (id === "SM-19" || id === "DSR") {
        overridden = {
          ...primaryStored,
          due: div.sm19Due,
          scheduledDays: div.sm19IntervalDays,
          stability: div.sm19Stability,
          difficulty: div.sm19Difficulty,
        };
      } else if (id === "SM-15") {
        overridden = {
          ...primaryStored,
          due: div.sm15Due,
          scheduledDays: div.sm15IntervalDays,
        };
      } else {
        overridden = {
          ...primaryStored,
          due: div.sm2Due,
          scheduledDays: div.sm2IntervalDays,
        };
      }
      void this.runAction(() =>
        this.applyGrade(
          slot,
          storedToCard(overridden),
          overridden,
          g,
          true,
          effectiveRetention,
          div.primaryScheduler,
          explicitSmGrade,
        ),
      );
    };

    bar.createSpan({
      cls: "ir-divergence-msg",
      text: `${div.config.message} · Weighted avg ${div.ensemble.weightedAverageDays}d (−${div.ensemble.leftSdDays}d / +${div.ensemble.rightSdDays}d)`,
    });

    // One segment per model, sized by its own proposal. Each is clickable, and
    // the number keys choose the same model as the buttons below.
    const keyByMemberId = new Map(div.config.members.map((m, idx) => [m.id, idx + 1]));
    const segments = trackSegments(div.config.members, DIVERGENCE_TRACK_SCALE);
    const track = bar.createDiv({ cls: "ir-divergence-track" });
    for (const [i, seg] of segments.entries()) {
      const cell = track.createDiv({
        cls: `ir-divergence-seg ir-divergence-seg--${i % 4}`,
      });
      cell.style.flexGrow = String(Math.max(seg.share, 0.0001) * 1000);
      const keyNum = keyByMemberId.get(seg.id) ?? i + 1;
      cell.setAttribute("title", `${seg.id}: ${seg.intervalDays}d (press ${keyNum})`);
      cell.createSpan({
        cls: "ir-divergence-seg-label",
        text: `${seg.id} ${trackLabel(seg.intervalDays)}`,
      });
      // Display only: the numbered buttons below and the 1..N keys are the
      // controls, so the picture never competes with them for a click.
    }

    const btnRow = bar.createDiv({ cls: "ir-divergence-buttons" });
    for (const [i, m] of div.config.members.entries()) {
      const btn = btnRow.createEl("button", {
        cls: m.id === div.config.primaryId ? "mod-cta" : "",
        text: `${i + 1}. ${m.id}: ${m.intervalDays}d`,
      });
      btn.addEventListener("click", () => choose(m.id));
    }
    const wBtn = btnRow.createEl("button", {
      text: `W. Avg: ${div.ensemble.weightedAverageDays}d`,
    });
    wBtn.addEventListener("click", () => choose("WEIGHTED"));
    const mBtn = btnRow.createEl("button", {
      text: `M. Min: ${div.ensemble.minIntervalDays}d`,
    });
    mBtn.addEventListener("click", () => choose("MIN"));

    const relaxAlerts = () => {
      const relaxed = relaxSm20AlertThresholds({
        minDays: this.settings.intervalAlertMinDays,
        diffPct: this.settings.intervalAlertDiffPct,
        factor: this.settings.intervalAlertFactor,
      });
      this.settings.intervalAlertMinDays = relaxed.minDays;
      this.settings.intervalAlertDiffPct = relaxed.diffPct;
      this.settings.intervalAlertFactor = relaxed.factor;
      void this.saveSettings?.();
      new Notice(
        `Interval alerts relaxed: min ${relaxed.minDays}d, diff ${relaxed.diffPct}%, jump ${relaxed.factor}x (editable in Settings).`,
      );
      choose(div.config.primaryId);
    };
    const askLessBtn = btnRow.createEl("button", {
      text: "A. Ask less",
    });
    askLessBtn.setAttribute(
      "title",
      "Relax SM-20 alert thresholds (min x1.65, diff x1.9, jump x1.25) and keep default interval",
    );
    askLessBtn.addEventListener("click", () => relaxAlerts());

    const cleanupKeys = () => {
      document.removeEventListener("keydown", onKey, true);
      if (this.divergenceKeyCleanup === cleanupKeys) this.divergenceKeyCleanup = null;
    };
    const onKey = (ev: KeyboardEvent) => {
      if (!bar.isConnected) {
        cleanupKeys();
        return;
      }
      if (ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        choose(div.config.primaryId);
        return;
      }
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        choose(div.config.primaryId);
        return;
      }
      if (ev.key === "a" || ev.key === "A") {
        ev.preventDefault();
        ev.stopPropagation();
        relaxAlerts();
        return;
      }
      if (ev.key === "w" || ev.key === "W") {
        ev.preventDefault();
        ev.stopPropagation();
        choose("WEIGHTED");
        return;
      }
      if (ev.key === "m" || ev.key === "M") {
        ev.preventDefault();
        ev.stopPropagation();
        choose("MIN");
        return;
      }
      const idx = Number(ev.key) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= div.config.members.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      choose(div.config.members[idx].id);
    };
    this.divergenceKeyCleanup?.();
    this.divergenceKeyCleanup = cleanupKeys;
    document.addEventListener("keydown", onKey, true);
  }

  private async next() {
    await this.runAction(() => this.nextNow());
  }

  private async nextNow() {
    if (this.pendingBundleBlocksAdvance()) return;
    const slot = this.current;
    if (!slot) return;
    if (!(await this.flushEdits())) return;
    await this.persistMediaResumeIfChanged(slot);

    if (!canAdvanceReadingInSession(slot.id, this.advancedSlotIds)) {
      this.flash(`Already advanced in this session · ${this.remainingAfterCurrent()} left`);
      await this.advance();
      return;
    }

    const now = Date.now();
    const resolved = this.resolveActiveTopicAdvance(slot, now);
    this.cachedTopicAdvance = null;
    const { cur, effectiveAFactor } = resolved;
    const collectionSize = Math.max(1, this.elementsById.size);
    const advanced: TopicState = {
      interval: resolved.interval,
      aFactor: resolved.aFactor,
      dueMs: now + resolved.interval * 86_400_000,
    };
    const nextPriority = clampPriority(
      adjustTopicPriorityAfterCommit(
        slot.element.priority,
        cur.interval,
        advanced.interval,
        collectionSize,
        false,
      ),
    );
    const priorityChanged = nextPriority !== slot.element.priority;
    const placement = priorityChanged
      ? buildPriorityPlacement(
          this.elementsById.values(),
          slot.id,
          nextPriority,
        )
      : undefined;
    await this.emit("topic-advanced", slot.id, {
      schedule: topicStateToSchedule(advanced),
      operation: "advance",
      prioritySnapshot: slot.element.priority,
      ...(priorityChanged
        ? {
            newPriority: nextPriority,
            placement,
          }
        : {}),
      baseAFactor: cur.aFactor,
      effectiveAFactor,
      schedulingPolicyVersion: PRIORITY_SCHEDULING_POLICY_VERSION,
    });
    slot.element = {
      ...slot.element,
      schedule: topicStateToSchedule(advanced),
      priority: nextPriority,
    };
    this.elementsById.set(slot.id, slot.element);
    if (
      slot.file &&
      slot.element.type === "item" &&
      getIrType(this.app, slot.file) === "item"
    ) {
      await quietFrontmatterWrite(async () => {
        await this.app.fileManager.processFrontMatter(slot.file!, (f) => {
          writeTopicToFrontmatter(f, advanced);
          if (priorityChanged) {
            f["ir-priority"] = nextPriority;
          }
        });
      }, "topic-advanced");
    }
    this.advancedSlotIds.add(slot.id);
    this.processedSlotIds.add(slot.id);
    this.skippedSlotIds.delete(slot.id);
    diagnostics.action("review", "review.step", {
      action: "advance",
      phase: this.sessionPhase,
      kind: slot.element.type,
    });
    await this.exciteIfNeural(slot.id);
    this.onChange?.();
    await this.advance();
  }

  private async later() {
    await this.runAction(() => this.laterNow());
  }

  private async laterNow() {
    if (this.pendingBundleBlocksAdvance()) return;
    const slot = this.current;
    if (!slot) return;
    if (!(await this.flushEdits())) return;
    await this.persistMediaResumeIfChanged(slot);

    const cur =
      scheduleToTopicState(slot.element.schedule) ??
      ({
        dueMs: Date.now(),
        interval: 0,
        aFactor: this.settings.topicAFactor,
      } as TopicState);
    const postponed = laterToday(cur);
    const prevElement = slot.element;
    await this.emit("topic-advanced", slot.id, {
      schedule: topicStateToSchedule(postponed),
      operation: "later-today",
    });
    slot.element = {
      ...slot.element,
      schedule: topicStateToSchedule(postponed),
    };
    this.elementsById.set(slot.id, slot.element);
    if (
      slot.file &&
      slot.element.type === "item" &&
      getIrType(this.app, slot.file) === "item"
    ) {
      await quietFrontmatterWrite(async () => {
        await this.app.fileManager.processFrontMatter(slot.file!, (f) => {
          writeTopicToFrontmatter(f, postponed);
        });
      }, "later");
    }
    this.skippedSlotIds.add(slot.id);
    this.rememberReversible("later", slot, prevElement);
    diagnostics.action("review", "review.step", {
      action: "later",
      phase: this.sessionPhase,
      kind: slot.element.type,
    });
    this.flash(`Later today · ${this.remainingAfterCurrent()} left`, {
      showUndo: true,
    });
    this.onChange?.();
    await this.advance();
  }

  private async dismiss() {
    await this.runAction(() => this.dismissNow());
  }

  private async dismissNow() {
    if (this.pendingBundleBlocksAdvance()) return;
    const slot = this.current;
    if (!slot) return;
    if (!(await this.flushEdits())) return;
    const prevElement = slot.element;
    await this.emit("dismiss-set", slot.id, { dismissed: true });
    slot.element = { ...slot.element, dismissed: true };
    this.elementsById.set(slot.id, slot.element);
    if (
      slot.file &&
      slot.element.type === "item" &&
      getIrType(this.app, slot.file) === "item"
    ) {
      await quietFrontmatterWrite(
        () => setDismissed(this.app, slot.file!, true).then(() => undefined),
        "dismiss",
      );
    }
    try {
      const dayKey = repetitionDayKey();
      const curDrill = await this.ledger.readDrill(dayKey, this.elementsById);
      await this.ledger.writeDrill(removeDrillElement(curDrill, slot.id));
    } catch {
      // Ignore drill cleanup errors on dismiss.
    }
    this.processedSlotIds.add(slot.id);
    this.skippedSlotIds.delete(slot.id);
    this.rememberReversible("dismiss", slot, prevElement);
    diagnostics.action("review", "review.step", {
      action: "dismiss",
      phase: this.sessionPhase,
      kind: slot.element.type,
    });
    // Unconditional: on the last card `advance()` swaps in the session-complete
    // screen, which renders the pending flash itself, so the confirmation is
    // no longer swallowed when you dismiss the thing you were finishing on.
    this.flash(`Dismissed · ${this.remainingAfterCurrent()} left`, {
      showUndo: true,
    });
    const spliced = spliceDismissedSlot(this.queue, this.index);
    this.queue = spliced.queue;
    this.index = spliced.nextIndex - 1;
    this.onChange?.();
    await this.advance();
  }
}
