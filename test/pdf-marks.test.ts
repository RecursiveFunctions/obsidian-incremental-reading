import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeContiguousPdfSegments,
  type PdfExtractMark,
  pdfItemCoveredRanges,
  pdfMarksBySourcePath,
  pdfSelectorPages,
  pdfTextItemPaint,
  selectLeafPdfTextSpans,
} from "../src/ir/pdf-marks";
import type { IrElement, IrEvent } from "../src/ir/model";
import type { DeviceId, ElementId, EventId } from "../src/ir/ids";
import { buildPdfExtractEvent } from "../src/ir/extract";
import { fold } from "../src/ir/log";
import { sourcePathRewrites } from "../src/ir/source-paths";

const mark = (
  elementId: string,
  selection: [number, number, number, number],
): PdfExtractMark => ({ elementId, page: 1, selection });

test("pdfItemCoveredRanges: chars covered inside each item, not the whole item", () => {
  const marks = [mark("el_a", [5, 10, 7, 20])];
  assert.deepEqual(pdfItemCoveredRanges(4, marks, null), []);
  assert.deepEqual(pdfItemCoveredRanges(5, marks, null), [{ start: 10, end: Infinity, focus: false }]);
  assert.deepEqual(pdfItemCoveredRanges(6, marks, null), [{ start: 0, end: Infinity, focus: false }]);
  assert.deepEqual(pdfItemCoveredRanges(7, marks, null), [{ start: 0, end: 20, focus: false }]);
  assert.deepEqual(pdfItemCoveredRanges(8, marks, null), []);
});

test("pdfItemCoveredRanges clamps a selection inside a single item", () => {
  const marks = [mark("el_a", [3, 4, 3, 12])];
  assert.deepEqual(pdfItemCoveredRanges(3, marks, null), [{ start: 4, end: 12, focus: false }]);
});

test("pdfItemCoveredRanges returns one range per extract on the same item", () => {
  // Regression: a line carrying two extracts used to lose the second one,
  // because only the first covering mark was returned. Both must surface.
  const marks = [mark("el_a", [5, 40, 7, 12]), mark("el_b", [6, 0, 6, 8])];
  assert.deepEqual(pdfItemCoveredRanges(6, marks, "el_b"), [
    { start: 0, end: Infinity, focus: false },
    { start: 0, end: 8, focus: true },
  ]);
  // Two extracts wholly inside one item both paint
  const nested = [mark("el_a", [3, 2, 3, 20]), mark("el_b", [3, 8, 3, 14])];
  assert.deepEqual(pdfItemCoveredRanges(3, nested, null), [
    { start: 2, end: 20, focus: false },
    { start: 8, end: 14, focus: false },
  ]);
});

test("pdfItemCoveredRanges survives reversed index tuples from out-of-order bullet streams (#119)", () => {
  const marks = [mark("el_bullets", [12, 0, 4, 18])];
  assert.deepEqual(pdfItemCoveredRanges(4, marks, null), [{ start: 0, end: Infinity, focus: false }]);
  assert.deepEqual(pdfItemCoveredRanges(8, marks, null), [{ start: 0, end: Infinity, focus: false }]);
  assert.deepEqual(pdfItemCoveredRanges(12, marks, null), [{ start: 0, end: 18, focus: false }]);
  assert.deepEqual(pdfItemCoveredRanges(3, marks, null), []);
});

test("pdfTextItemPaint: inclusive index range, focus only the current card", () => {
  const marks = [
    {
      elementId: "el_a",
      page: 1,
      selection: [2, 0, 4, 1] as [number, number, number, number],
    },
    {
      elementId: "el_b",
      page: 1,
      selection: [10, 0, 10, 8] as [number, number, number, number],
    },
  ];
  assert.deepEqual(pdfTextItemPaint(1, marks, "el_a"), {
    source: false,
    focus: false,
  });
  assert.deepEqual(pdfTextItemPaint(2, marks, "el_a"), {
    source: true,
    focus: true,
  });
  assert.deepEqual(pdfTextItemPaint(4, marks, "el_a"), {
    source: true,
    focus: true,
  });
  assert.deepEqual(pdfTextItemPaint(10, marks, "el_a"), {
    source: true,
    focus: false,
  });
});

