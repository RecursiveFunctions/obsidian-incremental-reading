import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PendingSelections,
  buildPdfBundleSelector,
  formatHeldSelectionConflictNotice,
  heldPdfRegions,
  heldSelectionKey,
  isMultiSelectModifier,
  mergeWithLive,
  selectionSourcePath,
  selectionText,
  type PdfHeldSelection,
} from "../src/ir/multi-select";

const pdfSel = (text: string, page = 1): PdfHeldSelection => ({
  kind: "pdf",
  pdfPath: "a.pdf",
  text,
  segments: [{ page, selection: [0, 0, 1, 1] }],
});

test("PendingSelections accumulates in order and dedupes identical spans", () => {
  const p = new PendingSelections();
  assert.equal(p.add(pdfSel("one")), true);
  assert.equal(p.add(pdfSel("two", 2)), true);
  assert.equal(p.add(pdfSel("one")), false);
  assert.equal(p.add(pdfSel("   ")), false);
  assert.equal(p.size, 2);
  assert.deepEqual(p.list().map(selectionText), ["one", "two"]);
  assert.equal(p.pdf("a.pdf").length, 2);
  assert.equal(p.pdf("b.pdf").length, 0);
  assert.equal(selectionText(p.pop()!), "two");
  p.clear();
  assert.equal(p.size, 0);
});

test("heldPdfRegions returns only PDF page regions with rects, in capture order", () => {
  const png = new ArrayBuffer(4);
  const out = heldPdfRegions([
    pdfSel("text"),
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "A.png", page: 3, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
    { kind: "note-image", sourcePath: "n.md", markup: "![[i.png]]", imagePath: "i.png" },
    { kind: "region", sourcePath: "n.md", png, nameHint: "B.png", rect: { x: 0, y: 0, w: 0.5, h: 0.5 }, anchorImagePath: "i.png" },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "C.png", page: 5, rect: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 } },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "D.png", page: 1 },
  ]);
  assert.deepEqual(out, [
    { sourcePath: "a.pdf", page: 3, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
    { sourcePath: "a.pdf", page: 5, rect: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 } },
  ]);
});

test("body selections key on path + offsets, and single-source constraint rejects cross-note holds without dropping existing spans (#123)", () => {
  const p = new PendingSelections();
  assert.equal(p.sourcePath(), null);
  assert.deepEqual(
    p.tryAdd({ kind: "body", sourcePath: "n.md", text: "x", start: 0, end: 1 }),
    { ok: true },
  );
  assert.equal(p.sourcePath(), "n.md");
  assert.deepEqual(
    p.tryAdd({ kind: "body", sourcePath: "n.md", text: "x", start: 0, end: 1 }),
    { ok: false, reason: "duplicate" },
  );
  // Attempting to hold from another note or PDF is rejected without dropping n.md's held span
  assert.deepEqual(
    p.tryAdd({ kind: "body", sourcePath: "m.md", text: "y", start: 5, end: 6 }),
    { ok: false, reason: "source-mismatch", heldSourcePath: "n.md" },
  );
  assert.equal(p.add(pdfSel("from pdf")), false);
  assert.equal(p.size, 1);
  assert.equal(p.body("n.md").length, 1);
  assert.equal(p.conflictSourcePath("n.md"), null);
  assert.equal(p.conflictSourcePath("m.md"), "n.md");
  assert.match(
    formatHeldSelectionConflictNotice("n.md"),
    /n\.md.*Esc/i,
  );
  assert.match(
    formatHeldSelectionConflictNotice("slot:el_abc"),
    /review card.*Esc/i,
  );

  p.drop("n.md");
  assert.equal(p.size, 0);
  assert.equal(p.sourcePath(), null);
  // After clearing/dropping n.md, m.md can now be held
  assert.equal(
    p.add({ kind: "body", sourcePath: "m.md", text: "y", start: 5, end: 6 }),
    true,
  );
  assert.equal(
    selectionSourcePath({ kind: "body", sourcePath: "m.md", text: "y", start: 5, end: 6 }),
    "m.md",
  );
  assert.equal(
    heldSelectionKey({ kind: "body", sourcePath: "m.md", text: "y", start: 5, end: 6 }),
    "body:m.md:5-6",
  );
});

