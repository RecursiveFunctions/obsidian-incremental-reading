import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBundleBody,
  bundleTextLength,
  bundleTextSpans,
  filterBundleItemsByExtractedRanges,
  reviewBundleCoverageElements,
  resolvedExtractRangesForSource,
} from "../src/ir/bundle";
import type { HeldSelection } from "../src/ir/multi-select";
import type { IrElement } from "../src/ir/model";

const text = (t: string, start: number, end: number): HeldSelection => ({
  kind: "body",
  sourcePath: "n.md",
  text: t,
  start,
  end,
});

const image = (markup: string): HeldSelection => ({
  kind: "note-image",
  sourcePath: "n.md",
  markup,
  imagePath: "pic.png",
});

const region = (): HeldSelection => ({
  kind: "region",
  sourcePath: "n.md",
  png: new ArrayBuffer(8),
  nameHint: "pic crop",
  rect: { x: 0, y: 0, w: 0.5, h: 0.5 },
  anchorImagePath: "pic.png",
  anchorMarkup: "![[pic.png]]",
});

test("buildBundleBody joins text and image embeds in capture order", () => {
  const items = [text("first", 0, 5), image("![[pic.png]]"), text("last", 10, 14)];
  assert.equal(
    buildBundleBody(items, () => "![[crop.png]]"),
    "first\n\n![[pic.png]]\n\nlast",
  );
});

test("buildBundleBody asks the resolver for each region embed", () => {
  const items = [text("first", 0, 5), region()];
  assert.equal(
    buildBundleBody(items, (r) => `![[${r.nameHint}.png]]`),
    "first\n\n![[pic crop.png]]",
  );
});

test("buildBundleBody ignores blank text and empty carts", () => {
  assert.equal(buildBundleBody([], () => ""), "");
  assert.equal(buildBundleBody([text("   ", 0, 3)], () => ""), "");
});

const pdfItem = (text: string): HeldSelection => ({
  kind: "pdf",
  pdfPath: "a.pdf",
  text,
  segments: [{ page: 1, selection: [0, 0, 1, 1] }],
});

test("buildBundleBody joins PDF text in capture order", () => {
  assert.equal(
    buildBundleBody([pdfItem("one"), image("![[pic.png]]")], () => ""),
    "one\n\n![[pic.png]]",
  );
});

test("buildBundleBody drops a region whose resolver returns nothing", () => {
  assert.equal(buildBundleBody([region()], () => "   "), "");
  assert.equal(buildBundleBody([text("a", 0, 1), region(), pdfItem("b")], () => ""), "a\n\nb");
});

test("bundleTextSpans returns only body text spans, in order", () => {
  const items = [text("a", 0, 1), image("![[pic.png]]"), text("b", 5, 6), region()];
  assert.deepEqual(bundleTextSpans(items), [
    { start: 0, end: 1 },
    { start: 5, end: 6 },
  ]);
});

test("bundleTextLength counts text spans only, including a merged live span", () => {
  assert.equal(bundleTextLength([]), 0);
  assert.equal(bundleTextLength([text("abc", 0, 3)]), 3);
  assert.equal(bundleTextLength([text("abc", 0, 3), region(), image("![[pic.png]]")]), 3);
  assert.equal(bundleTextLength([text("abc", 0, 3), pdfItem("de")]), 5);
  // The live selection merged on commit is part of the extract body, so it
  // must count toward the length that drives priority and scheduling.
  assert.equal(bundleTextLength([text("abc", 0, 3), text("de", 4, 6)]), 5);
});

test("filterBundleItemsByExtractedRanges keeps new parts when one part was already extracted (#157)", () => {
  const items = [text("old", 0, 3), text("new", 10, 13)];

  const result = filterBundleItemsByExtractedRanges(items, [
    { start: 0, end: 3 },
  ]);

  assert.deepEqual(result.items, [items[1]]);
  assert.equal(result.skippedBodyCount, 1);
});