function extract(p: Omit<Partial<IrElement>, "id"> & { id: string }): IrElement {
  return {
    type: "extract",
    priority: 50,
    parentId: "el_parent" as ElementId,
    dismissed: false,
    created: 0,
    text: "hello",
    anchorState: "ok",
    ...p,
    id: p.id as ElementId,
  };
}

test("pdfMarksBySourcePath groups PDF extracts by sourcePath, promoted or not", () => {
  const a = extract({
    id: "el_a",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5] },
    },
  });
  const b = extract({
    id: "el_b",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "world", prefix: "", suffix: "" },
      pdf: { page: 3, selection: [4, 0, 4, 5] },
    },
  });
  const md = extract({
    id: "el_md",
    anchor: {
      sourcePath: "Notes/a.md",
      quote: { exact: "nope", prefix: "", suffix: "" },
      position: { start: 0, end: 4 },
    },
  });
  const promoted = extract({
    id: "el_p",
    notePath: "Extracts/hello.md",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5] },
    },
  });
  const pageOnly = extract({
    id: "el_page",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "", prefix: "", suffix: "" },
      pdf: { page: 9, selection: [0, 0, 0, 0] },
    },
  });

  const map = pdfMarksBySourcePath([a, b, md, promoted, pageOnly]);
  assert.equal(map.size, 1);
  const marks = map.get("Papers/x.pdf") ?? [];
  assert.equal(marks.length, 3);
  assert.deepEqual(
    marks.map((m) => m.elementId).sort(),
    ["el_a", "el_b", "el_p"],
  );
});

test("pdfMarksBySourcePath skips detached extracts, promoted or not", () => {
  // The source is gone. Every other anchor consumer treats `detached` as
  // "do not act"; the PDF painter must agree, or it paints a stale rect on
  // whatever file later occupies the deleted source's path.
  const live = extract({
    id: "el_live",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5] },
    },
  });
  const detached = extract({
    id: "el_detached",
    anchorState: "detached",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5] },
    },
  });
  const promotedDetached = extract({
    id: "el_promoted_detached",
    notePath: "Extracts/hello.md",
    anchorState: "detached",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5] },
    },
  });

  const map = pdfMarksBySourcePath([live, detached, promotedDetached]);
  assert.deepEqual(
    (map.get("Papers/x.pdf") ?? []).map((m) => m.elementId),
    ["el_live"],
  );
});

test("pdfMarksBySourcePath skips detached extracts", () => {
  // A detached anchor is one whose source was deleted. Every other anchor
  // consumer treats that as "do not act"; the PDF painter must agree, or a
  // stale text-layer tuple repaints on whatever file later takes the path.
  const live = extract({
    id: "el_live",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5] },
    },
  });
  const detached = extract({
    id: "el_detached",
    anchorState: "detached",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5] },
    },
  });

  const marks = (pdfMarksBySourcePath([live, detached]).get("Papers/x.pdf") ??
    []).map((m) => m.elementId);
  assert.deepEqual(marks, ["el_live"]);
});


test("pdfMarksBySourcePath emits a region mark for rect-only extracts and skips detached regions", () => {
  const rect = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
  const live = extract({
    id: "el_region",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[region.png]]", prefix: "", suffix: "" },
      pdf: { page: 3, selection: [0, 0, 0, 0], rect },
    },
  });
  const detached = extract({
    id: "el_region_detached",
    anchorState: "detached",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[region.png]]", prefix: "", suffix: "" },
      pdf: { page: 3, selection: [0, 0, 0, 0], rect },
    },
  });
  const marks = pdfMarksBySourcePath([live, detached]).get("Papers/x.pdf") ?? [];
  assert.equal(marks.length, 1);
  assert.equal(marks[0]?.elementId, "el_region");
  assert.equal(marks[0]?.page, 3);
  assert.deepEqual(marks[0]?.rect, rect);
});

