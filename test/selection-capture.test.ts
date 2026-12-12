import { test } from "node:test";
import assert from "node:assert/strict";
import type { ElementId } from "../src/ir/ids";
import {
  SelectionSnapshotStore,
  captureFromEditor,
  captureFromExternalView,
  captureFromPdf,
  captureFromRenderedDom,
  captureFromReview,
  computeBufferRevision,
} from "../src/ir/selection-capture";

interface FakeNode {
  nodeType: number;
  tagName?: string;
  textContent: string | null;
  length?: number;
  parentNode: FakeNode | null;
  childNodes: FakeNode[];
  classList?: { contains: (cls: string) => boolean };
  getAttribute?: (name: string) => string | null;
}

function makeText(text: string): FakeNode {
  return {
    nodeType: 3,
    textContent: text,
    length: text.length,
    parentNode: null,
    childNodes: [],
  };
}

function makeEl(
  tagName: string,
  classes: string[],
  children: FakeNode[],
  attrs: Record<string, string> = {},
): FakeNode {
  const cls = new Set(classes);
  const el: FakeNode = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    textContent: children.map((c) => c.textContent ?? "").join(""),
    parentNode: null,
    childNodes: children,
    classList: { contains: (name: string) => cls.has(name) },
    getAttribute: (name: string) => attrs[name] ?? null,
  };
  for (const child of children) child.parentNode = el;
  return el;
}

