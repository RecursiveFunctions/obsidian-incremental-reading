import { ItemView, Menu, Notice, WorkspaceLeaf, setIcon } from "obsidian";

import { promptConfirm } from "./confirm-modal";

import { IrLedger } from "./ir/ledger";
import type { ElementId } from "./ir/ids";
import { labelFor } from "./ir/labels";
import {
  DEFAULT_LEECH_CRITERIA,
  findLeeches,
  findSemiLeeches,
  normalizeLeechPolicy,
  type LeechDiagnosis,
  type SemiLeechDiagnosis,
} from "./ir/leech";
import type { IrElement, IrEvent } from "./ir/model";
import type { LogState } from "./ir/log";
import type { IrSettings } from "./ir/settings-data";
import {
  extractRevlog,
  fitTier,
  type Revlog,
} from "./ir/optimizer/revlog";
import { evalCardsFor, fit, type FitResult } from "./ir/optimizer/fit";
import { intervalDelta, meanLogLoss } from "./ir/optimizer/metrics";
import {
  activityHeatmap,
  computeIntervalDistribution,
  computeStats,
  dueByType,
  forecast,
  formatLocalDateMs,
  gradeBreakdown,
  gradeSpark,
  rollingTrueRetention,
  startOfLocalDayMs,
  type GradeEvent,
} from "./ir/stats";
import { type PriorityGrade } from "./ir/priority-analytics";
import {
  createEmptySm20Matrix,
  formatCategoryDifficultyDeviationCsv,
  formatSm20RecallDataCsv,
  getSm20MatrixStats,
  type Sm20Matrix,
} from "./ir/sm20-matrix";
import {
  computeCalibrationAndModelBenchmark,
  formatSm20RepetitionLogCsv,
  simulateLongHorizonWorkloadAsync,
  type WorkloadSimulationResult,
} from "./ir/sm20-analytics";
import {
  computeRdevCalibration,
  rdevDrillDown,
  type RdevDrillDownFilter,
} from "./ir/rdev-calibration";
import { computeSm20SincHeatmap20x20 } from "./ir/sm20-reading-tools";
import {
  buildActionablePriorityFiBuckets,
  type StatsTabId,
} from "./ir/stats-presenter";
import {
  attachLeafCapabilityController,
  type LeafCapabilityHandle,
} from "./ui/leaf-capability";

export const IR_STATS_VIEW_TYPE = "ir-stats-view";

const WINDOW_DAYS = 30;
const SPARK_DAYS = 14;
const FORECAST_DAYS = 7;
const DAY_MS = 86400000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** What the scheduler section needs from the host plugin. */
export interface SchedulerHost {
  settings: IrSettings;
  saveSettings(): Promise<void>;
  /** Rebuild the FSRS engine from the current settings. */
  applyEngineConfig(): void;
  openElement?(elementId: ElementId, notePath?: string): void | Promise<void>;
  postponeElement?(elementId: ElementId, days: number): Promise<void>;
  duplicateOrSplitElement?(elementId: ElementId): Promise<void>;
  dismissElement?(elementId: ElementId, dismissed: boolean): Promise<void>;
  resetElement?(elementId: ElementId): Promise<void>;
  startSubsetReview?(ids: readonly ElementId[], includeFuture?: boolean): void | Promise<void>;
  getSm20Matrix?(): Sm20Matrix | undefined;
  rebuildSm20Matrix?(): Promise<void>;
  refreshSchedulerViews?(): void;
}

/** Fixed fit seed: same log in, same parameters out, every run. */
const FIT_SEED = 42;

export class IrStatsView extends ItemView {
  private ledger: IrLedger;
  private host: SchedulerHost;
  private fitCancelled = false;

  constructor(leaf: WorkspaceLeaf, ledger: IrLedger, host: SchedulerHost) {
    super(leaf);
    this.ledger = ledger;
    this.host = host;
  }

  getViewType(): string {
    return IR_STATS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "IR stats";
  }

  getIcon(): string {
    return "bar-chart-3";
  }

  async onOpen(): Promise<void> {
    this.leafCapHandle?.destroy();
    this.leafCapHandle = attachLeafCapabilityController(this.contentEl);
    await this.render();
  }

  async onClose(): Promise<void> {
    this.rdevDrill = null;
    this.fitCancelled = true;
    this.simRenderGeneration += 1;
    this.pendingRefreshWhileHidden = false;
    this.leafCapHandle?.destroy();
    this.leafCapHandle = undefined;
    this.cachedSnapshot = null;
  }

  onResize(): void {
    if (this.pendingRefreshWhileHidden && this.isLeafVisible()) {
      this.pendingRefreshWhileHidden = false;
      void this.render();
    }
  }

  private isLeafVisible(): boolean {
    const maybeShown = (this.contentEl as unknown as { isShown?: () => boolean })?.isShown;
    return typeof maybeShown === "function" ? maybeShown.call(this.contentEl) : true;
  }

  setTab(tab: StatsTabId): void {
    this.activeTab = tab;
    if (this.cachedSnapshot) {
      this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
    } else {
      void this.render();
    }
  }

  /** Re-render from the ledger. Safe to call from the host plugin onChange. */
  refresh(): Promise<void> {
    this.cachedSnapshot = null;
    if (!this.isLeafVisible()) {
      this.pendingRefreshWhileHidden = true;
      return Promise.resolve();
    }
    this.pendingRefreshWhileHidden = false;
    return this.render();
  }

  private renderToken = 0;
  private pendingRefreshWhileHidden = false;
  private simRenderGeneration = 0;
  private leechMinLapses = DEFAULT_LEECH_CRITERIA.minLapses;
  private leechMaxInterval = DEFAULT_LEECH_CRITERIA.maxLapseIntervalDays;
  private leechMaxPostpones = DEFAULT_LEECH_CRITERIA.maxPostpones;
  private activeTab: StatsTabId = "overview";
  private rdevDrill: RdevDrillDownFilter | null = null;
  private simHorizonDays = 365;
  private simDailyCapacity = 60;
  private simNewItemsPerDay = 5;
  private cachedSnapshot: { state: LogState; events: IrEvent[] } | null = null;
  private leafCapHandle?: LeafCapabilityHandle;

  private async render(): Promise<void> {
    const token = ++this.renderToken;
    this.fitCancelled = true;
    const container = this.contentEl;
    if (!this.cachedSnapshot) {
      if (container.childElementCount === 0) {
        container.empty();
        container.addClass("ir-stats-view");
        const header = container.createDiv({ cls: "ir-stats-header" });
        header.createEl("h4", { text: "IR stats" });
        const body = container.createDiv({ cls: "ir-stats-body" });
        body.createEl("p", { cls: "ir-stats-empty", text: "Loading..." });
      }

      const [events, state] = await Promise.all([
        this.ledger.loadReviewHistory(),
        this.ledger.load(),
      ]);
      if (token !== this.renderToken) return;
      this.cachedSnapshot = { state, events };
    }
    this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
  }

  private renderFromSnapshot(state: LogState, events: IrEvent[]): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("ir-stats-view");

    const now = Date.now();
    const undoneEventIds = new Set<string>();
    for (const ev of events) {
      if (ev.kind === "grade-undone") {
        const id = (ev.payload as { eventId?: unknown }).eventId;
        if (typeof id === "string") undoneEventIds.add(id);
      }
    }
    const grades: GradeEvent[] = [];
    const priorityGrades: PriorityGrade[] = [];
    for (const ev of events) {
      if (ev.kind !== "graded") continue;
      if (undoneEventIds.has(ev.id)) continue;
      const g = (ev.payload as { grade?: unknown }).grade;
      if (typeof g === "number") {
        grades.push({ ts: ev.ts, grade: g });
        const snap = (ev.payload as { prioritySnapshot?: unknown }).prioritySnapshot;
        const fallbackPriority = state.elements.get(ev.target)?.priority;
        const priority =
          typeof snap === "number" && Number.isFinite(snap) ? snap : fallbackPriority;
        if (typeof priority === "number" && Number.isFinite(priority)) {
          priorityGrades.push({ grade: g, priority });
        }
      }
    }

