import { test } from "node:test";
import assert from "node:assert/strict";
import { locateTextInBody, SWITCH_TO_EDIT_COPY, mapRenderedCaretToRaw, alignRenderedOffsetToRaw, alignRawOffsetToRendered, previewScrollNeedle, uniqueIndex, expandSelectionAroundLinks, expandSelectionAroundHeadingPrefix, mapRenderedSelectionToRaw } from "../src/ir/selection-map";

test("locateTextInBody: finds multi-line text when needle has newlines", () => {
  const raw = "intro\nfirst line here\nsecond line there\noutro";
  const needle = "line here\nsecond";
  const r = locateTextInBody(raw, needle);
  assert.ok(r);
  assert.equal(r!.text, needle);
  assert.equal(raw.slice(r!.start, r!.end), needle);
});

test("locateTextInBody: bridges lines when needle collapsed whitespace", () => {
  const raw = "first line here\nsecond line there";
  const r = locateTextInBody(raw, "line here second");
  assert.ok(r);
  assert.equal(r!.text, "line here\nsecond");
});

test("mapRenderedCaretToRaw: same string, caret on a later word", () => {
  const raw = "aaa bbb ccc ddd eee fff ggg";
  const caret = raw.indexOf("eee");
  assert.equal(mapRenderedCaretToRaw(raw, raw, caret), caret);
});

test("mapRenderedCaretToRaw: second paragraph after a blank line", () => {
  const raw = "First paragraph here.\n\nSecond paragraph with extra words.";
  const rendered = "First paragraph here.\nSecond paragraph with extra words.";
  const caret = rendered.indexOf("extra");
  const got = mapRenderedCaretToRaw(raw, rendered, caret);
  assert.ok(got !== null);
  assert.equal(raw.slice(got!, got! + 5), "extra");
});

test("alignRenderedOffsetToRaw: skips markdown markers", () => {
  const rendered = "Hello world folks";
  const raw = "Hello **world** folks";
  const rel = rendered.indexOf("world") + 2;
  const inner = alignRenderedOffsetToRaw(rendered, raw, rel);
  assert.equal(raw.slice(inner, inner + 3), "rld");
});

test("alignRawOffsetToRendered: inverse of skipping markdown markers", () => {
  const rendered = "Hello world folks";
  const raw = "Hello **world** folks";
  const rawOff = raw.indexOf("world") + 2;
  const inner = alignRawOffsetToRendered(rendered, raw, rawOff);
  assert.equal(rendered.slice(inner, inner + 3), "rld");
});

test("previewScrollNeedle: unique visible phrase after a caret", () => {
  const raw = "Hello **world** folks and more words here";
  const off = raw.indexOf("world");
  const needle = previewScrollNeedle(raw, off);
  assert.ok(needle);
  assert.match(needle!, /world/);
  assert.equal(uniqueIndex("Hello world folks and more words here", needle!), 6);
});

test("SWITCH_TO_EDIT_COPY is the user-facing preview-map fallback", () => {
  assert.match(SWITCH_TO_EDIT_COPY, /Switch to Edit/);
});

test("expandSelectionAroundLinks: leaves plain-text selections alone", () => {
  const raw = "the quick brown fox";
  const r = expandSelectionAroundLinks(raw, 4, 9);
  assert.deepEqual(r, { start: 4, end: 9 });
});

test("expandSelectionAroundLinks: expands a label-interior selection to whole link", () => {
  const raw = "see [data.tf](#datatf) for details";
  const labelStart = raw.indexOf("data.tf");
  const labelEnd = labelStart + "data.tf".length;
  const r = expandSelectionAroundLinks(raw, labelStart, labelEnd);
  assert.equal(raw.slice(r.start, r.end), "[data.tf](#datatf)");
});

test("expandSelectionAroundLinks: expands when selection straddles ]( boundary", () => {
  const raw = "see [data.tf](#datatf) for details";
  const mid = raw.indexOf("tf](");
  const r = expandSelectionAroundLinks(raw, mid, mid + "tf](#dat".length);
  assert.equal(raw.slice(r.start, r.end), "[data.tf](#datatf)");
});

test("expandSelectionAroundLinks: expands wikilinks with alias", () => {
  const raw = "before [[Foo Bar|the Foo]] after";
  const alias = raw.indexOf("the Foo");
  const r = expandSelectionAroundLinks(raw, alias, alias + "the Foo".length);
  assert.equal(raw.slice(r.start, r.end), "[[Foo Bar|the Foo]]");
});