test("filterBundleItemsByExtractedRanges skips only full coverage and preserves mixed-item order", () => {
  const exact = text("exact", 10, 20);
  const contained = text("inside", 12, 18);
  const leftPartial = text("left", 5, 15);
  const rightPartial = text("right", 15, 25);
  const touchesLeft = text("before", 0, 10);
  const touchesRight = text("after", 20, 30);
  const items = [
    exact,
    image("![[pic.png]]"),
    contained,
    leftPartial,
    region(),
    rightPartial,
    touchesLeft,
    touchesRight,
  ];

  const result = filterBundleItemsByExtractedRanges(items, [
    { start: 10, end: 20 },
  ]);

  assert.deepEqual(result.items, [
    items[1],
    leftPartial,
    items[4],
    rightPartial,
    touchesLeft,
    touchesRight,
  ]);
  assert.equal(result.skippedBodyCount, 2);
  assert.deepEqual(items[0], exact, "input snapshot stays unchanged");

  const allSkipped = filterBundleItemsByExtractedRanges(
    [exact, contained],
    [{ start: 0, end: 30 }],
  );
  assert.deepEqual(allSkipped, { items: [], skippedBodyCount: 2 });
});

test("resolvedExtractRangesForSource returns every resolved span and ignores stale coverage", () => {
  const source = "first old\n\nsecond old\n\nnew";
  const element = {
    id: "el_existing",
    type: "extract",
    parentId: "el_parent",
    dismissed: false,
    created: 1,
    priority: 10,
    text: "first old\n\nsecond old",
    anchorState: "ok",
    anchor: {
      sourcePath: "n.md",
      quote: { exact: "first old", prefix: "", suffix: "\n\nsecond" },
      position: { start: 0, end: 9 },
      spans: [
        {
          quote: { exact: "first old", prefix: "", suffix: "\n\nsecond" },
          position: { start: 0, end: 9 },
        },
        {
          quote: { exact: "second old", prefix: "first old\n\n", suffix: "\n\nnew" },
          position: { start: 11, end: 21 },
        },
      ],
    },
  } as IrElement;
  const detached = {
    ...element,
    id: "el_detached",
    anchorState: "detached",
  } as IrElement;
  const foreign = {
    ...element,
    id: "el_foreign",
    anchor: { ...element.anchor!, sourcePath: "other.md" },
  } as IrElement;

  assert.deepEqual(
    resolvedExtractRangesForSource(
      [element, detached, foreign],
      "n.md",
      source,
    ),
    [
      { start: 0, end: 9 },
      { start: 11, end: 21 },
    ],
  );
});

test("reviewBundleCoverageElements excludes a ledger-only card itself and unrelated source extracts", () => {
  const current = {
    id: "el_current",
    type: "extract",
    parentId: "el_topic",
    anchor: { sourcePath: "n.md" },
  } as IrElement;
  const child = {
    id: "el_child",
    type: "extract",
    parentId: "el_current",
    anchor: { sourcePath: "n.md" },
  } as IrElement;
  const sibling = {
    id: "el_sibling",
    type: "extract",
    parentId: "el_topic",
    anchor: { sourcePath: "n.md" },
  } as IrElement;

  assert.deepEqual(
    reviewBundleCoverageElements([current, child, sibling], current.id, false),
    [child],
  );
  assert.deepEqual(
    reviewBundleCoverageElements([current, child, sibling], current.id, true),
    [current, child, sibling],
  );
});

test("buildBundleBody applies the separator only between text items", () => {
  const items = [pdfItem("one"), image("![[pic.png]]"), pdfItem("two")];
  // Ellipsis between the two text spans, a block break around the image.
  assert.equal(
    buildBundleBody(items, () => "", " {...} "),
    "one\n\n![[pic.png]]\n\ntwo",
  );
  // Two adjacent embeds keep a block break too.
  assert.equal(
    buildBundleBody([image("![[a.png]]"), image("![[b.png]]")], () => "", " {...} "),
    "![[a.png]]\n\n![[b.png]]",
  );
  // Paragraph default is unchanged.
  assert.equal(
    buildBundleBody([pdfItem("one"), pdfItem("two")], () => ""),
    "one\n\ntwo",
  );
});