    const elements = Array.from(state.elements.values());
    const windowStart = now - WINDOW_DAYS * DAY_MS;
    const stats = computeStats(elements, grades, now, windowStart);
    const leeches: LeechDiagnosis[] = findLeeches(state, events, {
      minLapses: this.leechMinLapses,
      maxLapseIntervalDays: this.leechMaxInterval,
      maxPostpones: this.leechMaxPostpones,
    });
    const semiLeeches: SemiLeechDiagnosis[] = findSemiLeeches(state, events, {
      minLapses: this.leechMinLapses,
      maxLapseIntervalDays: this.leechMaxInterval,
      maxPostpones: this.leechMaxPostpones,
    });

    const header = container.createDiv({ cls: "ir-stats-header" });
    header.createEl("h4", { text: "IR stats" });
    const refresh = header.createEl("button", {
      cls: "ir-stats-refresh",
      type: "button",
      attr: { "aria-label": "Refresh stats", title: "Refresh stats" },
    });
    setIcon(refresh, "refresh-cw");
    refresh.addEventListener("click", () => void this.refresh());

    const tabBar = container.createDiv({
      cls: "ir-stats-tabs",
      attr: { role: "tablist", "aria-label": "IR stats views" },
    });
    const tabDefs: Array<{ id: StatsTabId; label: string; badge?: number }> = [
      { id: "overview", label: "Overview" },
      { id: "triage", label: "Triage", badge: leeches.length > 0 ? leeches.length : undefined },
      { id: "simulator", label: "Simulator" },
      { id: "models", label: "Models & SM-20" },
    ];
    for (const def of tabDefs) {
      const btn = tabBar.createEl("button", {
        cls: `ir-stats-tab${this.activeTab === def.id ? " is-active" : ""}`,
        type: "button",
        attr: {
          role: "tab",
          "aria-selected": String(this.activeTab === def.id),
        },
      });
      btn.createSpan({ text: def.label });
      if (def.badge !== undefined) {
        btn.createSpan({ cls: "ir-stats-tab-badge", text: String(def.badge) });
      }
      btn.addEventListener("click", () => this.setTab(def.id));
    }

    const body = container.createDiv({ cls: "ir-stats-body" });
    if (stats.total === 0) {
      body.createEl("p", {
        cls: "ir-stats-empty",
        text: "Nothing to measure yet. Mark a note as a topic (Alt+T) to start.",
      });
      return;
    }

