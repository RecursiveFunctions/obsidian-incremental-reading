import { clampPriority, PRIORITY_MAX, PRIORITY_MIN } from "./ir/model";
import {
  formatPriority,
  previewPriorityPlacement,
  priorityForPosition,
  type PriorityPlacementPreview,
} from "./ir/relative-priority";
import type { ElementId } from "./ir/ids";
import type { IrElement } from "./ir/model";

export function configurePriorityInput(
  input: HTMLInputElement,
  value: string,
): HTMLInputElement {
  input.type = "number";
  input.min = String(PRIORITY_MIN);
  input.max = String(PRIORITY_MAX);
  input.step = "0.0001";
  input.value = value;
  return input;
}

export function createPriorityField(
  parent: HTMLElement,
  label: string,
  value: string,
): HTMLInputElement {
  const field = parent.createEl("label", { cls: "ir-priority-field" });
  field.createSpan({ text: label });
  const input = field.createEl("input", {
    cls: "ir-priority-input",
  }) as HTMLInputElement;
  return configurePriorityInput(input, value);
}

/**
 * Parse a status-bar priority input. Returns null on unparseable input so
 * the caller can keep the prompt open rather than persist garbage.
 */
export function parseCandidatePriority(raw: string): number | null {
  const trimmed = raw.trim();
  const stripped = trimmed.endsWith("%")
    ? trimmed.slice(0, -1).trim()
    : trimmed;
  if (stripped === "") return null;
  const n = Number(stripped);
  if (!Number.isFinite(n)) return null;
  const clamped = clampPriority(n);
  return Object.is(clamped, -0) ? 0 : clamped;
}

export interface PriorityPromptHandle {
  cancel(): void;
  /** Tear down for replacement. Does not run the user-cancel callback. */
  dispose(): void;
}

export const PRIORITY_PRESETS: ReadonlyArray<{
  readonly label: string;
  readonly value: number;
}> = [
  { label: "Top 5%", value: 5 },
  { label: "20%", value: 20 },
  { label: "35%", value: 35 },
  { label: "50%", value: 50 },
  { label: "80%", value: 80 },
];

function shouldAutoFocusPriorityInput(explicit?: boolean): boolean {
  if (typeof explicit === "boolean") return explicit;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      if (window.matchMedia("(pointer: coarse)").matches) return false;
    } catch {
      // Ignore matchMedia errors in synthetic test environments.
    }
  }
  return true;
}

function mountPriorityTouchControls(
  host: HTMLElement,
  initialValue: number,
  onSelectPriority: (priority: number) => void,
): { syncSlider: (priority: number) => void } {
  const sliderWrap = host.createDiv({ cls: "ir-priority-slider-wrap" });
  const slider = sliderWrap.createEl("input", {
    cls: "ir-priority-slider",
  }) as HTMLInputElement;
  slider.type = "range";
  slider.min = String(PRIORITY_MIN);
  slider.max = String(PRIORITY_MAX);
  slider.step = "1";
  slider.value = String(Math.round(clampPriority(initialValue)));
  slider.addEventListener("input", () => {
    const n = Number(slider.value);
    if (Number.isFinite(n)) onSelectPriority(clampPriority(n));
  });

  const presetsRow = host.createDiv({ cls: "ir-priority-presets" });
  const chipEls: Array<{ el: HTMLElement; value: number }> = [];
  const syncActiveChip = (priority: number) => {
    const rounded = Math.round(priority);
    for (const chip of chipEls) {
      if (Math.abs(chip.value - rounded) <= 1) {
        chip.el.addClass("is-active");
      } else {
        chip.el.removeClass("is-active");
      }
    }
  };
  for (const preset of PRIORITY_PRESETS) {
    const btn = presetsRow.createEl("button", {
      cls: "ir-priority-preset-chip",
      text: preset.label,
    }) as HTMLButtonElement;
    btn.type = "button";
    btn.onclick = () => {
      slider.value = String(preset.value);
      syncActiveChip(preset.value);
      onSelectPriority(preset.value);
    };
    chipEls.push({ el: btn, value: preset.value });
  }
  syncActiveChip(initialValue);

  return {
    syncSlider: (priority: number) => {
      const clamped = clampPriority(priority);
      slider.value = String(Math.round(clamped));
      syncActiveChip(clamped);
    },
  };
}

export interface RichPriorityEditorOptions {
  targetId: ElementId;
  elements: readonly IrElement[];
  labelFor: (element: IrElement) => string;
  onCommit: (preview: PriorityPlacementPreview) => void;
  onCancel?: () => void;
  title?: string;
  restoreFocus?: HTMLElement;
  autoFocusInput?: boolean;
}

