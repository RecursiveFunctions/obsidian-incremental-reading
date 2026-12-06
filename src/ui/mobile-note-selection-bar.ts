/**
 * Thumb-zone one-tap Extract / Cloze bar for mobile Markdown notes (Editing &
 * Reading views) and PDFs outside Review.
 *
 * Never shown inside `IrReviewView` (which has its own dock). While visible,
 * `isMobileNoteSelectionBarVisible()` returns `true` so the floating Workspace
 * FAB hides and never duplicates or overlaps the action strip.
 */

import { Platform, type Plugin } from "obsidian";
import { notifyWorkspaceFabSync } from "../ir-mobile-fab";
import {
  OBSIDIAN_MOBILE_NAV_PX,
  isMobileKeyboardLikelyOpen,
  keyboardCoverInsetPx,
  readMobileViewportInsets,
} from "../ir/mobile-viewport";
import { SELECTION_COLLAPSE_GRACE_MS } from "../ir/touch-selection";

export interface MobileNoteSelectionProbe {
  inReview: boolean;
  canExtract: boolean;
  canCloze: boolean;
}

export interface MobileNoteSelectionHooks {
  probe: () => MobileNoteSelectionProbe;
  prepareAction: () => void;
  onExtract: () => void | Promise<void>;
  onCloze: () => void | Promise<void>;
  onClear: () => void;
}

let barVisible = false;

export function isMobileNoteSelectionBarVisible(): boolean {
  return barVisible;
}

export function registerMobileNoteSelectionBar(
  plugin: Plugin,
  hooks: MobileNoteSelectionHooks,
): () => void {
  if (!Platform.isMobile) return () => {};

  const bar = document.body.createDiv({
    cls: "ir-mobile-note-sel-bar is-hidden",
    attr: {
      role: "toolbar",
      "aria-label": "Incremental Reading selection actions",
    },
  });

  let lastValidProbe: MobileNoteSelectionProbe | null = null;
  let lastValidAtMs = 0;
  let graceTimer: number | null = null;
  let inFlight = false;

  const clearGraceTimer = () => {
    if (graceTimer !== null) {
      window.clearTimeout(graceTimer);
      graceTimer = null;
    }
  };

  const setVisible = (next: boolean) => {
    if (barVisible === next) return;
    barVisible = next;
    bar.toggleClass("is-hidden", !next);
    notifyWorkspaceFabSync();
  };

  const positionBar = () => {
    const insets = readMobileViewportInsets();
    const kbCover = keyboardCoverInsetPx(plugin.app.workspace.containerEl);
    const kbOpen = isMobileKeyboardLikelyOpen() || kbCover >= 120;
    // When keyboard is open, sit flush above the visualViewport bottom (plus
    // Obsidian's ~44px mobile editing toolbar if an editor has focus).
    const activeEl = document.activeElement;
    const inCmEditor = Boolean(
      activeEl instanceof HTMLElement && activeEl.closest(".cm-editor"),
    );
    const bottomPx = kbOpen
      ? Math.max(0, Math.round(insets.bottom)) + (inCmEditor ? 46 : 0)
      : Math.max(Math.round(insets.bottom), OBSIDIAN_MOBILE_NAV_PX - 22);
    bar.style.setProperty("bottom", `${bottomPx}px`);
  };

  const bindBtn = (btn: HTMLButtonElement, run: () => void) => {
    btn.addEventListener(
      "pointerdown",
      (ev) => {
        hooks.prepareAction();
        ev.preventDefault();
      },
      { capture: true },
    );
    btn.addEventListener(
      "touchstart",
      () => {
        hooks.prepareAction();
      },
      { capture: true, passive: true },
    );
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      run();
    });
  };

  const sync = () => {
    clearGraceTimer();
    const now = Date.now();
    const live = hooks.probe();
    if (live.inReview) {
      lastValidProbe = null;
      bar.empty();
      setVisible(false);
      return;
    }

    let effective: MobileNoteSelectionProbe | null = null;
    if (live.canExtract || live.canCloze) {
      hooks.prepareAction();
      lastValidProbe = live;
      lastValidAtMs = now;
      effective = live;
    } else if (
      lastValidProbe &&
      now - lastValidAtMs <= SELECTION_COLLAPSE_GRACE_MS
    ) {
      effective = lastValidProbe;
      graceTimer = window.setTimeout(
        sync,
        Math.max(25, SELECTION_COLLAPSE_GRACE_MS - (now - lastValidAtMs) + 15),
      );
    } else {
      lastValidProbe = null;
    }

    if (!effective || (!effective.canExtract && !effective.canCloze)) {
      bar.empty();
      setVisible(false);
      return;
    }

    bar.empty();
    positionBar();
    setVisible(true);

    if (effective.canExtract) {
      const extBtn = bar.createEl("button", {
        cls: "ir-review-touch-sel-btn mod-cta",
        type: "button",
        text: "Extract",
      });
      bindBtn(extBtn, () => {
        if (inFlight) return;
        inFlight = true;
        lastValidProbe = null;
        setVisible(false);
        void Promise.resolve(hooks.onExtract()).finally(() => {
          inFlight = false;
        });
      });
    }

    if (effective.canCloze) {
      const clzBtn = bar.createEl("button", {
        cls: "ir-review-touch-sel-btn",
        type: "button",
        text: "Cloze",
      });
      bindBtn(clzBtn, () => {
        if (inFlight) return;
        inFlight = true;
        lastValidProbe = null;
        setVisible(false);
        void Promise.resolve(hooks.onCloze()).finally(() => {
          inFlight = false;
        });
      });
    }

    const closeBtn = bar.createEl("button", {
      cls: "ir-review-touch-sel-btn ir-review-touch-sel-clear",
      type: "button",
      text: "×",
      attr: { "aria-label": "Dismiss selection bar" },
    });
    bindBtn(closeBtn, () => {
      lastValidProbe = null;
      hooks.onClear();
      setVisible(false);
    });
  };

  document.addEventListener("selectionchange", sync);
  plugin.registerEvent(plugin.app.workspace.on("active-leaf-change", sync));
  plugin.registerEvent(plugin.app.workspace.on("layout-change", sync));
  plugin.registerEvent(plugin.app.workspace.on("file-open", sync));
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
  }
  window.addEventListener("resize", sync);
  sync();

  return () => {
    clearGraceTimer();
    barVisible = false;
    document.removeEventListener("selectionchange", sync);
    if (vv) {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    }
    window.removeEventListener("resize", sync);
    bar.remove();
  };
}
