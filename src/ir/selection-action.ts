/**
 * Unified extract & cloze creation service.
 *
 * Single owner of:
 * - Provenance resolution via `resolveSelectionProvenance`
 * - Duplicate / overlap policy (#157)
 * - Snapshot-backed extract and cloze element construction (`anchorState: "detached"`
 *   plus validated additive `captureProvenance`)
 * - Operation-ID idempotency (bounded LRU cache, cleared on failure so retries work)
 * - Rollback of created attachments on ledger append failure
 * - Privacy-safe selection diagnostics (stage/surface/fallback/noSelectionReason only)
 * - Calm, honest user-facing notice copy
 */

import { wrapCloze } from "../cloze";
import { diagnostics } from "./diagnostics";
import {
  newElementId,
  newEventId,
  type DeviceId,
  type ElementId,
} from "./ids";
import {
  PRIORITY_MAX,
  PRIORITY_MIN,
  type CaptureProvenance,
  type IrElement,
  type IrEvent,
  type ReadSchedule,
  type StoredCard,
} from "./model";
import type {
  ProvenanceStrength,
  SelectionCapture,
} from "./selection-capture";
import {
  resolveSelectionProvenance,
  sanitizeSnapshotText,
  type DetachedProvenanceReason,
  type ProvenanceResolverStage,
  type ResolvedSelection,
  type ResolveSelectionOptions,
} from "./selection-provenance";

export interface BodyRange {
  readonly start: number;
  readonly end: number;
}

export type SelectionActionOutcome =
  | {
      readonly kind: "created";
      readonly element: IrElement;
      readonly event: IrEvent;
      readonly provenance: ProvenanceStrength;
      readonly stage: ProvenanceResolverStage;
      readonly fallbackReason?: DetachedProvenanceReason;
      readonly deduplicated?: boolean;
      readonly noticeText: string;
    }
  | {
      readonly kind: "duplicate-blocked";
      readonly reason: "already-extracted";
      readonly noticeText: string;
    }
  | {
      readonly kind: "needs-recovery";
      readonly reason: string;
      readonly prefillText?: string;
      readonly contextText?: string;
      readonly sourcePath?: string;
      readonly noticeText: string;
    }
  | {
      readonly kind: "cancelled";
      readonly noticeText?: string;
    }
  | {
      readonly kind: "error";
      readonly reason: string;
      readonly noticeText: string;
    };

export interface SelectionActionPort {
  readonly deviceId?: DeviceId;
  getDeviceId?(): DeviceId | Promise<DeviceId>;
  nextLamport(): number | Promise<number>;
  now(): number;
  appendEvent(event: IrEvent): Promise<void>;
  rollbackAttachment?(path: string): Promise<void>;
}

export interface ExecuteSelectionActionOptions {
  readonly parentId: ElementId | null;
  readonly priority: number;
  readonly resolveOptions?: ResolveSelectionOptions;
  /** Pre-resolved selection (optional; if omitted, service resolves `capture`). */
  readonly preResolved?: ResolvedSelection;
  /** Existing extract ranges on the same source body for #157 duplicate guard. */
  readonly existingExtractRanges?: ReadonlyArray<BodyRange>;
  /** Initial read schedule for extracts (defaults to due now, interval 1, aFactor 2). */
  readonly schedule?: ReadSchedule;
  /** Initial FSRS card for cloze items (defaults to fresh New card due now). */
  readonly card?: StoredCard;
  /** Optional cloze hint (e.g. `{{c1::answer::hint}}`). */
  readonly clozeHint?: string;
  /** Optional explicit context paragraph for cloze creation (e.g. from recovery UI). */
  readonly clozeContextText?: string;
  /**
   * When true, cloze without surrounding context returns `needs-recovery` instead
   * of creating a standalone `{{c1::answer}}` snapshot card.
   */
  readonly requireClozeContext?: boolean;
  /** Optional conceptId / reference metadata propagated from parent. */
  readonly conceptId?: string;
  /** Attachment paths already created for this operation (rolled back if append fails). */
  readonly createdAttachments?: ReadonlyArray<string>;
}

const MAX_IDEMPOTENCY_ENTRIES = 64;

function clampPriority(priority: number): number {
  if (!Number.isFinite(priority)) return 50;
  return Math.min(PRIORITY_MAX, Math.max(PRIORITY_MIN, priority));
}

function defaultReadSchedule(now: number): ReadSchedule {
  return {
    due: now,
    interval: 1,
    aFactor: 2.0,
  };
}

function defaultNewCard(now: number): StoredCard {
  return {
    due: now,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    state: 0,
    learningSteps: 0,
  };
}

/** #157: block only when an existing extract completely covers the new range. */
function isCompletelyCovered(
  range: BodyRange,
  existing: ReadonlyArray<BodyRange> | undefined,
): boolean {
  if (!existing || existing.length === 0) return false;
  return existing.some((r) => r.start <= range.start && r.end >= range.end);
}