export function mountPriorityEditor(
  host: HTMLElement,
  options: RichPriorityEditorOptions,
): PriorityPromptHandle {
  const target = options.elements.find((element) => element.id === options.targetId);
  const initial = target?.priority ?? 50;
  host.empty();
  host.addClass("ir-priority-editor");
  host.setAttribute("role", "dialog");
  host.setAttribute("aria-modal", "true");
  host.createEl("div", {
    cls: "ir-priority-editor-title",
    text: options.title ?? `Move “${target ? options.labelFor(target) : "element"}”`,
  });
  let touchControls: { syncSlider: (priority: number) => void } | null = null;
  const positionField = host.createEl("label", { cls: "ir-priority-field" });
  positionField.createSpan({ text: "Position" });
  const position = host.createEl("input", { cls: "ir-priority-position" }) as HTMLInputElement;
  positionField.appendChild(position);
  position.type = "number";
  position.min = "1";
  position.max = String(Math.max(1, options.elements.length));
  const total = positionField.createSpan({ cls: "ir-priority-total" });
  const percent = createPriorityField(host, "Percentage", formatPriority(initial));
  touchControls = mountPriorityTouchControls(host, initial, (p) => {
    percent.value = formatPriority(p);
    render();
  });
  const neighbors = host.createDiv({ cls: "ir-priority-neighbors" });
  const disclosure = host.createEl("details", { cls: "ir-priority-near" });
  disclosure.createEl("summary", { text: "Place near another element" });
  const search = disclosure.createEl("input", { cls: "ir-priority-search" }) as HTMLInputElement;
  search.type = "search";
  search.placeholder = "Search collection";
  const results = disclosure.createDiv({ cls: "ir-priority-results" });
  let preview = previewPriorityPlacement(options.elements, options.targetId, initial);
  let closed = false;
  const render = () => {
    const candidate = parseCandidatePriority(percent.value) ?? initial;
    preview = previewPriorityPlacement(options.elements, options.targetId, candidate);
    position.value = String(preview.finalPosition);
    touchControls?.syncSlider(candidate);
    total.setText(`of ${preview.total}`);
    const before = preview.beforeId
      ? options.elements.find((element) => element.id === preview.beforeId) : undefined;
    const after = preview.afterId
      ? options.elements.find((element) => element.id === preview.afterId) : undefined;
    neighbors.setText(`After: ${after ? options.labelFor(after) : "start"} · Before: ${before ? options.labelFor(before) : "end"}`);
  };
  const close = (commit: boolean) => {
    if (closed) return;
    closed = true;
    if (commit) options.onCommit(preview);
    else options.onCancel?.();
    options.restoreFocus?.focus();
  };
  percent.addEventListener("input", render);
  position.addEventListener("input", () => {
    const value = Number(position.value);
    if (!Number.isFinite(value)) return;
    percent.value = formatPriority(priorityForPosition(value, Math.max(1, options.elements.length)));
    render();
  });
  search.addEventListener("input", () => {
    results.empty();
    const query = search.value.trim().toLowerCase();
    if (!query) return;
    for (const element of options.elements.filter((candidate) => candidate.id !== options.targetId &&
      options.labelFor(candidate).toLowerCase().includes(query)).slice(0, 8)) {
      const row = results.createDiv({ cls: "ir-priority-result" });
      row.createSpan({ text: options.labelFor(element) });
      const place = (after: boolean) => {
        const index = options.elements
          .filter((candidate) => candidate.id !== options.targetId)
          .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
          .findIndex((candidate) => candidate.id === element.id);
        position.value = String(index + 1 + (after ? 1 : 0));
        position.dispatchEvent(new Event("input"));
      };
      row.createEl("button", { text: "Place before" }).onclick = () => place(false);
      row.createEl("button", { text: "Place after" }).onclick = () => place(true);
    }
  });
  const actions = host.createDiv({ cls: "ir-priority-actions" });
  actions.createEl("button", { text: "Move", cls: "mod-cta" }).onclick = () => close(true);
  actions.createEl("button", { text: "Cancel" }).onclick = () => close(false);
  host.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target !== search) close(true);
    if (event.key === "Escape") close(false);
    if (event.key === "Tab") {
      const focusable = Array.from(host.querySelectorAll<HTMLElement>(
        "button, input, summary, [tabindex]:not([tabindex='-1'])",
      )).filter((element) => !element.hasAttribute("disabled"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  render();
  let focusTimer: ReturnType<typeof setTimeout> | null = null;
  if (shouldAutoFocusPriorityInput(options.autoFocusInput)) {
    focusTimer = setTimeout(() => {
      focusTimer = null;
      if (!closed) position.focus();
    }, 0);
  }
  return {
    cancel: () => {
      if (focusTimer !== null) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      close(false);
    },
    dispose: () => {
      if (focusTimer !== null) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      closed = true;
    },
  };
}

export interface PlacementPriorityOptions {
  initial: number;
  title: string;
  hint?: string;
  commitLabel?: string;
  useDefaultLabel?: string;
  useComputed?: { label: string; value: number };
  autoFocusInput?: boolean;
  onCommit: (priority: number) => void;
  onCancel?: () => void;
}

/** Non-modal placement priority input for side-panel Views (no dialog/focus trap). */
export function mountPlacementPriorityInput(
  host: HTMLElement,
  options: PlacementPriorityOptions,
): PriorityPromptHandle {
  host.empty();
  host.addClass("ir-placement-priority");
  host.createEl("div", {
    cls: "ir-placement-priority-title",
    text: options.title,
  });
  host.createEl("p", {
    cls: "ir-placement-priority-hint",
    text:
      options.hint ??
      "Place near this point in the queue (0 = first, 100 = last). " +
        "The number is a placement request; fold projects the final position.",
  });

  const input = createPriorityField(host, "Priority", formatPriority(options.initial));
  const touchControls = mountPriorityTouchControls(host, options.initial, (p) => {
    input.value = formatPriority(p);
  });
  input.addEventListener("input", () => {
    const parsed = parseCandidatePriority(input.value);
    if (parsed !== null) touchControls.syncSlider(parsed);
  });
  const actions = host.createDiv({ cls: "ir-priority-actions" });
  let closed = false;
  const close = (commit: number | null) => {
    if (closed) return;
    closed = true;
    if (commit === null) options.onCancel?.();
    else options.onCommit(clampPriority(commit));
  };
  const submitInput = () => {
    const v = parseCandidatePriority(input.value);
    if (v !== null) close(v);
  };

  actions.createEl("button", {
    text: options.commitLabel ?? "Mark",
    cls: "mod-cta",
  }).onclick = submitInput;
  if (options.useDefaultLabel) {
    actions.createEl("button", { text: options.useDefaultLabel }).onclick = () =>
      close(options.initial);
  }
  if (options.useComputed) {
    const computed = options.useComputed;
    actions.createEl("button", { text: computed.label }).onclick = () =>
      close(computed.value);
  }
  actions.createEl("button", { text: "Cancel" }).onclick = () => close(null);

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitInput();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close(null);
    }
  };
  host.addEventListener("keydown", onKey);

  let focusTimer: ReturnType<typeof setTimeout> | null = null;
  if (shouldAutoFocusPriorityInput(options.autoFocusInput)) {
    focusTimer = setTimeout(() => {
      focusTimer = null;
      if (!closed) input.focus();
    }, 0);
  }
  return {
    cancel: () => {
      if (focusTimer !== null) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      close(null);
    },
    dispose: () => {
      if (focusTimer !== null) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      if (closed) return;
      closed = true;
      host.removeEventListener("keydown", onKey);
    },
  };
}

