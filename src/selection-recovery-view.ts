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

async function copyTextSafe(doc: Document, text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to hidden textarea copy below.
  }
  try {
    const ta = doc.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.className = "ir-sr-only-copy";
    doc.body.appendChild(ta);
    ta.select();
    const ok = typeof doc.execCommand === "function" && doc.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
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
      cls: "ir-recovery-field",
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
        text: "Surrounding context (optional — clear to cloze selection only)",
        cls: "ir-recovery-field",
      });
      contextInput = contentEl.createEl("textarea", {
        cls: "ir-recovery-textarea",
      });
      contextInput.rows = 3;
      contextInput.value = draft.contextText;
      ctxLabel.appendChild(contextInput);

      const hintLabel = contentEl.createEl("label", {
        text: "Hint (optional)",
        cls: "ir-recovery-field",
      });
      hintInput = contentEl.createEl("input", {
        type: "text",
        cls: "ir-recovery-input",
      });
      hintInput.value = draft.hint;
      hintLabel.appendChild(hintInput);
    }

    const errorEl = contentEl.createEl("p", {
      cls: "ir-recovery-error",
      text: "",
    });
    errorEl.setAttribute("role", "alert");
    errorEl.hidden = true;

    const actions = contentEl.createDiv({ cls: "ir-recovery-actions" });
    const copyBtn = actions.createEl("button", { text: "Copy text" });
    copyBtn.type = "button";
    copyBtn.addEventListener("click", () => {
      void (async () => {
        const copied = await copyTextSafe(
          contentEl.ownerDocument ?? document,
          textInput.value,
        );
        if (copied) {
          copyBtn.textContent = "Copied";
        }
      })();
    });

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

    const runSubmit = () => {
      if (submitBtn.disabled) return;
      void (async () => {
        submitBtn.disabled = true;
        errorEl.hidden = true;
        errorEl.textContent = "";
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
          errorEl.textContent = outcome.noticeText;
          errorEl.hidden = false;
          submitBtn.disabled = false;
          textInput.focus();
          return;
        }
        this.finish(outcome);
        this.close();
      })();
    };

    submitBtn.addEventListener("click", runSubmit);
    contentEl.addEventListener("keydown", (evt: KeyboardEvent) => {
      if ((evt.ctrlKey || evt.metaKey) && evt.key === "Enter") {
        evt.preventDefault();
        runSubmit();
      }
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