    if (this.activeTab === "overview") {
      this.renderCounts(body, elements, stats, now);
      this.renderForecast(body, elements, now);
      this.renderIntervalDistribution(body, elements);
      this.renderActivityHeatmap(body, events, now);
      this.renderReviewHistory(body, grades, stats, windowStart, now);
    } else if (this.activeTab === "triage") {
      this.renderTrueRetentionTrend(body, events, now);
      this.renderLeechTriage(body, state, leeches, semiLeeches);
    } else if (this.activeTab === "simulator") {
      this.renderWorkloadSimulator(body, elements, now);
    } else {
      this.renderScheduler(body, events, state);
      this.renderSm20SincHeatmap(body);
      this.renderCalibrationBenchmark(body, events);
      this.renderRdevCalibration(body, events, state);
      this.renderPriorityForgettingIndex(body, priorityGrades, elements);
    }
  }

  // --- Scheduler parameters (PLAN-OPTIMIZER.md stage 3) -------------------

  private downloadCsv(filename: string, csv: string): void {
    try {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      new Notice(`Incremental Reading: exported ${filename}.`);
    } catch {
      void navigator.clipboard?.writeText(csv);
      new Notice(`Incremental Reading: copied ${filename} CSV to clipboard.`);
    }
  }

  private renderIntervalDistribution(
    body: HTMLElement,
    elements: readonly IrElement[],
  ): void {
    const dist = computeIntervalDistribution(elements);
    if (dist.totalScheduled === 0) return;
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `Interval distribution (${dist.totalScheduled})`,
    });
    const bars = section.createDiv({ cls: "ir-stats-bars" });
    for (const b of dist.buckets) {
      const col = bars.createDiv({
        cls: "ir-stats-bar-col",
        attr: {
          title: `≤ ${b.label}: ${b.total} (${b.items} items · ${b.reading} reading)`,
        },
      });
      col.createDiv({
        cls: "ir-stats-bar-count",
        text: b.total > 0 ? String(b.total) : "",
      });
      const track = col.createDiv({ cls: "ir-stats-bar-track" });
      const fill = track.createDiv({ cls: "ir-stats-bar-fill" });
      const pct = dist.maxTotal > 0 ? Math.round((b.total / dist.maxTotal) * 100) : 0;
      fill.style.height = `${b.total > 0 ? Math.max(8, pct) : 0}%`;
      col.createDiv({ cls: "ir-stats-bar-label", text: b.label });
    }
  }

  private renderScheduler(
    body: HTMLElement,
    events: IrEvent[],
    state: LogState,
  ): void {
    const s = this.host.settings;
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({ cls: "ir-stats-section-title", text: "Scheduler & calibration" });

    const schedRow = section.createDiv({ cls: "ir-stats-scheduler-switch" });
    schedRow.createSpan({ text: "Primary item scheduler" });
    const select = schedRow.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Primary item scheduler" },
    });
    select.createEl("option", { value: "sm20", text: "SM-20 (analytical SInc)" });
    select.createEl("option", { value: "fsrs", text: "FSRS-6" });
    select.value = s.primaryScheduler === "fsrs" ? "fsrs" : "sm20";
    select.addEventListener("change", () => {
      s.primaryScheduler = select.value === "fsrs" ? "fsrs" : "sm20";
      s.notices.sm20SchedulerOffer = true;
      void this.host.saveSettings().then(() => {
        this.host.applyEngineConfig();
        this.host.refreshSchedulerViews?.();
        if (this.cachedSnapshot) {
          this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
        }
      });
    });

    const matrix = this.host.getSm20Matrix?.();
    const matrixStats = matrix ? getSm20MatrixStats(matrix) : null;
    const rows: Array<[string, string]> = [
      [
        "SM-20 matrix",
        matrixStats
          ? `${matrixStats.totalSincCases} SInc · ${matrixStats.totalRecallCases} Recall`
          : "analytical priors",
      ],
      [
        "FSRS-6 parameters",
        s.fsrsParams
          ? `optimized ${formatLocalDateMs(s.fsrsParams.fittedAt)}`
          : "FSRS-6 defaults",
      ],
    ];
    if (s.fsrsParams) {
      rows.push([
        "Fitted on",
        `${s.fsrsParams.reviewCount} reviews${s.fsrsParams.lowData ? " · low data" : ""}`,
      ]);
      rows.push([
        "Held-out log-loss",
        s.fsrsParams.heldOutLogLoss.toFixed(4),
      ]);
    }
    this.table(section, rows);
    const smActions = section.createDiv({ cls: "ir-opt-actions" });
    if (this.host.rebuildSm20Matrix) {
      const rebuildBtn = smActions.createEl("button", {
        type: "button",
        text: "Rebuild SM-20 matrix",
      });
      rebuildBtn.addEventListener("click", () => {
        rebuildBtn.disabled = true;
        void this.host
          .rebuildSm20Matrix!()
          .then(() => this.refresh())
          .finally(() => {
            rebuildBtn.disabled = false;
          });
      });
    }
    const exportRecallBtn = smActions.createEl("button", {
      type: "button",
      text: "Export RecallData.csv",
    });
    exportRecallBtn.addEventListener("click", () => {
      const csv = formatSm20RecallDataCsv(matrix ?? createEmptySm20Matrix());
      this.downloadCsv("RecallData.csv", csv);
    });
    const exportDiffBtn = smActions.createEl("button", {
      type: "button",
      text: "Export Difficulty.csv",
    });
    exportDiffBtn.addEventListener("click", () => {
      const csv = formatCategoryDifficultyDeviationCsv(state.elements.values());
      this.downloadCsv("DifficultyDeviation.csv", csv);
    });
    const exportRepLogBtn = smActions.createEl("button", {
      type: "button",
      text: "Export RepetitionLog.csv",
    });
    exportRepLogBtn.addEventListener("click", () => {
      const csv = formatSm20RepetitionLogCsv(events);
      this.downloadCsv("RepetitionLog.csv", csv);
    });
    if (s.primaryScheduler !== "fsrs") {
      section.createEl("p", {
        cls: "setting-item-description",
        text: "SM-20 runs analytically; fitted FSRS-6 weights below apply when FSRS-6 is selected as your primary scheduler or chosen in the divergence picker.",
      });
    }

    // Desired retention: the one FSRS knob the user owns.
    const ret = section.createDiv({ cls: "ir-opt-retention" });
    const retLabel = ret.createSpan({
      text: `Desired retention: ${s.desiredRetention.toFixed(2)}`,
    });
    const slider = ret.createEl("input", {
      attr: {
        type: "range",
        min: "0.70",
        max: "0.97",
        step: "0.01",
        value: String(s.desiredRetention),
        "aria-label": "Desired retention",
      },
    });
    slider.addEventListener("input", () => {
      retLabel.setText(`Desired retention: ${Number(slider.value).toFixed(2)}`);
    });
    slider.addEventListener("change", () => {
      this.host.settings.desiredRetention = Number(slider.value);
      void this.host.saveSettings().then(() => this.host.applyEngineConfig());
    });

    const actions = section.createDiv({ cls: "ir-opt-actions" });
    const optimize = actions.createEl("button", {
      cls: "mod-cta",
      text: "Optimize from review log",
    });
    if (s.fsrsPreviousParams !== undefined) {
      const revert = actions.createEl("button", { text: "Revert" });
      revert.setAttr(
        "title",
        s.fsrsPreviousParams === null
          ? "Back to the FSRS-6 defaults"
          : "Back to the previous fitted parameters",
      );
      revert.addEventListener("click", () => void this.swapParams());
    }
    const out = section.createDiv({ cls: "ir-opt-out" });
    optimize.addEventListener("click", () => {
      optimize.disabled = true;
      void this.runOptimize(out, events, state).finally(() => {
        optimize.disabled = false;
      });
    });
  }

  /** Revert = swap active and previous, so it also un-reverts. */
  private async swapParams(): Promise<void> {
    const s = this.host.settings;
    const prev = s.fsrsPreviousParams;
    s.fsrsPreviousParams = s.fsrsParams ?? null;
    s.fsrsParams = prev ?? undefined;
    await this.host.saveSettings();
    this.host.applyEngineConfig();
    void this.render();
  }

  private async runOptimize(
    out: HTMLElement,
    events: IrEvent[],
    state: LogState,
  ): Promise<void> {
    out.empty();
    this.fitCancelled = false;

    const revlog = extractRevlog(events, state);
    const { tier } = fitTier(revlog.report);
    if (tier === "none") {
      const n = revlog.report.includedCards;
      out.createEl("p", {
        text: `Not enough data: ${n} usable item${n === 1 ? "" : "s"} of the 8 needed.`,
      });
      this.renderExclusions(out, revlog);
      return;
    }

    const progressWrap = out.createDiv({ cls: "ir-opt-progress" });
    const progressText = progressWrap.createSpan({ text: "step 0" });
    const track = progressWrap.createDiv({ cls: "ir-opt-progress-track" });
    const bar = track.createDiv({ cls: "ir-opt-progress-bar" });
    const cancel = progressWrap.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => {
      this.fitCancelled = true;
    });

    let result: FitResult | null = null;
    const gen = fit(revlog.cards, { seed: FIT_SEED });
    for (;;) {
      const next = await gen.next();
      if (next.done) {
        result = next.value;
        break;
      }
      if (this.fitCancelled) break;
      const p = next.value;
      progressText.setText(`step ${p.step}/${p.totalSteps}`);
      bar.style.setProperty("width", `${(p.step / p.totalSteps) * 100}%`);
      await new Promise(requestAnimationFrame);
    }
    progressWrap.remove();

    const targetOut = out.isConnected
      ? out
      : this.contentEl.querySelector<HTMLElement>(".ir-opt-out");
    if (!targetOut || !targetOut.isConnected) return;

    if (!result) {
      targetOut.createDiv({ cls: "ir-stats-note", text: "Cancelled." });
      return;
    }
    this.renderFitResult(targetOut, revlog, result);
  }

  private renderFitResult(
    out: HTMLElement,
    revlog: Revlog,
    result: FitResult,
  ): void {
    const s = this.host.settings;
    const evalCards = evalCardsFor(revlog.cards, FIT_SEED);
    // Score whatever is ACTIVE now on the same held-out cards the fit
    // scored its candidate on; that is the bar Apply must clear.
    const activeLoss = s.fsrsParams
      ? meanLogLoss(evalCards, s.fsrsParams.w)
      : result.defaultsHeldOutLoss;
    const better = result.candidateHeldOutLoss < activeLoss;

    const delta = better
      ? intervalDelta(
          revlog.cards,
          s.fsrsParams?.w,
          result.w,
          s.desiredRetention,
        )
      : null;

    const rows: Array<[string, string]> = [
      [
        "Usable",
        `${revlog.report.includedReviews} reviews / ${revlog.report.includedCards} items`,
      ],
      ["Candidate log-loss", result.candidateHeldOutLoss.toFixed(4)],
      [
        s.fsrsParams ? "Current log-loss" : "Current log-loss (defaults)",
        activeLoss.toFixed(4),
      ],
    ];
    if (delta) {
      const sign = (d: number) => (d > 0 ? `+${d}` : String(d));
      rows.push([
        "Next interval",
        `median ${sign(delta.medianDays)}d · ${delta.longer} longer / ${delta.shorter} shorter / ${delta.same} same`,
      ]);
    }
    if (result.lowData) rows.push(["Confidence", "low (under 400 reviews)"]);
    this.table(out, rows);
    this.renderExclusions(out, revlog);

    const actions = out.createDiv({ cls: "ir-opt-actions" });
    if (better) {
      const apply = actions.createEl("button", {
        cls: "mod-cta",
        text: "Apply",
      });
      apply.addEventListener("click", () => {
        void this.applyParams(revlog, result);
      });
      const discard = actions.createEl("button", { text: "Discard" });
      discard.addEventListener("click", () => out.empty());
      out.createDiv({
        cls: "ir-stats-note",
        text: "Apply changes future scheduling only; no due date moves.",
      });
    } else {
      out.createDiv({
        cls: "ir-stats-note",
        text: "No improvement over the current parameters. Nothing to apply.",
      });
      const dismiss = actions.createEl("button", { text: "Dismiss" });
      dismiss.addEventListener("click", () => out.empty());
    }
  }

  private async applyParams(revlog: Revlog, result: FitResult): Promise<void> {
    const s = this.host.settings;
    s.fsrsPreviousParams = s.fsrsParams ?? null;
    s.fsrsParams = {
      w: result.w,
      fsrsVersion: 6,
      fittedAt: Date.now(),
      reviewCount: revlog.report.includedReviews,
      heldOutLogLoss: result.candidateHeldOutLoss,
      lowData: result.lowData,
    };
    await this.host.saveSettings();
    this.host.applyEngineConfig();
    void this.render();
  }

  /**
   * One compact line, matching the stats idiom ("3 topic · 2 extract"),
   * not a floating table: "Excluded: 65 no rating · 3 under 2 reviews".
   */
  private renderExclusions(out: HTMLElement, revlog: Revlog): void {
    const SHORT: Record<string, string> = {
      noRating: "no rating",
      undone: "undone",
      missingElement: "element deleted",
      duplicate: "duplicate",
      cardReset: "card reset",
      shortCard: "under 2 reviews",
    };
    const nonZero = revlog.report.rows.filter((r) => r.count > 0);
    if (nonZero.length > 0) {
      out.createDiv({
        cls: "ir-stats-note",
        text: `Excluded: ${nonZero.map((r) => `${r.count} ${SHORT[r.reason] ?? r.reason}`).join(" · ")}`,
      });
    }
    if (revlog.report.overriddenIncluded > 0) {
      out.createDiv({
        cls: "ir-stats-note",
        text: `Includes ${revlog.report.overriddenIncluded} manually overridden interval${revlog.report.overriddenIncluded === 1 ? "" : "s"} (weighted by actual elapsed days).`,
      });
    }
  }

  private renderCounts(
    body: HTMLElement,
    elements: IrElement[],
    stats: ReturnType<typeof computeStats>,
    now: number,
  ): void {
    const byType = dueByType(elements, now);
    const kpiGrid = body.createDiv({ cls: "ir-stats-kpi-grid" });
    const addKpi = (label: string, value: string, sub?: string) => {
      const card = kpiGrid.createDiv({ cls: "ir-stats-kpi-card" });
      card.createDiv({ cls: "ir-stats-kpi-value", text: value });
      card.createDiv({ cls: "ir-stats-kpi-label", text: label });
      if (sub) card.createDiv({ cls: "ir-stats-kpi-sub", text: sub });
    };
    addKpi(
      "Due now",
      String(stats.dueCount),
      stats.dueCount > 0
        ? `${byType.topic}T · ${byType.extract}E · ${byType.item}I`
        : "All caught up",
    );
    addKpi("Scheduled", String(stats.queueSize));
    addKpi(
      "30d Retention",
      stats.reviewsInWindow === 0 ? "—" : `${(stats.retention * 100).toFixed(1)}%`,
      `${stats.reviewsInWindow} reviews`,
    );
    addKpi("Total elements", String(stats.total));
  }

  /**
   * What lands over the next week.
   *
   * The most-asked-for SRS panel and the natural partner to the overload
   * ceiling: a user deciding whether to extract more today needs to see
   * tomorrow's bill first.
   */
  private renderForecast(
    body: HTMLElement,
    elements: IrElement[],
    now: number,
  ): void {
    const fc = forecast(elements, now, FORECAST_DAYS);
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `Coming up · next ${FORECAST_DAYS} days`,
    });

    if (fc.windowTotal === 0) {
      section.createEl("p", {
        cls: "ir-stats-empty",
        text:
          fc.overdue > 0
            ? "Nothing new lands this week; the queue is all overdue."
            : "Nothing scheduled in the next week.",
      });
      return;
    }

    const max = Math.max(...fc.byDay);
    const chart = section.createDiv({ cls: "ir-stats-forecast" });
    const today = startOfLocalDayMs(now);
    for (let i = 0; i < fc.byDay.length; i++) {
      const n = fc.byDay[i];
      const dayStart = today + i * DAY_MS;
      const dayEnd = dayStart + DAY_MS;
      const day = new Date(dayStart);
      const label = i === 0 ? "Today" : WEEKDAYS[day.getDay()];
      const col = chart.createDiv({ cls: "ir-stats-forecast-col" });
      // Count above the bar: the number is the answer, the bar is the shape.
      col.createDiv({ cls: "ir-stats-forecast-count", text: String(n) });
      const track = col.createDiv({ cls: "ir-stats-forecast-track" });
      const bar = track.createDiv({ cls: "ir-stats-forecast-bar" });
      bar.style.setProperty("height", `${max === 0 ? 0 : (n / max) * 100}%`);
      if (n === 0) bar.addClass("is-empty");
      col.createDiv({ cls: "ir-stats-forecast-day", text: label });
      col.setAttr(
        "aria-label",
        `${label}: ${n} element${n === 1 ? "" : "s"} due`,
      );
      if (n > 0 && this.host.startSubsetReview) {
        col.addClass("ir-stats-forecast-col--actionable");
        col.setAttr("role", "button");
        col.setAttr("tabindex", "0");
        col.setAttr("title", `Review ${n} element${n === 1 ? "" : "s"} due on ${label}`);
        const launchDayReview = () => {
          const dayIds = elements
            .filter((el) => {
              if (el.dismissed) return false;
              const due = el.card?.due ?? el.schedule?.due;
              if (due === undefined || !Number.isFinite(due)) return false;
              return i === 0 ? due > now && due < dayEnd : due >= dayStart && due < dayEnd;
            })
            .map((el) => el.id);
          if (dayIds.length > 0) void this.host.startSubsetReview!(dayIds, true);
        };
        col.addEventListener("click", launchDayReview);
        col.addEventListener("keydown", (e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            launchDayReview();
          }
        });
      }
    }

    const noteRow = section.createDiv({ cls: "ir-stats-note ir-stats-forecast-footer" });
    noteRow.createSpan({
      text: `${fc.windowTotal} due in the next ${FORECAST_DAYS} days`,
    });
    if (fc.overdue > 0) {
      noteRow.createSpan({ text: " · " });
      if (this.host.startSubsetReview) {
        const overdueBtn = noteRow.createEl("button", {
          cls: "ir-stats-overdue-action",
          type: "button",
          text: `${fc.overdue} already overdue (Review)`,
        });
        overdueBtn.addEventListener("click", () => {
          const overdueIds = elements
            .filter((el) => {
              if (el.dismissed) return false;
              const due = el.card?.due ?? el.schedule?.due;
              return due !== undefined && due <= now;
            })
            .map((el) => el.id);
          if (overdueIds.length > 0) void this.host.startSubsetReview!(overdueIds, false);
        });
      } else {
        noteRow.createSpan({ text: `${fc.overdue} already overdue` });
      }
    }
  }

  private renderReviewHistory(
    body: HTMLElement,
    grades: GradeEvent[],
    stats: ReturnType<typeof computeStats>,
    windowStart: number,
    now: number,
  ): void {
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `Reviews · last ${WINDOW_DAYS} days`,
    });

    const breakdown = gradeBreakdown(grades, windowStart, now);
    const rows: Array<[string, string]> = [
      ["Reviews", String(stats.reviewsInWindow)],
      [
        "Retention",
        stats.reviewsInWindow === 0
          ? "—"
          : `${(stats.retention * 100).toFixed(1)}%`,
      ],
    ];
    if (stats.reviewsInWindow > 0) {
      rows.push([
        "Grades",
        `${breakdown.again} again · ${breakdown.hard} hard · ${breakdown.good} good · ${breakdown.easy} easy`,
      ]);
    }
    this.table(section, rows);

    // The definition matters: Hard counts as a recall here, so this number
    // is not comparable to Anki's "again rate" without saying so.
    if (stats.reviewsInWindow > 0) {
      section.createDiv({
        cls: "ir-stats-note",
        text: "Retention counts Hard or better as a recall.",
      });
    }

    const spark = gradeSpark(grades, now, SPARK_DAYS);
    const max = Math.max(0, ...spark);
    if (max === 0) return;

    const sparkWrap = section.createDiv({ cls: "ir-stats-spark-wrap" });
    sparkWrap.createDiv({
      cls: "ir-stats-spark-caption",
      text: `Reviews per day · peak ${max}`,
    });
    const row = sparkWrap.createDiv({ cls: "ir-stats-spark" });
    const firstDay = startOfLocalDayMs(now) - (SPARK_DAYS - 1) * DAY_MS;
    for (let i = 0; i < spark.length; i++) {
      const n = spark[i];
      const bar = row.createDiv({ cls: "ir-stats-spark-bar" });
      // True proportion, no artificial floor: a 1-review day used to render
      // nearly as tall as the peak, which made the shape a lie.
      bar.style.setProperty("height", `${(n / max) * 100}%`);
      if (n === 0) bar.addClass("is-empty");
      const day = new Date(firstDay + i * DAY_MS);
      const label = `${WEEKDAYS[day.getDay()]} ${day.getDate()}`;
      bar.setAttr("title", `${label}: ${n}`);
      bar.setAttr("aria-label", `${label}: ${n} reviews`);
    }
    const axis = sparkWrap.createDiv({ cls: "ir-stats-spark-axis" });
    const oldest = new Date(firstDay);
    axis.createSpan({ text: `${WEEKDAYS[oldest.getDay()]} ${oldest.getDate()}` });
    axis.createSpan({ text: "today" });
  }

  private renderActivityHeatmap(
    body: HTMLElement,
    events: readonly IrEvent[],
    now: number,
  ): void {
    const hm = activityHeatmap(events, now, 26);
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `Activity · 26 weeks (${hm.totalCount} actions · ${hm.activeDays} active days)`,
    });
    const scrollWrap = section.createDiv({ cls: "ir-stats-heatmap-scroll" });
    const grid = scrollWrap.createDiv({ cls: "ir-stats-heatmap-grid" });
    for (let w = 0; w < 26; w += 1) {
      const weekCol = grid.createDiv({ cls: "ir-stats-heatmap-week" });
      for (let d = 0; d < 7; d += 1) {
        const day = hm.days[w * 7 + d];
        if (!day) continue;
        let level = 0;
        if (day.count > 0 && hm.maxCount > 0) {
          const ratio = day.count / hm.maxCount;
          level = ratio >= 0.75 ? 4 : ratio >= 0.5 ? 3 : ratio >= 0.25 ? 2 : 1;
        }
        const iso = formatLocalDateMs(day.dayStartMs);
        const label = `${iso}: ${day.grades} reviews, ${day.reads} reads`;
        weekCol.createDiv({
          cls: "ir-stats-heatmap-cell",
          attr: {
            "data-level": String(level),
            title: label,
            "aria-label": label,
          },
        });
      }
    }
  }

  private renderTrueRetentionTrend(
    body: HTMLElement,
    events: readonly IrEvent[],
    now: number,
  ): void {
    const trend = rollingTrueRetention(events, now, 30, 7);
    const section = body.createDiv({ cls: "ir-stats-section" });
    const summary =
      trend.overallRetention !== null
        ? `${(trend.overallRetention * 100).toFixed(1)}% (${trend.totalPassedReps}/${trend.totalReviewReps} mature reps)`
        : "no mature review reps in 30d";
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `True retention · 7d rolling (${summary})`,
    });
    const targetPct = Math.round(this.host.settings.desiredRetention * 100);
    const statusNote =
      trend.overallRetention === null
        ? ""
        : trend.overallRetention + 0.02 >= this.host.settings.desiredRetention
          ? `On target (goal ${targetPct}%)`
          : `Below ${targetPct}% target — consider splitting leeches below or adjusting desired retention`;
    if (statusNote) {
      section.createDiv({ cls: "ir-stats-note", text: statusNote });
    }
    const valid = trend.points
      .map((pt, idx) => ({ pt, idx }))
      .filter((x) => x.pt.retention !== null);
    if (valid.length === 0) {
      section.createDiv({
        cls: "ir-stats-note",
        text: "Complete follow-up reviews (excluding initial unmemorized reps) to plot true retention.",
      });
      return;
    }

    const width = 260;
    const height = 52;
    const svg = section.createSvg("svg", {
      cls: "ir-stats-retention-svg",
      attr: {
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        "aria-label": `30-day rolling true retention trend: ${summary}`,
      },
    });
    const minY = 0.5;
    const yFor = (r: number) => {
      const clamped = Math.min(1, Math.max(minY, r));
      return height - 4 - ((clamped - minY) / (1 - minY)) * (height - 8);
    };
    const targetY = yFor(this.host.settings.desiredRetention);
    svg.createSvg("line", {
      cls: "ir-stats-retention-guide",
      attr: { x1: "4", y1: targetY.toFixed(1), x2: String(width - 4), y2: targetY.toFixed(1) },
    });
    const pts = valid.map(({ pt, idx }) => {
      const x = (idx / Math.max(1, trend.points.length - 1)) * (width - 8) + 4;
      const y = yFor(pt.retention!);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    svg.createSvg("polyline", {
      cls: "ir-stats-retention-line",
      attr: { points: pts.join(" ") },
    });
  }

  private renderLeechTriage(
    body: HTMLElement,
    state: LogState,
    leeches: readonly LeechDiagnosis[],
    semiLeeches: readonly SemiLeechDiagnosis[] = [],
  ): void {
    const section = body.createDiv({ cls: "ir-stats-section ir-stats-leech-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `Leech & High-Lapse (${leeches.length}${semiLeeches.length > 0 ? ` · ${semiLeeches.length} semi` : ""})`,
    });

    const policyRow = section.createDiv({ cls: "ir-stats-leech-controls" });
    const policyLabel = policyRow.createEl("label", { cls: "ir-stats-leech-control" });
    policyLabel.createSpan({ text: "Policy" });
    const policySelect = policyLabel.createEl("select");
    for (const [val, text] of [
      ["manual", "Manual triage"],
      ["semi-leeches", "Semi-leeches warning"],
      ["auto-postpone", "Auto-postpone"],
      ["auto-forget", "Auto-forget"],
    ] as const) {
      const opt = policySelect.createEl("option", { text });
      opt.value = val;
      if (this.host.settings.leechPolicy === val) opt.selected = true;
    }
    policySelect.addEventListener("change", () => {
      this.host.settings.leechPolicy = normalizeLeechPolicy(policySelect.value);
      void this.host.saveSettings();
      if (this.cachedSnapshot) {
        this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
      }
    });

    const thresholdDetails = section.createEl("details", {
      cls: "ir-stats-thresholds",
    });
    thresholdDetails.createEl("summary", {
      cls: "ir-stats-thresholds-summary",
      text: `Thresholds (≥${this.leechMinLapses} lapses · ≤${this.leechMaxInterval}d · ≥${this.leechMaxPostpones} postpones)`,
    });
    const controls = thresholdDetails.createDiv({ cls: "ir-stats-leech-controls" });
    const addThreshold = (
      label: string,
      value: number,
      min: number,
      onChange: (next: number) => void,
    ) => {
      const wrap = controls.createEl("label", { cls: "ir-stats-leech-control" });
      wrap.createSpan({ text: label });
      const input = wrap.createEl("input", { type: "number" });
      input.min = String(min);
      input.value = String(value);
      input.addEventListener("change", () => {
        const n = Number.parseInt(input.value, 10);
        if (Number.isFinite(n) && n >= min) {
          onChange(n);
          if (this.cachedSnapshot) {
            this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
          } else {
            void this.render();
          }
        }
      });
    };
    addThreshold("Min lapses", this.leechMinLapses, 1, (n) => {
      this.leechMinLapses = n;
    });
    addThreshold("Max iv (d)", this.leechMaxInterval, 1, (n) => {
      this.leechMaxInterval = n;
    });
    addThreshold("Max postpones", this.leechMaxPostpones, 1, (n) => {
      this.leechMaxPostpones = n;
    });

    if (leeches.length === 0) {
      section.createDiv({
        cls: "ir-stats-note",
        text:
          semiLeeches.length > 0
            ? `No full leeches yet (${semiLeeches.length} semi-leech item${semiLeeches.length === 1 ? "" : "s"} 1 lapse below threshold).`
            : "No leeches or high-lapse items detected.",
      });
      return;
    }
    const table = section.createEl("table", { cls: "ir-stats-table ir-stats-leech-table" });
    for (const diag of leeches.slice(0, 15)) {
      const el = state.elements.get(diag.elementId);
      if (!el) continue;
      const tr = table.createEl("tr", { cls: "ir-stats-leech-row" });
      const infoTd = tr.createEl("td", { cls: "ir-stats-leech-info" });
      infoTd.createDiv({ cls: "ir-stats-leech-title", text: labelFor(el) });
      const reasons: string[] = [];
      if (diag.lapses > 0) reasons.push(`${diag.lapses} lapses`);
      if (diag.failRate !== undefined && diag.reasons.includes("high-fail-rate")) {
        reasons.push(`${Math.round(diag.failRate * 100)}% fail`);
      }
      if (diag.reasons.includes("high-difficulty-short-interval")) {
        reasons.push(`D ${diag.difficulty.toFixed(1)} · ${diag.scheduledDays}d`);
      }
      if (diag.postponeCount > 0) reasons.push(`${diag.postponeCount} postpones`);
      infoTd.createDiv({ cls: "ir-stats-leech-meta", text: reasons.join(" · ") });

      const actionsTd = tr.createEl("td", { cls: "ir-stats-leech-actions" });
      const path = el.notePath ?? el.anchor?.sourcePath;
      if (this.host.openElement) {
        const openBtn = actionsTd.createEl("button", {
          cls: "ir-stats-triage-btn",
          type: "button",
          text: "Open",
        });
        openBtn.addEventListener("click", () => {
          void this.host.openElement!(el.id, path);
        });
      }
      if (this.host.duplicateOrSplitElement && (el.type === "item" || el.type === "extract")) {
        const dupBtn = actionsTd.createEl("button", {
          cls: "ir-stats-triage-btn",
          type: "button",
          text: "Split",
        });
        dupBtn.addEventListener("click", () => {
          void this.host.duplicateOrSplitElement!(el.id).then(() => this.refresh());
        });
      }
      if (this.host.postponeElement || this.host.resetElement || this.host.dismissElement) {
        const triageBtn = actionsTd.createEl("button", {
          cls: "ir-stats-triage-btn",
          type: "button",
          text: "Triage ▾",
          attr: { "aria-label": `Triage actions for ${labelFor(el)}` },
        });
        triageBtn.addEventListener("click", (ev) => {
          const menu = new Menu();
          if (this.host.postponeElement) {
            for (const days of [3, 7, 14]) {
              menu.addItem((item) =>
                item
                  .setTitle(`Postpone ${days} days`)
                  .setIcon("clock")
                  .onClick(() => {
                    void this.host.postponeElement!(el.id, days).then(() => this.refresh());
                  }),
              );
            }
          }
          if (this.host.resetElement) {
            menu.addItem((item) =>
              item
                .setTitle("Forget / Reset schedule…")
                .setIcon("rotate-ccw")
                .onClick(() => {
                  void (async () => {
                    const ok = await promptConfirm(this.app, {
                      title: "Reset card memory?",
                      body: `Clear review interval, stability, and lapses for "${labelFor(el)}" and reschedule it as new?`,
                      ctaText: "Reset",
                    });
                    if (!ok) return;
                    await this.host.resetElement!(el.id);
                    await this.refresh();
                  })();
                }),
            );
          }
          if (this.host.dismissElement) {
            menu.addSeparator();
            menu.addItem((item) =>
              item
                .setTitle("Dismiss")
                .setIcon("eye-off")
                .onClick(() => {
                  void this.host.dismissElement!(el.id, true).then(() => this.refresh());
                }),
            );
          }
          menu.showAtMouseEvent(ev);
        });
      }
    }
  }

  private renderPriorityForgettingIndex(
    body: HTMLElement,
    priorityGrades: readonly PriorityGrade[],
    elements: readonly IrElement[],
  ): void {
    const buckets = buildActionablePriorityFiBuckets(
      priorityGrades,
      elements,
      this.host.settings.desiredRetention,
      5,
    );
    if (buckets.length === 0) return;

    const targetFiPct = Math.round((1 - this.host.settings.desiredRetention) * 100);
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: "Forgetting index by priority · 20 categories",
    });
    section.createDiv({
      cls: "ir-stats-note",
      text: `Target FI: ${targetFiPct}% (from ${(this.host.settings.desiredRetention * 100).toFixed(0)}% desired retention). Click any active priority band to review its items.`,
    });

    const list = section.createDiv({ cls: "ir-stats-priority-fi" });
    for (const bucket of buckets) {
      const pct = bucket.rate * 100;
      const actionable = Boolean(this.host.startSubsetReview && bucket.activeItemIds.length > 0);
      const row = list.createDiv({
        cls:
          `ir-stats-priority-fi-row ir-stats-priority-fi-row--${bucket.status}` +
          (actionable ? " is-actionable" : ""),
      });
      row.createSpan({
        cls: "ir-stats-priority-fi-label",
        text: `${bucket.start}–${bucket.end}%`,
      });
      const track = row.createDiv({ cls: "ir-stats-priority-fi-track" });
      const fill = track.createDiv({
        cls: `ir-stats-priority-fi-fill ir-stats-priority-fi-fill--${bucket.status}`,
      });
      fill.style.setProperty("width", `${Math.min(100, pct)}%`);
      const targetLine = track.createDiv({ cls: "ir-stats-priority-fi-target" });
      targetLine.style.setProperty("left", `${Math.min(100, Math.max(0, targetFiPct))}%`);
      const statusSuffix = bucket.status === "elevated" ? " · High FI" : "";
      row.createSpan({
        cls: "ir-stats-priority-fi-value",
        text: `${pct.toFixed(0)}% (${bucket.failures}/${bucket.samples})${statusSuffix}`,
      });
      if (actionable) {
        row.setAttr("role", "button");
        row.setAttr("tabindex", "0");
        row.setAttr(
          "title",
          `Review ${bucket.activeItemIds.length} active item${bucket.activeItemIds.length === 1 ? "" : "s"} in priority ${bucket.start}–${bucket.end}%`,
        );
        const launch = () => {
          void this.host.startSubsetReview!(bucket.activeItemIds, true);
        };
        row.addEventListener("click", launch);
        row.addEventListener("keydown", (ke: KeyboardEvent) => {
          if (ke.key === "Enter" || ke.key === " ") {
            ke.preventDefault();
            launch();
          }
        });
      }
    }
  }

  private renderWorkloadSimulator(
    body: HTMLElement,
    elements: readonly IrElement[],
    now: number,
  ): void {
    const s = this.host.settings;
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: "Long-horizon workload & retention simulator",
    });

    const controls = section.createDiv({ cls: "ir-opt-actions" });

    const horizonSelect = controls.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Simulation horizon" },
    });
    for (const [days, label] of [
      [30, "30 days"],
      [90, "90 days"],
      [365, "1 year"],
      [1095, "3 years"],
    ] as const) {
      horizonSelect.createEl("option", { value: String(days), text: label });
    }
    horizonSelect.value = String(this.simHorizonDays);
    horizonSelect.addEventListener("change", () => {
      this.simHorizonDays = Number(horizonSelect.value) || 365;
      if (this.cachedSnapshot) {
        this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
      }
    });

    const capLabel = controls.createSpan({ text: `Daily cap: ${this.simDailyCapacity}` });
    const capInput = controls.createEl("input", {
      attr: {
        type: "number",
        min: "5",
        max: "1000",
        step: "5",
        value: String(this.simDailyCapacity),
        "aria-label": "Daily review capacity",
      },
    });
    capInput.style.width = "4.5em";
    capInput.addEventListener("change", () => {
      const n = Number(capInput.value);
      if (Number.isFinite(n) && n >= 1) {
        this.simDailyCapacity = Math.min(2000, Math.max(1, Math.round(n)));
        capLabel.setText(`Daily cap: ${this.simDailyCapacity}`);
        if (this.cachedSnapshot) {
          this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
        }
      }
    });

    const inflowLabel = controls.createSpan({ text: `New/day: ${this.simNewItemsPerDay}` });
    const inflowInput = controls.createEl("input", {
      attr: {
        type: "number",
        min: "0",
        max: "200",
        step: "1",
        value: String(this.simNewItemsPerDay),
        "aria-label": "New items per day",
      },
    });
    inflowInput.style.width = "4em";
    inflowInput.addEventListener("change", () => {
      const n = Number(inflowInput.value);
      if (Number.isFinite(n) && n >= 0) {
        this.simNewItemsPerDay = Math.min(500, Math.max(0, Math.round(n)));
        inflowLabel.setText(`New/day: ${this.simNewItemsPerDay}`);
        if (this.cachedSnapshot) {
          this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
        }
      }
    });

    const simBody = section.createDiv({ cls: "ir-stats-sim-body" });
    const renderSimResults = (out: HTMLElement, sim: WorkloadSimulationResult): void => {
      const simKpis = out.createDiv({ cls: "ir-stats-kpi-grid" });
      const addSimKpi = (label: string, value: string, sub?: string) => {
        const card = simKpis.createDiv({ cls: "ir-stats-kpi-card" });
        card.createDiv({ cls: "ir-stats-kpi-value", text: value });
        card.createDiv({ cls: "ir-stats-kpi-label", text: label });
        if (sub) card.createDiv({ cls: "ir-stats-kpi-sub", text: sub });
      };
      addSimKpi(
        "Avg daily load",
        `${sim.summary.avgDailyReviews}/d`,
        `Peak ${sim.summary.peakDailyReviews}/d`,
      );
      addSimKpi("End backlog", String(sim.summary.finalBacklog), `Peak ${sim.summary.peakBacklog}`);
      addSimKpi("Memorized", String(sim.summary.finalMemorizedCount));
      addSimKpi("Mean retention", `${(sim.summary.meanRetention * 100).toFixed(1)}%`);

      const bucketCount = Math.min(20, sim.days.length);
      const step = Math.max(1, Math.floor(sim.days.length / bucketCount));
      const sampled = [];
      for (let i = 0; i < sim.days.length; i += step) {
        const slice = sim.days.slice(i, i + step);
        const meanRev = slice.reduce((acc, d) => acc + d.reviewsDone, 0) / slice.length;
        const meanBacklog = slice.reduce((acc, d) => acc + d.backlogCount, 0) / slice.length;
        sampled.push({
          label: `D${slice[slice.length - 1]!.day}`,
          reviews: Math.round(meanRev),
          backlog: Math.round(meanBacklog),
        });
      }
      const maxBar = Math.max(1, ...sampled.map((b) => b.reviews + b.backlog));
      const bars = out.createDiv({ cls: "ir-stats-bars" });
      for (const b of sampled) {
        const total = b.reviews + b.backlog;
        const col = bars.createDiv({
          cls: "ir-stats-bar-col",
          attr: {
            title: `${b.label}: ${b.reviews} reviewed · ${b.backlog} backlog`,
          },
        });
        col.createDiv({
          cls: "ir-stats-bar-count",
          text: total > 0 ? String(b.reviews) : "",
        });
        const track = col.createDiv({ cls: "ir-stats-bar-track" });
        const fill = track.createDiv({ cls: "ir-stats-bar-fill" });
        const pct = Math.round((total / maxBar) * 100);
        fill.style.height = `${total > 0 ? Math.max(8, pct) : 0}%`;
        col.createDiv({ cls: "ir-stats-bar-label", text: b.label });
      }

      const simDetails = out.createEl("details", { cls: "ir-drawer-details" });
      simDetails.createEl("summary", {
        cls: "ir-drawer-summary",
        text: "Detailed simulation metrics",
      });
      this.table(simDetails.createDiv({ cls: "ir-drawer-details-body" }), [
        ["Average daily reviews", `${sim.summary.avgDailyReviews} / day`],
        ["Peak daily reviews", String(sim.summary.peakDailyReviews)],
        ["Peak overdue backlog", String(sim.summary.peakBacklog)],
        ["Final overdue backlog", String(sim.summary.finalBacklog)],
        ["Projected memorized items", String(sim.summary.finalMemorizedCount)],
        ["Projected mean retention", `${(sim.summary.meanRetention * 100).toFixed(1)}%`],
      ]);
    };

    // Time-sliced run (#136): long horizons must not block the UI thread.
    const simStatus = simBody.createDiv({ cls: "ir-stats-sim-status", text: "Simulating…" });
    const generation = ++this.simRenderGeneration;
    void simulateLongHorizonWorkloadAsync(
      {
        elements,
        nowMs: now,
        horizonDays: this.simHorizonDays,
        dailyCapacity: this.simDailyCapacity,
        newItemsPerDay: this.simNewItemsPerDay,
        desiredRetention: s.desiredRetention,
        scheduler: s.primaryScheduler === "fsrs" ? "fsrs" : "sm20",
        sm20Matrix: this.host.getSm20Matrix?.(),
        seed: FIT_SEED,
      },
      {
        shouldAbort: () => generation !== this.simRenderGeneration,
        onProgress: (doneDays, horizonDays) =>
          simStatus.setText(`Simulating… ${doneDays} / ${horizonDays} days`),
      },
    )
      .then((sim) => {
        if (!sim || generation !== this.simRenderGeneration) return;
        simStatus.remove();
        renderSimResults(simBody, sim);
      })
      .catch((err) => {
        if (generation !== this.simRenderGeneration) return;
        simStatus.setText("Simulation failed.");
        console.error("ir: workload simulation failed", err);
      });
  }

  private renderCalibrationBenchmark(
    body: HTMLElement,
    events: readonly IrEvent[],
  ): void {
    const bench = computeCalibrationAndModelBenchmark(events);
    if (bench.sampleCount === 0) return;

    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `Algorithm benchmark & calibration (${bench.sampleCount} reviews)`,
    });

    this.table(
      section,
      bench.models.map((m) => [
        m.modelId,
        `RMSE ${m.rmse.toFixed(4)} · LogLoss ${m.logLoss.toFixed(4)} · ECE ${m.ece.toFixed(4)}`,
      ]),
    );

    const activeBins = bench.calibrationBins.filter((b) => b.count > 0);
    if (activeBins.length > 0) {
      const binDetails = section.createEl("details", { cls: "ir-drawer-details" });
      binDetails.createEl("summary", {
        cls: "ir-drawer-summary",
        text: `Retrievability calibration bins (${activeBins.length} active bins)`,
      });
      this.table(
        binDetails.createDiv({ cls: "ir-drawer-details-body" }),
        activeBins.map((b) => [
          `Predicted ${b.rangeLabel} (n=${b.count})`,
          `Pred ${(b.predictedMean * 100).toFixed(1)}% vs Actual ${(b.actualRecallRate * 100).toFixed(1)}%`,
        ]),
      );
    }
  }

  /**
   * R-dev calibration grid (#167): observed Good/Easy rate vs predicted R
   * per Arena scheduler and per priority decile, with verdict badges and a
   * click drill-down to the raw reviews behind a cell.
   */
  private renderRdevCalibration(
    body: HTMLElement,
    events: readonly IrEvent[],
    state: LogState,
  ): void {
    const opts = {
      matrix: this.host.getSm20Matrix?.(),
      arenaWeights: this.host.settings.sm20ArenaWeights,
      autoAdaptArena: this.host.settings.sm20AutoAdaptArena,
      desiredRetention: this.host.settings.desiredRetention,
      priorityByElement: new Map(
        Array.from(state.elements.values()).map((el) => [el.id, el.priority] as const),
      ),
    };
    const grid = computeRdevCalibration(events, opts);
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `Algorithm Arena R-dev calibration (${grid.sampleCount} reviews)`,
    });
    if (grid.sampleCount === 0) {
      section.createDiv({
        cls: "ir-stats-note",
        text: "No scored follow-up reviews yet. R-dev appears here once reviewed cards come back for a scheduled repetition.",
      });
      return;
    }
    section.createDiv({
      cls: "ir-stats-note",
      text: "Observed counts Good/Easy only. R-dev = observed - predicted: positive means cards are easier than predicted, negative means harder. Click a scheduler or decile for its raw reviews.",
    });

    const fmtPct = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
    const fmtRdev = (v: number | null) => {
      if (v === null) return "-";
      const pp = v * 100;
      return `${pp > 0 ? "+" : ""}${pp.toFixed(1)}pp`;
    };
    const sameFilter = (f: RdevDrillDownFilter | null) =>
      f !== null &&
      this.rdevDrill !== null &&
      f.kind === this.rdevDrill.kind &&
      ((f.kind === "scheduler" && this.rdevDrill.kind === "scheduler" && f.scheduler === this.rdevDrill.scheduler) ||
        (f.kind === "decile" && this.rdevDrill.kind === "decile" && f.decile === this.rdevDrill.decile));
    const toggleDrill = (f: RdevDrillDownFilter) => {
      this.rdevDrill = sameFilter(f) ? null : f;
      if (this.cachedSnapshot) {
        this.renderFromSnapshot(this.cachedSnapshot.state, this.cachedSnapshot.events);
      } else {
        void this.render();
      }
    };

    const schedulerList = section.createDiv({ cls: "ir-rdev-grid" });
    for (const s of grid.byScheduler) {
      const filter: RdevDrillDownFilter = { kind: "scheduler", scheduler: s.scheduler };
      const active = sameFilter(filter);
      const row = schedulerList.createEl("button", {
        cls: `ir-rdev-row${active ? " is-active" : ""}`,
        type: "button",
        attr: {
          "aria-expanded": String(active),
          title: `Show raw reviews for ${s.label}`,
        },
      });
      row.createSpan({ cls: "ir-rdev-label", text: s.label });
      row.createSpan({
        cls: "ir-rdev-values",
        text: `Obs ${fmtPct(s.observedRetention)} · Pred ${fmtPct(s.predictedRetention)} · R-dev ${fmtRdev(s.rDev)} (n=${s.count})`,
      });
      row.createSpan({
        cls: `ir-rdev-badge ir-rdev-badge--${s.verdict.split(" ").join("-")}`,
        text: s.verdict,
      });
      row.addEventListener("click", () => toggleDrill(filter));
    }

    section.createDiv({
      cls: "ir-stats-note",
      text: "By priority decile (predicted is the Arena blend):",
    });
    const decileList = section.createDiv({ cls: "ir-rdev-grid" });
    for (const d of grid.byDecile) {
      const filter: RdevDrillDownFilter = { kind: "decile", decile: d.decile };
      const active = sameFilter(filter);
      const row = decileList.createEl("button", {
        cls: `ir-rdev-row${active ? " is-active" : ""}`,
        type: "button",
        attr: {
          "aria-expanded": String(active),
          title:
            d.count > 0
              ? `Show raw reviews for priority ${d.label}`
              : `No scored reviews at priority ${d.label}`,
          ...(d.count === 0 ? { disabled: "true" } : {}),
        },
      });
      row.createSpan({ cls: "ir-rdev-label", text: d.label });
      row.createSpan({
        cls: "ir-rdev-values",
        text:
          d.count === 0
            ? "n=0"
            : `Obs ${fmtPct(d.observedRetention)} · Pred ${fmtPct(d.predictedRetention)} · R-dev ${fmtRdev(d.rDev)} (n=${d.count})`,
      });
      row.addEventListener("click", () => toggleDrill(filter));
    }

    if (!this.rdevDrill) return;
    const drill = this.rdevDrill;
    const rows = rdevDrillDown(grid.observations, drill, opts);
    const panel = section.createDiv({ cls: "ir-rdev-drill" });
    const heading =
      drill.kind === "scheduler"
        ? `${grid.byScheduler.find((s) => s.scheduler === drill.scheduler)?.label ?? drill.scheduler} reviews (${rows.length})`
        : `Priority ${grid.byDecile[drill.decile]?.label ?? drill.decile} reviews (${rows.length})`;
    panel.createDiv({ cls: "ir-stats-note", text: heading });
    if (rows.length === 0) {
      panel.createDiv({ cls: "ir-stats-note", text: "No raw reviews in this cell." });
      return;
    }
    const shown = rows.slice(0, 50);
    const table = panel.createEl("table", { cls: "ir-stats-table ir-rdev-table" });
    const head = table.createEl("tr");
    for (const h of ["Card", "Last review", "Grade", "Predicted R", ""]) {
      head.createEl("th", { text: h });
    }
    for (const r of shown) {
      const tr = table.createEl("tr");
      tr.createEl("td", { cls: "ir-rdev-id", text: r.elementId });
      tr.createEl("td", { text: formatLocalDateMs(r.reviewTs) });
      tr.createEl("td", { text: r.gradeLabel });
      tr.createEl("td", { text: `${(r.predictedR * 100).toFixed(1)}%` });
      const actionTd = tr.createEl("td");
      const el = state.elements.get(r.elementId);
      if (this.host.openElement && el) {
        const openBtn = actionTd.createEl("button", {
          cls: "ir-stats-triage-btn",
          type: "button",
          text: "Open",
        });
        openBtn.addEventListener("click", () => {
          void this.host.openElement!(el.id, el.notePath ?? el.anchor?.sourcePath);
        });
      }
    }
    if (rows.length > shown.length) {
      panel.createDiv({
        cls: "ir-stats-note",
        text: `Showing ${shown.length} of ${rows.length} most recent reviews.`,
      });
    }
  }

  private renderSm20SincHeatmap(body: HTMLElement): void {
    const matrix = this.host.getSm20Matrix?.();
    const hm = computeSm20SincHeatmap20x20(matrix, this.host.settings.desiredRetention);
    const section = body.createDiv({ cls: "ir-stats-section" });
    section.createDiv({
      cls: "ir-stats-section-title",
      text: `SM-20 SInc surface (×${hm.minSinc.toFixed(2)}–×${hm.maxSinc.toFixed(2)})`,
    });
    const hmDetails = section.createEl("details", { cls: "ir-drawer-details" });
    hmDetails.open = true;
    hmDetails.createEl("summary", {
      cls: "ir-drawer-summary",
      text: "20×20 Difficulty × Stability grid (hover cell for exact SInc)",
    });
    const hmBody = hmDetails.createDiv({ cls: "ir-drawer-details-body" });
    const wrap = hmBody.createDiv({ cls: "ir-sinc-heatmap" });
    const span = Math.max(0.01, hm.maxSinc - hm.minSinc);
    for (let d = 0; d < 20; d += 2) {
      const rowEl = wrap.createDiv({ cls: "ir-sinc-heatmap-row" });
      rowEl.createSpan({ cls: "ir-sinc-heatmap-axis", text: hm.difficultyLabels[d]! });
      for (let s = 0; s < 20; s += 1) {
        const val = hm.rows[d]![s]!;
        const ratio = Math.round(((val - hm.minSinc) / span) * 85) + 10;
        const cell = rowEl.createDiv({
          cls: "ir-sinc-heatmap-cell",
          attr: {
            title: `${hm.difficultyLabels[d]} · S=${hm.stabilityLabels[s]}: SInc ×${val.toFixed(2)}`,
          },
        });
        cell.style.backgroundColor = `color-mix(in srgb, var(--interactive-accent) ${ratio}%, var(--background-secondary))`;
      }
    }
  }

  private table(parent: HTMLElement, rows: Array<[string, string]>): void {
    const table = parent.createEl("table", { cls: "ir-stats-table" });
    for (const [label, value] of rows) {
      const tr = table.createEl("tr");
      tr.createEl("td", { text: label, cls: "ir-stats-label" });
      tr.createEl("td", { text: value, cls: "ir-stats-value" });
    }
  }
}