test("pdfMarksBySourcePath emits both a text mark and a region mark when a selector carries both", () => {
  const rect = { x: 0.25, y: 0.25, w: 0.4, h: 0.2 };
  const el = extract({
    id: "el_mixed",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: { page: 2, selection: [1, 0, 1, 5], rect },
    },
  });
  const marks = pdfMarksBySourcePath([el]).get("Papers/x.pdf") ?? [];
  assert.equal(marks.length, 2);
  assert.deepEqual(marks.map((m) => m.rect), [undefined, rect]);
});

test("pdfMarksBySourcePath emits one region mark per rects entry, across pages", () => {
  const el = extract({
    id: "el_multi_region",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[a.png]]", prefix: "", suffix: "" },
      pdf: {
        page: 2,
        selection: [0, 0, 0, 0],
        rect: { x: 0, y: 0, w: 0.2, h: 0.2 },
        rects: [
          { page: 2, rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 } },
          { page: 5, rect: { x: 0.4, y: 0.4, w: 0.3, h: 0.2 } },
        ],
      },
    },
  });
  const marks = pdfMarksBySourcePath([el]).get("Papers/x.pdf") ?? [];
  const regions = marks.filter((m) => m.rect);
  assert.equal(regions.length, 2);
  assert.deepEqual(regions.map((m) => m.page), [2, 5]);
  assert.deepEqual(regions.map((m) => m.rect), [
    { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
    { x: 0.4, y: 0.4, w: 0.3, h: 0.2 },
  ]);
});

test("pdfMarksBySourcePath emits text marks plus one mark per rects entry for mixed bundles", () => {
  const el = extract({
    id: "el_mixed_multi",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "hello", prefix: "", suffix: "" },
      pdf: {
        page: 2,
        selection: [1, 0, 1, 5],
        segments: [
          { page: 2, selection: [1, 0, 1, 5] },
          { page: 4, selection: [7, 1, 7, 9] },
        ],
        rects: [
          { page: 2, rect: { x: 0.1, y: 0.5, w: 0.4, h: 0.2 } },
          { page: 4, rect: { x: 0.2, y: 0.2, w: 0.4, h: 0.2 } },
        ],
      },
    },
  });
  const marks = pdfMarksBySourcePath([el]).get("Papers/x.pdf") ?? [];
  assert.equal(marks.filter((m) => !m.rect).length, 2);
  assert.equal(marks.filter((m) => m.rect).length, 2);
});

test("pdfTextItemPaint normalizes reversed [beginIndex, endIndex] tuples from out-of-order bullet streams (#119)", () => {
  const marks = [
    {
      elementId: "el_bullets",
      page: 1,
      selection: [12, 0, 4, 18] as [number, number, number, number],
    },
  ];
  assert.deepEqual(pdfTextItemPaint(3, marks, "el_bullets"), {
    source: false,
    focus: false,
  });
  assert.deepEqual(pdfTextItemPaint(4, marks, "el_bullets"), {
    source: true,
    focus: true,
  });
  assert.deepEqual(pdfTextItemPaint(8, marks, "el_bullets"), {
    source: true,
    focus: true,
  });
  assert.deepEqual(pdfTextItemPaint(12, marks, "el_bullets"), {
    source: true,
    focus: true,
  });
});