/** Extract the paragraph containing `[start, end]` from `body`. */
function paragraphAround(
  body: string,
  start: number,
  end: number,
): { text: string; offset: number } {
  let pStart = body.lastIndexOf("\n\n", Math.max(0, start - 1));
  pStart = pStart === -1 ? 0 : pStart + 2;
  let pEnd = body.indexOf("\n\n", end);
  if (pEnd === -1) pEnd = body.length;
  return { text: body.slice(pStart, pEnd), offset: pStart };
}

/** Build cloze card text from an answer and optional surrounding context. */
export function buildClozeCardText(
  answer: string,
  contextText: string | undefined,
  hint?: string,
): { text: string; usedContext: boolean } {
  const cleanAnswer = answer.trim();
  const wrapped = wrapCloze(cleanAnswer, 1, hint?.trim() || undefined);
  const cleanContext = contextText ? sanitizeSnapshotText(contextText) : "";
  if (cleanContext && cleanContext.length > cleanAnswer.length) {
    const idx = cleanContext.indexOf(cleanAnswer);
    if (idx !== -1) {
      return {
        text:
          cleanContext.slice(0, idx) +
          wrapped +
          cleanContext.slice(idx + cleanAnswer.length),
        usedContext: true,
      };
    }
  }
  return { text: wrapped, usedContext: false };
}

function buildCaptureProvenance(
  capture: SelectionCapture,
  resolved: Exclude<ResolvedSelection, { kind: "empty" }>,
): CaptureProvenance {
  if (resolved.kind === "anchored") {
    return {
      surface: capture.surface,
      strength: resolved.strength,
      sourcePath: resolved.sourcePath,
    };
  }
  if (resolved.kind === "pdf") {
    return {
      surface: capture.surface,
      strength: resolved.strength,
      sourcePath: resolved.sourcePath,
      pdfPageHint: resolved.selector.page,
    };
  }
  if (resolved.kind === "source-snapshot") {
    return {
      surface: capture.surface,
      strength: resolved.strength,
      reason: resolved.reason,
      sourcePath: resolved.sourcePath,
      ...(resolved.sourceHint?.pdfPageHint !== undefined
        ? { pdfPageHint: resolved.sourceHint.pdfPageHint }
        : {}),
    };
  }
  return {
    surface: capture.surface,
    strength: resolved.strength,
    reason: resolved.reason,
    ...(resolved.sourceHint?.pdfPageHint !== undefined
      ? { pdfPageHint: resolved.sourceHint.pdfPageHint }
      : {}),
  };
}

function formatNotice(
  action: SelectionCapture["action"],
  provenance: ProvenanceStrength,
): string {
  const verb = action === "cloze" ? "Cloze created" : "Extracted";
  if (provenance === "exact" || provenance === "contextual") {
    return `Incremental Reading: ${verb}.`;
  }
  if (provenance === "source-identified") {
    return `Incremental Reading: ${verb} (saved as snapshot — source highlight unavailable).`;
  }
  return `Incremental Reading: ${verb} (saved as detached snapshot).`;
}

export class SelectionActionService {
  private readonly completed = new Map<
    string,
    Extract<SelectionActionOutcome, { kind: "created" }>
  >();
  private readonly inFlight = new Map<string, Promise<SelectionActionOutcome>>();

  constructor(private readonly port: SelectionActionPort) {}

  private rememberCompleted(
    operationId: string,
    outcome: Extract<SelectionActionOutcome, { kind: "created" }>,
  ): void {
    if (this.completed.size >= MAX_IDEMPOTENCY_ENTRIES) {
      const oldest = this.completed.keys().next().value;
      if (oldest !== undefined) this.completed.delete(oldest);
    }
    this.completed.set(operationId, outcome);
  }

  private async rollbackAttachments(
    paths: ReadonlyArray<string> | undefined,
  ): Promise<void> {
    if (!paths || paths.length === 0 || !this.port.rollbackAttachment) return;
    for (const p of paths) {
      try {
        await this.port.rollbackAttachment(p);
      } catch {
        // Best-effort rollback; never mask original failure.
      }
    }
  }

  async execute(
    capture: SelectionCapture,
    opts: ExecuteSelectionActionOptions,
  ): Promise<SelectionActionOutcome> {
    // Idempotent replay for duplicate operationId (completed or in-flight)
    const cached = this.completed.get(capture.operationId);
    if (cached) {
      return { ...cached, deduplicated: true };
    }
    const pending = this.inFlight.get(capture.operationId);
    if (pending) {
      const res = await pending;
      return res.kind === "created" ? { ...res, deduplicated: true } : res;
    }

    const work = this.executeInternal(capture, opts);
    this.inFlight.set(capture.operationId, work);
    try {
      return await work;
    } finally {
      if (this.inFlight.get(capture.operationId) === work) {
        this.inFlight.delete(capture.operationId);
      }
    }
  }

