import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DiagnosticRing } from "../src/ir/diagnostics";
import { resolveBundleBodyAnchor } from "../src/ir/bundle";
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

test("named selection failure corpus maps every terminal incident to an observable privacy-safe reason code and increments ring counters without leaking content", () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const ring = new DiagnosticRing();
    const shared = "Repeated or coincidental passage";
    const hostRaw = [
      `${shared} in section one.`,
      "",
      `${shared} in section two.`,
      "",
      "Visible lead %%hidden comment body%% visible tail.",
    ].join("\n");

    const commentRendered = makeText("Visible lead visible tail.");
    const dupRendered = makeText(shared);
    const embedRendered = makeText(shared);
    const generatedRendered = makeText(shared);
    const mathRendered = makeText(shared);
    const backlinksRendered = makeText(shared);
    const detachedNode = makeText(shared);

    const root = makeEl("DIV", ["markdown-preview-view"], [
      makeEl("DIV", ["el-p"], [makeEl("P", [], [commentRendered])]),
      makeEl("DIV", ["el-p"], [makeEl("P", [], [dupRendered])]),
      makeEl(
        "DIV",
        ["internal-embed", "markdown-embed"],
        [makeEl("P", [], [embedRendered])],
        { src: "OtherNote" },
      ),
      makeEl("DIV", ["block-language-dataview"], [makeEl("P", [], [generatedRendered])]),
      makeEl("DIV", ["el-p"], [makeEl("SPAN", ["katex"], [mathRendered])]),
      makeEl("DIV", ["embedded-backlinks"], [makeEl("DIV", [], [backlinksRendered])]),
    ]);
    const rootEl = root as unknown as HTMLElement;

    const rangeOver = (node: FakeNode): Range =>
      ({
        startContainer: node,
        startOffset: 0,
        endContainer: node,
        endOffset: (node.textContent ?? "").length,
      }) as unknown as Range;

    const domFixtures: ReadonlyArray<{
      id: string;
      surface: string;
      range: Range;
      expectedReason: string;
    }> = [
      {
        id: "obsidian-comment-divergence",
        surface: "markdown-reading",
        range: rangeOver(commentRendered),
        expectedReason: "unmapped-selection",
      },
      {
        id: "transcluded-note-coincidental",
        surface: "markdown-reading",
        range: rangeOver(embedRendered),
        expectedReason: "transclusion",
      },
      {
        id: "dataview-generated-coincidental",
        surface: "markdown-reading",
        range: rangeOver(generatedRendered),
        expectedReason: "generated",
      },
      {
        id: "katex-math-coincidental",
        surface: "review-body",
        range: rangeOver(mathRendered),
        expectedReason: "math",
      },
      {
        id: "embedded-backlinks-coincidental",
        surface: "markdown-reading",
        range: rangeOver(backlinksRendered),
        expectedReason: "backlinks",
      },
      {
        id: "cross-file-host-and-embed",
        surface: "markdown-reading",
        range: {
          startContainer: dupRendered,
          startOffset: 0,
          endContainer: embedRendered,
          endOffset: shared.length,
        } as unknown as Range,
        expectedReason: "cross-file",
      },
      {
        id: "detached-external-dom",
        surface: "rendered-external",
        range: rangeOver(detachedNode),
        expectedReason: "external",
      },
    ];

    for (const fixture of domFixtures) {
      const res = resolveHostRenderedSelection(hostRaw, rootEl, fixture.range);
      assert.notEqual(res.kind, "mapped", `fixture ${fixture.id} must not host-anchor`);
      const reason =
        res.kind === "blocked-non-host"
          ? res.domClassification.kind
          : "unmapped-selection";
      assert.equal(reason, fixture.expectedReason, `fixture ${fixture.id} reason`);
      ring.recordSelection({
        surface: fixture.surface,
        stage: "host-dom-gate",
        fallback: reason,
      });
    }

    const staleBundle = resolveBundleBodyAnchor("Rewritten note body", [
      { kind: "body", sourcePath: "Secret/Journal.md", text: "Old quote", start: 0, end: 9 },
    ]);
    assert.deepEqual(staleBundle, { kind: "downgraded", reason: "stale-source-mismatch" });
    ring.recordSelection({
      surface: "markdown-source",
      stage: "bundle-verify",
      fallback: staleBundle.reason,
    });

    const missingImg = resolveBundleBodyAnchor("Body without image", [
      { kind: "note-image", sourcePath: "Secret/Journal.md", markup: "![[gone.png]]", imagePath: "gone.png" },
    ]);
    assert.deepEqual(missingImg, { kind: "downgraded", reason: "missing-image-anchor" });
    ring.recordSelection({
      surface: "review-body",
      stage: "bundle-verify",
      fallback: missingImg.reason,
    });

    // Terminal no-selection & hostile untrusted strings (selected text, paths, URLs)
    ring.recordSelection({
      surface: "Private/Therapy Session.md",
      stage: "https://evil.example/leak?token=secret123",
      fallback: "Selected secret medical sentence",
      noSelectionReason: "cross-origin-unreadable",
    });

    const counters = ring.selectionCounters();
    assert.equal(counters.bySurface["markdown-reading"], 5);
    assert.equal(counters.bySurface["review-body"], 2);
    assert.equal(counters.bySurface["rendered-external"], 1);
    assert.equal(counters.bySurface["markdown-source"], 1);
    assert.equal(counters.bySurface["redacted"], 1);
    assert.equal(counters.byStage["host-dom-gate"], 7);
    assert.equal(counters.byStage["bundle-verify"], 2);
    assert.equal(counters.byStage["redacted"], 1);
    assert.equal(counters.byFallback["transclusion"], 1);
    assert.equal(counters.byFallback["generated"], 1);
    assert.equal(counters.byFallback["math"], 1);
    assert.equal(counters.byFallback["backlinks"], 1);
    assert.equal(counters.byFallback["cross-file"], 1);
    assert.equal(counters.byFallback["external"], 1);
    assert.equal(counters.byFallback["unmapped-selection"], 1);
    assert.equal(counters.byFallback["stale-source-mismatch"], 1);
    assert.equal(counters.byFallback["missing-image-anchor"], 1);
    assert.equal(counters.byFallback["redacted"], 1);
    assert.equal(counters.byNoSelectionReason["cross-origin-unreadable"], 1);

    const serialized = JSON.stringify(counters);
    for (const forbidden of ["Therapy", "Session.md", "evil.example", "secret123", "medical"]) {
      assert.ok(!serialized.includes(forbidden), `leaked ${forbidden} in counters`);
    }

    ring.clear();
    assert.deepEqual(ring.selectionCounters(), {
      bySurface: {},
      byStage: {},
      byFallback: {},
      byNoSelectionReason: {},
    });
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});
