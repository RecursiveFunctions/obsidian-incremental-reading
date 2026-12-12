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
import {
  MultiSelectController,
  paintHeldPdfRegionOverlays,
} from "../src/ir/multi-select-dom";
import type { CartTarget, HeldSelection } from "../src/ir/multi-select";
import type { App } from "obsidian";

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

test("paintHeldPdfRegionOverlays paints orange regions across pages, preserves text-held rects, sets aria-hidden, and cleans popout windows", () => {
  class MiniEl {
    className = "";
    style: Record<string, string> = {};
    attributes: Record<string, string> = {};
    children: MiniEl[] = [];
    parentNode: MiniEl | null = null;
    constructor(public ownerDocument: MiniDoc) {}
    get childElementCount() {
      return this.children.length;
    }
    getAttribute(k: string) {
      return k in this.attributes ? this.attributes[k]! : null;
    }
    setAttribute(k: string, v: string) {
      this.attributes[k] = v;
    }
    appendChild(c: MiniEl) {
      c.remove();
      c.parentNode = this;
      this.children.push(c);
      return c;
    }
    insertBefore(c: MiniEl, ref: MiniEl | null) {
      c.remove();
      c.parentNode = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i === -1) this.children.push(c);
      else this.children.splice(i, 0, c);
      return c;
    }
    remove() {
      if (!this.parentNode) return;
      const i = this.parentNode.children.indexOf(this);
      if (i !== -1) this.parentNode.children.splice(i, 1);
      this.parentNode = null;
    }
    matches(sel: string) {
      if (sel === ".page[data-page-number]") {
        return this.className.split(/\s+/).includes("page") && this.getAttribute("data-page-number") !== null;
      }
      if (sel.startsWith(".")) return this.className.split(/\s+/).includes(sel.slice(1));
      return false;
    }
    querySelectorAll(sel: string): MiniEl[] {
      if (sel.startsWith(":scope > ")) {
        const s = sel.slice(":scope > ".length);
        return this.children.filter((c) => c.matches(s));
      }
      const out: MiniEl[] = [];
      const walk = (n: MiniEl) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel: string): MiniEl | null {
      return this.querySelectorAll(sel)[0] ?? null;
    }
  }
  class MiniDoc {
    root = new MiniEl(this);
    created = 0;
    createElement(_tag: string) {
      this.created++;
      return new MiniEl(this);
    }
    querySelectorAll(sel: string) {
      return this.root.querySelectorAll(sel);
    }
  }

  // Separate popout document distinct from global `document`
  const popoutDoc = new MiniDoc();
  const container = popoutDoc.createElement("div");
  const page2 = popoutDoc.createElement("div");
  page2.className = "page";
  page2.setAttribute("data-page-number", "2");
  const tl = popoutDoc.createElement("div");
  tl.className = "textLayer";
  // Pre-existing text-held layer & rect on page 2
  const existingLayer = popoutDoc.createElement("div");
  existingLayer.className = "ir-pdf-held-layer";
  const textHeld = popoutDoc.createElement("div");
  textHeld.className = "ir-pdf-held-rect";
  existingLayer.appendChild(textHeld);
  page2.appendChild(existingLayer);
  page2.appendChild(tl);

  const page4 = popoutDoc.createElement("div");
  page4.className = "page";
  page4.setAttribute("data-page-number", "4");
  const tl4 = popoutDoc.createElement("div");
  tl4.className = "textLayer";
  page4.appendChild(tl4);

  container.appendChild(page2);
  container.appendChild(page4);
  popoutDoc.root.appendChild(container);

  const app = {
    workspace: {
      getLeavesOfType: (t: string) =>
        t === "pdf"
          ? [
              {
                view: {
                  getViewType: () => "pdf",
                  file: { path: "Papers/a.pdf" },
                  contentEl: container,
                },
              },
            ]
          : [],
    },
  } as unknown as App;

  const heldItems: HeldSelection[] = [
    {
      kind: "region",
      sourcePath: "Papers/a.pdf",
      png: new ArrayBuffer(4),
      nameHint: "r1.png",
      page: 2,
      rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
    },
    {
      kind: "region",
      sourcePath: "Papers/a.pdf",
      png: new ArrayBuffer(4),
      nameHint: "r2.png",
      page: 4,
      rect: { x: 0.5, y: 0.1, w: 0.25, h: 0.2 },
    },
  ];

  // Paint twice: must not duplicate nodes in popout window
  paintHeldPdfRegionOverlays(app, heldItems);
  paintHeldPdfRegionOverlays(app, heldItems);

  assert.equal(page2.querySelectorAll(".ir-pdf-held-rect").length, 2, "keeps text-held rect + 1 region rect");
  assert.equal(page2.querySelectorAll(".ir-pdf-held-region").length, 1, "no duplicate region rect in popout");
  const p4Layer = page4.querySelector(":scope > .ir-pdf-held-layer");
  assert.ok(p4Layer, "page 4 created held layer in popout ownerDocument");
  assert.equal(p4Layer!.ownerDocument, popoutDoc);
  assert.equal(p4Layer!.getAttribute("aria-hidden"), "true");
  assert.equal(page4.children[0], p4Layer, "inserted before .textLayer");
  const p4Rect = p4Layer!.children[0]!;
  assert.equal(p4Rect.className, "ir-pdf-held-rect ir-pdf-held-region");
  assert.equal(p4Rect.style.left, "50%");
  assert.equal(p4Rect.style.top, "10%");
  assert.equal(p4Rect.style.width, "25%");
  assert.equal(p4Rect.style.height, "20%");

  // Clear: must remove region rects in popout AND empty page 4 layer, while preserving page 2's text-held rect
  paintHeldPdfRegionOverlays(app, []);
  assert.equal(page2.querySelectorAll(".ir-pdf-held-region").length, 0);
  assert.equal(page2.querySelectorAll(".ir-pdf-held-rect").length, 1, "text-held rect preserved");
  assert.equal(page4.querySelectorAll(":scope > .ir-pdf-held-layer").length, 0, "empty popout layer removed");
});