test("mergeContiguousPdfSegments coalesces out-of-order bullet & body text indices into sorted contiguous segments (#119)", () => {
  // Bullet glyphs emitted at idx 30..32 while bullet body lines are idx 2..5
  const segs = mergeContiguousPdfSegments(1, [
    { idx: 30, startOffset: 0, endOffset: 1 },
    { idx: 2, startOffset: 0, endOffset: 24 },
    { idx: 3, startOffset: 0, endOffset: 19 },
    { idx: 31, startOffset: 0, endOffset: 1 },
    { idx: 4, startOffset: 0, endOffset: 30 },
    { idx: 32, startOffset: 0, endOffset: 1 },
    { idx: 5, startOffset: 0, endOffset: 15 },
  ]);
  assert.deepEqual(segs, [
    { page: 1, selection: [2, 0, 5, 15] },
    { page: 1, selection: [30, 0, 32, 1] },
  ]);

  // Single-char bullet at idx=0 stays non-zero so pdfSelectionIsRange treats it as a real range
  const zeroIdx = mergeContiguousPdfSegments(1, [
    { idx: 0, startOffset: 0, endOffset: 0 },
  ]);
  assert.deepEqual(zeroIdx, [{ page: 1, selection: [0, 0, 0, 1] }]);
});

test("selectLeafPdfTextSpans unwraps pdf.js .markedContent wrappers so bullet list spans match leaf indices and have non-zero rects (#119)", () => {
  interface FakeSpan {
    tagName: string;
    classList: { contains(cls: string): boolean };
    dataset: { idx?: string };
    children: FakeSpan[];
    text?: string;
  }
  const leaf = (text: string, idx?: string): FakeSpan => ({
    tagName: "SPAN",
    classList: { contains: () => false },
    dataset: idx !== undefined ? { idx } : {},
    children: [],
    text,
  });
  const markedContent = (children: FakeSpan[]): FakeSpan => ({
    tagName: "SPAN",
    classList: { contains: (c) => c === "markedContent" },
    dataset: {},
    children,
  });

  const heading = leaf("Slide title");
  const b1Dot = leaf("• ");
  const b1Text = leaf("First bullet point");
  const b2Dot = leaf("• ");
  const b2Text = leaf("Second bullet point");
  const allSpans: FakeSpan[] = [
    heading,
    markedContent([b1Dot, b1Text]),
    b1Dot,
    b1Text,
    markedContent([b2Dot, b2Text]),
    b2Dot,
    b2Text,
  ];

  const leaves = selectLeafPdfTextSpans(allSpans);
  assert.deepEqual(
    leaves.map((s) => s.text),
    ["Slide title", "• ", "First bullet point", "• ", "Second bullet point"],
  );
});

test("pdfTextItemPaint and pdfItemCoveredRanges ignore region marks and [0,0,0,0] placeholders (no phantom item-0 highlight)", () => {
  const regionOnly = extract({
    id: "el_reg",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[a.png]]", prefix: "", suffix: "" },
      pdf: {
        page: 1,
        selection: [0, 0, 0, 0],
        rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
      },
    },
  });
  const multiRegion = extract({
    id: "el_mreg",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[b.png]]", prefix: "", suffix: "" },
      pdf: {
        page: 1,
        selection: [0, 0, 0, 0],
        rects: [
          { page: 1, rect: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 } },
        ],
      },
    },
  });
  const marks = pdfMarksBySourcePath([regionOnly, multiRegion]).get("Papers/x.pdf") ?? [];
  assert.equal(marks.length, 2);
  // Passing raw pdfMarksBySourcePath output directly into text-item helpers
  // must NEVER produce a phantom highlight on text item 0.
  assert.deepEqual(pdfTextItemPaint(0, marks, "el_reg"), {
    source: false,
    focus: false,
  });
  assert.deepEqual(pdfItemCoveredRanges(0, marks, "el_reg"), []);
});

