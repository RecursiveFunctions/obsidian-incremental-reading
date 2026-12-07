import {
  ItemView,
  Menu,
  Notice,
  Platform,
  TFile,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";

import type { LogState } from "./ir/log";
import { recentBookmarks } from "./ir/bookmark";
import { labelFor } from "./ir/labels";
import { promptConfirm } from "./confirm-modal";
import { IrLedger } from "./ir/ledger";
import {
  buildTree,
  buildPriorityRows,
  formatScheduleState,
  filterTreeByPredicate,
  isAncestorOf,
  rangeSelectIds,
  TreeNode,
} from "./ir/tree";
import {
  priorityUrgencyTier,
  treeClickKind,
  treeKeyCommand,
  treeNavId,
  treeRowCollapsed,
} from "./ir/tree-nav";
import { clampPriority } from "./ir/model";
import { treeRowLabel } from "./ir/labels";
import type { IrElement, IrType } from "./ir/model";
import type { SessionBarPhase } from "./review";
import {
  formatPriority,
  collectionSortOrder,
  planAdjacentBlockMove,
  planAdjust,
  planBlockInsertion,
  planSpread,
  type PriorityBatchPlan,
  type PriorityPlacementPreview,
} from "./ir/relative-priority";
import { mountPriorityEditor } from "./priority-prompt";
import type { ElementId } from "./ir/ids";
import { dueMsOf } from "./ir/queue-adapter";
import { findExtractEditorPosition } from "./ir/extract-range";
import { saveBody, stripFrontmatter } from "./ir/frontmatter-body";
import { hasCloze, listClozeGroups, setClozeHint } from "./cloze";
import {
  resolveViewportCapability,
  type ViewportCapability,
} from "./ir/viewport-tiers";
import { applyKeyboardAwareBottomSheet } from "./ir/mobile-viewport";
import {
  closeMobileActionSheet,
  openMobileActionSheet,
  type MobileSheetActionItem,
} from "./ui/mobile-action-sheet";
import {
  attachLeafCapabilityController,
  type LeafCapabilityHandle,
} from "./ui/leaf-capability";
import { findLeeches, type LeechDiagnosis } from "./ir/leech";

export const IR_TREE_VIEW_TYPE = "ir-tree-view";

/** Long enough to swallow a fast typist's keystrokes, short enough to feel live. */
const FILTER_DEBOUNCE_MS = 150;

/** Persist priority to the append-only ledger + note frontmatter (dual-write). */
export type CommitIrPriorityFn = (
  elementId: ElementId,
  file: TFile | null,
  priority: number,
) => Promise<void>;

/** Toggle dismiss in the ledger + note frontmatter. */
export type CommitIrDismissFn = (
  elementId: ElementId,
  file: TFile | null,
  dismissed: boolean,
) => Promise<void>;

/** Postpone an element by N days in the ledger + note frontmatter. */
export type CommitIrPostponeFn = (
  elementId: ElementId,
  file: TFile | null,
  days: number,
) => Promise<void>;

/** Move an element to a new parent in the ledger. */
export type CommitIrReparentFn = (
  elementId: ElementId,
  newParentId: ElementId | null,
) => Promise<void>;

/** Delete an element from the ledger, reparenting its children. */
export type CommitIrDeleteFn = (
  elementId: ElementId,
  parentId: ElementId | null,
) => Promise<void>;

/** Promote an extract to a standalone note. */
export type CommitIrPromoteFn = (
  elementId: ElementId,
  element: IrElement,
) => Promise<void>;

/** Attempt to re-anchor a drifted extract against its current source. */
export type CommitIrReanchorFn = (
  elementId: ElementId,
  element: IrElement,
) => Promise<boolean>;

/** Fork a ledger extract (second reading element). */
export type CommitIrForkFn = (elementId: ElementId) => void | Promise<void>;

/** Reset an element's schedule (isolated Forget / Reset). */
export type CommitIrResetFn = (
  elementId: ElementId,
  file: TFile | null,
) => Promise<void>;

export interface IrTreeViewHost {
  ledger: IrLedger;
  commitPriority?: CommitIrPriorityFn;
  commitDismiss?: CommitIrDismissFn;
  commitPostpone?: CommitIrPostponeFn;
  commitPostponeBatch?: (ids: readonly ElementId[], days: number) => Promise<number>;
  commitReparent?: CommitIrReparentFn;
  commitDelete?: CommitIrDeleteFn;
  commitPromote?: CommitIrPromoteFn;
  commitReanchor?: CommitIrReanchorFn;
  commitReset?: CommitIrResetFn;
  commitJumpInterval?: (
    elementId: ElementId,
    file: TFile | null,
    rawInput: string,
  ) => Promise<boolean>;
  commitAdvance?: (
    ids: readonly ElementId[],
    rawHorizon: string,
  ) => Promise<boolean>;
  forkExtract?: CommitIrForkFn;
  duplicateSibling?: CommitIrForkFn;
  startBranchReview?: (rootId: ElementId, includeFuture: boolean) => void;
  startSubsetReview?: (
    ids: readonly ElementId[],
    includeFuture: boolean,
    phase?: SessionBarPhase,
  ) => void;
  addToSession?: (ids: readonly ElementId[]) => void;
  /**
   * Open the review pane on the given (or most-recent-by-default)
   * reading bookmark. Wired in by the host plugin; absent in the tests
   * that construct the view without the resume integration.
   */
  resumeReading?: (id: ElementId) => Promise<boolean>;
  startNeuralReview?: (id: ElementId) => void;
  /**
   * If a review session is open, jump its cursor to this id. Returns
   * false when there is no session or the id is not in that queue.
   */
  revealInReview?: (id: ElementId) => boolean;
  displayMode?: "priority" | "sources";
  saveDisplayMode?: (mode: "priority" | "sources") => void;
  commitPriorityPlan?: (plan: PriorityBatchPlan) => Promise<void>;
  commitPriorityPreview?: (
    preview: PriorityPlacementPreview,
    file: TFile | null,
  ) => Promise<void>;
  commitSubsetReplace?: (
    findText: string,
    replaceText: string,
    options: { caseSensitive: boolean; wholeWord: boolean; subsetIds?: ReadonlySet<string> },
  ) => Promise<number>;
  commitExchangeImport?: (
    rawText: string,
    options: { conceptName?: string; targetFolder?: string },
  ) => Promise<number>;
  commitExchangeExport?: (
    format: "sm-xml" | "qa-txt" | "sm20-binary",
    options: { subsetIds?: ReadonlySet<string>; outPath?: string },
  ) => Promise<string>;
  initialCurrentElementId?: ElementId | null;
}

const ICONS: Record<IrType, string> = {
  topic: "book-open",
  extract: "scissors",
  item: "brackets",
};

import {
  computeSpreadPrioritiesSchedule,
  countActiveElementFilterRules,
  matchesElementFilter,
  planSubsetSearchAndReplace,
  type Sm20ElementFilter,
} from "./ir/sm20-collection-ops";
import { slugifyConceptId, upsertConceptGroup } from "./ir/concepts-references";
import { previewSuperMemoExchangeInput } from "./ir/sm20-exchange";
import { isSafeVaultRelativePath } from "./ir/source-paths";
import { formatDueLabel } from "./ir/due-label";
export { formatDueLabel };

export class IrTreeView extends ItemView {
  private ledger: IrLedger;
  /**
   * Element ids the user has explicitly collapsed. Session-only state
   * (UI commitment #5: expand/collapse per node). Default = expanded.
   */
  private collapsed: Set<string> = new Set();

  /** When true, dismissed elements are visible with a restore action. */
  private showDismissed = false;
  /** When true, filter the collection to detected leeches only. */
  private leechesOnly = false;
  /** Latest multi-criteria leech diagnoses keyed by element id. */
  private leechesById = new Map<string, LeechDiagnosis>();

  /** Current search/filter text (case-insensitive substring match). */
  private filterText = "";
  private advancedFilter: Sm20ElementFilter = {};
  private activeInlineTool:
    | "none"
    | "range-filter"
    | "spread"
    | "replace"
    | "concepts"
    | "exchange" = "none";
  private exchangeDraftText = "";
  private pendingRangeFocusSelector: string | null = null;
  private rangeAdvancedOpen = false;
  private readonly commitSubsetReplace?: IrTreeViewHost["commitSubsetReplace"];
  private readonly commitExchangeImport?: IrTreeViewHost["commitExchangeImport"];
  private readonly commitExchangeExport?: IrTreeViewHost["commitExchangeExport"];

  /**
   * Element types currently visible. All three on means "no type filter".
   * Persisted only for the lifetime of the view (session-only); rebuilt on
   * each open. Click a chip in the header to toggle.
   */
  private visibleTypes: Set<IrType> = new Set([
    "topic",
    "extract",
    "item",
  ]);
  private visibleStates: Set<"due" | "future" | "unscheduled"> = new Set([
    "due", "future", "unscheduled",
  ]);

  /**
   * Currently multi-selected row ids, session-only. Cmd/Ctrl+click toggles
   * a row in/out; Shift+click sets the selection to the inclusive range
   * from `selectionAnchorId` to the clicked row in visible-tree order. The
   * selection toolbar appears whenever this is non-empty.
   *
   * Pruned at the top of every `render()` to drop ids whose elements were
   * deleted between renders, so a stale id from a previous view of the
   * tree never lingers.
   */
  /**
   * Elements picked up for a move, or null when not moving.
   *
   * Reparenting was drag-only, which HTML5 drag makes a desktop-mouse
   * feature: no touch equivalent (commitment #5 fails on a phone) and no
   * keyboard equivalent (commitment #1). Move mode is the same operation
   * as two discrete steps, so it works from a tap, a key, or both.
   */
  private moveSourceIds: string[] | null = null;
  /** Pending debounced re-render for the filter box. */
  private filterRenderTimer: number | null = null;
  private selectedIds: Set<string> = new Set();
  private lastMatchedIds: Set<string> = new Set();
  private selectionAnchorId: string | null = null;
  /** Explicit touch-friendly multi-select checkbox mode (#65). */
  private selectMode = false;
  private leafCapHandle?: LeafCapabilityHandle;

  private get capability(): ViewportCapability {
    return (
      this.leafCapHandle?.getCapability() ??
      resolveViewportCapability({
        inlineWidthPx: this.contentEl?.clientWidth || 400,
        coarsePointer: Platform.isMobile,
        latchedHardwareKeyboard: false,
      })
    );
  }

  /** Element id currently being dragged (session-only). */
  private dragSourceId: string | null = null;

  /** Last loaded ledger snapshot, keyed by id. Used by the Promote command. */
  private elementsById = new Map<string, IrElement>();
  /** Cached ledger snapshot across UI-only re-renders (invalidated on refresh/onClose). */
  private cachedSnapshot: {
    state: Awaited<ReturnType<IrLedger["load"]>>;
    events: Awaited<ReturnType<IrLedger["loadEvents"]>>;
  } | null = null;
  /** Precomputed 1-based global priority rank per element id for O(1) row lookup. */
  private rankById = new Map<string, number>();
  /** Monotonic render generation token to cancel stale chunked renders. */
  private renderToken = 0;
  /** Pending requestAnimationFrame id for progressive row rendering. */
  private chunkRafId: number | null = null;

  /**
   * Element id under review right now (set by the review pane). When set,
   * the matching row gets highlighted and scrolled into view so the user
   * can see their position in the tree while reviewing.
   */
  private currentElementId: ElementId | null = null;

  /** Keyboard / click focus; independent of the review highlight. */
  private focusedId: string | null = null;
  private displayMode: "priority" | "sources";

  /** Delayed single-click so a double-click can cancel "reveal or open". */
  private pendingClickTimer: number | null = null;

  private readonly commitPriority?: CommitIrPriorityFn;
  private readonly commitDismiss?: CommitIrDismissFn;
  private readonly commitPostpone?: CommitIrPostponeFn;
  private readonly commitPostponeBatch?: IrTreeViewHost["commitPostponeBatch"];
  private readonly commitReparent?: CommitIrReparentFn;
  private readonly commitDelete?: CommitIrDeleteFn;
  private readonly commitPromote?: CommitIrPromoteFn;
  private readonly commitReanchor?: CommitIrReanchorFn;
  private readonly commitReset?: CommitIrResetFn;
  private readonly commitJumpInterval?: IrTreeViewHost["commitJumpInterval"];
  private readonly commitAdvance?: IrTreeViewHost["commitAdvance"];
  private readonly forkExtract?: CommitIrForkFn;
  private readonly duplicateSibling?: CommitIrForkFn;
  private readonly startBranchReview?: IrTreeViewHost["startBranchReview"];
  private readonly startSubsetReview?: IrTreeViewHost["startSubsetReview"];
  private readonly addToSession?: IrTreeViewHost["addToSession"];
  private readonly resumeReading?: (id: ElementId) => Promise<boolean>;
  private readonly startNeuralReview?: (id: ElementId) => void;
  private readonly revealInReview?: (id: ElementId) => boolean;
  private readonly saveDisplayMode?: (mode: "priority" | "sources") => void;
  private readonly commitPriorityPlan?: (plan: PriorityBatchPlan) => Promise<void>;
  private readonly commitPriorityPreview?: (
    preview: PriorityPlacementPreview,
    file: TFile | null,
  ) => Promise<void>;

  constructor(leaf: WorkspaceLeaf, host: IrTreeViewHost) {
    super(leaf);
    this.ledger = host.ledger;
    this.commitPriority = host.commitPriority;
    this.commitDismiss = host.commitDismiss;
    this.commitPostpone = host.commitPostpone;
    this.commitPostponeBatch = host.commitPostponeBatch;
    this.commitReparent = host.commitReparent;
    this.commitDelete = host.commitDelete;
    this.commitPromote = host.commitPromote;
    this.commitReanchor = host.commitReanchor;
    this.commitReset = host.commitReset;
    this.commitJumpInterval = host.commitJumpInterval;
    this.commitAdvance = host.commitAdvance;
    this.forkExtract = host.forkExtract;
    this.duplicateSibling = host.duplicateSibling;
    this.startBranchReview = host.startBranchReview;
    this.startSubsetReview = host.startSubsetReview;
    this.addToSession = host.addToSession;
    this.resumeReading = host.resumeReading;
    this.startNeuralReview = host.startNeuralReview;
    this.revealInReview = host.revealInReview;
    this.displayMode = host.displayMode ?? "priority";
    this.saveDisplayMode = host.saveDisplayMode;
    this.commitPriorityPlan = host.commitPriorityPlan;
    this.commitSubsetReplace = host.commitSubsetReplace;
    this.commitExchangeImport = host.commitExchangeImport;
    this.commitExchangeExport = host.commitExchangeExport;
    this.commitPriorityPreview = host.commitPriorityPreview;
    this.currentElementId = host.initialCurrentElementId ?? null;
  }

  openInlineTool(
    tool: "range-filter" | "spread" | "replace" | "concepts" | "exchange",
    initialExchangeText?: string,
  ): void {
    this.activeInlineTool = tool;
    if (initialExchangeText !== undefined) {
      this.exchangeDraftText = initialExchangeText;
    }
    void this.render();
  }

  getViewType(): string {
    return IR_TREE_VIEW_TYPE;
  }

  prioritySelection(): ElementId[] {
    const selected = this.selectedIds.size > 0
      ? new Set(this.selectedIds)
      : new Set(this.focusedId ? [this.focusedId] : []);
    return [...this.elementsById.values()]
      .filter((element) => selected.has(element.id))
      .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
      .map((element) => element.id);
  }

  getDisplayText(): string {
    return "Collection";
  }

  getIcon(): string {
    return "list-tree";
  }

  async onOpen(): Promise<void> {
    this.leafCapHandle?.destroy();
    this.leafCapHandle = attachLeafCapabilityController(this.contentEl, () => {
      void this.render();
    });
    this.registerDomEvent(this.contentEl, "keydown", (evt: KeyboardEvent) => {
      this.onTreeKey(evt);
    });
    await this.render();
  }

  private activeSheetBackdrop: HTMLElement | null = null;
  private sheetViewportCleanup: (() => void) | null = null;

  private closeActiveSheet(): void {
    this.sheetViewportCleanup?.();
    this.sheetViewportCleanup = null;
    this.activeSheetBackdrop?.remove();
    this.activeSheetBackdrop = null;
    this.contentEl.querySelector(".ir-adaptive-sheet-backdrop")?.remove();
  }

  async onClose(): Promise<void> {
    closeMobileActionSheet();
    this.closeActiveSheet();
    this.renderToken += 1;
    this.cachedSnapshot = null;
    this.leafCapHandle?.destroy();
    this.leafCapHandle = undefined;
    this.cancelPendingClick();
    if (this.chunkRafId !== null) {
      cancelAnimationFrame(this.chunkRafId);
      this.chunkRafId = null;
    }
    if (this.filterRenderTimer !== null) {
      window.clearTimeout(this.filterRenderTimer);
      this.filterRenderTimer = null;
    }
  }

  /**
   * Called by the review pane when the current slot changes. We expand
   * ancestors so the row is visible, then re-render to apply the highlight.
   * Pass `null` when review closes.
   */
  async setCurrentElementId(id: ElementId | null): Promise<void> {
    if (this.currentElementId === id && this.elementsById.size > 0) {
      if (id) this.scrollCurrentIntoView();
      return;
    }
    this.currentElementId = id;
    await this.render();
    if (id) this.scrollCurrentIntoView();
  }

  private scrollCurrentIntoView(): void {
    const row = this.contentEl.querySelector<HTMLElement>(
      ".ir-tree-row--current",
    );
    if (row) row.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /**
   * Expand every ancestor so the row is visible, re-render, then swap the
   * priority badge for the inline editor. Used by Alt+P (main.ts).
   *
   * @returns false when no IR element claims this vault path.
   */
  async revealPriorityEditorForNotePath(notePath: string): Promise<boolean> {
    const commitFn = this.commitPriority;
    if (!commitFn || !notePath) return false;

    let state;
    try {
      state = await this.ledger.load();
    } catch (e) {
      console.error("Incremental Reading: tree priority reveal load failed", e);
      return false;
    }

    let target: IrElement | null = null;
    for (const el of state.elements.values()) {
      if (el.notePath === notePath) {
        target = el;
        break;
      }
    }
    if (!target) return false;

    let cur: IrElement | undefined = target;
    while (cur?.parentId) {
      this.collapsed.delete(cur.parentId);
      cur = state.elements.get(cur.parentId);
    }
    this.focusedId = target.id;

    await this.render();
    this.ensureRowRendered(target.id);

    const wraps = Array.from(
      this.contentEl.querySelectorAll<HTMLElement>("[data-ir-element-id]"),
    );
    const priWrap = wraps.find(
      (w) => w.getAttribute("data-ir-element-id") === target!.id,
    );
    if (!priWrap) return false;

    const abs = target.notePath
      ? this.app.vault.getAbstractFileByPath(target.notePath)
      : null;
    const file = abs instanceof TFile ? abs : null;
    this.beginPriorityEdit(
      priWrap,
      target.id as ElementId,
      file,
      target.priority,
    );
    priWrap.closest(".ir-tree-node")?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
    return true;
  }

  /** Reload the tree from the ledger. Safe to call from the host plugin. */
  refresh(): Promise<void> {
    this.cachedSnapshot = null;
    return this.render();
  }

  /**
   * Anchored extracts the Promote command should act on: the multi-selection
   * if it contains any, otherwise the review-highlighted row.
   */
  unpromotedExtractsToPromote(): { id: ElementId; element: IrElement }[] {
    const out: { id: ElementId; element: IrElement }[] = [];
    const seen = new Set<string>();
    const consider = (id: string | null | undefined) => {
      if (!id || seen.has(id)) return;
      const el = this.elementsById.get(id);
      if (!el || el.type !== "extract" || el.notePath) return;
      seen.add(id);
      out.push({ id: id as ElementId, element: el });
    };
    for (const id of this.selectedIds) consider(id);
    if (out.length === 0) consider(this.currentElementId);
    return out;
  }

  hasUnpromotedExtractToPromote(): boolean {
    return this.unpromotedExtractsToPromote().length > 0;
  }

  private async render(): Promise<void> {
    const token = ++this.renderToken;
    if (this.chunkRafId !== null) {
      cancelAnimationFrame(this.chunkRafId);
      this.chunkRafId = null;
    }
    const container = this.contentEl;
    container.empty();
    container.addClass("ir-tree-view");
    if (Platform.isMobile) {
      container.addClass("ir-tree--mobile");
    }

    const header = container.createDiv({ cls: "ir-collection-header" });
    header.createEl("h4", { text: "Collection" });
    const controls = header.createDiv({ cls: "ir-collection-controls" });
    const segments = controls.createDiv({ cls: "ir-collection-segments" });
    segments.setAttribute("role", "group");
    segments.setAttribute("aria-label", "Collection view");
    for (const mode of ["priority", "sources"] as const) {
      const active = this.displayMode === mode;
      const tab = segments.createEl("button", {
        cls: active ? "ir-collection-segment is-active" : "ir-collection-segment",
        text: mode === "priority" ? "Priority" : "Sources",
        attr: { type: "button", "aria-pressed": String(active) },
      });
      tab.onclick = () => {
        if (this.displayMode === mode) return;
        this.displayMode = mode;
        this.saveDisplayMode?.(mode);
        void this.render();
      };
    }

    const actions = controls.createDiv({ cls: "ir-collection-actions" });
    const selectBtn = actions.createEl("button", {
      cls: `ir-collection-filter-button${this.selectMode ? " is-active" : ""}`,
      text: this.selectMode ? "Done" : "Select",
      attr: {
        type: "button",
        "aria-pressed": String(this.selectMode),
        "aria-label": this.selectMode ? "Exit selection mode" : "Select multiple elements",
      },
    });
    selectBtn.onclick = () => {
      this.selectMode = !this.selectMode;
      if (!this.selectMode) {
        this.selectedIds.clear();
        this.selectionAnchorId = null;
      }
      void this.render();
    };
    const activeRangeRules = countActiveElementFilterRules(this.advancedFilter);
    const activeFilterCount = (3 - this.visibleTypes.size) +
      (3 - this.visibleStates.size) + (this.showDismissed ? 1 : 0) +
      (this.leechesOnly ? 1 : 0) + activeRangeRules;
    const filters = actions.createEl("button", {
      cls: "ir-collection-filter-button",
      text: activeFilterCount > 0 ? `Filters ${activeFilterCount}` : "Filters",
      attr: { type: "button", "aria-label": "Filter collection" },
    });
    filters.onclick = (event) => this.showFiltersMenu(event);
    if (this.resumeReading) {
      const bookmarks = actions.createEl("button", {
        cls: "ir-collection-icon-button",
        attr: { type: "button", "aria-label": "Recent bookmarks" },
      });
      setIcon(bookmarks, "bookmark");
      bookmarks.onclick = (event) => void this.showRecentBookmarks(event);
    }
    const overflow = actions.createEl("button", {
      cls: "ir-collection-icon-button",
      attr: { type: "button", "aria-label": "Collection actions" },
    });
    setIcon(overflow, "ellipsis");
    overflow.onclick = (event) => this.showCollectionMenu(event);

    const searchRow = container.createDiv({ cls: "ir-collection-search" });
    const searchInput = searchRow.createEl("input", {
      cls: "ir-collection-search-input",
      type: "search",
      placeholder: "Search collection\u2026",
    });
    searchInput.value = this.filterText;
    // Debounced: a full render reloads the ledger and reads every non-dismissed
    // cloze note, so per-keystroke rendering re-read the whole collection on
    // the way to typing one word (and then had to steal focus back).
    searchInput.addEventListener("input", () => {
      this.filterText = searchInput.value;
      if (this.filterRenderTimer !== null) {
        window.clearTimeout(this.filterRenderTimer);
      }
      this.filterRenderTimer = window.setTimeout(() => {
        this.filterRenderTimer = null;
        void this.render();
      }, FILTER_DEBOUNCE_MS);
    });
    if (this.startSubsetReview && (this.filterText.trim().length > 0 || activeFilterCount > 0)) {
      const reviewFiltered = searchRow.createEl("button", {
        cls: "ir-tree-selection-bar-btn",
        text: "Review filtered",
        attr: { type: "button" },
      });
      reviewFiltered.onclick = () => {
        const ids = [...this.lastMatchedIds] as ElementId[];
        if (ids.length === 0) {
          new Notice("Incremental Reading: no filtered elements to review.");
          return;
        }
        this.startSubsetReview!(ids, true, "search");
      };
    }
    if (this.filterText) {
      requestAnimationFrame(() => {
        searchInput.focus();
        searchInput.setSelectionRange(
          searchInput.value.length,
          searchInput.value.length,
        );
      });
    }

    if (activeFilterCount > 0) {
      const chips = container.createDiv({ cls: "ir-collection-filter-chips" });
      const addChip = (label: string, remove: () => void) => {
        const chip = chips.createEl("button", { cls: "ir-collection-filter-chip", text: `${label} ×` });
        chip.onclick = () => { remove(); void this.render(); };
      };
      for (const type of ["topic", "extract", "item"] as const) {
        if (!this.visibleTypes.has(type)) addChip(`No ${type === "item" ? "cloze items" : `${type}s`}`,
          () => this.visibleTypes.add(type));
      }
      for (const state of ["due", "future", "unscheduled"] as const) {
        if (!this.visibleStates.has(state)) addChip(`No ${state}`, () => this.visibleStates.add(state));
      }
      if (this.showDismissed) addChip("Dismissed", () => { this.showDismissed = false; });
      if (this.leechesOnly) addChip("Leeches only", () => { this.leechesOnly = false; });
    }

    const body = container.createDiv({ cls: "ir-tree-body" });

    // Loading feedback for the first (uncached) ledger read; the chunked row
    // paint below replaces this placeholder. Cached re-renders are instant
    // and skip it.
    const loadingEl =
      this.cachedSnapshot === null
        ? body.createEl("p", {
            cls: "ir-tree-loading",
            text: "Loading collection…",
          })
        : null;

    let state: Awaited<ReturnType<IrLedger["load"]>>;
    let events: Awaited<ReturnType<IrLedger["loadEvents"]>> = [];
    if (this.cachedSnapshot) {
      state = this.cachedSnapshot.state;
      events = this.cachedSnapshot.events;
    } else {
      try {
        [state, events] = await Promise.all([
          this.ledger.load(),
          this.ledger.loadEvents(),
        ]);
      } catch (e) {
        if (token !== this.renderToken) return;
        console.error("Incremental Reading: tree view load failed", e);
        loadingEl?.remove();
        body.createEl("p", {
          text:
            "Could not load the IR ledger. See the developer console.",
        });
        return;
      }
      if (token !== this.renderToken) return;
      loadingEl?.remove();
      this.cachedSnapshot = { state, events };
    }

    if (this.currentElementId) {
      let cur = state.elements.get(this.currentElementId);
      while (cur?.parentId) {
        this.collapsed.delete(cur.parentId);
        cur = state.elements.get(cur.parentId);
      }
    }

    this.elementsById = new Map(state.elements);
    this.leechesById = new Map(
      findLeeches(state, events, { includeDismissed: this.showDismissed }).map(
        (diag) => [diag.elementId, diag],
      ),
    );
    const allElements = Array.from(state.elements.values());
    const sortedIds = collectionSortOrder(allElements);
    this.rankById = new Map(sortedIds.map((id, idx) => [id, idx + 1]));
    const elements = this.displayMode === "priority" || this.showDismissed
      ? allElements
      : allElements.filter((e) => !e.dismissed);
    const dismissedCount = allElements.filter((e) => e.dismissed).length;

    if (elements.length === 0) {
      body.createEl("p", {
        text: dismissedCount > 0
          ? `No active IR elements. ${dismissedCount} dismissed (toggle above).`
          : "No IR elements yet. Mark a note as an IR topic to get started.",
      });
      return;
    }

    this.maskSpoilers = this.currentElementId !== null;
    this.itemBodies = this.maskSpoilers
      ? await this.loadItemBodies(elements)
      : new Map();
    if (token !== this.renderToken) return;

    // Drop selection ids whose elements were deleted between renders. We
    // walk all elements (not just visible/non-dismissed) so toggling
    // showDismissed doesn't silently shrink the selection.
    const validIds = new Set(allElements.map((e) => e.id));
    for (const id of Array.from(this.selectedIds)) {
      if (!validIds.has(id as ElementId)) {
        this.selectedIds.delete(id);
        if (this.selectionAnchorId === id) this.selectionAnchorId = null;
      }
    }

    let roots = this.displayMode === "priority"
      ? buildPriorityRows(elements, Date.now()).map((entry) => ({
          id: entry.element.id,
          type: entry.element.type,
          element: entry.element,
          children: [],
        }))
      : buildTree(elements);
    const queryRaw = this.filterText.trim();
    const query = queryRaw.toLowerCase();
    const hasTextFilter = queryRaw.length > 0;
    const hasTypeFilter = this.visibleTypes.size < 3;
    const hasStateFilter = this.visibleStates.size < 3 || !this.showDismissed;
    const hasRangeFilter = activeRangeRules > 0;
    if (this.activeInlineTool !== "none") {
      this.renderInlineCollectionToolDrawer(body, elements);
    } else if (hasRangeFilter) {
      const strip = body.createDiv({ cls: "ir-active-filter-strip" });
      strip.createSpan({
        cls: "ir-active-filter-text",
        text: `${activeRangeRules} metric range${activeRangeRules === 1 ? "" : "s"} active`,
      });
      const editBtn = strip.createEl("button", {
        cls: "ir-review-util-btn",
        type: "button",
        text: "Edit",
      });
      editBtn.onclick = () => {
        this.activeInlineTool = "range-filter";
        void this.render();
      };
      const clearBtn = strip.createEl("button", {
        cls: "ir-review-util-btn",
        type: "button",
        text: "Clear",
      });
      clearBtn.onclick = () => {
        this.advancedFilter = {};
        void this.render();
      };
    }
    if (hasTextFilter || hasTypeFilter || hasStateFilter || this.leechesOnly || hasRangeFilter) {
      this.lastMatchedIds = new Set<string>();
      const filterNowMs = Date.now();
      roots = filterTreeByPredicate(roots, (node) => {
        if (!this.visibleTypes.has(node.type)) return false;
        if (node.element.dismissed) return this.showDismissed;
        if (this.leechesOnly && !this.leechesById.has(node.id)) return false;
        if (hasRangeFilter && !matchesElementFilter(node.element, this.advancedFilter, filterNowMs)) {
          return false;
        }
        const due = dueMsOf(node.element);
        const state = !Number.isFinite(due) ? "unscheduled" : due <= filterNowMs ? "due" : "future";
        if (!this.visibleStates.has(state)) return false;
        const matches = !hasTextFilter || this.rowLabel(node.element).toLowerCase().includes(query);
        if (matches) this.lastMatchedIds.add(node.id);
        return matches;
      });
      if (roots.length === 0) {
        body.createEl("p", {
          cls: "ir-tree-empty-filter",
          text: this.emptyFilterMessage(queryRaw, hasTypeFilter),
        });
        this.lastNodeIds = new Set();
        this.lastMatchedIds = new Set();
        this.lastRenderedRoots = [];
        return;
      }
    }
    this.lastNodeIds = this.collectNodeIds(roots);
    this.lastRenderedRoots = roots;

    if (this.moveSourceIds) {
      this.renderMoveBanner(body);
    } else if (this.selectedIds.size > 0) {
      this.renderSelectionToolbar(body, state);
    } else if (this.selectMode) {
      const hintBar = body.createDiv({ cls: "ir-tree-selection-bar" });
      hintBar.createSpan({
        cls: "ir-tree-selection-bar-count",
        text: "Tap rows to select multiple elements",
      });
    }

    if (this.displayMode === "sources" && this.commitReparent) {
      const dropRoot = body.createDiv({ cls: "ir-tree-drop-root" });
      dropRoot.setText("Drop here to make a root element");
      dropRoot.addEventListener("dragover", (e) => {
        if (!this.dragSourceId) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        dropRoot.addClass("ir-tree-drop-root--active");
      });
      dropRoot.addEventListener("dragleave", () => {
        dropRoot.removeClass("ir-tree-drop-root--active");
      });
      dropRoot.addEventListener("drop", (e) => {
        e.preventDefault();
        dropRoot.removeClass("ir-tree-drop-root--active");
        const sourceId = this.dragSourceId;
        if (!sourceId) return;
        this.dragSourceId = null;
        void (async () => {
          try {
            await this.commitReparent!(sourceId as ElementId, null);
          } catch (err) {
            console.error("Incremental Reading: reparent to root failed", err);
            new Notice("Incremental Reading: could not move element.");
          }
          void this.render();
        })();
      });
    }

    const ul = body.createEl("ul", { cls: "ir-tree-root", attr: { role: "tree" } });
    const orderPreview: string[] = [];
    const walkIds = (n: TreeNode): void => {
      orderPreview.push(n.id);
      if (this.rowIsCollapsed(n.id)) return;
      for (const c of n.children) walkIds(c);
    };
    for (const root of roots) walkIds(root);
    if (!this.focusedId || !orderPreview.includes(this.focusedId)) {
      this.focusedId =
        (this.currentElementId && orderPreview.includes(this.currentElementId)
          ? this.currentElementId
          : orderPreview[0]) ?? null;
    }
    this.renderRootsChunked(ul, roots, token);
    if (this.currentElementId) this.scrollCurrentIntoView();
    if (!this.filterText && this.focusedId) {
      const keep = this.focusedId;
      requestAnimationFrame(() => {
        this.contentEl
          .querySelector<HTMLElement>(
            `.ir-tree-row[data-ir-tree-id="${CSS.escape(keep)}"]`,
          )
          ?.focus();
      });
    }
  }

  private pendingRootList: TreeNode[] = [];
  private pendingRootIndex = 0;
  private pendingRootUl: HTMLElement | null = null;

  /**
   * Render initial visible batch synchronously so the view opens immediately,
   * and stream any remaining root subtrees across animation frames.
   */
  private renderRootsChunked(
    ul: HTMLElement,
    roots: TreeNode[],
    token: number,
  ): void {
    const INITIAL_BUDGET = 120;
    const CHUNK_BUDGET = 150;
    const AUTO_PUMP_CAP = 300;
    const targetIds = new Set<string>();
    if (this.currentElementId) targetIds.add(this.currentElementId);
    if (this.focusedId) targetIds.add(this.focusedId);

    const rootContainsTarget = (node: TreeNode): boolean => {
      if (targetIds.has(node.id)) return true;
      if (this.rowIsCollapsed(node.id)) return false;
      return node.children.some(rootContainsTarget);
    };

    let requiredEndIndex = 0;
    if (targetIds.size > 0) {
      for (let i = 0; i < roots.length; i += 1) {
        if (rootContainsTarget(roots[i])) {
          requiredEndIndex = i + 1;
        }
      }
    }

    this.pendingRootList = roots;
    this.pendingRootIndex = 0;
    this.pendingRootUl = ul;

    let renderedRows = 0;
    while (
      this.pendingRootIndex < roots.length &&
      (renderedRows < INITIAL_BUDGET || this.pendingRootIndex < requiredEndIndex)
    ) {
      const root = roots[this.pendingRootIndex++];
      renderedRows += this.renderNode(ul, root);
    }

    const pumpBatch = () => {
      if (token !== this.renderToken || !this.pendingRootUl) {
        this.chunkRafId = null;
        return;
      }
      let batchRows = 0;
      while (
        this.pendingRootIndex < this.pendingRootList.length &&
        batchRows < CHUNK_BUDGET
      ) {
        const root = this.pendingRootList[this.pendingRootIndex++];
        batchRows += this.renderNode(this.pendingRootUl, root);
      }
      renderedRows += batchRows;
      if (
        this.pendingRootIndex < this.pendingRootList.length &&
        renderedRows < AUTO_PUMP_CAP
      ) {
        this.chunkRafId = requestAnimationFrame(pumpBatch);
      } else {
        this.chunkRafId = null;
      }
    };

    if (this.pendingRootIndex < roots.length) {
      if (renderedRows < AUTO_PUMP_CAP) {
        this.chunkRafId = requestAnimationFrame(pumpBatch);
      }
      // Beyond AUTO_PUMP_CAP (300 rows), materialize additional chunks lazily as
      // the user scrolls near the bottom rather than creating 25,000+ idle DOM rows.
      const scrollHost = ul.parentElement ?? this.contentEl;
      if (typeof scrollHost?.addEventListener === "function") {
        const onScroll = () => {
          if (token !== this.renderToken || !this.pendingRootUl) {
            scrollHost.removeEventListener("scroll", onScroll);
            return;
          }
          if (this.pendingRootIndex >= this.pendingRootList.length) {
            scrollHost.removeEventListener("scroll", onScroll);
            return;
          }
          const nearBottom =
            scrollHost.scrollTop + scrollHost.clientHeight * 3 >= scrollHost.scrollHeight - 200;
          if (nearBottom && this.chunkRafId === null) {
            this.chunkRafId = requestAnimationFrame(() => {
              this.chunkRafId = null;
              if (token !== this.renderToken || !this.pendingRootUl) return;
              let batchRows = 0;
              while (
                this.pendingRootIndex < this.pendingRootList.length &&
                batchRows < CHUNK_BUDGET
              ) {
                const root = this.pendingRootList[this.pendingRootIndex++];
                batchRows += this.renderNode(this.pendingRootUl, root);
              }
            });
          }
        };
        scrollHost.addEventListener("scroll", onScroll, { passive: true });
      }
    }
  }

  /** Ensure that a specific element ID has been materialized into the DOM. */
  private ensureRowRendered(id: string): void {
    if (
      this.contentEl.querySelector(
        `.ir-tree-row[data-ir-tree-id="${CSS.escape(id)}"]`,
      )
    ) {
      return;
    }
    if (!this.pendingRootUl) return;
    while (this.pendingRootIndex < this.pendingRootList.length) {
      const root = this.pendingRootList[this.pendingRootIndex++];
      this.renderNode(this.pendingRootUl, root);
      if (
        this.contentEl.querySelector(
          `.ir-tree-row[data-ir-tree-id="${CSS.escape(id)}"]`,
        )
      ) {
        break;
      }
    }
  }

  private lastNodeIds: Set<string> = new Set();
  private lastRenderedRoots: TreeNode[] = [];

  /**
   * Whether the current render should hide cloze answers / extract source
   * text behind a neutral label. Refreshed at the top of each render based
   * on whether an IR review pane is open.
   */
  private maskSpoilers = false;

  /**
   * Cloze item note bodies (frontmatter stripped) keyed by element id. Two
   * UI features depend on it: (1) masked rows render the cloze question with
   * its answer redacted to `____`; (2) the row context menu offers
   * "Edit cloze hint(s)" only for items that actually contain `{{cN::…}}`
   * syntax. Populated at the top of every render via `vault.cachedRead`, so
   * the cost is bounded by the number of cloze items and shared with
   * Obsidian's read cache.
   */
  private itemBodies: Map<string, string> = new Map();

  /**
   * Read each cloze item's note body once per render so masked rows can show
   * the question with its answer redacted (`A is defined as ____`) instead
   * of the neutral `Cloze item (xxxxxx)` placeholder. Bodies are fetched in
   * parallel via `cachedRead`, which is in-memory after the first hit, so
   * this is essentially free on subsequent renders. Items whose note can't
   * be resolved (deleted, ledger-only, missing) silently fall through to the
   * placeholder via the helper in `labels.ts`.
   */
  private async loadItemBodies(
    elements: IrElement[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const needDiskRead: IrElement[] = [];
    for (let i = 0; i < elements.length; i += 1) {
      const e = elements[i]!;
      if (e.type !== "item" || e.dismissed) continue;
      if (e.text && e.text.trim().length > 0) {
        const body = stripFrontmatter(e.text);
        if (hasCloze(body)) out.set(e.id, body);
      } else if (e.notePath) {
        needDiskRead.push(e);
      }
    }
    if (needDiskRead.length > 0) {
      await Promise.all(
        needDiskRead.map(async (e) => {
          try {
            const file = this.app.vault.getAbstractFileByPath(e.notePath!);
            if (!(file instanceof TFile)) return;
            const raw = await this.app.vault.cachedRead(file);
            const body = stripFrontmatter(raw);
            if (hasCloze(body)) out.set(e.id, body);
          } catch (err) {
            console.error(
              "Incremental Reading: tree masked-cloze body load failed",
              err,
            );
          }
        }),
      );
    }
    return out;
  }

  private rowLabel(el: IrElement): string {
    return treeRowLabel(el, this.maskSpoilers, this.itemBodies.get(el.id));
  }

  /**
   * Compact "5m ago" / "2h ago" / "3d ago" style. Returns "just now" for
   * deltas under a minute, falls through to weeks/months for the long
   * tail. We never reach for full datetime libraries here — the strings
   * only show up in the recent-reading list, where roughness is fine and
   * an extra dependency would be overkill.
   */
  private relativeTime(updatedAt: number, now: number): string {
    const dt = Math.max(0, now - updatedAt);
    const min = 60_000;
    const hr = 60 * min;
    const day = 24 * hr;
    if (dt < min) return "just now";
    if (dt < hr) return `${Math.floor(dt / min)}m ago`;
    if (dt < day) return `${Math.floor(dt / hr)}h ago`;
    if (dt < 7 * day) return `${Math.floor(dt / day)}d ago`;
    if (dt < 30 * day) return `${Math.floor(dt / day / 7)}w ago`;
    return `${Math.floor(dt / day / 30)}mo ago`;
  }

  private showCollectionMenu(event: MouseEvent): void {
    if (Platform.isMobile) {
      this.showCollectionSheet(event.currentTarget as HTMLElement | null);
      return;
    }
    const menu = new Menu();
    menu.addItem((item) => item
      .setTitle(this.showDismissed ? "Hide dismissed" : "Show dismissed")
      .setIcon(this.showDismissed ? "eye-off" : "eye")
      .onClick(() => {
        this.showDismissed = !this.showDismissed;
        void this.render();
      }));
    if (this.displayMode === "sources") {
      menu.addSeparator();
      menu.addItem((item) => item.setTitle("Expand all").setIcon("chevrons-down-up")
        .onClick(() => {
          this.collapsed.clear();
          void this.render();
        }));
      menu.addItem((item) => item.setTitle("Collapse all").setIcon("chevrons-up-down")
        .onClick(() => {
          for (const id of this.lastNodeIds) this.collapsed.add(id);
          void this.render();
        }));
    }
    menu.addSeparator();
    if (this.commitPriority) {
      menu.addItem((item) => item
        .setTitle("Spread priorities…")
        .setIcon("arrow-up-down")
        .onClick(() => {
          this.activeInlineTool = this.activeInlineTool === "spread" ? "none" : "spread";
          void this.render();
        }));
    }
    if (this.commitSubsetReplace) {
      menu.addItem((item) => item
        .setTitle("Search & replace in subset…")
        .setIcon("replace")
        .onClick(() => {
          this.activeInlineTool = this.activeInlineTool === "replace" ? "none" : "replace";
          void this.render();
        }));
    }
    menu.addItem((item) => item
      .setTitle("Concept groups…")
      .setIcon("folder-tree")
      .onClick(() => {
        this.activeInlineTool = this.activeInlineTool === "concepts" ? "none" : "concepts";
        void this.render();
      }));
    if (this.commitExchangeImport || this.commitExchangeExport) {
      menu.addItem((item) => item
        .setTitle("Import / export SuperMemo (.xml, .txt)…")
        .setIcon("arrow-left-right")
        .onClick(() => {
          this.activeInlineTool = this.activeInlineTool === "exchange" ? "none" : "exchange";
          void this.render();
        }));
    }
    menu.showAtMouseEvent(event);
  }

  private showCollectionSheet(trigger: HTMLElement | null): void {
    const sheet = this.openSheet("Collection actions", trigger);
    const addAction = (label: string, run: () => void) => {
      const btn = sheet.createEl("button", {
        cls: "ir-sheet-option",
        type: "button",
        text: label,
      });
      btn.onclick = () => {
        this.closeActiveSheet();
        run();
      };
    };
    addAction(this.showDismissed ? "Hide dismissed" : "Show dismissed", () => {
      this.showDismissed = !this.showDismissed;
      void this.render();
    });
    if (this.displayMode === "sources") {
      addAction("Expand all", () => {
        this.collapsed.clear();
        void this.render();
      });
      addAction("Collapse all", () => {
        for (const id of this.lastNodeIds) this.collapsed.add(id);
        void this.render();
      });
    }
    if (this.commitPriority) {
      addAction("Spread priorities…", () => {
        this.activeInlineTool = "spread";
        void this.render();
      });
    }
    if (this.commitSubsetReplace) {
      addAction("Search & replace in subset…", () => {
        this.activeInlineTool = "replace";
        void this.render();
      });
    }
    addAction("Concept groups…", () => {
      this.activeInlineTool = "concepts";
      void this.render();
    });
    if (this.commitExchangeImport || this.commitExchangeExport) {
      addAction("Import / export SuperMemo (.xml, .txt)…", () => {
        this.activeInlineTool = "exchange";
        void this.render();
      });
    }
  }

  private showFiltersMenu(event: MouseEvent): void {
    if (Platform.isMobile) {
      this.showFiltersSheet(event.currentTarget as HTMLElement | null);
      return;
    }
    const menu = new Menu();
    const types: Array<[IrType, string]> = [
      ["topic", "Topics"], ["extract", "Extracts"], ["item", "Cloze items"],
    ];
    for (const [type, label] of types) {
      menu.addItem((item) => item.setTitle(label).setChecked(this.visibleTypes.has(type))
        .onClick(() => {
          if (this.visibleTypes.has(type) && this.visibleTypes.size > 1) this.visibleTypes.delete(type);
          else this.visibleTypes.add(type);
          void this.render();
        }));
    }
    menu.addSeparator();
    for (const state of ["due", "future", "unscheduled"] as const) {
      const label = state[0].toUpperCase() + state.slice(1);
      menu.addItem((item) => item.setTitle(label).setChecked(this.visibleStates.has(state))
        .onClick(() => {
          if (this.visibleStates.has(state) && this.visibleStates.size > 1) this.visibleStates.delete(state);
          else this.visibleStates.add(state);
          void this.render();
        }));
    }
    menu.addItem((item) => item.setTitle("Dismissed").setChecked(this.showDismissed)
      .onClick(() => { this.showDismissed = !this.showDismissed; void this.render(); }));
    menu.addItem((item) => item.setTitle("Leeches only").setChecked(this.leechesOnly)
      .onClick(() => { this.leechesOnly = !this.leechesOnly; void this.render(); }));
    menu.addItem((item) => item.setTitle("Numeric & metric ranges…").setIcon("sliders-horizontal")
      .onClick(() => {
        this.activeInlineTool = this.activeInlineTool === "range-filter" ? "none" : "range-filter";
        void this.render();
      }));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("Reset filters").setIcon("rotate-ccw").onClick(() => {
      this.visibleTypes = new Set(["topic", "extract", "item"]);
      this.visibleStates = new Set(["due", "future", "unscheduled"]);
      this.showDismissed = false;
      this.leechesOnly = false;
      this.advancedFilter = {};
      void this.render();
    }));
    menu.showAtMouseEvent(event);
  }

  private async showRecentBookmarks(event: MouseEvent): Promise<void> {
    if (Platform.isMobile) {
      await this.showBookmarksSheet(event.currentTarget as HTMLElement | null);
      return;
    }
    const menu = new Menu();
    try {
      const [bookmarks, state] = await Promise.all([
        this.ledger.loadBookmarks(),
        this.ledger.load(),
      ]);
      let count = 0;
      const now = Date.now();
      for (const bookmark of recentBookmarks(bookmarks)) {
        const element = state.elements.get(bookmark.elementId as ElementId);
        if (!element || element.dismissed ||
          (element.type !== "topic" && element.type !== "extract")) continue;
        menu.addItem((item) => item
          .setTitle(`${labelFor(element)} · ${this.relativeTime(bookmark.updatedAt, now)}`)
          .setIcon(ICONS[element.type] ?? "bookmark")
          .onClick(() => void this.resumeReading?.(element.id)));
        count += 1;
        if (count >= 5) break;
      }
      if (count === 0) {
        menu.addItem((item) => item.setTitle("No recent bookmarks").setDisabled(true));
      }
    } catch (error) {
      console.error("Incremental Reading: recent bookmark load failed", error);
      menu.addItem((item) => item.setTitle("Could not load bookmarks").setDisabled(true));
    }
    menu.showAtMouseEvent(event);
  }

  private openSheet(title: string, restoreFocus?: HTMLElement | null): HTMLElement {
    this.closeActiveSheet();
    const hostRoot = Platform.isMobile ? this.contentEl.ownerDocument.body : this.contentEl;
    const backdrop = hostRoot.createDiv({ cls: "ir-adaptive-sheet-backdrop" });
    this.activeSheetBackdrop = backdrop;
    const sheet = backdrop.createDiv({ cls: "ir-adaptive-sheet" });
    if (Platform.isMobile) {
      this.sheetViewportCleanup = applyKeyboardAwareBottomSheet(sheet, 12);
    }
    sheet.setAttr("role", "dialog");
    sheet.setAttr("aria-modal", "true");
    sheet.setAttr("aria-label", title);
    sheet.tabIndex = -1;
    const header = sheet.createDiv({ cls: "ir-adaptive-sheet-header" });
    header.createEl("h3", { text: title });
    const doneBtn = header.createEl("button", { text: "Done", type: "button" });
    const focusables = (): HTMLElement[] =>
      Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
    const close = () => {
      document.removeEventListener("keydown", onKeydown, true);
      backdrop.remove();
      if (this.activeSheetBackdrop === backdrop) this.activeSheetBackdrop = null;
      restoreFocus?.focus();
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (!backdrop.isConnected) {
        document.removeEventListener("keydown", onKeydown, true);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === "Tab") {
        const items = focusables();
        if (items.length === 0) {
          event.preventDefault();
          sheet.focus();
          return;
        }
        const first = items[0]!;
        const last = items[items.length - 1]!;
        const active = document.activeElement as HTMLElement | null;
        if (!active || !sheet.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    doneBtn.onclick = close;
    backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(); });
    document.addEventListener("keydown", onKeydown, true);
    requestAnimationFrame(() => {
      if (backdrop.isConnected) (focusables()[0] ?? doneBtn).focus();
    });
    return sheet;
  }

  private showFiltersSheet(trigger: HTMLElement | null): void {
    const sheet = this.openSheet("Filters", trigger);
    const addToggle = (label: string, checked: boolean, toggle: () => void) => {
      const button = sheet.createEl("button", { cls: "ir-sheet-option", type: "button", text: label });
      button.setAttr("aria-pressed", String(checked));
      if (checked) button.addClass("is-active");
      button.onclick = () => { toggle(); void this.render(); };
    };
    for (const [type, label] of [["topic", "Topics"], ["extract", "Extracts"], ["item", "Cloze items"]] as const) {
      addToggle(label, this.visibleTypes.has(type), () => {
        if (this.visibleTypes.has(type) && this.visibleTypes.size > 1) this.visibleTypes.delete(type);
        else this.visibleTypes.add(type);
      });
    }
    for (const state of ["due", "future", "unscheduled"] as const) {
      addToggle(state[0].toUpperCase() + state.slice(1), this.visibleStates.has(state), () => {
        if (this.visibleStates.has(state) && this.visibleStates.size > 1) this.visibleStates.delete(state);
        else this.visibleStates.add(state);
      });
    }
    addToggle("Dismissed", this.showDismissed, () => { this.showDismissed = !this.showDismissed; });
    addToggle("Leeches only", this.leechesOnly, () => { this.leechesOnly = !this.leechesOnly; });
    const rangeBtn = sheet.createEl("button", {
      cls: `ir-sheet-option${countActiveElementFilterRules(this.advancedFilter) > 0 ? " is-active" : ""}`,
      type: "button",
      text: "Numeric & metric ranges…",
    });
    rangeBtn.onclick = () => {
      this.closeActiveSheet();
      this.activeInlineTool = "range-filter";
      void this.render();
    };
    const resetBtn = sheet.createEl("button", {
      cls: "ir-sheet-option",
      type: "button",
      text: "Reset all filters",
    });
    resetBtn.onclick = () => {
      this.visibleTypes = new Set(["topic", "extract", "item"]);
      this.visibleStates = new Set(["due", "future", "unscheduled"]);
      this.showDismissed = false;
      this.leechesOnly = false;
      this.advancedFilter = {};
      this.closeActiveSheet();
      void this.render();
    };
  }

  private async showBookmarksSheet(trigger: HTMLElement | null): Promise<void> {
    const sheet = this.openSheet("Recent bookmarks", trigger);
    const [bookmarks, state] = await Promise.all([this.ledger.loadBookmarks(), this.ledger.load()]);
    let count = 0;
    const now = Date.now();
    for (const bookmark of recentBookmarks(bookmarks)) {
      const element = state.elements.get(bookmark.elementId as ElementId);
      if (!element || element.dismissed || (element.type !== "topic" && element.type !== "extract")) continue;
      const button = sheet.createEl("button", {
        cls: "ir-sheet-option",
        text: `${this.rowLabel(element)} · ${this.relativeTime(bookmark.updatedAt, now)}`,
      });
      button.onclick = () => void this.resumeReading?.(element.id);
      if (++count >= 5) break;
    }
    if (count === 0) sheet.createDiv({ cls: "ir-sheet-empty", text: "No recent bookmarks" });
  }

  /**
   * Pre-order walk of the currently-rendered tree, collapsed-children
   * excluded. Used by shift+click to define what "the range from anchor to
   * here" means in the user's visual model.
   */
  private visibleNodeOrder(): string[] {
    const out: string[] = [];
    const walk = (n: TreeNode): void => {
      out.push(n.id);
      if (this.rowIsCollapsed(n.id)) return;
      for (const c of n.children) walk(c);
    };
    for (const r of this.lastRenderedRoots) walk(r);
    return out;
  }

  private filterForcesExpand(): boolean {
    return (
      this.filterText.trim().length > 0 ||
      this.visibleTypes.size < 3 ||
      this.visibleStates.size < 3 ||
      this.leechesOnly ||
      countActiveElementFilterRules(this.advancedFilter) > 0
    );
  }

  private rowIsCollapsed(id: string): boolean {
    return treeRowCollapsed(this.collapsed, id, this.filterForcesExpand());
  }

  private findRenderedNode(id: string): TreeNode | null {
    const walk = (nodes: TreeNode[]): TreeNode | null => {
      for (const n of nodes) {
        if (n.id === id) return n;
        const found = walk(n.children);
        if (found) return found;
      }
      return null;
    };
    return walk(this.lastRenderedRoots);
  }

  private cancelPendingClick(): void {
    if (this.pendingClickTimer !== null) {
      window.clearTimeout(this.pendingClickTimer);
      this.pendingClickTimer = null;
    }
  }

  private onRowClick(
    e: MouseEvent,
    node: TreeNode,
    titleTarget: string | null,
  ): void {
    if (this.selectMode) {
      e.preventDefault();
      this.cancelPendingClick();
      if (e.shiftKey) this.extendRowSelectionTo(node.id);
      else this.toggleRowSelection(node.id);
      this.focusedId = node.id;
      void this.render();
      return;
    }
    const kind = treeClickKind({
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      detail: e.detail,
    });
    if (kind === "select") {
      e.preventDefault();
      this.cancelPendingClick();
      if (e.shiftKey) this.extendRowSelectionTo(node.id);
      else this.toggleRowSelection(node.id);
      this.focusedId = node.id;
      void this.render();
      return;
    }
    this.focusedId = node.id;
    if (kind === "open-note") {
      this.cancelPendingClick();
      // detail>=2 IS a double-click; the browser will also dispatch the
      // dedicated `dblclick` event on the same row (which passes edit:true).
      // Do the edit-mode open here too so a single openFile call reaches
      // Obsidian, avoiding a preview-then-source flicker.
      if (titleTarget) void this.openNote(titleTarget, node.element, { edit: true });
      return;
    }
    this.cancelPendingClick();
    if (Platform.isMobile) {
      void this.revealOrOpen(node);
      return;
    }
    this.pendingClickTimer = window.setTimeout(() => {
      this.pendingClickTimer = null;
      void this.revealOrOpen(node);
    }, 300);
  }

  private async revealOrOpen(node: TreeNode): Promise<void> {
    if (this.revealInReview?.(node.id as ElementId)) return;
    const path = node.element.notePath ?? node.element.anchor?.sourcePath;
    if (path) await this.openNote(path, node.element);
  }

  private async enterReview(id: string): Promise<void> {
    if (this.revealInReview?.(id as ElementId)) return;
    if (this.resumeReading) {
      await this.resumeReading(id as ElementId);
      return;
    }
    const node = this.findRenderedNode(id);
    if (node) await this.revealOrOpen(node);
  }

  private focusId(id: string | null): void {
    if (id) this.ensureRowRendered(id);
    this.focusedId = id;
    const order = this.visibleNodeOrder();
    const rows = Array.from(
      this.contentEl.querySelectorAll<HTMLElement>(".ir-tree-row"),
    );
    for (const row of rows) {
      const rid = row.getAttribute("data-ir-tree-id");
      const on = rid === id;
      row.toggleClass("ir-tree-row--focused", on);
      row.setAttribute("tabindex", on ? "0" : "-1");
    }
    const el = this.contentEl.querySelector<HTMLElement>(
      `.ir-tree-row[data-ir-tree-id="${CSS.escape(id ?? "")}"]`,
    );
    el?.focus();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (id && !order.includes(id) && order[0]) {
      this.focusedId = order[0];
    }
  }

  private onTreeKey(evt: KeyboardEvent): void {
    const t = evt.target;
    if (
      t instanceof HTMLInputElement ||
      t instanceof HTMLTextAreaElement ||
      (t instanceof HTMLElement && t.isContentEditable)
    ) {
      return;
    }
    const cmd = treeKeyCommand({
      key: evt.key,
      altKey: evt.altKey,
      ctrlKey: evt.ctrlKey,
      metaKey: evt.metaKey,
    });
    if (!cmd) return;
    evt.preventDefault();
    const order = this.visibleNodeOrder();
    const current =
      this.focusedId && order.includes(this.focusedId)
        ? this.focusedId
        : (this.currentElementId && order.includes(this.currentElementId)
            ? this.currentElementId
            : (order[0] ?? null));
    if (cmd.kind === "move") {
      this.focusId(treeNavId(order, current, cmd.delta));
      return;
    }
    if (cmd.kind === "move-cancel") {
      if (!this.moveSourceIds) return;
      this.moveSourceIds = null;
      void this.render();
      return;
    }
    if (cmd.kind === "move-pick") {
      if (!this.commitReparent) return;
      const picked =
        this.selectedIds.size > 0
          ? Array.from(this.selectedIds)
          : current
            ? [current]
            : [];
      if (picked.length === 0) return;
      this.moveSourceIds = picked;
      void this.render();
      return;
    }
    if (cmd.kind === "move-drop") {
      if (!this.moveSourceIds || !current) return;
      void this.dropMoveOnto(current);
      return;
    }
    if (!current) return;
    const node = this.findRenderedNode(current);
    if (!node) return;
    if (cmd.kind === "enter-review") {
      void this.enterReview(current);
      return;
    }
    if (cmd.kind === "open-note") {
      const path = node.element.notePath ?? node.element.anchor?.sourcePath;
      if (path) void this.openNote(path, node.element);
      return;
    }
    if (cmd.kind === "priority-nudge") {
      if (!this.commitPriority) return;
      const abs = node.element.notePath
        ? this.app.vault.getAbstractFileByPath(node.element.notePath)
        : null;
      const file = abs instanceof TFile ? abs : null;
      const nextPriority = clampPriority(node.element.priority + cmd.delta);
      void (async () => {
        await this.commitPriority!(current as ElementId, file, nextPriority);
        void this.render().then(() => this.focusId(current));
      })();
      return;
    }
    if (cmd.kind === "priority") {
      this.ensureRowRendered(current);
      const wrap = this.contentEl.querySelector<HTMLElement>(
        `.ir-tree-priority-wrap[data-ir-element-id="${CSS.escape(current)}"]`,
      );
      if (!wrap) return;
      const abs = node.element.notePath
        ? this.app.vault.getAbstractFileByPath(node.element.notePath)
        : null;
      const file = abs instanceof TFile ? abs : null;
      this.beginPriorityEdit(
        wrap,
        current as ElementId,
        file,
        node.element.priority,
      );
      return;
    }
    if (cmd.kind === "dismiss" && this.commitDismiss) {
      const abs = node.element.notePath
        ? this.app.vault.getAbstractFileByPath(node.element.notePath)
        : null;
      const file = abs instanceof TFile ? abs : null;
      void (async () => {
        await this.commitDismiss!(
          current as ElementId,
          file,
          !node.element.dismissed,
        );
        void this.render();
      })();
      return;
    }
    if (cmd.kind === "postpone") {
      this.showPostponeMenuAtRow(current, node);
      return;
    }
    if (cmd.kind === "toggle-collapse") {
      this.toggleCollapse(node);
      return;
    }
    if (cmd.kind === "collapse-or-parent") {
      if (node.children.length > 0 && !this.rowIsCollapsed(node.id)) {
        this.collapsed.add(node.id);
        void this.render().then(() => this.focusId(current));
        return;
      }
      if (node.element.parentId) this.focusId(node.element.parentId);
      return;
    }
    if (cmd.kind === "expand-or-child") {
      if (node.children.length > 0 && this.rowIsCollapsed(node.id)) {
        this.collapsed.delete(node.id);
        void this.render().then(() => this.focusId(current));
        return;
      }
      if (node.children[0]) this.focusId(node.children[0].id);
    }
  }

  private toggleCollapse(node: TreeNode): void {
    if (node.children.length === 0) return;
    if (this.collapsed.has(node.id)) this.collapsed.delete(node.id);
    else this.collapsed.add(node.id);
    const keep = node.id;
    void this.render().then(() => this.focusId(keep));
  }

  private showPostponeMenuAtRow(id: string, node: TreeNode): void {
    if (!this.commitPostpone || node.element.dismissed) return;
    this.ensureRowRendered(id);
    const row = this.contentEl.querySelector<HTMLElement>(
      `.ir-tree-row[data-ir-tree-id="${CSS.escape(id)}"]`,
    );
    if (!row) return;
    const abs = node.element.notePath
      ? this.app.vault.getAbstractFileByPath(node.element.notePath)
      : null;
    const file = abs instanceof TFile ? abs : null;
    const rect = row.getBoundingClientRect();
    const menu = new Menu();
    for (const days of [1, 3, 7, 14, 30]) {
      const label = days === 1 ? "1 day" : `${days} days`;
      menu.addItem((item) =>
        item
          .setTitle(`Postpone ${label}`)
          .setIcon("clock")
          .onClick(() => {
            void (async () => {
              await this.commitPostpone!(id as ElementId, file, days);
              void this.render();
            })();
          }),
      );
    }
    menu.showAtPosition({ x: rect.left, y: rect.bottom });
  }

  private toggleRowSelection(id: string): void {
    if (this.selectedIds.has(id)) {
      this.selectedIds.delete(id);
      // The anchor must always belong to the live selection so the next
      // shift-click extends from a meaningful row. Pick any remaining
      // selected id when the deleted one was the anchor; ordering doesn't
      // matter here because the next shift-click resets it anyway.
      if (this.selectionAnchorId === id) {
        this.selectionAnchorId = this.selectedIds.values().next().value ?? null;
      }
    } else {
      this.selectedIds.add(id);
      this.selectionAnchorId = id;
    }
  }

  private extendRowSelectionTo(id: string): void {
    if (this.selectionAnchorId === null) {
      // No anchor yet: shift+click as the first selection gesture is
      // treated as a plain toggle so the user gets a sensible selection
      // immediately rather than a no-op.
      this.toggleRowSelection(id);
      return;
    }
    const range = rangeSelectIds(
      this.visibleNodeOrder(),
      this.selectionAnchorId,
      id,
    );
    // Replace (rather than union with) any prior selection: shift+click is
    // "select range", not "add range". Cmd+click handles additive cases.
    this.selectedIds = new Set(range);
  }

  /**
   * Action bar that floats above the tree contents whenever the user has
   * one or more rows multi-selected. We compute counts up front so we can
   * decide which buttons make sense — e.g. only show "Restore" if at least
   * one selected row is currently dismissed.
   */
  /** Can `sourceId` become a child of `targetId` without eating itself? */
  private canMoveOnto(sourceId: string, targetId: string | null): boolean {
    if (targetId === null) return true;
    if (sourceId === targetId) return false;
    if (isAncestorOf(this.elementsById as any, sourceId as any, targetId as any)) return false;
    return !this.isDescendantOf(sourceId, targetId);
  }

  /**
   * Finish a move: reparent everything picked up onto `targetId` (or to the
   * root when null). Invalid sources are skipped rather than aborting the
   * whole batch, since a multi-select can mix valid and invalid targets.
   */
  private async dropMoveOnto(targetId: string | null): Promise<void> {
    const sources = this.moveSourceIds;
    if (!sources || !this.commitReparent) return;
    this.moveSourceIds = null;

    let moved = 0;
    let skipped = 0;
    for (const id of sources) {
      if (!this.canMoveOnto(id, targetId)) {
        skipped += 1;
        continue;
      }
      try {
        await this.commitReparent(
          id as ElementId,
          targetId as ElementId | null,
        );
        moved += 1;
      } catch (err) {
        console.error("Incremental Reading: move failed", err);
        skipped += 1;
      }
    }
    if (moved > 0) {
      const where = targetId === null ? "to the root" : "into place";
      new Notice(
        `Incremental Reading: moved ${moved} element${moved === 1 ? "" : "s"} ${where}.` +
          (skipped > 0 ? ` ${skipped} skipped.` : ""),
      );
    } else if (skipped > 0) {
      new Notice(
        "Incremental Reading: cannot move an element into its own subtree.",
      );
    }
    this.selectedIds.clear();
    this.selectionAnchorId = null;
    void this.render();
  }

  private startTouchReparentMove(ids: string[]): void {
    if (ids.length === 0 || !this.commitReparent) return;
    this.displayMode = "sources";
    this.moveSourceIds = ids.slice();
    void this.render();
  }

  /** Move-mode banner: what is in hand, and the two escape hatches. */
  private renderMoveBanner(parent: HTMLElement): void {
    const sources = this.moveSourceIds;
    if (!sources) return;
    const bar = parent.createDiv({ cls: "ir-tree-move-bar" });
    bar.setAttr("role", "status");
    bar.createSpan({
      cls: "ir-tree-move-bar-count",
      text:
        sources.length === 1
          ? "Moving 1 element — tap Move here on a parent row"
          : `Moving ${sources.length} elements — tap Move here on a parent row`,
    });
    const actions = bar.createDiv({ cls: "ir-tree-move-bar-actions" });
    actions
      .createEl("button", {
        cls: "ir-tree-selection-bar-btn mod-cta",
        text: "Drop at root",
      })
      .addEventListener("click", () => void this.dropMoveOnto(null));
    actions
      .createEl("button", {
        cls: "ir-tree-selection-bar-btn",
        text: "Cancel",
      })
      .addEventListener("click", () => {
        this.moveSourceIds = null;
        void this.render();
      });
  }

  private renderSelectionToolbar(parent: HTMLElement, state: LogState): void {
    const ids = Array.from(this.selectedIds) as ElementId[];
    const els: IrElement[] = [];
    for (const id of ids) {
      const el = state.elements.get(id);
      if (el) els.push(el);
    }
    if (els.length === 0) return;

    const activeCount = els.filter((e) => !e.dismissed).length;
    const dismissedCount = els.filter((e) => e.dismissed).length;

    const bar = parent.createDiv({ cls: "ir-tree-selection-bar" });
    bar.createSpan({
      cls: "ir-tree-selection-bar-count",
      text: `${els.length} selected`,
    });
    const actions = bar.createDiv({ cls: "ir-tree-selection-bar-actions" });
    const move = actions.createEl("button", { cls: "ir-tree-selection-bar-btn", text: "Move" });
    move.onclick = () => {
      if (this.displayMode === "priority" && this.commitPriorityPlan) {
        this.showBulkMoveEditor(move, ids);
      } else if (this.commitReparent) {
        this.moveSourceIds = ids.slice();
        void this.render();
      }
    };
    if (this.displayMode === "priority" && this.commitReparent) {
      const reparentBtn = actions.createEl("button", {
        cls: "ir-tree-selection-bar-btn",
        text: "Move to…",
      });
      reparentBtn.onclick = () => {
        this.displayMode = "sources";
        this.moveSourceIds = ids.slice();
        void this.render();
      };
    }
    if (this.displayMode === "priority" && this.commitPriorityPlan && ids.length > 1) {
      const distribute = actions.createEl("button", { cls: "ir-tree-selection-bar-btn", text: "Distribute" });
      distribute.onclick = (event) => {
        const menu = new Menu();
        for (const [operation, label] of [["spread", "Spread evenly"], ["adjust", "Preserve spacing"]] as const) {
          menu.addItem((item) => item.setTitle(label).onClick(() =>
            this.showDistributionEditor(distribute, ids, operation, label)));
        }
        menu.showAtMouseEvent(event);
      };
    }
    if (this.startBranchReview && ids.length === 1) {
      const reviewBranchBtn = actions.createEl("button", {
        cls: "ir-tree-selection-bar-btn",
        text: "Review branch",
      });
      reviewBranchBtn.onclick = () => this.startBranchReview!(ids[0]!, false);
    }
    if (this.startSubsetReview) {
      const reviewSel = actions.createEl("button", {
        cls: "ir-tree-selection-bar-btn",
        text: `Review selection (${ids.length})`,
      });
      reviewSel.onclick = () => this.startSubsetReview!(ids, false);
    }
    if (this.addToSession) {
      const addBtn = actions.createEl("button", {
        cls: "ir-tree-selection-bar-btn",
        text: "+ Session",
      });
      addBtn.onclick = () => this.addToSession!(ids);
    }
    const more = actions.createEl("button", { cls: "ir-tree-selection-bar-btn", text: "…",
      attr: { "aria-label": "More selection actions" } });
    more.onclick = (event) => {
      const menu = new Menu();
      if (this.commitPriorityPlan) {
        menu.addItem((item) => item.setTitle("Increase priority").setIcon("arrow-up")
          .onClick(() => void this.commitPriorityPlan!(planAdjacentBlockMove(
            collectionSortOrder(this.elementsById.values()), ids, -1,
          ))));
        menu.addItem((item) => item.setTitle("Decrease priority").setIcon("arrow-down")
          .onClick(() => void this.commitPriorityPlan!(planAdjacentBlockMove(
            collectionSortOrder(this.elementsById.values()), ids, 1,
          ))));
        menu.addSeparator();
      }
      if (this.commitDismiss && activeCount > 0) menu.addItem((item) => item.setTitle("Dismiss").setIcon("eye-off")
        .onClick(() => void this.bulkDismiss(true, ids)));
      if (this.commitDismiss && dismissedCount > 0) menu.addItem((item) => item.setTitle("Restore").setIcon("eye")
        .onClick(() => void this.bulkDismiss(false, ids)));
      if (this.commitPostpone && activeCount > 0) {
        for (const days of [1, 3, 7, 14, 30]) menu.addItem((item) => item
          .setTitle(`Postpone ${days} day${days === 1 ? "" : "s"}`).setIcon("clock")
          .onClick(() => void this.bulkPostpone(days, ids)));
      }
      if (this.commitAdvance && activeCount > 0) {
        menu.addItem((item) =>
          item
            .setTitle("Advance…")
            .setIcon("fast-forward")
            .onClick(() => this.showAdvanceEditor(more, ids)),
        );
      }
      if (this.commitReset) {
        menu.addItem((item) => item.setTitle("Forget / Reset schedule").setIcon("rotate-ccw")
          .onClick(() => void this.bulkReset(ids)));
      }
      if (this.commitDelete) {
        menu.addSeparator();
        menu.addItem((item) => item.setTitle("Delete selected…").setIcon("trash-2")
          .onClick(() => void this.bulkDelete(ids)));
      }
      menu.addSeparator();
      menu.addItem((item) => item.setTitle("Clear selection").onClick(() => {
        this.selectedIds.clear(); this.selectionAnchorId = null; void this.render();
      }));
      menu.showAtMouseEvent(event);
    };
  }

  private createAdaptiveSurface(trigger: HTMLElement, title: string): { surface: HTMLElement; close: () => void } {
    const surface = Platform.isMobile
      ? this.openSheet(title, trigger)
      : this.contentEl.createDiv({ cls: "ir-adaptive-popover ir-bulk-preview" });
    if (!Platform.isMobile) surface.createEl("h3", { text: title });
    const close = () => { surface.remove(); trigger.focus(); };
    return { surface, close };
  }

  openAdvanceForSelection(): boolean {
    if (!this.commitAdvance) return false;
    const ids: ElementId[] =
      this.selectedIds.size > 0
        ? ([...this.selectedIds] as ElementId[])
        : this.focusedId
          ? [this.focusedId as ElementId]
          : [];
    if (ids.length === 0) return false;
    const trigger =
      (this.contentEl.querySelector(".ir-tree-selection-bar") as HTMLElement | null) ??
      this.contentEl;
    this.showAdvanceEditor(trigger, ids);
    return true;
  }

  private showAdvanceEditor(trigger: HTMLElement, ids: readonly ElementId[]): void {
    if (!this.commitAdvance || ids.length === 0) return;
    const label = ids.length === 1 ? "Advance element" : `Advance ${ids.length} elements`;
    const { surface, close } = this.createAdaptiveSurface(trigger, label);
    const input = surface.createEl("input", {
      type: "text",
      placeholder: "0 / today, or N days",
    });
    const row = surface.createDiv({ cls: "ir-bulk-preview-actions" });
    const submit = async () => {
      const ok = await this.commitAdvance!(ids, input.value);
      if (ok) {
        close();
        void this.render();
      }
    };
    row.createEl("button", { text: "Advance", cls: "mod-cta", type: "button" })
      .addEventListener("click", () => void submit());
    row.createEl("button", { text: "Cancel", type: "button" })
      .addEventListener("click", close);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); void submit(); }
      else if (ev.key === "Escape") { ev.preventDefault(); close(); }
    });
    input.focus();
  }

  private showBulkMoveEditor(trigger: HTMLElement, ids: ElementId[]): void {
    const { surface, close } = this.createAdaptiveSurface(trigger, `Move ${ids.length} elements`);
    const field = surface.createEl("label", { cls: "ir-priority-field" });
    field.createSpan({ text: "Position" });
    const input = field.createEl("input", { type: "number" });
    input.min = "1";
    input.max = String(this.elementsById.size);
    input.value = "1";
    const preview = surface.createDiv({ cls: "ir-bulk-preview-summary" });
    let plan = planBlockInsertion(collectionSortOrder(this.elementsById.values()), ids, 1);
    const render = () => {
      plan = planBlockInsertion(collectionSortOrder(this.elementsById.values()), ids, Number(input.value));
      const first = plan.finalOrder.indexOf(plan.selectedIds[0]);
      preview.setText(`${plan.selectedIds.length} elements · positions ${first + 1}–${first + plan.selectedIds.length}`);
    };
    input.oninput = render;
    const actions = surface.createDiv({ cls: "ir-priority-actions" });
    actions.createEl("button", { text: "Move", cls: "mod-cta" }).onclick = () => {
      close();
      void this.commitPriorityPlan!(plan);
    };
    actions.createEl("button", { text: "Cancel" }).onclick = close;
    render();
    input.focus();
  }

  private showDistributionEditor(
    trigger: HTMLElement,
    ids: ElementId[],
    operation: "spread" | "adjust",
    label: string,
  ): void {
    const { surface, close } = this.createAdaptiveSurface(trigger, label);
    const range = surface.createDiv({ cls: "ir-bulk-range" });
    const start = range.createEl("input", { type: "number", attr: { "aria-label": "Start percentage" } });
    const end = range.createEl("input", { type: "number", attr: { "aria-label": "End percentage" } });
    start.value = "0"; end.value = "100"; start.min = end.min = "0"; start.max = end.max = "100";
    const preview = surface.createDiv({ cls: "ir-bulk-preview-summary" });
    let plan: PriorityBatchPlan;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const render = () => {
      const order = collectionSortOrder(this.elementsById.values());
      plan = operation === "spread"
        ? planSpread(order, ids, Number(start.value), Number(end.value))
        : planAdjust(order, ids, Number(start.value), Number(end.value));
      const finalPos = new Map<ElementId, number>();
      for (let i = 0; i < plan.finalOrder.length; i += 1) {
        finalPos.set(plan.finalOrder[i], i + 1);
      }
      let minPos = Infinity;
      let maxPos = -Infinity;
      for (const id of plan.selectedIds) {
        const pos = finalPos.get(id);
        if (pos !== undefined) {
          if (pos < minPos) minPos = pos;
          if (pos > maxPos) maxPos = pos;
        }
      }
      const rangeText = Number.isFinite(minPos) ? `${minPos}–${maxPos}` : "none";
      preview.setText(`${plan.selectedIds.length} elements · positions ${rangeText} · ${start.value}% to ${end.value}%`);
    };
    const scheduleRender = () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (surface.isConnected) render();
      }, 120);
    };
    start.oninput = end.oninput = scheduleRender;
    const actions = surface.createDiv({ cls: "ir-priority-actions" });
    actions.createEl("button", { text: "Apply", cls: "mod-cta" }).onclick = () => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
        render();
      }
      close();
      void this.commitPriorityPlan!(plan);
    };
    actions.createEl("button", { text: "Cancel" }).onclick = () => {
      if (debounceTimer !== null) { clearTimeout(debounceTimer); debounceTimer = null; }
      close();
    };
    render();
  }

  /**
   * Resolve an element id back to its (TFile | null) for the commit hooks.
   * Bulk methods must re-load state to read the current note paths because
   * earlier iterations of the same loop may have moved/renamed things;
   * `state` is a snapshot from the moment the bulk action started.
   */
  private fileForElement(state: LogState, id: ElementId): TFile | null {
    const el = state.elements.get(id);
    if (!el?.notePath) return null;
    const abs = this.app.vault.getAbstractFileByPath(el.notePath);
    return abs instanceof TFile ? abs : null;
  }

  private async runBulkSelectionAction(
    ids: ElementId[],
    verb: string,
    errorLabel: string,
    step: (state: LogState, el: IrElement) => Promise<boolean>,
  ): Promise<void> {
    const state = await this.ledger.load();
    let ok = 0;
    let fail = 0;
    for (const id of ids) {
      const el = state.elements.get(id);
      if (!el) continue;
      try {
        if (await step(state, el)) ok += 1;
      } catch (err) {
        console.error(`Incremental Reading: ${errorLabel} failed`, err);
        fail += 1;
      }
    }
    new Notice(this.bulkSummary(verb, ok, fail));
    this.selectedIds.clear();
    this.selectionAnchorId = null;
    void this.render();
  }

  private async bulkDismiss(
    dismissed: boolean,
    ids: ElementId[],
  ): Promise<void> {
    const commitDismiss = this.commitDismiss;
    if (!commitDismiss) return;
    await this.runBulkSelectionAction(
      ids,
      dismissed ? "Dismissed" : "Restored",
      "bulk dismiss",
      async (state, el) => {
        if (el.dismissed === dismissed) return false;
        await commitDismiss(el.id, this.fileForElement(state, el.id), dismissed);
        return true;
      },
    );
  }

  private async bulkPostpone(days: number, ids: ElementId[]): Promise<void> {
    if (this.commitPostponeBatch) {
      try {
        const changed = await this.commitPostponeBatch(ids, days);
        new Notice(this.bulkSummary(`Postponed ${days}d`, changed, 0));
        this.selectedIds.clear();
        this.selectionAnchorId = null;
        void this.render();
      } catch (err) {
        console.error("Incremental Reading: bulk postpone failed", err);
        new Notice(this.bulkSummary(`Postponed ${days}d`, 0, ids.length));
      }
      return;
    }
    const commitPostpone = this.commitPostpone;
    if (!commitPostpone) return;
    await this.runBulkSelectionAction(
      ids,
      `Postponed ${days}d`,
      "bulk postpone",
      async (state, el) => {
        if (el.dismissed) return false;
        await commitPostpone(el.id, this.fileForElement(state, el.id), days);
        return true;
      },
    );
  }

  private async bulkReset(ids: ElementId[]): Promise<void> {
    const commitReset = this.commitReset;
    if (!commitReset || ids.length === 0) return;
    await this.runBulkSelectionAction(
      ids,
      "Reset",
      "bulk reset",
      async (state, el) => {
        await commitReset(el.id, this.fileForElement(state, el.id));
        return true;
      },
    );
  }

  private async bulkDelete(ids: ElementId[]): Promise<void> {
    const commitDelete = this.commitDelete;
    if (!commitDelete || ids.length === 0) return;
    const plural = ids.length !== 1;
    const okToDelete = await promptConfirm(this.app, {
      title: `Delete ${ids.length} selected element${plural ? "s" : ""}?`,
      body: `Their children will be reparented. ${
        plural ? "These elements" : "This element"
      } leave the queue; the notes behind them are not trashed.`,
      ctaText: `Delete ${ids.length}`,
    });
    if (!okToDelete) return;
    await this.runBulkSelectionAction(
      ids,
      "Deleted",
      "bulk delete",
      async (_state, el) => {
        await commitDelete(el.id, el.parentId);
        return true;
      },
    );
  }

  private bulkSummary(verb: string, ok: number, fail: number): string {
    if (fail > 0) {
      return `Incremental Reading: ${verb.toLowerCase()} ${ok}, ${fail} failed.`;
    }
    return `Incremental Reading: ${verb.toLowerCase()} ${ok}.`;
  }

  /**
   * Open an inline panel below `li` that lets the user edit every cloze
   * group's hint in the item's note. Opens at most once per row; clicking
   * the menu entry again while the panel is open is a no-op (otherwise we
   * would lose unsaved input from the first invocation).
   *
   * Reads the note body fresh on entry rather than relying on
   * `this.itemBodies`: that map is rendered-time stale and might predate a
   * recent edit. Saves go through `saveBody`, which preserves frontmatter
   * verbatim, so this is safe to call on items that have YAML metadata.
   *
   * UX shape: a labeled row per cloze group (`c1: <answer-preview>` plus an
   * input pre-filled with the current hint, or empty if there is none),
   * Save/Cancel buttons, focus on the first input. Esc cancels, Enter on
   * the last input saves; intermediate Enters move focus forward. The
   * row's spoiler-masking state is unaffected: the answer preview is the
   * point of editing here, and the user already saw it via the context
   * menu interaction.
   *
   * Trade-off vs a Modal: lives in the tree DOM so users can see other
   * rows while editing, and a tree re-render disposes the panel along
   * with everything else (we accept that drop-on-rerender is loss of
   * unsaved input — acceptable for v1; auto-saves on the keyboard path
   * are the right follow-up if it bites).
   */
  private async beginHintEdit(
    li: HTMLElement,
    node: TreeNode,
    file: TFile,
  ): Promise<void> {
    if (li.querySelector(".ir-tree-hint-editor")) return;

    let raw: string;
    try {
      raw = await this.app.vault.cachedRead(file);
    } catch (err) {
      console.error("Incremental Reading: hint edit read failed", err);
      new Notice("Incremental Reading: could not read note body.");
      return;
    }
    const body = stripFrontmatter(raw);
    const groups = listClozeGroups(body);
    if (groups.length === 0) {
      new Notice(
        "Incremental Reading: this item has no cloze syntax to edit.",
      );
      return;
    }

    const panel = createDiv({ cls: "ir-tree-hint-editor" });
    const rowEl = li.querySelector(".ir-tree-row");
    if (rowEl?.nextSibling) li.insertBefore(panel, rowEl.nextSibling);
    else li.appendChild(panel);

    panel.createEl("div", {
      cls: "ir-tree-hint-editor-header",
      text: groups.length === 1 ? "Edit cloze hint" : "Edit cloze hints",
    });

    const inputs: { n: number; el: HTMLInputElement }[] = [];
    for (const g of groups) {
      const grp = panel.createDiv({ cls: "ir-tree-hint-editor-row" });
      grp.createSpan({
        cls: "ir-tree-hint-editor-tag",
        text: `c${g.n}`,
      });
      const ans = g.answer.length > 30 ? g.answer.slice(0, 27) + "\u2026" : g.answer;
      grp.createSpan({
        cls: "ir-tree-hint-editor-answer",
        text: ans,
        attr: { title: g.answer },
      });
      const input = grp.createEl("input", {
        cls: "ir-tree-hint-editor-input",
        type: "text",
        attr: { placeholder: "hint (optional)" },
      });
      input.value = g.hint ?? "";
      inputs.push({ n: g.n, el: input });
    }

    const buttons = panel.createDiv({ cls: "ir-tree-hint-editor-buttons" });
    const save = buttons.createEl("button", {
      cls: "mod-cta ir-tree-hint-editor-save",
      text: "Save",
    });
    const cancel = buttons.createEl("button", {
      cls: "ir-tree-hint-editor-cancel",
      text: "Cancel",
    });

    let saving = false;
    const close = (): void => {
      panel.remove();
    };
    const doSave = (): void => {
      if (saving) return;
      saving = true;
      void (async () => {
        let next = body;
        for (const { n, el } of inputs) {
          const v = el.value.trim();
          if (v.includes("::")) {
            new Notice(
              'Incremental Reading: hints cannot contain "::" (reserved for cloze syntax).',
            );
            saving = false;
            return;
          }
          try {
            next = setClozeHint(next, n, v);
          } catch (err) {
            console.error("Incremental Reading: setClozeHint failed", err);
            new Notice("Incremental Reading: could not update hint.");
            saving = false;
            return;
          }
        }
        try {
          await saveBody(this.app, file, next);
          new Notice(
            inputs.length === 1
              ? "Cloze hint saved."
              : `Cloze hints saved (${inputs.length}).`,
          );
        } catch (err) {
          console.error("Incremental Reading: saveBody failed", err);
          new Notice("Incremental Reading: could not save note.");
          saving = false;
          return;
        }
        close();
        void this.render();
      })();
    };

    cancel.addEventListener("click", () => close());
    save.addEventListener("click", () => doSave());

    for (let i = 0; i < inputs.length; i += 1) {
      const isLast = i === inputs.length - 1;
      inputs[i].el.addEventListener("keydown", (ke: KeyboardEvent) => {
        if (ke.key === "Escape") {
          ke.preventDefault();
          close();
        } else if (ke.key === "Enter") {
          ke.preventDefault();
          if (isLast) {
            doSave();
          } else {
            inputs[i + 1].el.focus();
            inputs[i + 1].el.select();
          }
        }
      });
    }

    requestAnimationFrame(() => {
      inputs[0]?.el.focus();
      inputs[0]?.el.select();
    });
  }

  /**
   * Phrase the "no matches" placeholder so the user can tell which filter
   * dimension is empty — text alone, type alone, or both combined. Cheap
   * enough that we just rebuild it whenever the filter changes; called only
   * on the empty-result path.
   */
  private emptyFilterMessage(query: string, hasTypeFilter: boolean): string {
    const types = Array.from(this.visibleTypes);
    const typeNames = types
      .map((t) => (t === "item" ? "cloze items" : `${t}s`))
      .join(", ");
    if (query && hasTypeFilter) {
      return `No ${typeNames} matching "${query}".`;
    }
    if (query) {
      return `No elements matching "${query}".`;
    }
    return `No ${typeNames} in the tree.`;
  }

  private collectNodeIds(nodes: TreeNode[]): Set<string> {
    const ids = new Set<string>();
    const walk = (n: TreeNode) => {
      if (n.children.length > 0) ids.add(n.id);
      for (const c of n.children) walk(c);
    };
    for (const r of nodes) walk(r);
    return ids;
  }

  private renderNode(parent: HTMLElement, node: TreeNode, depth = 1): number {
    let renderedCount = 1;
    const li = parent.createEl("li", { cls: "ir-tree-node" });

    const row = li.createDiv({
      cls: this.displayMode === "priority"
        ? "ir-tree-row ir-collection-row ir-collection-row--priority"
        : "ir-tree-row ir-collection-row ir-collection-row--sources",
    });
    row.setAttribute("data-ir-tree-id", node.id);
    row.setAttribute("role", "treeitem");
    row.setAttribute("tabindex", this.focusedId === node.id ? "0" : "-1");
    // Expand/collapse and multi-select are headline features of this view;
    // without these three, none of it reaches assistive tech.
    row.setAttribute("aria-level", String(depth));
    row.setAttribute("aria-selected", String(this.selectedIds.has(node.id)));
    if (this.currentElementId && node.id === this.currentElementId) {
      row.addClass("ir-tree-row--current");
    }
    if (this.focusedId === node.id) {
      row.addClass("ir-tree-row--focused");
    }
    if (this.selectedIds.has(node.id)) {
      row.addClass("ir-tree-row--selected");
    }
    const hasChildren = this.displayMode === "sources" && node.children.length > 0;
    const isCollapsed = this.rowIsCollapsed(node.id);
    if (hasChildren) {
      row.setAttribute("aria-expanded", String(!isCollapsed));
    }

    if (this.selectMode) {
      const cb = row.createEl("input", {
        cls: "ir-tree-select-checkbox",
        attr: { type: "checkbox", tabindex: "-1", "aria-hidden": "true" },
      });
      cb.checked = this.selectedIds.has(node.id);
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleRowSelection(node.id);
        this.focusedId = node.id;
        void this.render();
      });
    }

    if (hasChildren) {
      const toggle = row.createSpan({ cls: "ir-tree-toggle" });
      setIcon(toggle, isCollapsed ? "chevron-right" : "chevron-down");
      toggle.setAttribute(
        "aria-label",
        isCollapsed ? "Expand subtree" : "Collapse subtree",
      );
      toggle.onclick = (e) => {
        e.stopPropagation();
        if (isCollapsed) this.collapsed.delete(node.id);
        else this.collapsed.add(node.id);
        void this.render();
      };
    } else if (this.displayMode === "sources") {
      // Spacer keeps leaf rows aligned with their non-leaf siblings.
      row.createSpan({ cls: "ir-tree-toggle-empty" });
    }

    const label = this.rowLabel(node.element);
    const titleTarget =
      node.element.notePath ?? node.element.anchor?.sourcePath ?? null;
    let titleEl: HTMLElement;
    let priWrap: HTMLElement;
    let percentage: HTMLElement | null = null;
    const rank = this.rankById.get(node.id) ?? 1;
    const urgencyTier = priorityUrgencyTier(node.element.priority);
    if (this.displayMode === "priority") {
      const content = row.createDiv({ cls: "ir-collection-row-content" });
      const primary = content.createDiv({ cls: "ir-collection-row-primary" });
      priWrap = primary.createSpan({
        cls: `ir-tree-priority-wrap ir-collection-rank ir-priority-badge--${urgencyTier}`,
        text: `#${rank}`,
        attr: {
          "data-ir-element-id": node.id,
          "data-ir-note-path": node.element.notePath ?? "",
          "data-ir-priority": formatPriority(node.element.priority),
          "data-ir-urgency": urgencyTier,
        },
      });
      titleEl = primary.createSpan({ cls: "ir-tree-title", text: label });
      percentage = primary.createSpan({
        cls: `ir-collection-percentage ir-priority-badge--${urgencyTier}`,
        text: formatPriority(node.element.priority),
      });
      const secondary = content.createDiv({ cls: "ir-collection-row-secondary" });
      secondary.createSpan({ cls: "ir-collection-type", text: node.type === "item" ? "Cloze item" : node.type[0].toUpperCase() + node.type.slice(1) });
      const due = dueMsOf(node.element);
      secondary.createSpan({
        cls: due <= Date.now() && !node.element.dismissed
          ? "ir-collection-state ir-collection-state--due"
          : "ir-collection-state",
        text: formatScheduleState(Number.isFinite(due) ? due : undefined, node.element.dismissed, Date.now()),
      });
      const parents: string[] = [];
      const seen = new Set<string>([node.id]);
      let parentId = node.element.parentId;
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        const parentElement = this.elementsById.get(parentId);
        if (!parentElement) break;
        parents.unshift(this.rowLabel(parentElement));
        parentId = parentElement.parentId;
      }
      if (parents.length > 0) {
        secondary.createSpan({ cls: "ir-collection-breadcrumb", text: parents.join(" › ") });
      }
    } else {
      const iconSpan = row.createSpan({ cls: "ir-tree-icon" });
      setIcon(iconSpan, ICONS[node.type] ?? "circle");
      titleEl = row.createSpan({ cls: "ir-tree-title", text: label });
      priWrap = row.createSpan({
        cls: `ir-tree-priority-wrap ir-collection-source-rank ir-priority-badge--${urgencyTier}`,
        text: `#${rank} · ${formatPriority(node.element.priority)}`,
        attr: {
          "data-ir-element-id": node.id,
          "data-ir-note-path": node.element.notePath ?? "",
          "data-ir-priority": formatPriority(node.element.priority),
          "data-ir-urgency": urgencyTier,
        },
      });
    }
    if (titleTarget) titleEl.addClass("ir-tree-link");
    if (this.currentElementId && node.id === this.currentElementId) {
      row.createSpan({ cls: "ir-tree-reviewing", text: "reviewing" });
    }

    let suppressClickFromLongPress = false;
    if (this.capability.touchTargets && !this.selectMode && !this.moveSourceIds) {
      let lpTimer: number | null = null;
      let startX = 0;
      let startY = 0;
      const clearLp = () => {
        if (lpTimer !== null) {
          window.clearTimeout(lpTimer);
          lpTimer = null;
        }
      };
      row.addEventListener("pointerdown", (pe: PointerEvent) => {
        if (pe.pointerType === "mouse") return;
        const t = pe.target as HTMLElement | null;
        if (t?.closest("button, input")) return;
        suppressClickFromLongPress = false;
        startX = pe.clientX;
        startY = pe.clientY;
        clearLp();
        lpTimer = window.setTimeout(() => {
          lpTimer = null;
          suppressClickFromLongPress = true;
          this.selectMode = true;
          this.selectedIds.add(node.id);
          this.selectionAnchorId = node.id;
          this.focusedId = node.id;
          void this.render();
        }, 450);
      });
      row.addEventListener("pointermove", (pe: PointerEvent) => {
        if (lpTimer !== null && Math.hypot(pe.clientX - startX, pe.clientY - startY) > 10) {
          clearLp();
        }
      });
      row.addEventListener("pointerup", clearLp);
      row.addEventListener("pointercancel", clearLp);
    }

    row.addEventListener("click", (e) => {
      if (suppressClickFromLongPress) {
        suppressClickFromLongPress = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      this.onRowClick(e, node, titleTarget);
    });
    row.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // The click #2 that produced this dblclick already ran onRowClick with
      // detail=2 and called openNote once, then queued... nothing (kind !=
      // "reveal-or-open" once detail hits 2), so no timer to race with in
      // practice — but keep the cancel to be defensive if that classifier
      // ever grows a case. `edit: true` forces source mode so the double-
      // click gesture reliably lands the caret in the note instead of
      // reopening it in whatever mode the last-active leaf preferred.
      this.cancelPendingClick();
      if (titleTarget) void this.openNote(titleTarget, node.element, { edit: true });
    });

    const notePath = node.element.notePath ?? "";
    const abs = notePath ? this.app.vault.getAbstractFileByPath(notePath) : null;
    const file = abs instanceof TFile ? abs : null;

    if (this.commitPriority) {
      priWrap.addClass("ir-tree-priority--clickable");
      priWrap.setAttribute("role", "button");
      priWrap.setAttribute("tabindex", "0");
      priWrap.setAttribute("aria-label", `Move ${label} in collection priority`);
      const startEdit = (ev: Event) => {
        ev.stopPropagation();
        this.beginPriorityEdit(
          priWrap,
          node.id as ElementId,
          file,
          node.element.priority,
        );
      };
      priWrap.addEventListener("click", startEdit);
      priWrap.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          startEdit(e);
        }
      });
      if (this.displayMode === "priority") {
        percentage?.addClass("ir-tree-priority--clickable");
        percentage?.setAttribute("role", "button");
        percentage?.setAttribute("tabindex", "0");
        percentage?.setAttribute("aria-label", `Move ${label} in collection priority`);
        percentage?.addEventListener("click", startEdit);
        percentage?.addEventListener("keydown", (e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            startEdit(e);
          }
        });
      }
    }

    const dueMs = dueMsOf(node.element);
    if (this.displayMode === "sources" && Number.isFinite(dueMs)) {
      const dueLabel = formatDueLabel(dueMs, Date.now());
      const dueEl = row.createSpan({
        cls: "ir-tree-due",
        text: dueLabel,
      });
      if (dueMs <= Date.now()) dueEl.addClass("ir-tree-due--now");
    }

    if (this.displayMode === "sources") {
      row.createSpan({ cls: "ir-tree-type", text: node.type });
    }

    const leech = this.leechesById.get(node.id);
    if (leech) {
      const badge = row.createSpan({ cls: "ir-tree-leech-badge", text: "leech" });
      badge.setAttribute(
        "title",
        `Leech (${leech.reasons.join(", ")}): ${leech.lapses} lapses, ${leech.postponeCount} postpones`,
      );
    }

    if (node.element.anchorState === "needs-reanchor") {
      const badge = row.createSpan({ cls: "ir-tree-anchor-badge ir-tree-anchor-badge--warn" });
      setIcon(badge, "alert-triangle");
      badge.setAttribute("aria-label", "Anchor needs re-resolution");
    } else if (node.element.anchorState === "detached") {
      const badge = row.createSpan({ cls: "ir-tree-anchor-badge ir-tree-anchor-badge--detached" });
      setIcon(badge, "unlink");
      badge.setAttribute("aria-label", "Source deleted; element survives on stored text");
    }

    if (node.element.dismissed && this.commitDismiss) {
      row.addClass("ir-tree-row--dismissed");
      const restoreBtn = row.createEl("button", {
        cls: "ir-tree-restore-btn",
        text: "Restore",
      });
      restoreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void (async () => {
          try {
            await this.commitDismiss!(node.id as ElementId, file, false);
          } catch (err) {
            console.error("Incremental Reading: restore failed", err);
            new Notice("Incremental Reading: could not restore. See the developer console.");
          }
          void this.render();
        })();
      });
    } else if (node.element.dismissed) {
      row.addClass("ir-tree-row--dismissed");
      row.createSpan({ cls: "ir-tree-dismissed-badge", text: "dismissed" });
    }

    // Move mode: every legal destination grows a real button, so the move
    // completes with a tap on a phone and a Tab-stop for a keyboard user.
    // A row that would swallow its own subtree is marked, not hidden, so
    // the tree does not appear to lose rows mid-move.
    if (this.moveSourceIds) {
      const sources = this.moveSourceIds;
      const legal = sources.some((id) => this.canMoveOnto(id, node.id));
      if (legal) {
        const drop = row.createEl("button", {
          cls: "ir-tree-move-here",
          text: "Move here",
        });
        drop.addEventListener("click", (e) => {
          e.stopPropagation();
          void this.dropMoveOnto(node.id);
        });
      } else {
        row.addClass("ir-tree-row--move-blocked");
      }
      if (sources.includes(node.id)) {
        row.addClass("ir-tree-row--moving");
      }
    }

    if (this.capability.touchTargets && !this.selectMode && !this.moveSourceIds) {
      const moreBtn = row.createEl("button", {
        cls: "ir-tree-row-menu-btn",
        type: "button",
        attr: { "aria-label": `Actions for ${label}` },
      });
      setIcon(moreBtn, "ellipsis");
      moreBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showRowContextMenu(e, node, file, li);
      });
    }

    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.showRowContextMenu(e, node, file, li);
    });

    if (this.commitReparent) {
      row.draggable = true;
      row.setAttribute("data-ir-drag-id", node.id);

      row.addEventListener("dragstart", (e) => {
        this.dragSourceId = node.id;
        e.dataTransfer?.setData("text/plain", node.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        requestAnimationFrame(() => row.addClass("ir-tree-row--dragging"));
      });
      row.addEventListener("dragend", () => {
        this.dragSourceId = null;
        this.contentEl
          .querySelectorAll(".ir-tree-row--dragging, .ir-tree-row--drop-target, .ir-tree-row--drop-before, .ir-tree-row--drop-after")
          .forEach((el) => {
            el.removeClass("ir-tree-row--dragging");
            el.removeClass("ir-tree-row--drop-target");
            el.removeClass("ir-tree-row--drop-before");
            el.removeClass("ir-tree-row--drop-after");
          });
      });
      row.addEventListener("dragover", (e) => {
        if (!this.dragSourceId || this.dragSourceId === node.id) return;
        if (this.displayMode === "sources" && this.isDescendantOf(this.dragSourceId, node.id)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        if (this.displayMode === "priority") {
          const before = e.clientY < row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
          row.toggleClass("ir-tree-row--drop-before", before);
          row.toggleClass("ir-tree-row--drop-after", !before);
        } else {
          row.addClass("ir-tree-row--drop-target");
        }
      });
      row.addEventListener("dragleave", () => {
        row.removeClass("ir-tree-row--drop-target");
        row.removeClass("ir-tree-row--drop-before");
        row.removeClass("ir-tree-row--drop-after");
      });
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        row.removeClass("ir-tree-row--drop-target");
        row.removeClass("ir-tree-row--drop-before");
        row.removeClass("ir-tree-row--drop-after");
        const sourceId = this.dragSourceId;
        if (!sourceId || sourceId === node.id) return;
        if (this.displayMode === "sources" && this.isDescendantOf(sourceId, node.id)) return;
        this.dragSourceId = null;
        void (async () => {
          try {
            if (this.displayMode === "priority" && this.commitPriorityPlan) {
              const order = collectionSortOrder(this.elementsById.values());
              const target = order.indexOf(node.id as ElementId);
              const after = e.clientY >= row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
              const plan = planBlockInsertion(order, [sourceId as ElementId], target + (after ? 2 : 1));
              await this.commitPriorityPlan(plan);
            } else if (this.commitReparent) {
              await this.commitReparent(sourceId as ElementId, node.id as ElementId);
            }
          } catch (err) {
            console.error("Incremental Reading: collection move failed", err);
            new Notice("Incremental Reading: could not move element.");
          }
          void this.render();
        })();
      });
    }

    if (hasChildren && !isCollapsed) {
      // role=group is what makes a nested <ul> part of the tree rather than
      // a second, sibling tree as far as assistive tech is concerned.
      const ul = li.createEl("ul", {
        cls: "ir-tree-children",
        attr: { role: "group" },
      });
      for (const child of node.children) {
        renderedCount += this.renderNode(ul, child, depth + 1);
      }
    }
    return renderedCount;
  }

  /** Check if `candidateAncestorId` is an ancestor of `nodeId` in the current tree. */
  private isDescendantOf(candidateAncestorId: string, nodeId: string): boolean {
    const find = (nodes: TreeNode[], target: string): TreeNode | undefined => {
      for (const n of nodes) {
        if (n.id === target) return n;
        const found = find(n.children, target);
        if (found) return found;
      }
      return undefined;
    };
    const subtreeContains = (node: TreeNode, id: string): boolean => {
      if (node.id === id) return true;
      return node.children.some((c) => subtreeContains(c, id));
    };
    const roots = this.lastRenderedRoots;
    const ancestor = find(roots, candidateAncestorId);
    if (!ancestor) return false;
    return subtreeContains(ancestor, nodeId);
  }

  private showRowContextMenu(
    e: MouseEvent,
    node: TreeNode,
    file: TFile | null,
    li: HTMLElement,
  ): void {
    const elId = node.id as ElementId;
    const openTarget =
      node.element.notePath ?? node.element.anchor?.sourcePath ?? null;

    if (Platform.isMobile || this.capability.touchTargets) {
      const primaryGrid: MobileSheetActionItem[] = [];
      const listItems: MobileSheetActionItem[] = [];
      const dangerItems: MobileSheetActionItem[] = [];
      const postponePills: MobileSheetActionItem[] = [];

      if (openTarget) {
        primaryGrid.push({
          label: node.element.notePath ? "Open note" : "Open source",
          icon: "file-text",
          run: () => void this.openNote(openTarget, node.element),
        });
      }
      if (this.startBranchReview) {
        primaryGrid.push({
          label: "Review branch",
          icon: "play-circle",
          run: () => this.startBranchReview!(elId, false),
        });
      }
      if (this.startNeuralReview) {
        primaryGrid.push({
          label: "Go neural",
          icon: "network",
          run: () => this.startNeuralReview!(elId),
        });
      }
      if (this.commitReparent) {
        primaryGrid.push({
          label: "Move / Reparent",
          icon: "move",
          run: () => {
            const ids = this.selectedIds.has(node.id)
              ? Array.from(this.selectedIds)
              : [node.id];
            this.startTouchReparentMove(ids);
          },
        });
      }

      if (this.commitPostpone && !node.element.dismissed) {
        for (const days of [1, 3, 7, 14, 30]) {
          postponePills.push({
            label: `+${days}d`,
            run: async () => {
              try {
                await this.commitPostpone!(elId, file, days);
              } catch (err) {
                console.error("Incremental Reading: postpone failed", err);
                new Notice("Incremental Reading: could not postpone.");
              }
              void this.render();
            },
          });
        }
      }

      if (this.addToSession) {
        listItems.push({
          label: "Add to today's session",
          icon: "plus-circle",
          run: () => this.addToSession!([elId]),
        });
      }
      if (this.startBranchReview) {
        listItems.push({
          label: "Review branch (all)",
          icon: "layers",
          run: () => this.startBranchReview!(elId, true),
        });
      }
      if (this.commitJumpInterval) {
        listItems.push({
          label: "Jump interval…",
          icon: "calendar-plus",
          run: () => {
            const { surface, close } = this.createAdaptiveSurface(li, "Jump interval");
            const input = surface.createEl("input", {
              type: "text",
              placeholder: "Days (e.g. 14) or YYYY-MM-DD",
            });
            const row = surface.createDiv({ cls: "ir-bulk-preview-actions" });
            const submit = async () => {
              const ok = await this.commitJumpInterval!(elId, file, input.value);
              if (ok) {
                close();
                void this.render();
              }
            };
            row.createEl("button", { text: "Jump", cls: "mod-cta", type: "button" })
              .addEventListener("click", () => void submit());
            row.createEl("button", { text: "Cancel", type: "button" })
              .addEventListener("click", close);
            input.addEventListener("keydown", (ev) => {
              if (ev.key === "Enter") { ev.preventDefault(); void submit(); }
              else if (ev.key === "Escape") { ev.preventDefault(); close(); }
            });
            input.focus();
          },
        });
      }
      if (this.commitAdvance && !node.element.dismissed) {
        listItems.push({
          label: "Advance…",
          icon: "fast-forward",
          run: () => this.showAdvanceEditor(li, [elId]),
        });
      }
      if (
        this.commitPromote &&
        node.element.type === "extract" &&
        !node.element.notePath
      ) {
        listItems.push({
          label: "Promote to standalone note",
          icon: "file-plus",
          run: async () => {
            try {
              await this.commitPromote!(elId, node.element);
            } catch (err) {
              console.error("Incremental Reading: promote failed", err);
              new Notice("Incremental Reading: could not promote extract.");
            }
            void this.render();
          },
        });
      }
      const dupFn =
        this.duplicateSibling ??
        (node.element.type === "extract" ? this.forkExtract : undefined);
      if (dupFn && (node.element.type === "extract" || node.element.type === "item")) {
        listItems.push({
          label:
            node.element.type === "item"
              ? "Duplicate item as sibling"
              : "Fork extract",
          icon: "git-branch",
          run: async () => {
            try {
              await dupFn(elId);
            } catch (err) {
              console.error("Incremental Reading: sibling duplication failed", err);
              new Notice("Incremental Reading: could not duplicate element.");
            }
            void this.render();
          },
        });
      }
      if (node.element.type === "item" && file) {
        const body = this.itemBodies.get(node.id);
        const groupCount = body ? listClozeGroups(body).length : -1;
        if (groupCount !== 0) {
          listItems.push({
            label: groupCount === 1 ? "Edit cloze hint…" : "Edit cloze hints…",
            icon: "pencil",
            run: () => void this.beginHintEdit(li, node, file),
          });
        }
      }
      if (
        this.commitReanchor &&
        node.element.anchor &&
        node.element.anchorState === "needs-reanchor"
      ) {
        listItems.push({
          label: "Re-anchor to source",
          icon: "anchor",
          run: async () => {
            try {
              const ok = await this.commitReanchor!(elId, node.element);
              new Notice(ok ? "Anchor repaired." : "Could not re-anchor: text not found in source.");
            } catch (err) {
              console.error("Incremental Reading: re-anchor failed", err);
              new Notice("Incremental Reading: could not re-anchor.");
            }
            void this.render();
          },
        });
      }

      if (this.commitDismiss) {
        const isDismissed = node.element.dismissed;
        dangerItems.push({
          label: isDismissed ? "Restore element" : "Dismiss element",
          icon: isDismissed ? "rotate-ccw" : "eye-off",
          danger: !isDismissed,
          run: async () => {
            try {
              await this.commitDismiss!(elId, file, !isDismissed);
            } catch (err) {
              console.error("Incremental Reading: dismiss toggle failed", err);
              new Notice("Incremental Reading: could not toggle dismiss.");
            }
            void this.render();
          },
        });
      }
      if (this.commitReset) {
        dangerItems.push({
          label: "Forget / Reset schedule",
          icon: "rotate-ccw",
          danger: true,
          run: async () => {
            try {
              await this.commitReset!(elId, file);
            } catch (err) {
              console.error("Incremental Reading: reset failed", err);
              new Notice("Incremental Reading: could not reset schedule.");
            }
            void this.render();
          },
        });
      }
      if (this.commitDelete) {
        dangerItems.push({
          label: "Delete element",
          icon: "trash-2",
          danger: true,
          run: async () => {
            const childCount = node.children.length;
            const deleteLabel = this.rowLabel(node.element);
            const okToDelete = await promptConfirm(this.app, {
              title: `Delete "${deleteLabel}"?`,
              body:
                childCount > 0
                  ? `Its ${childCount} child${
                      childCount !== 1 ? "ren" : ""
                    } will be reparented to its parent. The note behind this element is not trashed.`
                  : "The note behind this element is not trashed.",
            });
            if (!okToDelete) return;
            try {
              await this.commitDelete!(elId, node.element.parentId);
            } catch (err) {
              console.error("Incremental Reading: delete failed", err);
              new Notice("Incremental Reading: could not delete element.");
            }
            void this.render();
          },
        });
      }

      openMobileActionSheet({
        title: this.rowLabel(node.element),
        subtitle: `Priority ${formatPriority(node.element.priority)} · ${node.element.type}`,
        primaryGrid,
        pillRow:
          postponePills.length > 0
            ? { label: "Postpone", pills: postponePills }
            : undefined,
        listItems,
        dangerItems,
        renderIcon: setIcon,
      });
      return;
    }

    const menu = new Menu();
    if (openTarget) {
      const title = node.element.notePath ? "Open note" : "Open source note";
      menu.addItem((item) =>
        item
          .setTitle(title)
          .setIcon("file-text")
          .onClick(() => void this.openNote(openTarget, node.element)),
      );
    }
    
    if (this.startNeuralReview) {
      menu.addItem((item) =>
        item
          .setTitle("Start Neural Review here")
          .setIcon("network")
          .onClick(() => this.startNeuralReview!(elId))
      );
    }
    if (this.startBranchReview) {
      menu.addItem((item) =>
        item
          .setTitle("Review branch")
          .setIcon("play-circle")
          .onClick(() => this.startBranchReview!(elId, false)),
      );
      menu.addItem((item) =>
        item
          .setTitle("Review branch (all)")
          .setIcon("layers")
          .onClick(() => this.startBranchReview!(elId, true)),
      );
    }
    if (this.startSubsetReview && this.selectedIds.size > 0) {
      const selIds = Array.from(this.selectedIds) as ElementId[];
      menu.addItem((item) =>
        item
          .setTitle(`Review selection (${selIds.length})`)
          .setIcon("check-square")
          .onClick(() => this.startSubsetReview!(selIds, false)),
      );
    }
    if (this.addToSession) {
      menu.addItem((item) =>
        item
          .setTitle("Add to today's session")
          .setIcon("plus-circle")
          .onClick(() => this.addToSession!([elId])),
      );
    }


    if (this.commitDismiss) {
      const isDismissed = node.element.dismissed;
      menu.addItem((item) =>
        item
          .setTitle(isDismissed ? "Restore" : "Dismiss")
          .setIcon(isDismissed ? "rotate-ccw" : "eye-off")
          .onClick(() => {
            void (async () => {
              try {
                await this.commitDismiss!(elId, file, !isDismissed);
              } catch (err) {
                console.error("Incremental Reading: dismiss toggle failed", err);
                new Notice("Incremental Reading: could not toggle dismiss.");
              }
              void this.render();
            })();
          }),
      );
    }

    if (this.commitPostpone && !node.element.dismissed) {
      for (const days of [1, 3, 7, 14, 30]) {
        const label = days === 1 ? "1 day" : `${days} days`;
        menu.addItem((item) =>
          item
            .setTitle(`Postpone ${label}`)
            .setIcon("clock")
            .onClick(() => {
              void (async () => {
                try {
                  await this.commitPostpone!(elId, file, days);
                } catch (err) {
                  console.error("Incremental Reading: postpone failed", err);
                  new Notice("Incremental Reading: could not postpone.");
                }
                void this.render();
              })();
            }),
        );
      }
    }

    if (
      this.commitPromote &&
      node.element.type === "extract" &&
      !node.element.notePath
    ) {
      menu.addItem((item) =>
        item
          .setTitle("Promote to standalone note")
          .setIcon("file-plus")
          .onClick(() => {
            void (async () => {
              try {
                await this.commitPromote!(elId, node.element);
              } catch (err) {
                console.error("Incremental Reading: promote failed", err);
                new Notice("Incremental Reading: could not promote extract.");
              }
              void this.render();
            })();
          }),
      );
    }

    if (
      this.commitReanchor &&
      node.element.anchor &&
      node.element.anchorState === "needs-reanchor"
    ) {
      menu.addItem((item) =>
        item
          .setTitle("Re-anchor to source")
          .setIcon("anchor")
          .onClick(() => {
            void (async () => {
              try {
                const ok = await this.commitReanchor!(elId, node.element);
                if (ok) {
                  new Notice("Anchor repaired.");
                } else {
                  new Notice("Could not re-anchor: text not found in source.");
                }
              } catch (err) {
                console.error("Incremental Reading: re-anchor failed", err);
                new Notice("Incremental Reading: could not re-anchor.");
              }
              void this.render();
            })();
          }),
      );
    }

    const dupFn = this.duplicateSibling ?? (node.element.type === "extract" ? this.forkExtract : undefined);
    if (dupFn && (node.element.type === "extract" || node.element.type === "item")) {
      menu.addItem((item) =>
        item
          .setTitle(
            node.element.type === "item"
              ? "Duplicate item as sibling"
              : "Fork extract (duplicate reading element)",
          )
          .setIcon("git-branch")
          .onClick(() => {
            void (async () => {
              try {
                await dupFn(elId);
              } catch (err) {
                console.error("Incremental Reading: sibling duplication failed", err);
                new Notice("Incremental Reading: could not duplicate element.");
              }
              void this.render();
            })();
          }),
      );
    }

    if (node.element.type === "item" && file) {
      const body = this.itemBodies.get(node.id);
      const groupCount = body ? listClozeGroups(body).length : -1;
      if (groupCount !== 0) {
        menu.addItem((item) =>
          item
            .setTitle(
              groupCount === 1 ? "Edit cloze hint\u2026" : "Edit cloze hints\u2026",
            )
            .setIcon("pencil")
            .onClick(() => {
              void this.beginHintEdit(li, node, file);
            }),
        );
      }
    }

    if (this.commitJumpInterval) {
      menu.addItem((item) =>
        item
          .setTitle("Jump interval…")
          .setIcon("calendar-plus")
          .onClick(() => {
            const { surface, close } = this.createAdaptiveSurface(li, "Jump interval");
            const input = surface.createEl("input", {
              type: "text",
              placeholder: "Days (e.g. 14) or YYYY-MM-DD",
            });
            const row = surface.createDiv({ cls: "ir-bulk-preview-actions" });
            const submit = async () => {
              const ok = await this.commitJumpInterval!(elId, file, input.value);
              if (ok) {
                close();
                void this.render();
              }
            };
            row.createEl("button", { text: "Jump", cls: "mod-cta", type: "button" })
              .addEventListener("click", () => void submit());
            row.createEl("button", { text: "Cancel", type: "button" })
              .addEventListener("click", close);
            input.addEventListener("keydown", (ev) => {
              if (ev.key === "Enter") { ev.preventDefault(); void submit(); }
              else if (ev.key === "Escape") { ev.preventDefault(); close(); }
            });
            input.focus();
          }),
      );
    }

    if (this.commitAdvance && !node.element.dismissed) {
      menu.addItem((item) =>
        item
          .setTitle("Advance…")
          .setIcon("fast-forward")
          .onClick(() => this.showAdvanceEditor(li, [elId])),
      );
    }

    if (this.commitReset) {
      menu.addItem((item) =>
        item
          .setTitle("Forget / Reset schedule")
          .setIcon("rotate-ccw")
          .onClick(() => {
            void (async () => {
              try {
                await this.commitReset!(elId, file);
              } catch (err) {
                console.error("Incremental Reading: reset failed", err);
                new Notice("Incremental Reading: could not reset schedule.");
              }
              void this.render();
            })();
          }),
      );
    }

    if (this.commitDelete) {
      if (this.commitReparent) {
        menu.addItem((item) =>
          item
            .setTitle("Move to\u2026")
            .setIcon("move")
            .onClick(() => {
              const ids = this.selectedIds.has(node.id)
                ? Array.from(this.selectedIds)
                : [node.id];
              this.startTouchReparentMove(ids);
            }),
        );
      }
      menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle("Delete element")
          .setIcon("trash-2")
          .onClick(() => {
            const childCount = node.children.length;
            const deleteLabel = this.rowLabel(node.element);
            void (async () => {
              const okToDelete = await promptConfirm(this.app, {
                title: `Delete "${deleteLabel}"?`,
                body:
                  childCount > 0
                    ? `Its ${childCount} child${
                        childCount !== 1 ? "ren" : ""
                      } will be reparented to its parent. The note behind this element is not trashed.`
                    : "The note behind this element is not trashed.",
              });
              if (!okToDelete) return;
              try {
                await this.commitDelete!(elId, node.element.parentId);
              } catch (err) {
                console.error("Incremental Reading: delete failed", err);
                new Notice("Incremental Reading: could not delete element.");
              }
              void this.render();
            })();
          }),
      );
    }

    menu.showAtMouseEvent(e);
  }

  /**
   * Inline priority editor: click the `pNN` badge, edit, Enter or blur to
   * commit, Esc to cancel (docs/SCOPE-MODAL-REMOVAL.md phase B1).
   */
  private beginPriorityEdit(
    priWrap: HTMLElement,
    elementId: ElementId,
    file: TFile | null,
    initial: number,
  ): void {
    if (!this.commitPriorityPreview && !this.commitPriority) return;
    if (this.contentEl.querySelector(".ir-priority-surface") || this.activeSheetBackdrop?.querySelector(".ir-priority-surface")) return;
    let hostParent: HTMLElement = this.contentEl;
    if (Platform.isMobile) {
      this.closeActiveSheet();
      const backdrop = this.contentEl.ownerDocument.body.createDiv({ cls: "ir-adaptive-sheet-backdrop" });
      backdrop.addEventListener("click", (evt) => {
        if (evt.target === backdrop) this.closeActiveSheet();
      });
      this.activeSheetBackdrop = backdrop;
      hostParent = backdrop;
    }
    const surface = hostParent.createDiv({
      cls: Platform.isMobile
        ? "ir-priority-surface ir-adaptive-sheet is-mobile"
        : "ir-priority-surface ir-adaptive-popover",
    });
    if (Platform.isMobile) {
      this.sheetViewportCleanup = applyKeyboardAwareBottomSheet(surface, 12);
    }
    if (!Platform.isMobile) {
      const rect = priWrap.getBoundingClientRect();
      const parentRect = this.contentEl.getBoundingClientRect();
      surface.style.top = `${rect.bottom - parentRect.top + 6}px`;
      surface.style.left = `${Math.max(8, rect.left - parentRect.left)}px`;
    }
    const close = () => {
      surface.remove();
      if (Platform.isMobile) this.closeActiveSheet();
    };
    mountPriorityEditor(surface, {
      targetId: elementId,
      elements: [...this.elementsById.values()],
      labelFor: (element) => this.rowLabel(element),
      restoreFocus: priWrap,
      autoFocusInput: !Platform.isMobile && !this.capability.touchTargets,
      onCancel: close,
      onCommit: (preview) => {
        close();
        void (async () => {
          try {
            if (this.commitPriorityPreview) await this.commitPriorityPreview(preview, file);
            else await this.commitPriority!(elementId, file, preview.intent.requestedPriority);
          } catch (e) {
            console.error("Incremental Reading: collection priority commit failed", e);
            new Notice("Incremental Reading: could not save priority.");
          }
          void this.render();
        })();
      },
    });
  }

  private async openNote(
    path: string,
    element?: IrElement,
    opts?: { edit?: boolean },
  ): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`Incremental Reading: note "${path}" not found.`);
      return;
    }

    // When the row points at the extract's source body (i.e., we are opening
    // the parent note that contains the highlighted span, not the extract's
    // own promoted note), find the extract's line/ch and pass it via eState
    // so Obsidian scrolls the viewport straight to the highlight instead of
    // dropping the user at the top of the file.
    // `state.mode: "source"` forces the MarkdownView into edit mode (used by
    // the row's double-click path) instead of whatever mode Obsidian would
    // otherwise pick from the last-active leaf.
    const openState: {
      eState?: Record<string, unknown>;
      state?: Record<string, unknown>;
      active?: boolean;
    } = {};
    if (element?.anchor && element.anchor.sourcePath === path) {
      try {
        const raw = await this.app.vault.cachedRead(file);
        const pos = findExtractEditorPosition(element, raw);
        if (pos) {
          openState.eState = { line: pos.line, ch: pos.ch, scroll: pos.line };
        }
      } catch (e) {
        console.error(
          "Incremental Reading: tree open-at-extract position failed",
          e,
        );
      }
    }
    if (opts?.edit) {
      openState.state = { mode: "source" };
      // Focus the opened editor so the user is instantly in the caret, not
      // parked back on the tree row that fired the dblclick.
      openState.active = true;
    }

    const payload =
      openState.eState || openState.state || openState.active
        ? openState
        : undefined;
    await this.app.workspace.getLeaf(false).openFile(file, payload);
  }

  private renderInlineCollectionToolDrawer(
    body: HTMLElement,
    elements: readonly IrElement[],
  ): void {
    const drawer = body.createDiv({ cls: "ir-telemetry-drawer ir-telemetry-drawer--inline" });
    drawer.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        this.activeInlineTool = "none";
        void this.render();
      }
    });
    const header = drawer.createDiv({ cls: "ir-telemetry-header" });
    const titles: Record<Exclude<typeof this.activeInlineTool, "none">, string> = {
      "range-filter": "Numeric & metric range filter",
      spread: "Spread priorities",
      replace: "Search & replace in subset",
      concepts: "Concept groups (folders, priorities & templates)",
      exchange: "Import & export SuperMemo (.xml / Q&A .txt)",
    };
    header.createSpan({
      cls: "ir-telemetry-title",
      text: titles[this.activeInlineTool as Exclude<typeof this.activeInlineTool, "none">],
    });
    const closeBtn = header.createEl("button", {
      cls: "ir-telemetry-close",
      type: "button",
      text: "Close (Esc)",
    });
    closeBtn.onclick = () => {
      this.activeInlineTool = "none";
      void this.render();
    };

    const subsetIds: ReadonlySet<string> | undefined =
      this.selectedIds.size > 0
        ? new Set(this.selectedIds)
        : this.lastMatchedIds.size > 0
          ? new Set(this.lastMatchedIds)
          : undefined;

    if (this.activeInlineTool === "range-filter") {
      const addRangePair = (
        gridHost: HTMLElement,
        label: string,
        key:
          | "priority"
          | "intervalDays"
          | "aFactor"
          | "stabilityDays"
          | "difficulty10"
          | "retrievabilityPct"
          | "reps"
          | "lapses",
      ) => {
        const cell = gridHost.createDiv({ cls: "ir-telemetry-cell" });
        cell.createDiv({ cls: "ir-telemetry-cell-label", text: label });
        const row = cell.createDiv({ cls: "ir-bulk-range" });
        const cur = this.advancedFilter[key] ?? {};
        const minSel = `[data-range-field="${key}-min"]`;
        const maxSel = `[data-range-field="${key}-max"]`;
        const minIn = row.createEl("input", {
          type: "number",
          placeholder: "min",
          attr: { "aria-label": `${label} min`, "data-range-field": `${key}-min` },
        });
        const maxIn = row.createEl("input", {
          type: "number",
          placeholder: "max",
          attr: { "aria-label": `${label} max`, "data-range-field": `${key}-max` },
        });
        if (cur.min !== undefined) minIn.value = String(cur.min);
        if (cur.max !== undefined) maxIn.value = String(cur.max);
        const applyChange = (focusSelector: string) => {
          const minVal = minIn.value.trim() === "" ? undefined : Number(minIn.value);
          const maxVal = maxIn.value.trim() === "" ? undefined : Number(maxIn.value);
          if (minVal === undefined && maxVal === undefined) {
            delete this.advancedFilter[key];
          } else {
            this.advancedFilter[key] = {
              ...(minVal !== undefined && Number.isFinite(minVal) ? { min: minVal } : {}),
              ...(maxVal !== undefined && Number.isFinite(maxVal) ? { max: maxVal } : {}),
            };
          }
          this.pendingRangeFocusSelector = focusSelector;
          void this.render();
        };
        minIn.addEventListener("change", () => applyChange(minSel));
        maxIn.addEventListener("change", () => applyChange(maxSel));
      };

      const coreGrid = drawer.createDiv({ cls: "ir-telemetry-grid" });
      addRangePair(coreGrid, "Priority %", "priority");
      addRangePair(coreGrid, "Interval (d)", "intervalDays");
      addRangePair(coreGrid, "Retrievability %", "retrievabilityPct");

      const advKeys = ["aFactor", "stabilityDays", "difficulty10", "reps", "lapses"] as const;
      const hasAdvActive = advKeys.some((k) => this.advancedFilter[k] !== undefined);
      const advDetails = drawer.createEl("details", { cls: "ir-drawer-details" });
      if (this.rangeAdvancedOpen || hasAdvActive) advDetails.open = true;
      advDetails.addEventListener("toggle", () => {
        this.rangeAdvancedOpen = advDetails.open;
      });
      advDetails.createEl("summary", {
        cls: "ir-drawer-summary",
        text: "More scheduler metrics (S, D, A-Factor, Reps, Lapses)",
      });
      const advGrid = advDetails.createDiv({ cls: "ir-drawer-details-body ir-telemetry-grid" });
      addRangePair(advGrid, "Stability (d)", "stabilityDays");
      addRangePair(advGrid, "Difficulty (1-10)", "difficulty10");
      addRangePair(advGrid, "A-Factor", "aFactor");
      addRangePair(advGrid, "Repetitions", "reps");
      addRangePair(advGrid, "Lapses", "lapses");

      const actions = drawer.createDiv({ cls: "ir-priority-actions" });
      actions.createEl("button", { text: "Clear ranges", type: "button" }).onclick = () => {
        this.advancedFilter = {};
        this.pendingRangeFocusSelector = null;
        void this.render();
      };
      if (this.pendingRangeFocusSelector) {
        const sel = this.pendingRangeFocusSelector;
        this.pendingRangeFocusSelector = null;
        requestAnimationFrame(() => {
          drawer.querySelector<HTMLInputElement>(sel)?.focus();
        });
      }
      return;
    }

    if (this.activeInlineTool === "spread") {
      const range = drawer.createDiv({ cls: "ir-bulk-range" });
      const minIn = range.createEl("input", {
        type: "number",
        value: "5",
        attr: { min: "0", max: "99", step: "0.5", "aria-label": "Min priority %" },
      });
      const maxIn = range.createEl("input", {
        type: "number",
        value: "95",
        attr: { min: "1", max: "100", step: "0.5", "aria-label": "Max priority %" },
      });
      const stepIn = range.createEl("input", {
        type: "number",
        placeholder: "auto step",
        attr: { min: "0", max: "50", step: "0.1", "aria-label": "Optional step %" },
      });
      const summary = drawer.createDiv({ cls: "ir-bulk-preview-summary" });
      const updatePreview = () => {
        const stepNum = stepIn.value.trim() === "" ? undefined : Number(stepIn.value);
        const res = computeSpreadPrioritiesSchedule(elements, {
          minPriority: Number(minIn.value),
          maxPriority: Number(maxIn.value),
          step: stepNum,
          subsetIds,
        });
        summary.setText(
          `${res.updates.length} target element(s) · ${res.minPriority}% to ${res.maxPriority}%`,
        );
        return res;
      };
      minIn.oninput = maxIn.oninput = stepIn.oninput = () => {
        updatePreview();
      };
      updatePreview();
      const actions = drawer.createDiv({ cls: "ir-priority-actions" });
      actions.createEl("button", { text: "Spread", cls: "mod-cta", type: "button" }).onclick = async () => {
        if (!this.commitPriority) return;
        const res = updatePreview();
        const state = await this.ledger.load();
        for (const u of res.updates) {
          await this.commitPriority(u.elementId, this.fileForElement(state, u.elementId), u.newPriority);
        }
        this.activeInlineTool = "none";
        new Notice(`Incremental Reading: spread priorities across ${res.updates.length} element(s).`);
        void this.render();
      };
      return;
    }

    if (this.activeInlineTool === "replace") {
      const row = drawer.createDiv({ cls: "ir-bulk-range" });
      const findIn = row.createEl("input", {
        type: "text",
        placeholder: "Find text…",
        attr: { "aria-label": "Find text" },
      });
      const repIn = row.createEl("input", {
        type: "text",
        placeholder: "Replace with…",
        attr: { "aria-label": "Replace text" },
      });
      const flagRow = drawer.createDiv({ cls: "ir-telemetry-controls" });
      const caseLbl = flagRow.createEl("label", { cls: "ir-inline-check" });
      const caseChk = caseLbl.createEl("input", { type: "checkbox" });
      caseLbl.createSpan({ text: "Match case" });
      const wordLbl = flagRow.createEl("label", { cls: "ir-inline-check" });
      const wordChk = wordLbl.createEl("input", { type: "checkbox" });
      wordLbl.createSpan({ text: "Whole word" });

      const summary = drawer.createDiv({ cls: "ir-bulk-preview-summary" });
      const previewDetails = drawer.createEl("details", { cls: "ir-drawer-details" });
      const previewSummary = previewDetails.createEl("summary", {
        cls: "ir-drawer-summary",
        text: "Preview matched elements (0)",
      });
      const previewList = previewDetails.createDiv({ cls: "ir-drawer-details-body" });

      const updatePreview = () => {
        const plan = planSubsetSearchAndReplace(elements, findIn.value, repIn.value, {
          caseSensitive: caseChk.checked,
          wholeWord: wordChk.checked,
          subsetIds,
        });
        summary.setText(
          `${plan.totalReplacements} replacement(s) across ${plan.matches.length} element(s)`,
        );
        previewSummary.setText(`Preview matched elements (${plan.matches.length})`);
        previewList.empty();
        for (const m of plan.matches.slice(0, 6)) {
          const snippet = m.afterText.replace(/\s+/g, " ").trim().slice(0, 80);
          previewList.createDiv({
            cls: "ir-telemetry-cell-sub",
            text: `• (${m.replacements}×) ${snippet}`,
          });
        }
        return plan;
      };
      findIn.oninput = repIn.oninput = caseChk.onchange = wordChk.onchange = () => {
        updatePreview();
      };
      updatePreview();
      const actions = drawer.createDiv({ cls: "ir-priority-actions" });
      actions.createEl("button", { text: "Replace all", cls: "mod-cta", type: "button" }).onclick = async () => {
        if (!this.commitSubsetReplace) return;
        const count = await this.commitSubsetReplace(findIn.value, repIn.value, {
          caseSensitive: caseChk.checked,
          wholeWord: wordChk.checked,
          subsetIds,
        });
        this.activeInlineTool = "none";
        new Notice(`Incremental Reading: replaced ${count} occurrence(s).`);
        void this.render();
      };
      return;
    }

    if (this.activeInlineTool === "concepts") {
      const chipWrap = drawer.createDiv({ cls: "ir-concept-chips" });
      const row = drawer.createDiv({ cls: "ir-bulk-range" });
      const nameIn = row.createEl("input", {
        type: "text",
        placeholder: "Concept name (e.g. Cardiology)",
        attr: { "aria-label": "Concept name" },
      });
      const folderIn = row.createEl("input", {
        type: "text",
        placeholder: "Target folder (optional)",
        attr: { "aria-label": "Concept target folder" },
      });
      const prioIn = row.createEl("input", {
        type: "number",
        value: "25",
        attr: { min: "0", max: "100", step: "1", "aria-label": "Concept default priority" },
      });
      const tplDetails = drawer.createEl("details", { cls: "ir-drawer-details" });
      tplDetails.createEl("summary", {
        cls: "ir-drawer-summary",
        text: "Optional item template",
      });
      const tplBody = tplDetails.createDiv({ cls: "ir-drawer-details-body" });
      const tplIn = tplBody.createEl("input", {
        type: "text",
        cls: "ir-priority-input",
        placeholder: "Template (uses {{content}})",
        attr: { "aria-label": "Concept item template" },
      });

      void this.ledger.readConcepts().then((reg) => {
        if (!chipWrap.isConnected) return;
        chipWrap.empty();
        if (reg.concepts.length === 0) {
          chipWrap.createDiv({
            cls: "ir-bulk-preview-summary",
            text: "No concept groups yet — add one below (click a saved chip anytime to edit).",
          });
          return;
        }
        for (const c of reg.concepts) {
          const chip = chipWrap.createEl("button", {
            cls: "ir-concept-chip",
            type: "button",
            text: `${c.name}${c.targetFolder ? ` → ${c.targetFolder}` : ""}`,
            attr: { title: "Click to load into form" },
          });
          chip.onclick = () => {
            nameIn.value = c.name;
            folderIn.value = c.targetFolder ?? "";
            prioIn.value = String(c.defaultPriority ?? 25);
            tplIn.value = c.itemTemplate ?? "";
            if (c.itemTemplate) tplDetails.open = true;
          };
        }
      });

      const actions = drawer.createDiv({ cls: "ir-priority-actions" });
      actions.createEl("button", { text: "Save concept", cls: "mod-cta", type: "button" }).onclick = async () => {
        const name = nameIn.value.trim();
        if (!name) {
          new Notice("Incremental Reading: enter a concept name.");
          return;
        }
        const rawFolder = folderIn.value.trim().replace(/^\/+|\/+$/g, "");
        if (rawFolder && !isSafeVaultRelativePath(rawFolder)) {
          new Notice("Incremental Reading: target folder must be a safe vault-relative folder path.");
          return;
        }
        const cur = await this.ledger.readConcepts();
        const prioNum = Number(prioIn.value);
        const updated = upsertConceptGroup(cur, {
          id: slugifyConceptId(name),
          name,
          ...(rawFolder ? { targetFolder: rawFolder } : {}),
          ...(Number.isFinite(prioNum) ? { defaultPriority: prioNum } : {}),
          ...(tplIn.value.trim() ? { itemTemplate: tplIn.value.trim() } : {}),
          updatedAt: Date.now(),
        });
        await this.ledger.writeConcepts(updated);
        new Notice(`Incremental Reading: saved concept "${name}".`);
        void this.render();
      };
      return;
    }

    if (this.activeInlineTool === "exchange") {
      const sourceActions = drawer.createDiv({ cls: "ir-priority-actions" });
      const fileIn = sourceActions.createEl("input", {
        type: "file",
        attr: { accept: ".xml,.txt,text/xml,text/plain" },
      });
      fileIn.style.display = "none";
      const chooseBtn = sourceActions.createEl("button", {
        type: "button",
        cls: "ir-review-util-btn",
        text: "Choose .xml / .txt file…",
      });
      chooseBtn.onclick = () => fileIn.click();

      const pasteBtn = sourceActions.createEl("button", {
        type: "button",
        cls: "ir-review-util-btn",
        text: "Read clipboard",
      });

      const rawBox = drawer.createEl("textarea", {
        cls: "ir-exchange-textarea",
        attr: {
          rows: "4",
          placeholder: "Paste SuperMemo Q:/A: pairs or <SuperMemoCollection> XML, or choose a file above…",
          "aria-label": "SuperMemo XML or Q&A text preview",
        },
      });
      rawBox.value = this.exchangeDraftText;

      const summary = drawer.createDiv({ cls: "ir-bulk-preview-summary" });
      const sampleDetails = drawer.createEl("details", { cls: "ir-drawer-details" });
      const sampleSummary = sampleDetails.createEl("summary", {
        cls: "ir-drawer-summary",
        text: "Sample parsed elements (0)",
      });
      const sampleBody = sampleDetails.createDiv({ cls: "ir-drawer-details-body" });

      const destRow = drawer.createDiv({ cls: "ir-bulk-range" });
      const datalistId = "ir-exchange-concept-dl";
      const conceptIn = destRow.createEl("input", {
        type: "text",
        placeholder: "Assign concept (optional)",
        attr: { "aria-label": "Assign concept group", list: datalistId },
      });
      const folderIn = destRow.createEl("input", {
        type: "text",
        placeholder: "Target folder (optional)",
        attr: { "aria-label": "Target vault folder" },
      });
      void this.ledger.readConcepts().then((reg) => {
        if (!destRow.isConnected || reg.concepts.length === 0) return;
        const dl = destRow.createEl("datalist", { attr: { id: datalistId } });
        for (const c of reg.concepts) dl.createEl("option", { attr: { value: c.name } });
      });

      const importActions = drawer.createDiv({ cls: "ir-priority-actions" });
      const importBtn = importActions.createEl("button", {
        text: "Import elements",
        cls: "mod-cta",
        type: "button",
      });

      const refreshExchangePreview = () => {
        this.exchangeDraftText = rawBox.value;
        const prev = previewSuperMemoExchangeInput(rawBox.value);
        if (prev.format === "empty") {
          summary.setText("Waiting for Q&A (.txt) or SuperMemo XML (.xml) input.");
          sampleSummary.setText("Sample parsed elements (0)");
          sampleBody.empty();
          importBtn.disabled = true;
          importBtn.setText("Import elements");
          return prev;
        }
        const fmtLabel = prev.format === "sm-xml" ? "SuperMemo XML" : "Q&A text";
        const parts: string[] = [];
        if (prev.topicCount > 0) parts.push(`${prev.topicCount} topic(s)`);
        if (prev.extractCount > 0) parts.push(`${prev.extractCount} extract(s)`);
        if (prev.itemCount > 0) parts.push(`${prev.itemCount} item(s)`);
        if (prev.conceptNames.length > 0) parts.push(`${prev.conceptNames.length} concept(s)`);
        summary.setText(
          prev.totalCount > 0
            ? `${fmtLabel} · ${parts.join(", ")}`
            : `${fmtLabel} · 0 valid elements found`,
        );
        sampleSummary.setText(`Sample parsed elements (${prev.samples.length})`);
        sampleBody.empty();
        for (const s of prev.samples) {
          sampleBody.createDiv({ cls: "ir-telemetry-cell-sub", text: `• ${s}` });
        }
        importBtn.disabled = prev.totalCount === 0 || !this.commitExchangeImport;
        importBtn.setText(
          prev.totalCount > 0 ? `Import ${prev.totalCount} element(s)` : "Import elements",
        );
        return prev;
      };

      fileIn.onchange = async () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        rawBox.value = await f.text();
        refreshExchangePreview();
      };
      pasteBtn.onclick = async () => {
        try {
          rawBox.value = await navigator.clipboard.readText();
          refreshExchangePreview();
        } catch {
          new Notice("Incremental Reading: could not read clipboard — paste directly into the box.");
        }
      };
      rawBox.oninput = () => {
        refreshExchangePreview();
      };
      refreshExchangePreview();

      importBtn.onclick = async () => {
        if (!this.commitExchangeImport) return;
        const cleanFolder = folderIn.value.trim().replace(/^\/+|\/+$/g, "");
        if (cleanFolder && !isSafeVaultRelativePath(cleanFolder)) {
          new Notice("Incremental Reading: target folder must be a safe vault-relative path.");
          return;
        }
        const count = await this.commitExchangeImport(rawBox.value, {
          conceptName: conceptIn.value.trim() || undefined,
          targetFolder: cleanFolder || undefined,
        });
        if (count > 0) {
          this.exchangeDraftText = "";
          this.activeInlineTool = "none";
          void this.render();
        }
      };

      if (this.commitExchangeExport) {
        const expDetails = drawer.createEl("details", { cls: "ir-drawer-details" });
        expDetails.createEl("summary", {
          cls: "ir-drawer-summary",
          text: subsetIds
            ? `Export subset (${subsetIds.size} elements) or full collection`
            : `Export collection (${elements.length} elements)`,
        });
        const expBody = expDetails.createDiv({ cls: "ir-drawer-details-body" });
        const scopeLbl = expBody.createEl("label", { cls: "ir-inline-check" });
        const scopeChk = scopeLbl.createEl("input", { type: "checkbox" });
        scopeChk.checked = Boolean(subsetIds && subsetIds.size > 0);
        scopeChk.disabled = !subsetIds || subsetIds.size === 0;
        scopeLbl.createSpan({
          text: subsetIds && subsetIds.size > 0
            ? `Export active selection/filter only (${subsetIds.size})`
            : "Export entire collection",
        });

        const expBtns = expBody.createDiv({ cls: "ir-priority-actions" });
        const runExport = async (fmt: "sm-xml" | "qa-txt" | "sm20-binary") => {
          const targetSubset = scopeChk.checked && subsetIds ? subsetIds : undefined;
          await this.commitExchangeExport!(fmt, { subsetIds: targetSubset });
        };
        expBtns.createEl("button", { type: "button", text: "Export XML (.xml)" }).onclick = () =>
          void runExport("sm-xml");
        expBtns.createEl("button", { type: "button", text: "Export Q&A (.txt)" }).onclick = () =>
          void runExport("qa-txt");
        expBtns.createEl("button", { type: "button", text: "Export SM-20 binary" }).onclick = () =>
          void runExport("sm20-binary");
      }
    }
  }
}
