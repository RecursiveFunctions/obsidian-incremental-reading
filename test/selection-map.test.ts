import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

// --- multi-line selections across formatted list items (the reading-mode
// "could not map that selection" repro: any inline bold/link/code inside a
// bulleted list made multi-bullet selections unmappable) ---

function listProbeDom(): {
  raw: string;
  root: any;
  nodes: Record<string, any>;
} {
  const text = (s: string): any => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
  const el = (tag: string, kids: any[], classes: string[] = []): any => ({
    nodeType: 1, tagName: tag, classList: { contains: (c: string) => classes.includes(c) }, childNodes: kids,
  });
  const raw = "Refs:\n\n- see [data.tf](#datatf) for info\n- run **deploy** now\n- use `sync tool` daily\n\nTail.";
  const a1 = text("see "), a2 = text("data.tf"), a3 = text(" for info");
  const b1 = text("run "), b2 = text("deploy"), b3 = text(" now");
  const c1 = text("use "), c2 = text("sync tool"), c3 = text(" daily");
  const root = el("DIV", [
    el("DIV", [el("P", [text("Refs:")])], ["el-p"]),
    el("DIV", [el("UL", [
      el("LI", [a1, el("A", [a2]), a3]),
      el("LI", [b1, el("STRONG", [b2]), b3]),
      el("LI", [c1, el("CODE", [c2]), c3]),
    ])], ["el-ul"]),
    el("DIV", [el("P", [text("Tail.")])], ["el-p"]),
  ], ["markdown-preview-view"]);
  return { raw, root, nodes: { a1, a2, a3, b1, b2, b3, c1, c2, c3 } };
}