test("pdfMarksBySourcePath filters malformed region selectors and keeps valid siblings", () => {
  const badAndGood = extract({
    id: "el_mixed_malformed",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[a.png]]", prefix: "", suffix: "" },
      pdf: {
        page: 2,
        selection: [0, 0, 0, 0],
        rects: [
          { page: 0, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
          { page: 1.5, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
          { page: 2, rect: { x: -0.1, y: 0.1, w: 0.2, h: 0.2 } },
          { page: 2, rect: { x: 0.9, y: 0.1, w: 0.2, h: 0.2 } },
          { page: 2, rect: { x: 0.1, y: 0.9, w: 0.2, h: 0.2 } },
          { page: 2, rect: { x: 0.1, y: 0.1, w: 0, h: 0.2 } },
          { page: 2, rect: { x: Number.NaN, y: 0.1, w: 0.2, h: 0.2 } },
          { page: 3, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
        ],
      },
    },
  });
  const badSingular = extract({
    id: "el_bad_singular",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[b.png]]", prefix: "", suffix: "" },
      pdf: {
        page: 1,
        selection: [0, 0, 0, 0],
        rect: { x: 0.5, y: 0.5, w: 0.8, h: 0.2 },
      },
    },
  });
  const badSingularPage = extract({
    id: "el_bad_page",
    anchor: {
      sourcePath: "Papers/x.pdf",
      quote: { exact: "![[c.png]]", prefix: "", suffix: "" },
      pdf: {
        page: 0,
        selection: [0, 0, 0, 0],
        rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      },
    },
  });
  const marks =
    pdfMarksBySourcePath([badAndGood, badSingular, badSingularPage]).get(
      "Papers/x.pdf",
    ) ?? [];
  assert.equal(marks.length, 1);
  assert.equal(marks[0]?.elementId, "el_mixed_malformed");
  assert.equal(marks[0]?.page, 3);
  assert.deepEqual(marks[0]?.rect, { x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
});

test("PDF region marks persist across source-renamed fold (single, multi-region, and mixed)", () => {
  const createEv = buildPdfExtractEvent({
    sourcePath: "Papers/old.pdf",
    text: "quote\n\n![[crop.png]]",
    pdf: {
      page: 2,
      selection: [1, 0, 1, 5],
      rects: [
        { page: 2, rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 } },
        { page: 5, rect: { x: 0.4, y: 0.4, w: 0.3, h: 0.2 } },
      ],
    },
    parentId: "el_parent" as ElementId,
    priority: 50,
    elementId: "el_reg_rename" as ElementId,
    eventId: "ev_create" as EventId,
    device: "dev_t" as DeviceId,
    lamport: 1,
    now: 1000,
  });
  const stateBefore = fold([createEv]);
  const rewrites = sourcePathRewrites(
    stateBefore.elements.values(),
    "Papers/old.pdf",
    "Archive/new.pdf",
  );
  assert.equal(rewrites.length, 1);
  const renameEv: IrEvent = {
    id: "ev_rename" as EventId,
    ts: 2000,
    lamport: 2,
    device: "dev_t" as DeviceId,
    kind: "source-renamed",
    target: rewrites[0]!.elementId,
    payload: { oldPath: rewrites[0]!.oldPath, newPath: rewrites[0]!.newPath },
  };
  const stateAfter = fold([createEv, renameEv]);
  const marks = pdfMarksBySourcePath(stateAfter.elements.values());
  assert.equal(marks.get("Papers/old.pdf"), undefined);
  const moved = marks.get("Archive/new.pdf") ?? [];
  assert.equal(moved.filter((m) => !m.rect).length, 1);
  assert.equal(moved.filter((m) => m.rect).length, 2);
  assert.deepEqual(
    moved.filter((m) => m.rect).map((m) => m.page),
    [2, 5],
  );
});

test("pdfSelectorPages collects pages across both text segments and region rects", () => {
  assert.deepEqual(
    pdfSelectorPages({
      page: 2,
      selection: [0, 0, 0, 0],
      rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      rects: [
        { page: 2, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
        { page: 5, rect: { x: 0.3, y: 0.3, w: 0.2, h: 0.2 } },
      ],
    }),
    [2, 5],
  );
  assert.deepEqual(
    pdfSelectorPages({
      page: 2,
      selection: [1, 0, 1, 5],
      rects: [{ page: 4, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }],
    }),
    [2, 4],
  );
  assert.deepEqual(
    pdfSelectorPages({ page: 3, selection: [0, 0, 0, 0] }),
    [3],
  );
});