test("list() returns a snapshot: a hold taken during a commit does not mutate the list the commit is building from", () => {
  const p = new PendingSelections();
  p.add(pdfSel("one"));
  const snapshot = p.list();
  p.add(pdfSel("two"));
  assert.equal(snapshot.length, 1);
  assert.equal(p.list().length, 2);
  // Dropping items rebinds the array, so an in-flight snapshot also survives
  // a clear() that happens while the commit is still awaiting I/O.
  p.clear();
  assert.equal(snapshot.length, 1);
  assert.equal(p.list().length, 0);
});

test("mergeWithLive appends the live span unless it duplicates a held one", () => {
  const held = [pdfSel("one")];
  assert.deepEqual(mergeWithLive(held, pdfSel("two")).map((s) => s.text), ["one", "two"]);
  assert.deepEqual(mergeWithLive(held, pdfSel("one")).map((s) => s.text), ["one"]);
  assert.deepEqual(mergeWithLive(held, null).map((s) => s.text), ["one"]);
  assert.deepEqual(mergeWithLive([], pdfSel(" ")), []);
});

test("isMultiSelectModifier accepts ctrl or meta", () => {
  assert.equal(isMultiSelectModifier({ ctrlKey: true, metaKey: false }), true);
  assert.equal(isMultiSelectModifier({ ctrlKey: false, metaKey: true }), true);
  assert.equal(isMultiSelectModifier({ ctrlKey: false, metaKey: false }), false);
});

test("heldPdfRegions rejects out-of-bounds rects and invalid page numbers", () => {
  const png = new ArrayBuffer(4);
  const out = heldPdfRegions([
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "neg.png", page: 1, rect: { x: -0.1, y: 0.1, w: 0.3, h: 0.2 } },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "overX.png", page: 1, rect: { x: 0.8, y: 0.1, w: 0.3, h: 0.2 } },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "overY.png", page: 1, rect: { x: 0.1, y: 0.9, w: 0.3, h: 0.2 } },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "badP.png", page: 0, rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 } },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "ok.png", page: 2, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
  ]);
  assert.deepEqual(out, [
    { sourcePath: "a.pdf", page: 2, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
  ]);
});

test("buildPdfBundleSelector preserves PDF regions, mixes text+regions, filters malformed rects, and ignores embedded-image crops without a PDF page", () => {
  const png = new ArrayBuffer(4);
  // Single region-only
  const single = buildPdfBundleSelector([
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "A.png", page: 3, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
  ]);
  assert.deepEqual(single, {
    page: 3,
    selection: [0, 0, 0, 0],
    rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
  });

  // Multi-region across pages
  const multi = buildPdfBundleSelector([
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "A.png", page: 2, rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 } },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "B.png", page: 5, rect: { x: 0.4, y: 0.4, w: 0.3, h: 0.2 } },
  ]);
  assert.deepEqual(multi, {
    page: 2,
    selection: [0, 0, 0, 0],
    rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
    rects: [
      { page: 2, rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 } },
      { page: 5, rect: { x: 0.4, y: 0.4, w: 0.3, h: 0.2 } },
    ],
  });

  // Mixed text + multi-region + malformed rect (filtered)
  const mixed = buildPdfBundleSelector([
    pdfSel("hello", 2),
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "Bad.png", page: 2, rect: { x: -0.2, y: 0, w: 0.5, h: 0.5 } },
    { kind: "region", sourcePath: "a.pdf", png, nameHint: "Ok.png", page: 4, rect: { x: 0.2, y: 0.3, w: 0.4, h: 0.2 } },
  ]);
  assert.deepEqual(mixed, {
    page: 2,
    selection: [0, 0, 1, 1],
    rects: [{ page: 4, rect: { x: 0.2, y: 0.3, w: 0.4, h: 0.2 } }],
  });

  // Review-card image crop on a PDF-sourced slot (page === undefined, anchorImagePath set)
  // must NOT fabricate a bogus page-1 PDF region rect.
  const reviewImageCrop = buildPdfBundleSelector([
    {
      kind: "region",
      sourcePath: "slot:el_1",
      png,
      nameHint: "fig crop.png",
      rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
      anchorImagePath: "fig.png",
    },
  ]);
  assert.deepEqual(reviewImageCrop, {
    page: 1,
    selection: [0, 0, 0, 0],
  });
});
