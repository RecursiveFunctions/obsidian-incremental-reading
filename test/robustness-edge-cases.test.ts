import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { resolvePostUndoCursor } from "../src/ir/review-undo";
import { parseCandidatePriority, mountPlacementPriorityInput } from "../src/priority-prompt";
import { TouchSelectionModel } from "../src/ir/touch-selection";
import { closeMobileActionSheet } from "../src/ui/mobile-action-sheet";
import { newElementId } from "../src/ir/ids";

describe("Robustness Fault-Tree & Edge-Case Guards", () => {
  it("resolvePostUndoCursor rewinds normal, session-complete (1-card & N-card), and Final-Drill-transitioned queues without stranding the user", () => {
    // 1. Mid-queue rewind
    assert.deepEqual(
      resolvePostUndoCursor({
        targetId: "el_2",
        queueIds: ["el_1", "el_2", "el_3"],
        index: 2,
        sessionComplete: false,
        sessionPhase: "due",
        preDrill: null,
      }),
      { kind: "step-back", nextIndex: 1 },
    );

    // 2. 1-card session that just hit Session Complete (index === 1, sessionComplete === true)
    assert.deepEqual(
      resolvePostUndoCursor({
        targetId: "el_only",
        queueIds: ["el_only"],
        index: 1,
        sessionComplete: true,
        sessionPhase: "due",
        preDrill: null,
      }),
      { kind: "step-back", nextIndex: 0 },
    );

    // 3. Last due card graded Again -> transitioned into Final Drill (index === 0 in drill queue!)
    assert.deepEqual(
      resolvePostUndoCursor({
        targetId: "el_last_due",
        queueIds: ["el_last_due"],
        index: 0,
        sessionComplete: false,
        sessionPhase: "drill",
        preDrill: {
          lastGradedId: "el_last_due",
          queueIds: ["el_first", "el_last_due"],
          indexBeforeAdvance: 1,
          sessionPhase: "due",
          isNeural: false,
        },
      }),
      {
        kind: "restore-pre-drill",
        nextIndex: 1,
        sessionPhase: "due",
        isNeural: false,
      },
    );

    // 4. Undoing an unrelated earlier card leaves current cursor untouched
    assert.deepEqual(
      resolvePostUndoCursor({
        targetId: "el_ancient",
        queueIds: ["el_1", "el_2"],
        index: 1,
        sessionComplete: false,
        sessionPhase: "due",
        preDrill: null,
      }),
      { kind: "stay" },
    );
  });

  it("parseCandidatePriority accepts human-typed trailing percent signs while rejecting bare % or garbage", () => {
    assert.equal(parseCandidatePriority("25%"), 25);
    assert.equal(parseCandidatePriority("  12.5 % "), 12.5);
    assert.equal(parseCandidatePriority("0%"), 0);
    assert.equal(parseCandidatePriority("150%"), 100);
    assert.equal(parseCandidatePriority("-0"), 0);
    assert.equal(parseCandidatePriority("%"), null);
    assert.equal(parseCandidatePriority("   %  "), null);
    assert.equal(parseCandidatePriority("abc%"), null);
    assert.equal(parseCandidatePriority("NaN%"), null);
  });

  it("TouchSelectionModel sanitizes zero-length or inverted offsets so empty spans can never be held", () => {
    const model = new TouchSelectionModel();
    const slotId = newElementId();
    model.updateLiveSelection({
      slotId,
      surface: "main",
      text: "non-empty fallback text",
      offsets: { start: 15, end: 15 },
      capturedAtMs: 1000,
    });
    const snap = model.getActiveSnapshot(slotId, 1000);
    assert.ok(snap);
    assert.equal(snap.offsets, null);
    assert.equal(model.canHoldSnapshot(snap).ok, false);
    assert.equal(model.holdSnapshot(snap), false);

    model.updateLiveSelection({
      slotId,
      surface: "main",
      text: "inverted offsets",
      offsets: { start: 20, end: 10 },
      capturedAtMs: 1010,
    });
    const snap2 = model.getActiveSnapshot(slotId, 1010);
    assert.ok(snap2);
    assert.equal(snap2.offsets, null);
  });

  it("mountPlacementPriorityInput does not steal focus onto a detached input if disposed before timer fires", async () => {
    let focusedCount = 0;
    class MiniEl {
      children: MiniEl[] = [];
      value = "";
      type = "";
      textContent = "";
      onclick: (() => void) | null = null;
      createEl(): MiniEl {
        const c = new MiniEl();
        this.children.push(c);
        return c;
      }
      createDiv(): MiniEl {
        return this.createEl();
      }
      createSpan(): MiniEl {
        return this.createEl();
      }
      empty(): void {
        this.children = [];
      }
      addClass(): void {}
      removeClass(): void {}
      addEventListener(): void {}
      removeEventListener(): void {}
      focus(): void {
        focusedCount += 1;
      }
    }

    const host = new MiniEl();
    const handle = mountPlacementPriorityInput(host as any, {
      initial: 30,
      title: "Disposed immediately",
      autoFocusInput: true,
      onCommit: () => {},
    });
    // Dispose synchronously on tick 0 (e.g. rapid setPrompt replacement or view close)
    handle.dispose();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(focusedCount, 0, "disposed prompt must not focus detached input on next tick");
  });

  it("closeMobileActionSheet is safe and idempotent when no sheet is mounted", () => {
    assert.equal(typeof closeMobileActionSheet, "function");
    closeMobileActionSheet();
    closeMobileActionSheet();
  });
});
