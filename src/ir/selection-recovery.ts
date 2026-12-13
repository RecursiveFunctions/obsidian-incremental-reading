/**
 * Pure recovery-surface controller for unreadable selections (cross-origin
 * iframe, canvas, image-only PDF with no OCR, or cloze requiring context).
 *
 * No Obsidian imports — unit-testable directly in Node.
 * Invariant: Escape / cancel performs zero ledger or vault writes.
 */

import type { ElementId } from "./ids";
import {
  newOperationId,
  type SelectionActionKind,
  type SelectionCapture,
} from "./selection-capture";
import {
  SelectionActionService,
  type SelectionActionOutcome,
} from "./selection-action";
import { sanitizeSnapshotText } from "./selection-provenance";

export interface RecoveryDraftInput {
  readonly action: SelectionActionKind;
  readonly reason: string;
  readonly prefillText?: string;
  readonly contextText?: string;
  readonly hint?: string;
  readonly sourcePath?: string;
}

export interface RecoveryDraft {
  readonly action: SelectionActionKind;
  readonly reason: string;
  readonly explanation: string;
  readonly text: string;
  readonly contextText: string;
  readonly hint: string;
  readonly sourcePath?: string;
}

export interface SubmitRecoveryInput {
  readonly action: SelectionActionKind;
  readonly text: string;
  readonly contextText?: string;
  readonly hint?: string;
  readonly sourcePath?: string;
  readonly parentId: ElementId | null;
  readonly priority: number;
  readonly operationId?: string;
}

function explanationForReason(reason: string, action: SelectionActionKind): string {
  const noun = action === "cloze" ? "cloze" : "extract";
  switch (reason) {
    case "cross-origin-iframe":
      return `This embedded iframe blocks programmatic selection reading. Paste or type the passage below to save a snapshot ${noun}.`;
    case "canvas-unreadable":
      return `This canvas or image surface has no readable text layer. Paste or type the text below to save a snapshot ${noun}.`;
    case "pdf-no-ocr":
      return `This PDF page has no selectable text layer. Paste or type the passage below (or capture a region) to save a snapshot ${noun}.`;
    case "cloze-needs-context":
      return "Add or confirm the surrounding sentence so the cloze card makes sense during review.";
    default:
      return `Paste or edit the text below to save a snapshot ${noun}. Press Escape to cancel with no changes.`;
  }
}

export function buildRecoveryDraft(input: RecoveryDraftInput): RecoveryDraft {
  return {
    action: input.action,
    reason: input.reason,
    explanation: explanationForReason(input.reason, input.action),
    text: sanitizeSnapshotText(input.prefillText ?? ""),
    contextText: sanitizeSnapshotText(input.contextText ?? ""),
    hint: (input.hint ?? "").trim(),
    ...(input.sourcePath ? { sourcePath: input.sourcePath } : {}),
  };
}

export function cancelRecoveryDraft(): Extract<
  SelectionActionOutcome,
  { kind: "cancelled" }
> {
  return { kind: "cancelled" };
}

export async function submitRecoveryDraft(
  service: SelectionActionService,
  input: SubmitRecoveryInput,
): Promise<SelectionActionOutcome> {
  const cleanText = sanitizeSnapshotText(input.text);
  if (!cleanText.trim()) {
    return {
      kind: "needs-recovery",
      reason: "empty-selection",
      ...(input.sourcePath ? { sourcePath: input.sourcePath } : {}),
      noticeText: "Incremental Reading: enter or paste text before saving.",
    };
  }

  const cleanContext = input.contextText
    ? sanitizeSnapshotText(input.contextText)
    : undefined;

  const capture: SelectionCapture = {
    operationId: input.operationId ?? newOperationId(),
    capturedAt: Date.now(),
    action: input.action,
    surface: "manual-recovery",
    capturedText: cleanText,
    ...(input.sourcePath ? { sourcePath: input.sourcePath } : {}),
    ...(cleanContext
      ? { renderedContext: { left: "", right: "", blockText: cleanContext } }
      : {}),
  };

  return service.execute(capture, {
    parentId: input.parentId,
    priority: input.priority,
    clozeHint: input.hint?.trim() || undefined,
    clozeContextText: cleanContext,
    resolveOptions: {
      isLedgerOnlyReview: true,
    },
  });
}