test("expandSelectionAroundLinks: expands image links", () => {
  const raw = "an ![alt text](img.png) image";
  const alt = raw.indexOf("alt");
  const r = expandSelectionAroundLinks(raw, alt, alt + "alt text".length);
  assert.equal(raw.slice(r.start, r.end), "![alt text](img.png)");
});

test("expandSelectionAroundLinks: selection already containing a link stays put", () => {
  const raw = "see [data.tf](#datatf) here";
  const start = raw.indexOf("see");
  const end = raw.indexOf("here") + "here".length;
  const r = expandSelectionAroundLinks(raw, start, end);
  assert.deepEqual(r, { start, end });
});

test("expandSelectionAroundLinks: selection ending exactly at ) is untouched", () => {
  const raw = "prefix [x](y) suffix";
  const start = raw.indexOf("prefix");
  const end = raw.indexOf(")") + 1;
  const r = expandSelectionAroundLinks(raw, start, end);
  assert.deepEqual(r, { start, end });
});

test("expandSelectionAroundLinks: back-to-back links pulled in on both ends", () => {
  const raw = "x [a](1) [b](2) y";
  const inA = raw.indexOf("a");
  const inB = raw.indexOf("b");
  const r = expandSelectionAroundLinks(raw, inA, inB + 1);
  assert.equal(raw.slice(r.start, r.end), "[a](1) [b](2)");
});

test("expandSelectionAroundLinks: empty or reversed selection is a no-op", () => {
  const raw = "see [data.tf](#datatf)";
  assert.deepEqual(expandSelectionAroundLinks(raw, 5, 5), { start: 5, end: 5 });
  assert.deepEqual(expandSelectionAroundLinks(raw, 9, 5), { start: 9, end: 5 });
});

test("expandSelectionAroundLinks: unclosed [ in prose doesn't runaway across newlines", () => {
  const raw = "loose [ bracket\nnext paragraph [ok](#ok) end";
  const okStart = raw.indexOf("ok](");
  const r = expandSelectionAroundLinks(raw, okStart, okStart + 2);
  assert.equal(raw.slice(r.start, r.end), "[ok](#ok)");
});

test("expandSelectionAroundHeadingPrefix: preserves heading markers for full-heading and multi-line selections", () => {
  const raw = "intro\n## examples\n\nBody text.";
  const exStart = raw.indexOf("examples");
  const exEnd = exStart + "examples".length;
  const fullHeading = expandSelectionAroundHeadingPrefix(raw, exStart, exEnd);
  assert.equal(raw.slice(fullHeading.start, fullHeading.end), "## examples");

  const multiLine = expandSelectionAroundHeadingPrefix(raw, exStart, raw.length);
  assert.equal(raw.slice(multiLine.start, multiLine.end), "## examples\n\nBody text.");

  const longer = "## examples of usage\nBody";
  const mid = expandSelectionAroundHeadingPrefix(longer, 3, 11);
  assert.equal(longer.slice(mid.start, mid.end), "examples");

  const tagRaw = "#examples in prose";
  assert.deepEqual(expandSelectionAroundHeadingPrefix(tagRaw, 1, 9), { start: 1, end: 9 });
});

test("mapRenderedSelectionToRaw: handles heading collapse indicator SVG, repeated words, and ## prefix", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    interface FakeNode {
      nodeType: number;
      childNodes: FakeNode[];
      textContent?: string;
      length?: number;
      tagName?: string;
      classList?: { contains: (c: string) => boolean };
    }
    const text = (s: string): FakeNode => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, classes: string[], kids: FakeNode[]): FakeNode => ({
      nodeType: 1,
      tagName: tag,
      classList: { contains: (c: string) => classes.includes(c) },
      childNodes: kids,
    });

    const tIntro = text("See examples below.");
    const tHeading = text("examples");
    const tBody = text("First example line.");
    const h2 = el("H2", [], [
      el("DIV", ["heading-collapse-indicator"], [el("SVG", [], [el("PATH", [], [])])]),
      tHeading,
    ]);
    const root = el("DIV", ["markdown-preview-view"], [
      el("DIV", ["mod-header"], [el("DIV", ["inline-title"], [text("examples")])]),
      el("DIV", ["el-p"], [el("P", [], [tIntro])]),
      el("DIV", ["el-h2"], [h2]),
      el("DIV", ["el-p"], [el("P", [], [tBody])]),
    ]);

    const raw = "See examples below.\n\n## examples\n\nFirst example line.";
    // Browser places startContainer on <h2> at offset 0 (the SVG collapse indicator)
    const range = {
      startContainer: h2,
      startOffset: 0,
      endContainer: tBody,
      endOffset: "First example line.".length,
    } as unknown as Range;

    const extracted = mapRenderedSelectionToRaw(raw, root as unknown as HTMLElement, range, {
      includeHeadingPrefix: true,
    });
    assert.ok(extracted);
    assert.equal(extracted!.text, "## examples\n\nFirst example line.");

    // Single-heading selection: extract keeps `## `, cloze omits `## `
    const headingOnly = {
      startContainer: h2,
      startOffset: 0,
      endContainer: tHeading,
      endOffset: "examples".length,
    } as unknown as Range;
    const extHeading = mapRenderedSelectionToRaw(raw, root as unknown as HTMLElement, headingOnly, {
      includeHeadingPrefix: true,
    });
    assert.equal(extHeading?.text, "## examples");
    const clozeHeading = mapRenderedSelectionToRaw(raw, root as unknown as HTMLElement, headingOnly);
    assert.equal(clozeHeading?.text, "examples");
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

