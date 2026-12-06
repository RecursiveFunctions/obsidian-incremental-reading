import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  computeKeyboardAwareSheetMetrics,
  resolveMobileReviewKeyboardFocus,
  type MobileViewportInsets,
} from "../src/ir/mobile-viewport";
import { irWorkspaceFabShouldShow } from "../src/ir/mobile-hub";
import {
  SELECTION_COLLAPSE_GRACE_MS,
  TouchSelectionModel,
  resolveReviewSelectionUiPolicy,
} from "../src/ir/touch-selection";
import { mountPlacementPriorityInput, PRIORITY_PRESETS } from "../src/priority-prompt";
import { partitionOverflowActionsForSheet } from "../src/ui/mobile-action-sheet";
import { newElementId } from "../src/ir/ids";

describe("Mobile Portrait Keyboard & Cloze/Extract Usability Polish", () => {
  it("hides Workspace FAB when portrait keyboard is open unless text is selected, and always hides when a selection bar is visible", () => {
    // Normal mobile browsing: visible
    assert.equal(
      irWorkspaceFabShouldShow(true, false, true, {
        keyboardOpen: false,
        hasActiveSelection: false,
        selectionBarVisible: false,
      }),
      true,
    );

    // Portrait keyboard open while typing (no selection): hidden so FAB never covers editor/toolbar
    assert.equal(
      irWorkspaceFabShouldShow(true, false, true, {
        keyboardOpen: true,
        hasActiveSelection: false,
        selectionBarVisible: false,
      }),
      false,
    );

    // Portrait keyboard open WITH active text selection and no selection bar: allowed
    assert.equal(
      irWorkspaceFabShouldShow(true, false, true, {
        keyboardOpen: true,
        hasActiveSelection: true,
        selectionBarVisible: false,
      }),
      true,
    );

    // Whenever the one-tap note/PDF selection bar is visible: FAB yields (zero duplicate chrome)
    assert.equal(
      irWorkspaceFabShouldShow(true, false, true, {
        keyboardOpen: false,
        hasActiveSelection: true,
        selectionBarVisible: true,
      }),
      false,
    );
    assert.equal(
      irWorkspaceFabShouldShow(true, false, true, {
        keyboardOpen: true,
        hasActiveSelection: true,
        selectionBarVisible: true,
      }),
      false,
    );
  });

  it("computes keyboard-aware bottom sheet offset and max-height so Quick Capture Save/mode buttons stay above portrait IME", () => {
    const portraitWithIme: MobileViewportInsets = {
      top: 0,
      right: 0,
      bottom: 336, // 336px portrait keyboard covering bottom of 844px layout viewport
      left: 0,
      layoutHeight: 844,
      layoutWidth: 390,
      visibleTop: 0,
      visibleLeft: 0,
      visibleWidth: 390,
      visibleHeight: 508,
    };
    const m = computeKeyboardAwareSheetMetrics(portraitWithIme, 12);
    assert.equal(m.bottomPx, 336);
    assert.equal(m.maxHeightPx, 496);

    const closedKeyboard: MobileViewportInsets = {
      ...portraitWithIme,
      bottom: 0,
      visibleHeight: 844,
    };
    const mClosed = computeKeyboardAwareSheetMetrics(closedKeyboard, 12);
    assert.equal(mClosed.bottomPx, 0);
    assert.equal(mClosed.maxHeightPx, 832);
  });

  it("classifies focused Review inputs so portrait keyboard slims inactive dock rows", () => {
    assert.equal(
      resolveMobileReviewKeyboardFocus({
        editing: true,
        inHintOrInlinePrompt: false,
        inPriorityInput: false,
        inTelemetryDrawer: false,
        inCardBodyInput: false,
      }),
      "edit",
    );
    assert.equal(
      resolveMobileReviewKeyboardFocus({
        editing: false,
        inHintOrInlinePrompt: true,
        inPriorityInput: false,
        inTelemetryDrawer: false,
        inCardBodyInput: false,
      }),
      "hint",
    );
    assert.equal(
      resolveMobileReviewKeyboardFocus({
        editing: false,
        inHintOrInlinePrompt: false,
        inPriorityInput: true,
        inTelemetryDrawer: false,
        inCardBodyInput: false,
      }),
      "priority",
    );
    assert.equal(
      resolveMobileReviewKeyboardFocus({
        editing: false,
        inHintOrInlinePrompt: false,
        inPriorityInput: false,
        inTelemetryDrawer: true,
        inCardBodyInput: false,
      }),
      "telemetry",
    );
    assert.equal(
      resolveMobileReviewKeyboardFocus({
        editing: false,
        inHintOrInlinePrompt: false,
        inPriorityInput: false,
        inTelemetryDrawer: false,
        inCardBodyInput: true,
      }),
      "card-input",
    );
    assert.equal(
      resolveMobileReviewKeyboardFocus({
        editing: false,
        inHintOrInlinePrompt: false,
        inPriorityInput: false,
        inTelemetryDrawer: false,
        inCardBodyInput: false,
      }),
      null,
    );
  });

  it("never duplicates Extract or Cloze in a second popup/bar when the Review dock already renders them", () => {
    // Mobile Reading card: bottom dock ALREADY has [ Extract | Cloze | Next | ... ].
    // Highlighting prose must NOT pop up a second Extract/Cloze bar or floating pill!
    const readingMobile = resolveReviewSelectionUiPolicy({
      isMobileOrTouch: true,
      dockShowsExtract: true,
      dockShowsCloze: true,
      surface: "main",
      canExtract: true,
      canCloze: true,
      hasSnap: true,
      heldCount: 0,
    });
    assert.equal(readingMobile.showFloatingPill, false);
    assert.equal(readingMobile.barShowsExtract, false);
    assert.equal(readingMobile.barShowsCloze, false);
    assert.equal(readingMobile.showTouchBar, false);

    // Desktop Reading card: bottom dock ALSO has [ Extract | Cloze ]. Floating pill stays hidden!
    const readingDesktop = resolveReviewSelectionUiPolicy({
      isMobileOrTouch: false,
      dockShowsExtract: true,
      dockShowsCloze: true,
      surface: "main",
      canExtract: true,
      canCloze: true,
      hasSnap: true,
      heldCount: 0,
    });
    assert.equal(readingDesktop.showFloatingPill, false);

    // Mobile Revealed Item card: bottom dock has ONLY grade buttons (dockShowsCloze = false).
    // Highlighting prose MUST show [ Cloze ] in the touch selection bar (single instance)!
    const revealedItemMobile = resolveReviewSelectionUiPolicy({
      isMobileOrTouch: true,
      dockShowsExtract: false,
      dockShowsCloze: false,
      surface: "main",
      canExtract: false,
      canCloze: true,
      hasSnap: true,
      heldCount: 0,
    });
    assert.equal(revealedItemMobile.showFloatingPill, false);
    assert.equal(revealedItemMobile.barShowsExtract, false);
    assert.equal(revealedItemMobile.barShowsCloze, true);
    assert.equal(revealedItemMobile.showTouchBar, true);

    // Selecting in the split Source Context pane while on an Item card (dockShowsExtract = false):
    // Touch bar shows [ Extract ] for the source context!
    const contextOnItemMobile = resolveReviewSelectionUiPolicy({
      isMobileOrTouch: true,
      dockShowsExtract: false,
      dockShowsCloze: false,
      surface: "context",
      canExtract: true,
      canCloze: false,
      hasSnap: true,
      heldCount: 0,
    });
    assert.equal(contextOnItemMobile.barShowsExtract, true);
    assert.equal(contextOnItemMobile.barShowsCloze, false);
    assert.equal(contextOnItemMobile.showTouchBar, true);
  });

  it("keeps TouchSelectionModel active across transient touch/callout collapse within grace window and expires afterward", () => {
    const model = new TouchSelectionModel();
    const slotId = newElementId();
    const t0 = 10_000;
    model.updateLiveSelection({
      slotId,
      surface: "main",
      text: "mitochondria",
      offsets: { start: 12, end: 24 },
      capturedAtMs: t0,
    });

    // Simulate finger-down on dock Extract/Cloze button collapsing live DOM selection 250ms later
    model.notifySelectionCollapsed(t0 + 250);
    assert.ok(SELECTION_COLLAPSE_GRACE_MS >= 500);
    const duringGrace = model.getVisibleSnapshot(slotId, t0 + 250, true);
    assert.ok(duringGrace);
    assert.equal(duringGrace.text, "mitochondria");

    const actionSnap = model.resolveForAction(slotId, t0 + 450, true);
    assert.ok(actionSnap);
    assert.equal(actionSnap.offsets?.start, 12);

    // Past the grace window with collapsed selection, snapshot expires cleanly
    const expired = model.getVisibleSnapshot(
      slotId,
      t0 + SELECTION_COLLAPSE_GRACE_MS + 50,
      true,
    );
    assert.equal(expired, null);
  });

  it("mounts touch slider + quick preset chips in priority prompt without auto-focusing input on touch", async () => {
    class MiniEl {
      tag: string;
      textContent = "";
      value = "";
      type = "";
      classes = new Set<string>();
      children: MiniEl[] = [];
      onclick: (() => void) | null = null;
      focused = false;
      private listeners = new Map<string, Set<(e: any) => void>>();
      constructor(tag = "div") {
        this.tag = tag;
      }
      createEl(tag: string, opts?: { cls?: string; text?: string }): MiniEl {
        const el = new MiniEl(tag);
        if (opts?.cls) {
          for (const c of opts.cls.split(/\s+/).filter(Boolean)) el.classes.add(c);
        }
        if (opts?.text !== undefined) el.textContent = opts.text;
        this.children.push(el);
        return el;
      }
      createDiv(opts?: { cls?: string }): MiniEl {
        return this.createEl("div", opts);
      }
      createSpan(opts?: { text?: string; cls?: string }): MiniEl {
        return this.createEl("span", opts);
      }
      empty(): void {
        this.children = [];
      }
      addClass(c: string): void {
        this.classes.add(c);
      }
      removeClass(c: string): void {
        this.classes.delete(c);
      }
      addEventListener(type: string, fn: (e: any) => void): void {
        const set = this.listeners.get(type) ?? new Set();
        set.add(fn);
        this.listeners.set(type, set);
      }
      removeEventListener(type: string, fn: (e: any) => void): void {
        this.listeners.get(type)?.delete(fn);
      }
      dispatch(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn({ target: this });
      }
      focus(): void {
        this.focused = true;
      }
      findAll(pred: (el: MiniEl) => boolean): MiniEl[] {
        const out: MiniEl[] = [];
        if (pred(this)) out.push(this);
        for (const ch of this.children) out.push(...ch.findAll(pred));
        return out;
      }
    }

    assert.ok(PRIORITY_PRESETS.length >= 4);
    const host = new MiniEl("div");
    let committed: number | null = null;
    mountPlacementPriorityInput(host as any, {
      initial: 50,
      title: "Priority test",
      commitLabel: "Save",
      autoFocusInput: false,
      onCommit: (p) => {
        committed = p;
      },
    });

    await new Promise((r) => setTimeout(r, 15));
    const numberInputs = host.findAll((el) => el.classes.has("ir-priority-input"));
    assert.equal(numberInputs.length, 1);
    assert.equal(numberInputs[0]!.focused, false, "must not auto-pop keyboard when autoFocusInput is false");

    const sliders = host.findAll((el) => el.classes.has("ir-priority-slider"));
    assert.equal(sliders.length, 1);
    sliders[0]!.value = "18";
    sliders[0]!.dispatch("input");
    assert.equal(numberInputs[0]!.value, "18");

    const presetChips = host.findAll((el) => el.classes.has("ir-priority-preset-chip"));
    assert.equal(presetChips.length, PRIORITY_PRESETS.length);
    presetChips[0]!.onclick?.();
    assert.equal(Number(numberInputs[0]!.value), PRIORITY_PRESETS[0]!.value);

    const saveBtn = host.findAll((el) => el.tag === "button" && el.textContent === "Save")[0]!;
    saveBtn.onclick?.();
    assert.equal(committed, PRIORITY_PRESETS[0]!.value);
  });

  it("partitions mobile overflow actions into primary 2-col grid, secondary rows, and separated danger section", () => {
    const noop = () => {};
    const partitioned = partitionOverflowActionsForSheet([
      { label: "Edit", run: noop },
      { label: "Undo grade", run: noop },
      { label: "Previous", run: noop },
      { label: "Later today", run: noop },
      { label: "Jump interval…", run: noop },
      { label: "Advance…", run: noop },
      { label: "Dismiss", run: noop },
      { label: "Delete note", run: noop },
    ]);

    assert.deepEqual(
      partitioned.primaryGrid.map((i) => i.label),
      ["Edit", "Undo grade", "Previous", "Later today"],
    );
    assert.deepEqual(
      partitioned.listItems.map((i) => i.label),
      ["Jump interval…", "Advance…"],
    );
    assert.deepEqual(
      partitioned.dangerItems.map((i) => i.label),
      ["Dismiss", "Delete note"],
    );
  });
});
