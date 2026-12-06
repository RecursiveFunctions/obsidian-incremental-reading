/**
 * Grouped thumb-zone bottom sheet for mobile/touch overflow ("⋯") menus in
 * Review and Collection.
 *
 * Zero `obsidian` runtime imports so action-partitioning and sheet helpers
 * run directly under `node --test`.
 */

import { applyKeyboardAwareBottomSheet } from "../ir/mobile-viewport";

export interface MobileSheetActionItem {
  label: string;
  icon?: string;
  disabled?: boolean;
  danger?: boolean;
  run: () => void | Promise<void>;
}

export interface PartitionedMobileSheetActions {
  primaryGrid: MobileSheetActionItem[];
  listItems: MobileSheetActionItem[];
  dangerItems: MobileSheetActionItem[];
}

const DANGER_RE = /\b(dismiss|delete|forget|reset\s+schedule|remove|trash)\b/i;

export function inferActionIcon(label: string): string {
  const l = label.toLowerCase();
  if (l.includes("edit") || l.includes("source") || l.includes("preview")) return "pencil";
  if (l.includes("undo")) return "undo-2";
  if (l.includes("previous")) return "arrow-left";
  if (l.includes("later")) return "clock";
  if (l.includes("jump")) return "calendar-plus";
  if (l.includes("advance")) return "fast-forward";
  if (l.includes("quick") || l.includes("hub")) return "sparkles";
  if (l.includes("neural")) return "network";
  if (l.includes("review")) return "play-circle";
  if (l.includes("open")) return "file-text";
  if (l.includes("move")) return "move";
  if (l.includes("promote")) return "file-output";
  if (l.includes("duplicate") || l.includes("fork")) return "git-branch";
  if (l.includes("dismiss")) return "eye-off";
  if (l.includes("restore")) return "rotate-ccw";
  if (l.includes("forget") || l.includes("reset")) return "rotate-ccw";
  if (l.includes("delete")) return "trash-2";
  return "circle-dot";
}

/**
 * Split flat menu items into:
 * - `primaryGrid`: up to 4 top non-destructive actions rendered as a 2x2 thumb grid
 * - `listItems`: remaining standard actions rendered as full-width rows
 * - `dangerItems`: destructive / shelving actions isolated at the bottom
 */
export function partitionOverflowActionsForSheet(
  items: readonly MobileSheetActionItem[],
  maxPrimaryGrid = 4,
): PartitionedMobileSheetActions {
  const primaryGrid: MobileSheetActionItem[] = [];
  const listItems: MobileSheetActionItem[] = [];
  const dangerItems: MobileSheetActionItem[] = [];

  for (const item of items) {
    const isDanger = Boolean(item.danger || DANGER_RE.test(item.label));
    if (isDanger) {
      dangerItems.push(item);
    } else if (primaryGrid.length < maxPrimaryGrid) {
      primaryGrid.push(item);
    } else {
      listItems.push(item);
    }
  }

  return { primaryGrid, listItems, dangerItems };
}

export interface OpenMobileActionSheetOptions {
  title: string;
  subtitle?: string;
  primaryGrid?: readonly MobileSheetActionItem[];
  pillRow?: {
    label: string;
    pills: readonly MobileSheetActionItem[];
  };
  listItems?: readonly MobileSheetActionItem[];
  dangerItems?: readonly MobileSheetActionItem[];
  renderIcon?: (el: HTMLElement, icon: string) => void;
  restoreFocus?: HTMLElement | null;
}

let activeActionSheetClose: (() => void) | null = null;

export function closeMobileActionSheet(): void {
  activeActionSheetClose?.();
}

