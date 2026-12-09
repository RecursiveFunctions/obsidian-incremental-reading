/**
 * DOM-glue behavior of MultiSelectController, stubbed at the system boundary.
 *
 * `document.querySelectorAll` and the CSS Custom Highlight registry are
 * replaced with recorders, so paint/undo decisions are observable in node
 * without a real DOM. The paint state after an undo is the load-bearing
 * observable: a rangeless item (an image or a region) shares the paint
 * list with text spans, and dropping one must not drop the other's paint.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { MultiSelectController } from "../src/ir/multi-select-dom";
import type { CartTarget, HeldSelection } from "../src/ir/multi-select";

const calls: string[] = [];

/** A DOM stand-in that satisfies paintHeldPdfOverlays' probes. */
const fakeRange = (): Range =>
  ({
    collapsed: false,
    cloneRange() {
      return fakeRange();
    },
    commonAncestorContainer: { parentElement: undefined },
    getClientRects: () => [],
  }) as unknown as Range;

const TARGET: CartTarget = { key: "n.md", kind: "note", notePath: "n.md" };

const bodySel = (t: string, start: number, end: number): HeldSelection => ({
  kind: "body",
  sourcePath: "n.md",
  text: t,
  start,
  end,
});

const regionSel = (): HeldSelection => ({
  kind: "region",
  sourcePath: "n.md",
  png: new ArrayBuffer(8),
  nameHint: "pic crop.png",
  rect: { x: 0, y: 0, w: 0.5, h: 0.5 },
  anchorImagePath: "pic.png",
  anchorMarkup: "![[pic.png]]",
});

class FakeHighlight {
  ranges: unknown[] = [];
  add(range: unknown) {
    this.ranges.push(range);
  }
  clear() {
    this.ranges = [];
  }
}

(globalThis as { document?: unknown }).document = {
  querySelectorAll: () => ({ forEach: () => {} }),
};
(globalThis as { CSS?: unknown }).CSS = {
  highlights: {
    set: (name: string) => calls.push(`set:${name}`),
    delete: (name: string) => calls.push(`delete:${name}`),
  },
};
(globalThis as { Highlight?: unknown }).Highlight = FakeHighlight;
(globalThis as { HTMLElement?: unknown }).HTMLElement = class {};

const lastPaint = () => calls.filter((c) => c.startsWith("set:") || c.startsWith("delete:"));

test("a hold attempted while a commit is in flight is refused as busy, and accepted afterwards", () => {
  calls.length = 0;
  const ms = new MultiSelectController();
  ms.setCommitBusy(true);
  assert.deepEqual(ms.holdWithTarget(bodySel("abc", 0, 3), TARGET, fakeRange()), {
    ok: false,
    reason: "busy",
  });
  assert.equal(ms.size, 0);
  assert.equal(lastPaint().length, 0);
  ms.setCommitBusy(false);
  const res = ms.holdWithTarget(bodySel("abc", 0, 3), TARGET, fakeRange());
  assert.equal(res.ok, true);
  assert.equal(ms.size, 1);
  assert.equal(lastPaint().at(-1), "set:ir-held-selection");
});

test("undo drops the newest hold and keeps the paint of the span still held", () => {
  calls.length = 0;
  const ms = new MultiSelectController();
  // A ranged text span, then a rangeless region: an ordinary mixed cart.
  assert.equal(ms.holdWithTarget(bodySel("abc", 0, 3), TARGET, fakeRange()).ok, true);
  assert.equal(ms.holdWithTarget(regionSel(), TARGET).ok, true);
  assert.equal(ms.size, 2);
  assert.equal(lastPaint().at(-1), "set:ir-held-selection");
  // Undoing the region must not steal the text span's highlight.
  assert.equal(ms.undo(), true);
  assert.equal(ms.size, 1);
  assert.equal(lastPaint().at(-1), "set:ir-held-selection");
  // Undoing the last hold empties the cart and removes the highlight.
  assert.equal(ms.undo(), true);
  assert.equal(ms.size, 0);
  assert.equal(lastPaint().at(-1), "delete:ir-held-selection");
  assert.equal(ms.undo(), false);
});

test("clear drops every hold and the paint together", () => {
  calls.length = 0;
  const ms = new MultiSelectController();
  assert.equal(ms.holdWithTarget(bodySel("abc", 0, 3), TARGET, fakeRange()).ok, true);
  assert.equal(ms.holdWithTarget(regionSel(), TARGET).ok, true);
  ms.clear();
  assert.equal(ms.size, 0);
  assert.equal(lastPaint().at(-1), "delete:ir-held-selection");
  // A clear on an already-empty cart paints nothing.
  calls.length = 0;
  ms.clear();
  assert.equal(lastPaint().length, 0);
});
test("controller notifies the held-region painter on hold, undo, clear, and dispose", () => {
  const seen: number[] = [];
  const ms = new MultiSelectController(undefined, (items) => {
    seen.push(items.filter((i) => i.kind === "region").length);
  });
  assert.equal(ms.holdWithTarget(regionSel(), TARGET).ok, true);
  assert.equal(ms.holdWithTarget(bodySel("abc", 0, 3), TARGET, fakeRange()).ok, true);
  assert.equal(ms.undo(), true);
  ms.clear();
  assert.deepEqual(seen, [1, 1, 1, 0]);
  seen.length = 0;
  assert.equal(ms.holdWithTarget(regionSel(), TARGET).ok, true);
  ms.dispose();
  assert.deepEqual(seen, [1, 0]);
});
