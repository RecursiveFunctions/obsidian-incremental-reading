import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { joinSelectionTexts, pageLabel, pdfCropStem } from "../src/ir/pdf-canvas";
import { pdfMarksBySourcePath } from "../src/ir/pdf-marks";
import {
  PDF_MARK_LAYER_CLASS,
  PdfHighlightPainter,
  paintOverlayRects,
  paintPdfView,
} from "../src/ir/pdf-decorations";
import {
  PDF_RECT_MODE_CLASS,
  startPdfRectSelect,
} from "../src/ir/pdf-rect-select";
import { buildPdfExtractEvent, buildExtractEvent } from "../src/ir/extract";
import { findExtractRange } from "../src/ir/extract-range";
import type { IrElement } from "../src/ir/model";
import type { ElementId, EventId, DeviceId } from "../src/ir/ids";
import type { App } from "obsidian";

test("joinSelectionTexts / pageLabel / pdfCropStem", () => {
  assert.equal(joinSelectionTexts([" a ", "", "b"]), "a\n\nb");
  assert.equal(pageLabel([]), "");
  assert.equal(pageLabel([3]), "p. 3");
  assert.equal(pageLabel([5, 3, 5]), "pp. 3, 5");
  assert.equal(pdfCropStem("Papers/My: Paper.pdf", 4), "My Paper p4");
});

const ids = (n: string) => ({
  parentId: "el_p" as ElementId,
  priority: 50,
  elementId: `el_${n}` as ElementId,
  eventId: `ev_${n}` as EventId,
  device: "dev_t" as DeviceId,
  lamport: 1,
  now: 1,
});

test("multi-segment PDF extract paints one mark per segment; rect-only paints its region", () => {
  const multi = buildPdfExtractEvent({
    ...ids("m"),
    sourcePath: "a.pdf",
    text: "one\n\ntwo",
    pdf: {
      page: 2,
      selection: [1, 0, 2, 3],
      segments: [
        { page: 2, selection: [1, 0, 2, 3] },
        { page: 4, selection: [7, 1, 7, 9] },
      ],
    },
  }).payload.element as IrElement;
  const crop = buildPdfExtractEvent({
    ...ids("c"),
    sourcePath: "a.pdf",
    text: "![[a p3.png]]",
    pdf: { page: 3, selection: [0, 0, 0, 0], rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.2 } },
  }).payload.element as IrElement;
  assert.deepEqual(multi.anchor?.pdf?.segments?.length, 2);
  assert.deepEqual(crop.anchor?.pdf?.rect, { x: 0.1, y: 0.1, w: 0.5, h: 0.2 });
  const marks = pdfMarksBySourcePath([multi, crop]);
  const a = marks.get("a.pdf") ?? [];
  assert.equal(a.length, 3);
  assert.deepEqual(a.map((m) => m.page), [2, 4, 3]);
  assert.deepEqual(a[2]?.rect, { x: 0.1, y: 0.1, w: 0.5, h: 0.2 });
});

test("buildExtractEvent textOverride keeps the anchor on the first span", () => {
  const src = "alpha beta gamma delta";
  const el = buildExtractEvent({
    ...ids("t"),
    sourcePath: "n.md",
    sourceText: src,
    selStart: 0,
    selEnd: 5,
    textOverride: "alpha\n\ngamma",
  }).payload.element as IrElement;
  assert.equal(el.text, "alpha\n\ngamma");
  assert.equal(el.anchor?.quote.exact, "alpha");
  assert.deepEqual(findExtractRange(el, src), { start: 0, end: 5 });
});

test("joinSelectionTexts uses the given separator between text spans", () => {
  assert.equal(joinSelectionTexts(["a", "b"], "{...} "), "a{...} b");
  assert.equal(joinSelectionTexts(["a", "b"], " {...} "), "a {...} b");
  assert.equal(joinSelectionTexts(["a", "b", "c"], " "), "a b c");
  assert.equal(joinSelectionTexts([" a ", "", "b"], "\n{...} "), "a\n{...} b");
});

// --- Minimal DOM fake for exercising the PDF decoration renderer in Node ---

class FakeNode {
  tagName: string;
  className = "";
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  ownerDocument: FakeDoc;
  private rect: { left: number; top: number; width: number; height: number; x: number; y: number };