export function openMobileActionSheet(
  opts: OpenMobileActionSheetOptions,
): () => void {
  activeActionSheetClose?.();

  const backdrop = document.body.createDiv({
    cls: "ir-mobile-action-backdrop",
  });
  const sheet = document.body.createDiv({
    cls: "ir-mobile-action-sheet",
    attr: {
      role: "dialog",
      "aria-modal": "true",
      "aria-label": opts.title,
    },
  });
  const detachViewport = applyKeyboardAwareBottomSheet(sheet, 12);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (activeActionSheetClose === close) activeActionSheetClose = null;
    detachViewport();
    document.removeEventListener("keydown", onKeyDown, true);
    sheet.remove();
    backdrop.remove();
    opts.restoreFocus?.focus?.();
  };
  activeActionSheetClose = close;

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  };
  backdrop.addEventListener("click", close);
  document.addEventListener("keydown", onKeyDown, true);

  sheet.createDiv({
    cls: "ir-mobile-hub-handle",
    attr: { "aria-hidden": "true" },
  });

  const header = sheet.createDiv({ cls: "ir-mobile-action-header" });
  const titleCol = header.createDiv({ cls: "ir-mobile-action-title-col" });
  titleCol.createDiv({ cls: "ir-mobile-action-title", text: opts.title });
  if (opts.subtitle) {
    titleCol.createDiv({
      cls: "ir-mobile-action-subtitle",
      text: opts.subtitle,
    });
  }
  const closeBtn = header.createEl("button", {
    cls: "ir-mobile-hub-close",
    type: "button",
    text: "×",
    attr: { "aria-label": `Close ${opts.title}` },
  });
  closeBtn.addEventListener("click", close);

  const paintIcon = (parent: HTMLElement, item: MobileSheetActionItem) => {
    if (!opts.renderIcon) return;
    const iconName = item.icon ?? inferActionIcon(item.label);
    const iconSpan = parent.createSpan({ cls: "ir-mobile-action-icon" });
    opts.renderIcon(iconSpan, iconName);
  };

  const wireInvoke = (btn: HTMLButtonElement, item: MobileSheetActionItem) => {
    if (item.disabled) {
      btn.disabled = true;
      return;
    }
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      void item.run();
    });
  };

  if (opts.primaryGrid && opts.primaryGrid.length > 0) {
    const grid = sheet.createDiv({ cls: "ir-mobile-action-grid" });
    for (const item of opts.primaryGrid) {
      const btn = grid.createEl("button", {
        cls: "ir-mobile-action-tile",
        type: "button",
      });
      paintIcon(btn, item);
      btn.createSpan({ cls: "ir-mobile-action-tile-label", text: item.label });
      wireInvoke(btn, item);
    }
  }

  if (opts.pillRow && opts.pillRow.pills.length > 0) {
    const pillSec = sheet.createDiv({ cls: "ir-mobile-action-pills-wrap" });
    pillSec.createDiv({
      cls: "ir-mobile-action-section-label",
      text: opts.pillRow.label,
    });
    const pillStrip = pillSec.createDiv({ cls: "ir-mobile-action-pills" });
    for (const pill of opts.pillRow.pills) {
      const btn = pillStrip.createEl("button", {
        cls: "ir-mobile-action-pill",
        type: "button",
        text: pill.label,
      });
      wireInvoke(btn, pill);
    }
  }

  if (opts.listItems && opts.listItems.length > 0) {
    const list = sheet.createDiv({ cls: "ir-mobile-action-list" });
    for (const item of opts.listItems) {
      const row = list.createEl("button", {
        cls: "ir-mobile-action-row",
        type: "button",
      });
      paintIcon(row, item);
      row.createSpan({ cls: "ir-mobile-action-row-label", text: item.label });
      wireInvoke(row, item);
    }
  }

  if (opts.dangerItems && opts.dangerItems.length > 0) {
    const dangerSec = sheet.createDiv({ cls: "ir-mobile-action-danger" });
    for (const item of opts.dangerItems) {
      const row = dangerSec.createEl("button", {
        cls: "ir-mobile-action-row ir-mobile-action-row--danger",
        type: "button",
      });
      paintIcon(row, item);
      row.createSpan({ cls: "ir-mobile-action-row-label", text: item.label });
      wireInvoke(row, item);
    }
  }

  return close;
}
