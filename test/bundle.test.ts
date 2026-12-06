import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBundleBody, bundleTextLength, bundleTextSpans } from "../src/ir/bundle";
import type { HeldSelection } from "../src/ir/multi-select";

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