// --- caret-window fallback: short/repeated selections the whole-slice
// strategies cannot locate (used to end in the "select a little more or
// less" Notice) ---

test("mapRenderedSelectionToRaw: repeated one-char selection maps via caret windows", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    interface FakeNode {
      nodeType: number;
      childNodes: FakeNode[];
      textContent?: string;
      length?: number;
      tagName?: string;
      classList?: { contains: (c: string) => boolean };
    }
    const text = (s: string): FakeNode => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, kids: FakeNode[]): FakeNode => ({
      nodeType: 1,
      tagName: tag,
      classList: { contains: () => false },
      childNodes: kids,
    });

    const raw = "alpha bravo charlie q delta echo golf q india juliet";
    const t = text(raw);
    const root = el("DIV", [el("P", [t])]);
    // Select only the SECOND "q": exact match is non-unique, fuzzy refuses
    // needles under 2 normalized chars, line-bridging has no lines.
    const secondQ = raw.lastIndexOf("q");
    const range = {
      startContainer: t,
      startOffset: secondQ,
      endContainer: t,
      endOffset: secondQ + 1,
    } as unknown as Range;

    const got = mapRenderedSelectionToRaw(raw, root as unknown as HTMLElement, range);
    assert.ok(got, "caret-window fallback should map the repeated one-char selection");
    assert.equal(got!.start, secondQ);
    assert.equal(got!.end, secondQ + 1);
    assert.equal(got!.text, "q");
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("mapRenderedSelectionToRaw: caret fallback never invents a span when rendered text diverges from raw", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    interface FakeNode {
      nodeType: number;
      childNodes: FakeNode[];
      textContent?: string;
      length?: number;
      tagName?: string;
      classList?: { contains: (c: string) => boolean };
    }
    const text = (s: string): FakeNode => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, kids: FakeNode[]): FakeNode => ({
      nodeType: 1,
      tagName: tag,
      classList: { contains: () => false },
      childNodes: kids,
    });

    const raw = "visible %%hidden secret note%% tail";
    const rendered = "visible tail";
    const t = text(rendered);
    const root = el("DIV", [el("P", [t])]);
    const range = {
      startContainer: t,
      startOffset: 0,
      endContainer: t,
      endOffset: rendered.length,
    } as unknown as Range;

    // The hidden comment text sits between the words in raw and no
    // strategy (including the caret windows) can locate it; mapping must
    // return null rather than a fabricated span.
    const got = mapRenderedSelectionToRaw(raw, root as unknown as HTMLElement, range);
    assert.equal(got, null);
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("mapRenderedSelectionToRaw: repeated multi-char selection still resolves by occurrence order", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    interface FakeNode {
      nodeType: number;
      childNodes: FakeNode[];
      textContent?: string;
      length?: number;
      tagName?: string;
      classList?: { contains: (c: string) => boolean };
    }
    const text = (s: string): FakeNode => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, kids: FakeNode[]): FakeNode => ({
      nodeType: 1,
      tagName: tag,
      classList: { contains: () => false },
      childNodes: kids,
    });

    const raw = "the value alpha then the value beta";
    const t = text(raw);
    const root = el("DIV", [el("P", [t])]);
    const range = {
      startContainer: t,
      startOffset: 0,
      endContainer: t,
      endOffset: "the value".length,
    } as unknown as Range;

    const got = mapRenderedSelectionToRaw(raw, root as unknown as HTMLElement, range);
    assert.ok(got);
    assert.equal(got!.start, 0);
    assert.equal(got!.text, "the value");
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});