test("captureFromEditor captures immutable unsaved buffer, offsets, revision, and survives subsequent buffer edits", () => {
  const unsaved = "Alpha beta gamma delta.";
  const res = captureFromEditor({
    operationId: "op_ed_1",
    action: "extract",
    surface: "markdown-source",
    sourcePath: "Notes/Topic.md",
    rawBuffer: unsaved,
    fromOffset: 6,
    toOffset: 16,
    now: 1700000000000,
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.capture.operationId, "op_ed_1");
  assert.equal(res.capture.action, "extract");
  assert.equal(res.capture.surface, "markdown-source");
  assert.equal(res.capture.capturedText, "beta gamma");
  assert.equal(res.capture.rawSnapshot, unsaved);
  assert.equal(res.capture.editorRevision, computeBufferRevision(unsaved));
  assert.deepEqual(res.capture.editorOffsets, { from: 6, to: 16 });
  assert.equal(res.capture.writableSource, true);
  assert.notEqual(
    res.capture.editorRevision,
    computeBufferRevision("Alpha beta gamma delta!"),
  );

  // Empty or collapsed selection yields typed NoSelectionResult
  const collapsed = captureFromEditor({
    operationId: "op_ed_2",
    action: "cloze",
    surface: "markdown-live-preview",
    sourcePath: "Notes/Topic.md",
    rawBuffer: unsaved,
    fromOffset: 5,
    toOffset: 5,
    now: 1700000000001,
  });
  assert.equal(collapsed.ok, false);
  if (collapsed.ok) return;
  assert.equal(collapsed.reason, "collapsed-selection");
});

test("captureFromRenderedDom synchronously clones Range, records DOM classification and context, and survives live Range collapse", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const before = makeText("Prefix context ");
    const target = makeText("important claim");
    const after = makeText(" suffix context.");
    const embedP = makeEl("P", [], [before, target, after]);
    const embed = makeEl("DIV", ["internal-embed", "markdown-embed"], [embedP], {
      src: "Embedded/Source.md",
    });
    const root = makeEl("DIV", ["markdown-preview-view"], [embed]);

    let collapsed = false;
    const liveRange = {
      startContainer: target,
      startOffset: 0,
      endContainer: target,
      endOffset: "important claim".length,
      toString: () => (collapsed ? "" : "important claim"),
      cloneRange() {
        return {
          startContainer: this.startContainer,
          startOffset: this.startOffset,
          endContainer: this.endContainer,
          endOffset: this.endOffset,
          toString: () => "important claim",
        };
      },
    } as unknown as Range;

    const res = captureFromRenderedDom({
      operationId: "op_dom_1",
      action: "extract",
      surface: "markdown-reading",
      sourcePath: "Notes/Host.md",
      root: root as unknown as HTMLElement,
      range: liveRange,
      rawSnapshot: "Host note text with important claim.",
      now: 1700000001000,
    });

    // Mutate/collapse live selection immediately after capture
    collapsed = true;

    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.capture.capturedText, "important claim");
    assert.equal(res.capture.domClassification?.kind, "transclusion");
    assert.equal(res.capture.transclusionSourcePath, "Embedded/Source.md");
    assert.equal(res.capture.clonedRange?.toString(), "important claim");
    assert.ok(res.capture.renderedContext?.left.includes("Prefix context"));
    assert.ok(res.capture.renderedContext?.right.includes("suffix context"));
    assert.equal(res.capture.writableSource, false);
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("captureFromReview binds slotId, renderGeneration, surface, and immutable rawSnapshot", () => {
  const res = captureFromReview({
    operationId: "op_rev_1",
    action: "cloze",
    surface: "review-body",
    slotId: "el_card_1" as ElementId,
    renderGeneration: 7,
    sourceElementId: "el_card_1" as ElementId,
    sourcePath: "Notes/Origin.md",
    selectedText: "mitochondria",
    rawSnapshot: "The mitochondria is the powerhouse.",
    offsets: { from: 4, to: 16 },
    now: 1700000002000,
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.capture.slotId, "el_card_1");
  assert.equal(res.capture.renderGeneration, 7);
  assert.equal(res.capture.surface, "review-body");
  assert.equal(res.capture.capturedText, "mitochondria");
  assert.deepEqual(res.capture.editorOffsets, { from: 4, to: 16 });
  assert.equal(res.capture.editorRevision, computeBufferRevision("The mitochondria is the powerhouse."));
});

test("captureFromPdf handles text-layer selector, validated region, and OCR-without-coordinates", () => {
  const textSel = captureFromPdf({
    operationId: "op_pdf_1",
    action: "extract",
    surface: "pdf-text",
    sourcePath: "Papers/Attention.pdf",
    selectedText: "Scaled dot-product attention",
    selector: { page: 4, selection: [12, 0, 14, 9] },
    now: 1700000003000,
  });
  assert.equal(textSel.ok, true);
  if (textSel.ok) {
    assert.equal(textSel.capture.pdf?.page, 4);
    assert.deepEqual(textSel.capture.pdf?.selection, [12, 0, 14, 9]);
  }

  const ocrNoCoords = captureFromPdf({
    operationId: "op_pdf_2",
    action: "extract",
    surface: "pdf-text",
    sourcePath: "Papers/Scan.pdf",
    selectedText: "OCR paragraph without text-layer offsets",
    pageHint: 9,
    now: 1700000003001,
  });
  assert.equal(ocrNoCoords.ok, true);
  if (ocrNoCoords.ok) {
    assert.equal(ocrNoCoords.capture.pdf, undefined);
    assert.equal(ocrNoCoords.capture.pdfPageHint, 9);
    assert.equal(ocrNoCoords.capture.capturedText, "OCR paragraph without text-layer offsets");
  }

  const badRegion = captureFromPdf({
    operationId: "op_pdf_3",
    action: "extract",
    surface: "pdf-region",
    sourcePath: "Papers/Scan.pdf",
    selectedText: "",
    selector: { page: 0, selection: [0, 0, 0, 0], rect: { x: -1, y: 0, w: 0.5, h: 0.5 } },
    now: 1700000003002,
  });
  assert.equal(badRegion.ok, false);
  if (!badRegion.ok) {
    assert.equal(badRegion.reason, "image-only-no-ocr");
  }
});

test("captureFromExternalView captures readable text and classifies cross-origin/canvas unreadable states", () => {
  const readable = captureFromExternalView({
    operationId: "op_ext_1",
    action: "extract",
    selectedText: "  Dataview rendered row  ",
    sourcePath: "Dashboards/Index.md",
    now: 1700000004000,
  });
  assert.equal(readable.ok, true);
  if (readable.ok) {
    assert.equal(readable.capture.surface, "rendered-external");
    assert.equal(readable.capture.capturedText, "Dataview rendered row");
  }

  const iframeBlocked = captureFromExternalView({
    operationId: "op_ext_2",
    action: "cloze",
    selectedText: "",
    unreadableKind: "cross-origin-iframe",
    now: 1700000004001,
  });
  assert.equal(iframeBlocked.ok, false);
  if (!iframeBlocked.ok) {
    assert.equal(iframeBlocked.reason, "cross-origin-unreadable");
  }

  const canvasBlocked = captureFromExternalView({
    operationId: "op_ext_3",
    action: "extract",
    selectedText: "",
    unreadableKind: "canvas",
    now: 1700000004002,
  });
  assert.equal(canvasBlocked.ok, false);
  if (!canvasBlocked.ok) {
    assert.equal(canvasBlocked.reason, "canvas-unreadable");
  }
});

test("SelectionSnapshotStore retains immutable captures across focus loss and expires stale entries", () => {
  const store = new SelectionSnapshotStore(5_000);
  const capRes = captureFromEditor({
    operationId: "op_store_1",
    action: "extract",
    surface: "markdown-source",
    sourcePath: "Notes/A.md",
    rawBuffer: "Hello world",
    fromOffset: 0,
    toOffset: 5,
    now: 10_000,
  });
  assert.equal(capRes.ok, true);
  if (!capRes.ok) return;

  store.put("leaf-1", capRes.capture);
  assert.equal(store.get("leaf-1", 12_000)?.operationId, "op_store_1");
  assert.equal(store.getByOperationId("op_store_1", 12_000)?.capturedText, "Hello");
  // Expired after TTL
  assert.equal(store.get("leaf-1", 16_000), null);
  assert.equal(store.getByOperationId("op_store_1", 16_000), null);
});
