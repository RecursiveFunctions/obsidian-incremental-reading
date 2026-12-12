import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canMapSelectionToHostNote,
  classifyRenderedSelectionDom,
  mapRenderedSelectionToRaw,
  resolveHostRenderedSelection,
} from "../src/ir/selection-map";

interface FakeNode {
  nodeType: number;
  childNodes: FakeNode[];
  parentNode?: FakeNode | null;
  parentElement?: FakeNode | null;
  textContent?: string;
  length?: number;
  tagName?: string;
  attrs?: Record<string, string>;
  getAttribute?: (name: string) => string | null;
  classList?: { contains: (cls: string) => boolean };
}

function makeText(value: string): FakeNode {
  return {
    nodeType: 3,
    childNodes: [],
    textContent: value,
    length: value.length,
  };
}

function makeEl(
  tag: string,
  classes: string[],
  children: FakeNode[],
  attrs: Record<string, string> = {},
): FakeNode {
  const node: FakeNode = {
    nodeType: 1,
    tagName: tag,
    attrs,
    getAttribute: (name: string) => (name in attrs ? attrs[name]! : null),
    classList: { contains: (cls: string) => classes.includes(cls) },
    childNodes: children,
  };
  for (const child of children) {
    child.parentNode = node;
    child.parentElement = node;
  }
  return node;
}

test("classifyRenderedSelectionDom blocks transcluded, generated, backlink, math, and cross-file selections from coincidental host-note anchoring", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const shared = "Coincidental theorem statement";
    const raw = [
      "# Host Note",
      "",
      `${shared} appears once in the host note.`,
      "",
      "![[LemmaNote#Proof]]",
      "",
      "```dataview",
      "LIST FROM #math",
      "```",
    ].join("\n");

    const hostText = makeText(`${shared} appears once in the host note.`);
    const embedText = makeText(shared);
    const dataviewText = makeText(shared);
    const backlinkText = makeText(shared);
    const mathText = makeText(shared);

    const root = makeEl("DIV", ["markdown-preview-view"], [
      makeEl("DIV", ["el-p"], [makeEl("P", [], [hostText])]),
      makeEl(
        "DIV",
        ["internal-embed", "markdown-embed", "is-loaded"],
        [makeEl("DIV", ["markdown-embed-content"], [makeEl("P", [], [embedText])])],
        { src: "LemmaNote#Proof" },
      ),
      makeEl(
        "DIV",
        ["block-language-dataview"],
        [makeEl("UL", ["dataview", "list-view-ul"], [makeEl("LI", [], [dataviewText])])],
      ),
      makeEl(
        "DIV",
        ["el-p"],
        [makeEl("MJX-CONTAINER", ["MathJax"], [makeEl("SPAN", [], [mathText])])],
      ),
      makeEl(
        "DIV",
        ["embedded-backlinks"],
        [makeEl("DIV", ["search-result-file-matches"], [backlinkText])],
      ),
    ]);

    const rootEl = root as unknown as HTMLElement;

    // Positive control: host paragraph maps cleanly.
    const hostRange = {
      startContainer: hostText,
      startOffset: 0,
      endContainer: hostText,
      endOffset: shared.length,
    } as unknown as Range;
    const hostClass = classifyRenderedSelectionDom(rootEl, hostRange);
    assert.deepEqual(hostClass, { kind: "host-body" });
    assert.equal(canMapSelectionToHostNote(hostClass), true);
    const hostMapped = mapRenderedSelectionToRaw(raw, rootEl, hostRange);
    assert.ok(hostMapped);
    assert.equal(hostMapped!.text, shared);

    // Negative control 1: transcluded embed with coincidental host text.
    const embedRange = {
      startContainer: embedText,
      startOffset: 0,
      endContainer: embedText,
      endOffset: shared.length,
    } as unknown as Range;
    const embedClass = classifyRenderedSelectionDom(rootEl, embedRange);
    assert.equal(embedClass.kind, "transclusion");
    if (embedClass.kind === "transclusion") {
      assert.equal(embedClass.embedSource, "LemmaNote#Proof");
    }
    assert.equal(canMapSelectionToHostNote(embedClass), false);
    assert.equal(mapRenderedSelectionToRaw(raw, rootEl, embedRange), null);

    // Negative control 2: Dataview generated block with coincidental host text.
    const dataviewRange = {
      startContainer: dataviewText,
      startOffset: 0,
      endContainer: dataviewText,
      endOffset: shared.length,
    } as unknown as Range;
    const dataviewClass = classifyRenderedSelectionDom(rootEl, dataviewRange);
    assert.equal(dataviewClass.kind, "generated");
    assert.equal(canMapSelectionToHostNote(dataviewClass), false);
    assert.equal(mapRenderedSelectionToRaw(raw, rootEl, dataviewRange), null);

    // Negative control 3: MathJax rendered subtree with coincidental host text.
    const mathRange = {
      startContainer: mathText,
      startOffset: 0,
      endContainer: mathText,
      endOffset: shared.length,
    } as unknown as Range;
    const mathClass = classifyRenderedSelectionDom(rootEl, mathRange);
    assert.equal(mathClass.kind, "math");
    assert.equal(canMapSelectionToHostNote(mathClass), false);
    assert.equal(mapRenderedSelectionToRaw(raw, rootEl, mathRange), null);

    // Negative control 4: Embedded backlinks footer with coincidental host text.
    const backlinkRange = {
      startContainer: backlinkText,
      startOffset: 0,
      endContainer: backlinkText,
      endOffset: shared.length,
    } as unknown as Range;
    const backlinkClass = classifyRenderedSelectionDom(rootEl, backlinkRange);
    assert.equal(backlinkClass.kind, "backlinks");
    assert.equal(canMapSelectionToHostNote(backlinkClass), false);
    assert.equal(mapRenderedSelectionToRaw(raw, rootEl, backlinkRange), null);

    // Negative control 5: Cross-file selection spanning host body and transclusion.
    const crossRange = {
      startContainer: hostText,
      startOffset: 0,
      endContainer: embedText,
      endOffset: shared.length,
    } as unknown as Range;
    const crossClass = classifyRenderedSelectionDom(rootEl, crossRange);
    assert.equal(crossClass.kind, "cross-file");
    assert.equal(canMapSelectionToHostNote(crossClass), false);
    assert.equal(mapRenderedSelectionToRaw(raw, rootEl, crossRange), null);

    // Caller-pipeline negative control: resolveHostRenderedSelection must not
    // fall through to whole-host fuzzyLocateInBody on transcluded/generated DOM.
    const embedPipeline = resolveHostRenderedSelection(raw, rootEl, embedRange, {
      rawSelectionText: shared,
      includeHeadingPrefix: true,
    });
    assert.equal(embedPipeline.kind, "blocked-non-host");

    const dataviewPipeline = resolveHostRenderedSelection(raw, rootEl, dataviewRange, {
      rawSelectionText: shared,
    });
    assert.equal(dataviewPipeline.kind, "blocked-non-host");
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("MarkdownView and ReviewView callers gate whole-note fuzzy fallback behind DOM classification and verify Review bundle spans", () => {
  const mainSrc = readFileSync("main.ts", "utf8");
  const reviewSrc = readFileSync("src/review-view.ts", "utf8");

  assert.match(mainSrc, /resolveHostRenderedSelection\(/);
  assert.match(reviewSrc, /resolveHostRenderedSelection\(/);
  assert.match(reviewSrc, /resolveBundleBodyAnchor\(/);
});
