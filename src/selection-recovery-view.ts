/**
 * One-step recovery Modal for unreadable selections (cross-origin iframe,
 * canvas, image-only PDF without OCR, or cloze needing surrounding context).
 *
 * Pressing Escape or Cancel resolves with `{ kind: "cancelled" }` and performs
 * zero vault or ledger writes.
 */

import { App, Modal } from "obsidian";
import type { ElementId } from "./ir/ids";
import {
  buildRecoveryDraft,
  cancelRecoveryDraft,
  submitRecoveryDraft,
  type RecoveryDraftInput,
} from "./ir/selection-recovery";
import type {
  SelectionActionOutcome,
  SelectionActionService,
} from "./ir/selection-action";

export interface SelectionRecoveryModalOptions extends RecoveryDraftInput {
  readonly service: SelectionActionService;
  readonly parentId: ElementId | null;
  readonly priority: number;
}

export class SelectionRecoveryModal extends Modal {
  private settled = false;
  private resolvePromise!: (outcome: SelectionActionOutcome) => void;
  public readonly result: Promise<SelectionActionOutcome>;

  constructor(
    app: App,
    private readonly opts: SelectionRecoveryModalOptions,
  ) {
    super(app);
    this.result = new Promise<SelectionActionOutcome>((resolve) => {
      this.resolvePromise = resolve;
    });
  }

  private finish(outcome: SelectionActionOutcome): void {
    if (this.settled) return;
    this.settled = true;
    this.resolvePromise(outcome);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ir-selection-recovery-modal");

    const draft = buildRecoveryDraft(this.opts);
    const title =
      draft.action === "cloze"
        ? "Finish snapshot cloze"
        : "Capture snapshot extract";
    contentEl.createEl("h3", { text: title });
    contentEl.createEl("p", {
      text: draft.explanation,
      cls: "ir-recovery-explanation",
    });

    const textLabel = contentEl.createEl("label", {
      text: draft.action === "cloze" ? "Cloze answer" : "Passage text",
    });
    const textInput = contentEl.createEl("textarea", {
      cls: "ir-recovery-textarea",
    });
    textInput.rows = draft.action === "cloze" ? 2 : 5;
    textInput.value = draft.text;
    textLabel.appendChild(textInput);

    let contextInput: HTMLTextAreaElement | null = null;
    let hintInput: HTMLInputElement | null = null;

    if (draft.action === "cloze") {
      const ctxLabel = contentEl.createEl("label", {
        text: "Surrounding context (optional)",
      });
      contextInput = contentEl.createEl("textarea", {
        cls: "ir-recovery-textarea",
      });
      contextInput.rows = 3;
      contextInput.value = draft.contextText;
      ctxLabel.appendChild(contextInput);

      const hintLabel = contentEl.createEl("label", {
        text: "Hint (optional)",
      });
      hintInput = contentEl.createEl("input", {
        type: "text",
        cls: "ir-recovery-input",
      });
      hintInput.value = draft.hint;
      hintLabel.appendChild(hintInput);
    }

    const actions = contentEl.createDiv({ cls: "ir-recovery-actions" });
    const cancelBtn = actions.createEl("button", { text: "Cancel" });
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => {
      this.finish(cancelRecoveryDraft());
      this.close();
    });

    const submitBtn = actions.createEl("button", {
      text: draft.action === "cloze" ? "Create cloze" : "Create extract",
      cls: "mod-cta",
    });
    submitBtn.type = "button";
    submitBtn.addEventListener("click", () => {
      void (async () => {
        submitBtn.disabled = true;
        const outcome = await submitRecoveryDraft(this.opts.service, {
          action: draft.action,
          text: textInput.value,
          contextText: contextInput?.value,
          hint: hintInput?.value,
          sourcePath: draft.sourcePath,
          parentId: this.opts.parentId,
          priority: this.opts.priority,
        });
        if (outcome.kind === "needs-recovery") {
          submitBtn.disabled = false;
          textInput.focus();
          return;
        }
        this.finish(outcome);
        this.close();
      })();
    });

    textInput.focus();
  }

  onClose(): void {
    this.contentEl.empty();
    this.finish(cancelRecoveryDraft());
  }
}

export function openSelectionRecoveryModal(
  app: App,
  opts: SelectionRecoveryModalOptions,
): Promise<SelectionActionOutcome> {
  const modal = new SelectionRecoveryModal(app, opts);
  modal.open();
  return modal.result;
}