  private async executeInternal(
    capture: SelectionCapture,
    opts: ExecuteSelectionActionOptions,
  ): Promise<SelectionActionOutcome> {

    const resolved =
      opts.preResolved ??
      resolveSelectionProvenance(capture, opts.resolveOptions ?? {});

    if (resolved.kind === "empty") {
      diagnostics.recordSelection({
        surface: capture.surface,
        stage: "capture",
        noSelectionReason: resolved.reason,
      });
      return {
        kind: "needs-recovery",
        reason: resolved.reason,
        ...(capture.sourcePath ? { sourcePath: capture.sourcePath } : {}),
        noticeText: "Incremental Reading: nothing selected to capture.",
      };
    }

    // Duplicate/overlap guard (#157) for anchored extracts
    if (
      capture.action === "extract" &&
      resolved.kind === "anchored" &&
      isCompletelyCovered(resolved.bodyRange, opts.existingExtractRanges)
    ) {
      diagnostics.recordSelection({
        surface: capture.surface,
        stage: resolved.stage,
      });
      return {
        kind: "duplicate-blocked",
        reason: "already-extracted",
        noticeText: "Incremental Reading: that passage is already extracted.",
      };
    }

    const now = this.port.now();
    const elementId = newElementId();
    const captureProvenance = buildCaptureProvenance(capture, resolved);

    let elementText = resolved.text;
    if (capture.action === "cloze") {
      const body = opts.resolveOptions?.currentBody;
      let contextText = opts.clozeContextText ?? capture.renderedContext?.blockText;
      if (resolved.kind === "anchored" && body && !contextText) {
        const para = paragraphAround(
          body,
          resolved.bodyRange.start,
          resolved.bodyRange.end,
        );
        contextText = para.text;
      }

      const built = buildClozeCardText(
        resolved.text,
        contextText,
        opts.clozeHint,
      );
      if (!built.usedContext && opts.requireClozeContext) {
        return {
          kind: "needs-recovery",
          reason: "cloze-needs-context",
          prefillText: resolved.text,
          ...(contextText ? { contextText } : {}),
          ...(capture.sourcePath ? { sourcePath: capture.sourcePath } : {}),
          noticeText:
            "Incremental Reading: add or confirm surrounding context to finish this cloze.",
        };
      }
      elementText = built.text;
    }

    const isAnchored = resolved.kind === "anchored" || resolved.kind === "pdf";
    const anchor =
      resolved.kind === "anchored"
        ? resolved.anchor
        : resolved.kind === "pdf"
          ? {
              sourcePath: resolved.sourcePath,
              quote: { exact: resolved.text, prefix: "", suffix: "" },
              pdf: resolved.selector,
            }
          : undefined;

    const element: IrElement = {
      id: elementId,
      type: capture.action === "cloze" ? "item" : "extract",
      priority: clampPriority(opts.priority),
      parentId: opts.parentId,
      dismissed: false,
      created: now,
      text: elementText,
      ...(anchor ? { anchor } : {}),
      anchorState: isAnchored ? "ok" : "detached",
      captureProvenance,
      ...(capture.action === "cloze"
        ? { card: opts.card ?? defaultNewCard(now) }
        : { schedule: opts.schedule ?? defaultReadSchedule(now) }),
      ...(opts.conceptId ? { conceptId: opts.conceptId } : {}),
    };

    let deviceId: DeviceId | undefined;
    let lamport: number;
    try {
      deviceId = this.port.getDeviceId
        ? await this.port.getDeviceId()
        : this.port.deviceId;
      if (!deviceId) {
        await this.rollbackAttachments(opts.createdAttachments);
        return {
          kind: "error",
          reason: "missing-device-id",
          noticeText:
            "Incremental Reading: ledger device ID is unavailable.",
        };
      }
      lamport = await this.port.nextLamport();
    } catch {
      await this.rollbackAttachments(opts.createdAttachments);
      return {
        kind: "error",
        reason: "ledger-append-failed",
        noticeText:
          "Incremental Reading: could not save the captured selection.",
      };
    }

    const event: IrEvent = {
      id: newEventId(),
      ts: now,
      lamport,
      device: deviceId,
      kind: "element-created",
      target: element.id,
      payload: { element },
    };

    try {
      await this.port.appendEvent(event);
    } catch {
      await this.rollbackAttachments(opts.createdAttachments);
      return {
        kind: "error",
        reason: "ledger-append-failed",
        noticeText:
          "Incremental Reading: could not save the captured selection.",
      };
    }

    const fallbackReason =
      resolved.kind === "source-snapshot" || resolved.kind === "detached"
        ? resolved.reason
        : undefined;

    diagnostics.recordSelection({
      surface: capture.surface,
      stage: resolved.stage,
      ...(fallbackReason ? { fallback: fallbackReason } : {}),
    });

    const outcome: Extract<SelectionActionOutcome, { kind: "created" }> = {
      kind: "created",
      element,
      event,
      provenance: resolved.strength,
      stage: resolved.stage,
      ...(fallbackReason ? { fallbackReason } : {}),
      noticeText: formatNotice(capture.action, resolved.strength),
    };
    this.rememberCompleted(capture.operationId, outcome);
    return outcome;
  }
}