test("mapRenderedSelectionToRaw: multi-bullet selection across inline formatting", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const { raw, root, nodes } = listProbeDom();
    const { a1, a2, a3, b1, b2, b3, c1, c2, c3 } = nodes;
    void a2; void b1; void c1; void c2; void a3;

    // Two adjacent formatted bullets (bold + link): used to return null.
    const two = mapRenderedSelectionToRaw(raw, root, {
      startContainer: a1, startOffset: 0, endContainer: b3, endOffset: b3.length,
    } as unknown as Range, { includeHeadingPrefix: true });
    assert.ok(two, "two formatted bullets should map");
    assert.equal(two!.text, "see [data.tf](#datatf) for info\n- run **deploy** now");
    assert.equal(two!.start, raw.indexOf("see"));

    // All three bullets including the inline code span.
    const all = mapRenderedSelectionToRaw(raw, root, {
      startContainer: a1, startOffset: 0, endContainer: c3, endOffset: c3.length,
    } as unknown as Range, { includeHeadingPrefix: true });
    assert.ok(all);
    assert.equal(
      all!.text,
      "see [data.tf](#datatf) for info\n- run **deploy** now\n- use `sync tool` daily",
    );

    // Selection starting mid-line inside bold.
    const mid = mapRenderedSelectionToRaw(raw, root, {
      startContainer: b2, startOffset: 0, endContainer: c3, endOffset: c3.length,
    } as unknown as Range);
    assert.ok(mid, "mid-line start inside bold should still map to the span");
    assert.ok(mid!.text.includes("deploy"));
    assert.ok(mid!.text.includes("sync tool"));
    assert.ok(raw.slice(mid!.start, mid!.end).startsWith(mid!.text));
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("mapRenderedSelectionToRaw: multi-line list selection picks the right repeated item", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const text = (s: string): any => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, kids: any[], classes: string[] = []): any => ({
      nodeType: 1, tagName: tag, classList: { contains: (c: string) => classes.includes(c) }, childNodes: kids,
    });
    const raw = "Scores:\n\n- Yes\n- No\n- Yes\n- Maybe\n\nEnd.";
    const y1 = text("Yes"), tn = text("No"), y2 = text("Yes"), tm = text("Maybe");
    const root = el("DIV", [
      el("DIV", [el("P", [text("Scores:")])], ["el-p"]),
      el("DIV", [el("UL", [el("LI", [y1]), el("LI", [tn]), el("LI", [y2]), el("LI", [tm])])], ["el-ul"]),
      el("DIV", [el("P", [text("End.")])], ["el-p"]),
    ], ["markdown-preview-view"]);
    // "No" + the SECOND "Yes": occurrence counting must not snap to the first.
    const got = mapRenderedSelectionToRaw(raw, root, {
      startContainer: tn, startOffset: 0, endContainer: y2, endOffset: 3,
    } as unknown as Range, { includeHeadingPrefix: true });
    assert.ok(got);
    assert.equal(got!.start, raw.indexOf("No"));
    assert.equal(got!.end, raw.lastIndexOf("Yes") + 3);
    assert.equal(got!.text, "No\n- Yes");
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("mapRenderedSelectionToRaw: formatted numbered list spans map too", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const text = (s: string): any => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, kids: any[], classes: string[] = []): any => ({
      nodeType: 1, tagName: tag, classList: { contains: (c: string) => classes.includes(c) }, childNodes: kids,
    });
    const raw = "Steps:\n\n1. **step** one\n2. step two\n\nEnd.";
    const s1 = text("step "), s1b = text("one"), s2 = text("step two");
    const root = el("DIV", [
      el("DIV", [el("P", [text("Steps:")])], ["el-p"]),
      el("DIV", [el("OL", [
        el("LI", [el("STRONG", [s1]), s1b]),
        el("LI", [s2]),
      ])], ["el-ol"]),
      el("DIV", [el("P", [text("End.")])], ["el-p"]),
    ], ["markdown-preview-view"]);
    const got = mapRenderedSelectionToRaw(raw, root, {
      startContainer: s1, startOffset: 0, endContainer: s2, endOffset: s2.length,
    } as unknown as Range, { includeHeadingPrefix: true });
    assert.ok(got, "two-item formatted ordered list should map");
    assert.ok(got!.text.includes("one"));
    assert.ok(got!.text.includes("step two"));
    assert.ok(got!.start <= raw.indexOf("**step"));
    assert.ok(got!.end >= raw.indexOf("step two") + "step two".length);
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("#154: dragging mid-line 'text: ipsum lorem' into trailing .mod-footer or <br> maps 'ipsum lorem' instead of returning null", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const text = (s: string): any => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, kids: any[], classes: string[] = []): any => ({
      nodeType: 1, tagName: tag, classList: { contains: (c: string) => classes.includes(c) }, childNodes: kids,
    });
    const raw = "text: ipsum lorem";
    const tNode = text("text: ipsum lorem");
    const modFooter = el("DIV", [], ["mod-footer"]);
    const root = el(
      "DIV",
      [el("DIV", [el("P", [tNode])], ["el-p"]), modFooter],
      ["markdown-preview-view"],
    );
    // Selection starts after `text: ` (offset 6) and ends at `(modFooter, 0)`.
    const got = mapRenderedSelectionToRaw(raw, root, {
      startContainer: tNode,
      startOffset: 6,
      endContainer: modFooter,
      endOffset: 0,
    } as unknown as Range);
    assert.ok(got);
    assert.equal(got!.text, "ipsum lorem");
    assert.equal(got!.start, 6);
    assert.equal(got!.end, 17);
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("#154: literal or backslash-escaped [[wikilinks]], blockquotes, smart typography, and virtualized context map cleanly", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const text = (s: string): any => ({ nodeType: 3, childNodes: [], textContent: s, length: s.length });
    const el = (tag: string, kids: any[], classes: string[] = []): any => ({
      nodeType: 1, tagName: tag, classList: { contains: (c: string) => classes.includes(c) }, childNodes: kids,
    });

    // 1. Literal [[...]] in rendered text alongside emphasis in raw (#154 console trace).
    const sel1 =
      "Mobility answers what equipment a unit is deploying ([[Unit Deployment List (UDL) in Meridian Mobility]]), how unit items are logically coupled together";
    const raw1 = `**Summary:** *Mobility* answers what equipment a unit is deploying ([[Unit Deployment List (UDL) in Meridian Mobility]]), how unit items are logically coupled together, and more.`;
    const t1 = text("Summary: "), t2 = text(`${sel1}, and more.`);
    const root1 = el("DIV", [el("P", [el("STRONG", [t1]), t2])]);
    const got1 = mapRenderedSelectionToRaw(raw1, root1, {
      startContainer: t2,
      startOffset: 0,
      endContainer: t2,
      endOffset: sel1.length,
    } as unknown as Range);
    assert.ok(got1);
    assert.match(got1!.text, /^\*Mobility\* answers/);

    // 2. Backslash-escaped \[\[...\]\] in raw.
    const raw2 = `Summary: Mobility answers what equipment a unit is deploying (\\[\\[Unit Deployment List (UDL) in Meridian Mobility\\]\\]), how unit items are logically coupled together.`;
    const t2b = text(`${sel1}.`);
    const root2 = el("DIV", [el("P", [text("Summary: "), t2b])]);
    const got2 = mapRenderedSelectionToRaw(raw2, root2, {
      startContainer: t2b,
      startOffset: 0,
      endContainer: t2b,
      endOffset: sel1.length,
    } as unknown as Range);
    assert.ok(got2);
    assert.equal(got2!.start, raw2.indexOf("Mobility"));

    // 3. Virtualized Reading mode: plain 'ipsum lorem' in unmounted section vs 'text: *ipsum* lorem' in mounted section.
    const raw3 = "# Intro\n\nEarlier ipsum lorem in prose.\n\n# Details\n\ntext: *ipsum* lorem";
    const p1 = text("text: "), p2 = text("ipsum"), p3 = text(" lorem");
    const root3 = el(
      "DIV",
      [
        el("DIV", [el("H1", [text("Details")])], ["el-h1"]),
        el("DIV", [el("P", [p1, el("EM", [p2]), p3])], ["el-p"]),
      ],
      ["markdown-preview-view"],
    );
    const got3 = mapRenderedSelectionToRaw(raw3, root3, {
      startContainer: p2,
      startOffset: 0,
      endContainer: p3,
      endOffset: p3.length,
    } as unknown as Range);
    assert.ok(got3);
    assert.equal(got3!.text, "*ipsum* lorem");
    assert.equal(got3!.start, raw3.indexOf("*ipsum* lorem"));

    // 4. Multi-line blockquote + smart typography.
    const raw4 = '> **Note:** "don\'t" split -- across\n> a wrapped blockquote line...';
    const bqText = text("“don’t” split – across a wrapped blockquote line…");
    const root4 = el("DIV", [el("BLOCKQUOTE", [el("P", [el("STRONG", [text("Note: ")]), bqText])])]);
    const got4 = mapRenderedSelectionToRaw(raw4, root4, {
      startContainer: bqText,
      startOffset: 0,
      endContainer: bqText,
      endOffset: bqText.length,
    } as unknown as Range);
    assert.ok(got4);
    assert.match(got4!.text, /^"don't" split/);
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("#153: Reading-view and Review-view cloze handlers never flip into raw Edit mode", () => {
  const reviewSrc = readFileSync("src/review-view.ts", "utf8");
  const mainSrc = readFileSync("main.ts", "utf8");

  const handleClozeSlice = reviewSrc.slice(
    reviewSrc.indexOf("private async handleClozeNow()"),
    reviewSrc.indexOf("getCurrentReviewFile()"),
  );
  assert.ok(handleClozeSlice.length > 100);
  assert.doesNotMatch(handleClozeSlice, /switchToEditForExactSelection/);

  const clozeMdSlice = mainSrc.slice(
    mainSrc.indexOf("private async clozeFromMarkdownView("),
    mainSrc.indexOf("private async extractSelection("),
  );
  assert.ok(clozeMdSlice.length > 100);
  assert.doesNotMatch(clozeMdSlice, /switchMarkdownToSource/);
  assert.doesNotMatch(clozeMdSlice, /this\.openResult\(/);
});