  constructor(
    doc: FakeDoc,
    tag = "DIV",
    rect = { left: 0, top: 0, width: 500, height: 800, x: 0, y: 0 },
  ) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    this.rect = rect;
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get classList() {
    return {
      contains: (cls: string) => this.className.split(/\s+/).includes(cls),
    };
  }

  setRect(r: { left: number; top: number; width: number; height: number }) {
    this.rect = { ...r, x: r.left, y: r.top };
  }

  getBoundingClientRect() {
    return this.rect;
  }

  getAttribute(name: string): string | null {
    return name in this.attributes ? this.attributes[name]! : null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  appendChild(child: FakeNode): FakeNode {
    child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
    child.remove();
    child.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx === -1) this.children.push(child);
    else this.children.splice(idx, 0, child);
    return child;
  }

  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  matchesSimple(sel: string): boolean {
    if (sel === "[data-idx]") return this.dataset.idx !== undefined;
    if (sel === ".page[data-page-number]") {
      return this.classList.contains("page") && this.getAttribute("data-page-number") !== null;
    }
    if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
    return this.tagName === sel.toUpperCase();
  }

  querySelectorAll(selector: string): FakeNode[] {
    if (selector.startsWith(":scope > ")) {
      const simple = selector.slice(":scope > ".length);
      return this.children.filter((c) => c.matchesSimple(simple));
    }
    const out: FakeNode[] = [];
    const walk = (n: FakeNode) => {
      for (const c of n.children) {
        if (c.matchesSimple(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): FakeNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class FakeDoc {
  root = new FakeNode(this, "BODY");
  createElement(tag: string): FakeNode {
    return new FakeNode(this, tag);
  }
  createTreeWalker() {
    return { nextNode: () => null };
  }
  querySelectorAll(selector: string): FakeNode[] {
    return this.root.querySelectorAll(selector);
  }
}

function makePdfPage(
  doc: FakeDoc,
  pageNumber: number,
  opts?: {
    withTextLayer?: boolean;
    textLayerBox?: { left: number; top: number; width: number; height: number };
    textItems?: Array<{ idx: number; box: { left: number; top: number; width: number; height: number } }>;
  },
) {
  const page = doc.createElement("div");
  page.className = "page";
  page.setAttribute("data-page-number", String(pageNumber));
  if (opts?.withTextLayer !== false) {
    const tl = doc.createElement("div");
    tl.className = "textLayer";
    if (opts?.textLayerBox) tl.setRect(opts.textLayerBox);
    for (const item of opts?.textItems ?? []) {
      const span = doc.createElement("span");
      span.dataset.idx = String(item.idx);
      span.setRect(item.box);
      tl.appendChild(span);
    }
    page.appendChild(tl);
  }
  return page;
}

function withFakeGlobals<T>(doc: FakeDoc, fn: () => T): T {
  const g = globalThis as Record<string, unknown>;
  const prevDoc = g.document;
  const prevNF = g.NodeFilter;
  const prevWin = g.window;
  const prevCanvas = g.HTMLCanvasElement;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  g.document = doc;
  g.NodeFilter = { SHOW_TEXT: 4 };
  g.HTMLCanvasElement = class {};
  g.window = {
    setTimeout: (cb: () => void, ms: number) => {
      const id = setTimeout(cb, ms);
      timers.add(id);
      return id;
    },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => {
      timers.delete(id);
      clearTimeout(id);
    },
  };
  try {
    return fn();
  } finally {
    for (const id of timers) clearTimeout(id);
    g.document = prevDoc;
    g.NodeFilter = prevNF;
    g.window = prevWin;
    g.HTMLCanvasElement = prevCanvas;
  }
}

test("paintPdfView renders region-only page with exact percentages, focus class, aria-hidden, and zero phantom item-0 highlight", () => {
  const doc = new FakeDoc();
  const container = doc.createElement("div");
  const page3 = makePdfPage(doc, 3, {
    textItems: [
      { idx: 0, box: { left: 10, top: 10, width: 100, height: 20 } },
    ],
  });
  container.appendChild(page3);
  doc.root.appendChild(container);

  const crop = buildPdfExtractEvent({
    ...ids("crop"),
    sourcePath: "a.pdf",
    text: "![[a p3.png]]",
    pdf: { page: 3, selection: [0, 0, 0, 0], rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 } },
  }).payload.element as IrElement;
  const marks = pdfMarksBySourcePath([crop]).get("a.pdf") ?? [];
  const view = { getViewType: () => "pdf", contentEl: container };

  withFakeGlobals(doc, () => {
    paintPdfView(view, marks, null);
    const layers = page3.querySelectorAll(`:scope > .${PDF_MARK_LAYER_CLASS}`);
    assert.equal(layers.length, 1);
    const layer = layers[0]!;
    assert.equal(layer.getAttribute("aria-hidden"), "true");
    // Inserted before .textLayer
    assert.equal(page3.children[0], layer);
    assert.equal(layer.children.length, 1, "must paint only the region, no phantom item-0 highlight");
    const box = layer.children[0]!;
    assert.equal(box.className, "ir-pdf-mark ir-pdf-mark--region");
    assert.equal(box.style.left, "10%");
    assert.equal(box.style.top, "20%");
    assert.equal(box.style.width, "50%");
    assert.equal(box.style.height, "30%");

    // Focused state
    paintPdfView(view, marks, "el_crop");
    const focusedLayer = page3.querySelector(`:scope > .${PDF_MARK_LAYER_CLASS}`)!;
    assert.equal(focusedLayer.children.length, 1);
    assert.equal(
      focusedLayer.children[0]!.className,
      "ir-pdf-mark ir-pdf-mark--region ir-pdf-mark--focus",
    );
  });
});

test("paintPdfView renders mixed text+region page with independent focus, no phantom item-0, and no double-paint when rect+rects coexist", () => {
  const doc = new FakeDoc();
  const container = doc.createElement("div");
  const page2 = makePdfPage(doc, 2, {
    textLayerBox: { left: 0, top: 0, width: 400, height: 800 },
    textItems: [
      { idx: 0, box: { left: 20, top: 20, width: 100, height: 20 } },
      { idx: 1, box: { left: 40, top: 80, width: 200, height: 40 } },
    ],
  });
  const page5 = makePdfPage(doc, 5, { withTextLayer: false });
  container.appendChild(page2);
  container.appendChild(page5);
  doc.root.appendChild(container);

  const mixed = buildPdfExtractEvent({
    ...ids("mix"),
    sourcePath: "a.pdf",
    text: "quote\n\n![[r1.png]]\n\n![[r2.png]]",
    pdf: {
      page: 2,
      selection: [1, 0, 1, 5],
      rect: { x: 0.9, y: 0.9, w: 0.05, h: 0.05 }, // fallback; rects is authoritative
      rects: [
        { page: 2, rect: { x: 0.25, y: 0.5, w: 0.4, h: 0.2 } },
        { page: 5, rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.25 } },
      ],
    },
  }).payload.element as IrElement;
  const siblingText = buildPdfExtractEvent({
    ...ids("sib"),
    sourcePath: "a.pdf",
    text: "other",
    pdf: { page: 2, selection: [1, 0, 1, 3] },
  }).payload.element as IrElement;

  const marks = pdfMarksBySourcePath([mixed, siblingText]).get("a.pdf") ?? [];
  const view = { getViewType: () => "pdf", contentEl: container };

  withFakeGlobals(doc, () => {
    paintPdfView(view, marks, "el_mix");
    // Page 2: 2 text marks on item 1 (el_mix focused, el_sib unfocused) + 1 region mark (el_mix focused); ZERO on item 0
    const p2Layer = page2.querySelector(`:scope > .${PDF_MARK_LAYER_CLASS}`)!;
    assert.equal(p2Layer.children.length, 3);
    const textDivs = p2Layer.children.filter((c) => !c.classList.contains("ir-pdf-mark--region"));
    const regionDivs = p2Layer.children.filter((c) => c.classList.contains("ir-pdf-mark--region"));
    assert.equal(textDivs.length, 2);
    assert.equal(textDivs.filter((c) => c.classList.contains("ir-pdf-mark--focus")).length, 1);
    assert.equal(textDivs[0]!.style.left, "10%");
    assert.equal(textDivs[0]!.style.top, "10%");
    assert.equal(regionDivs.length, 1, "must not double-paint fallback rect when rects is present");
    assert.equal(regionDivs[0]!.className, "ir-pdf-mark ir-pdf-mark--region ir-pdf-mark--focus");
    assert.equal(regionDivs[0]!.style.left, "25%");
    assert.equal(regionDivs[0]!.style.top, "50%");
    assert.equal(regionDivs[0]!.style.width, "40%");
    assert.equal(regionDivs[0]!.style.height, "20%");

    // Page 5 (no .textLayer yet): region still paints directly from normalized fractions
    const p5Layer = page5.querySelector(`:scope > .${PDF_MARK_LAYER_CLASS}`)!;
    assert.equal(p5Layer.children.length, 1);
    assert.equal(p5Layer.children[0]!.style.left, "10%");
    assert.equal(p5Layer.children[0]!.style.height, "25%");
  });
});

test("paintOverlayRects paints region fractions even when mixed pageBox is 0x0 and skips empty layers on malformed fractions", () => {
  const doc = new FakeDoc();
  const page = makePdfPage(doc, 1, {
    textLayerBox: { left: 0, top: 0, width: 0, height: 0 },
  });

  withFakeGlobals(doc, () => {
    // Mixed DOM rect + fraction rect on a 0x0 hidden page: region must still paint
    paintOverlayRects(page as unknown as HTMLElement, [
      {
        rect: { left: 10, top: 10, width: 50, height: 20 } as DOMRect,
        focus: false,
      },
      {
        fraction: { x: 0.2, y: 0.3, w: 0.4, h: 0.25 },
        focus: false,
        region: true,
      },
    ]);
    const layer = page.querySelector(`:scope > .${PDF_MARK_LAYER_CLASS}`);
    assert.ok(layer, "region fraction must still render when pageBox is 0x0");
    assert.equal(layer!.children.length, 1);
    assert.equal(layer!.children[0]!.style.left, "20%");

    // All malformed fractions: must NOT leave an empty .ir-pdf-mark-layer in the DOM
    paintOverlayRects(page as unknown as HTMLElement, [
      { fraction: { x: -0.1, y: 0.1, w: 0.3, h: 0.2 }, focus: false, region: true },
      { fraction: { x: 0.8, y: 0.1, w: 0.5, h: 0.2 }, focus: false, region: true },
      { fraction: { x: 0.1, y: 0.1, w: 0, h: 0.2 }, focus: false, region: true },
    ]);
    assert.equal(
      page.querySelectorAll(`:scope > .${PDF_MARK_LAYER_CLASS}`).length,
      0,
      "malformed-only rects must not append an empty overlay layer",
    );
  });
});

test("PdfHighlightPainter repaints committed + held regions on page rerender without duplicates and dispose() cleans up", () => {
  const doc = new FakeDoc();
  const container = doc.createElement("div");
  const page = makePdfPage(doc, 2, { withTextLayer: false });
  container.appendChild(page);
  doc.root.appendChild(container);

  const listeners = new Map<string, Set<() => void>>();
  const eventBus = {
    on: (name: string, cb: () => void) => {
      const set = listeners.get(name) ?? new Set();
      set.add(cb);
      listeners.set(name, set);
    },
    off: (name: string, cb: () => void) => {
      listeners.get(name)?.delete(cb);
    },
  };
  const view = {
    getViewType: () => "pdf",
    file: { path: "Papers/a.pdf" },
    contentEl: container,
    viewer: { child: { file: { path: "Papers/a.pdf" }, pdfViewer: { eventBus } } },
  };
  const app = {
    workspace: { getLeavesOfType: (t: string) => (t === "pdf" ? [{ view }] : []) },
  } as unknown as App;

  const marks = new Map([
    [
      "Papers/a.pdf",
      [
        {
          elementId: "el_r",
          page: 2,
          selection: [0, 0, 0, 0] as [number, number, number, number],
          rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
        },
      ],
    ],
  ]);

  withFakeGlobals(doc, () => {
    const painter = new PdfHighlightPainter(app);
    painter.setHeldRegionProvider(() => [
      {
        kind: "region",
        sourcePath: "Papers/a.pdf",
        png: new ArrayBuffer(4),
        nameHint: "a p2.png",
        page: 2,
        rect: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 },
      },
    ]);
    painter.refresh(marks, null);

    // Simulate pdf.js virtualizing/re-rendering page 2 multiple times
    for (const cb of listeners.get("pagerendered") ?? []) cb();
    for (const cb of listeners.get("textlayerrendered") ?? []) cb();

    assert.equal(page.querySelectorAll(`:scope > .${PDF_MARK_LAYER_CLASS}`).length, 1);
    assert.equal(page.querySelectorAll(".ir-pdf-mark--region").length, 1);
    assert.equal(page.querySelectorAll(".ir-pdf-held-region").length, 1);

    // Dispose must detach listeners and remove painted committed overlay layers
    painter.dispose();
    assert.equal(listeners.get("pagerendered")?.size ?? 0, 0);
    assert.equal(listeners.get("textlayerrendered")?.size ?? 0, 0);
    assert.equal(page.querySelectorAll(`:scope > .${PDF_MARK_LAYER_CLASS}`).length, 0);
  });
});

test("startPdfRectSelect paints clamped drag preview (.ir-pdf-rect-box), avoids duplicate overlays, and cleans up on done/cancel", () => {
  type Handler = (evt: Record<string, unknown>) => void;
  class DragEl extends FakeNode {
    private classes = new Set<string>();
    private handlers = new Map<string, Set<Handler>>();
    override get classList() {
      return {
        add: (c: string) => {
          this.classes.add(c);
          this.className = Array.from(this.classes).join(" ");
        },
        remove: (c: string) => {
          this.classes.delete(c);
          this.className = Array.from(this.classes).join(" ");
        },
        contains: (c: string) => this.classes.has(c) || this.className.split(/\s+/).includes(c),
      };
    }
    createDiv(opts?: { cls?: string }) {
      const d = new DragEl(this.ownerDocument, "DIV");
      if (opts?.cls) d.classList.add(opts.cls);
      this.appendChild(d);
      return d;
    }
    closest(sel: string): DragEl | null {
      let cur: FakeNode | null = this;
      while (cur) {
        if (cur.matchesSimple(sel)) return cur as DragEl;
        cur = cur.parentNode;
      }
      return null;
    }
    addEventListener(type: string, fn: Handler) {
      const set = this.handlers.get(type) ?? new Set();
      set.add(fn);
      this.handlers.set(type, set);
    }
    removeEventListener(type: string, fn: Handler) {
      this.handlers.get(type)?.delete(fn);
    }
    dispatch(type: string, evt: Record<string, unknown>) {
      for (const fn of Array.from(this.handlers.get(type) ?? [])) fn(evt);
    }
    listenerCount(type: string) {
      return this.handlers.get(type)?.size ?? 0;
    }
  }
  class DragDoc extends FakeDoc {
    private handlers = new Map<string, Set<Handler>>();
    addEventListener(type: string, fn: Handler) {
      const set = this.handlers.get(type) ?? new Set();
      set.add(fn);
      this.handlers.set(type, set);
    }
    removeEventListener(type: string, fn: Handler) {
      this.handlers.get(type)?.delete(fn);
    }
    dispatch(type: string, evt: Record<string, unknown>) {
      for (const fn of Array.from(this.handlers.get(type) ?? [])) fn(evt);
    }
    listenerCount(type: string) {
      return this.handlers.get(type)?.size ?? 0;
    }
  }

  const doc = new DragDoc();
  const container = new DragEl(doc, "DIV");
  const page = new DragEl(doc, "DIV", { left: 100, top: 200, width: 400, height: 500, x: 100, y: 200 });
  page.classList.add("page");
  page.setAttribute("data-page-number", "3");
  const canvas = new DragEl(doc, "CANVAS", { left: 100, top: 200, width: 400, height: 500, x: 100, y: 200 });
  page.appendChild(canvas);
  container.appendChild(page);

  let doneRect: { x: number; y: number; w: number; h: number } | null = null;
  let cancelled = 0;

  withFakeGlobals(doc, () => {
    const cancel = startPdfRectSelect(container as unknown as HTMLElement, {
      onDone: (_p, r) => {
        doneRect = r;
      },
      onCancel: () => {
        cancelled++;
      },
    });
    assert.equal(container.classList.contains(PDF_RECT_MODE_CLASS), true);

    const noop = () => {};
    // Fire mousedown twice (simulating missed mouseup): must not leak two overlays
    container.dispatch("mousedown", { button: 0, target: canvas, clientX: 140, clientY: 250, preventDefault: noop, stopPropagation: noop });
    container.dispatch("mousedown", { button: 0, target: canvas, clientX: 140, clientY: 250, preventDefault: noop, stopPropagation: noop });
    assert.equal(page.querySelectorAll(".ir-pdf-rect-overlay").length, 1);
    const overlay = page.querySelector(".ir-pdf-rect-overlay")!;
    assert.equal(overlay.getAttribute("aria-hidden"), "true");
    const box = overlay.querySelector(".ir-pdf-rect-box")!;

    // Drag outside the page bounds (past left/bottom): preview box must clamp to [0%, 100%]
    doc.dispatch("mousemove", { clientX: 600, clientY: 900, preventDefault: noop });
    assert.equal(box.style.left, "10%");
    assert.equal(box.style.top, "10%");
    assert.equal(box.style.width, "90%");
    assert.equal(box.style.height, "90%");

    doc.dispatch("mouseup", { clientX: 340, clientY: 450, preventDefault: noop, stopPropagation: noop });
    assert.ok(doneRect);
    assert.equal(Number(doneRect!.x.toFixed(4)), 0.1);
    assert.equal(Number(doneRect!.y.toFixed(4)), 0.1);
    assert.equal(Number(doneRect!.w.toFixed(4)), 0.5);
    assert.equal(Number(doneRect!.h.toFixed(4)), 0.4);
    // Cleanup verified
    assert.equal(container.classList.contains(PDF_RECT_MODE_CLASS), false);
    assert.equal(page.querySelectorAll(".ir-pdf-rect-overlay").length, 0);
    assert.equal(container.listenerCount("mousedown"), 0);
    assert.equal(doc.listenerCount("mousemove"), 0);
    assert.equal(doc.listenerCount("mouseup"), 0);
    assert.equal(doc.listenerCount("keydown"), 0);
    assert.equal(cancelled, 0);
    cancel(); // idempotent

    // Escape mid-drag cancels cleanly and removes overlay + listeners
    startPdfRectSelect(container as unknown as HTMLElement, {
      onDone: () => assert.fail("Escape must not invoke onDone"),
      onCancel: () => {
        cancelled++;
      },
    });
    container.dispatch("mousedown", { button: 0, target: canvas, clientX: 140, clientY: 250, preventDefault: noop, stopPropagation: noop });
    assert.equal(page.querySelectorAll(".ir-pdf-rect-overlay").length, 1);
    doc.dispatch("keydown", { key: "Escape" });
    assert.equal(cancelled, 1);
    assert.equal(container.classList.contains(PDF_RECT_MODE_CLASS), false);
    assert.equal(page.querySelectorAll(".ir-pdf-rect-overlay").length, 0);
    assert.equal(container.listenerCount("mousedown"), 0);
    assert.equal(doc.listenerCount("keydown"), 0);
  });
});

test("styles.css defines distinct Obsidian theme-variable states for drag accent, held orange, committed yellow, and focus", () => {
  const css = readFileSync(join(process.cwd(), "styles.css"), "utf8");
  const ruleBody = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = Array.from(
      css.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "g")),
    );
    assert.ok(matches.length > 0, `missing CSS rule for ${selector}`);
    return matches[matches.length - 1]![1]!;
  };

  // 1. Active drag box: accent theme variable
  const dragBox = ruleBody(".ir-pdf-rect-box");
  assert.match(dragBox, /border:.*var\(--interactive-accent\)/);
  assert.match(dragBox, /background:\s*var\(--interactive-accent\)/);

  // 2. Held region/text in cart: orange theme variable
  const held = ruleBody(".ir-pdf-held-rect");
  assert.match(held, /background:\s*var\(--color-orange/);

  // 3. Committed region: yellow theme variable + inset outline (does not expand box)
  const region = ruleBody(".ir-pdf-mark--region");
  assert.match(region, /background:\s*var\(--color-yellow/);
  assert.match(region, /box-shadow:\s*inset\b/);

  // 4. Focused committed region: accent inset outline
  const regionFocus = ruleBody(".ir-pdf-mark--region.ir-pdf-mark--focus");
  assert.match(regionFocus, /box-shadow:\s*inset\b[\s\S]*var\(--text-accent\)/);
});