/**
 * Reuses the status-bar element from UI commitment #4 as a transient input
 * surface for UI commitment #6 (non-modal priority editing). Captures the
 * status-bar's current DOM as a snapshot; Enter commits, Esc / blur cancels
 * and restores the snapshot.
 */
export function openPriorityPrompt(
  statusBarEl: HTMLElement,
  current: number,
  onCommit: (priority: number) => void,
  onCancel?: () => void,
): PriorityPromptHandle {
  const snapshot = statusBarEl.innerHTML;
  const restore = () => {
    statusBarEl.innerHTML = snapshot;
  };

  statusBarEl.empty();
  statusBarEl.addClass("ir-priority-prompt");

  statusBarEl.createSpan({
    cls: "ir-priority-prompt-label",
    text: "IR priority: ",
  });
  const input = configurePriorityInput(
    statusBarEl.createEl("input", {
      cls: "ir-priority-prompt-input",
    }) as HTMLInputElement,
    formatPriority(current),
  );

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    statusBarEl.removeClass("ir-priority-prompt");
    restore();
  };

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const v = parseCandidatePriority(input.value);
      if (v === null) return;
      close();
      onCommit(v);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
      onCancel?.();
    }
  });
  input.addEventListener("blur", () => {
    if (closed) return;
    close();
    onCancel?.();
  });

  let focusTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    focusTimer = null;
    if (!closed) input.focus();
  }, 0);

  return {
    cancel: () => {
      if (focusTimer !== null) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      if (closed) return;
      close();
      onCancel?.();
    },
    dispose: () => {
      if (focusTimer !== null) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      closed = true;
    },
  };
}
