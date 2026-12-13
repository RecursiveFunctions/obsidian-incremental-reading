import test from "node:test";
import assert from "node:assert/strict";
import {
  captureFromEditor,
  captureFromRenderedDom,
  captureFromPdf,
  captureFromExternalView,
  captureFromReview,
} from "../src/ir/selection-capture";
import {
  resolveSelectionProvenance,
  sanitizeSnapshotText,
  type ProvenanceResolverStage,
} from "../src/ir/selection-provenance";
import type { ElementId } from "../src/ir/ids";
import { normalizeNeedle } from "../src/ir/fuzzy-text";
import { stripExtractMarks } from "../src/ir/frontmatter-body";

if (typeof (globalThis as { Node?: unknown }).Node === "undefined") {
  (globalThis as { Node?: unknown }).Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
}

// Minimal fake DOM helpers matching test/selection-map.test.ts
interface FakeNode {
  nodeType: number;
  textContent: string;
  tagName?: string;
  className?: string;
  attrs?: Record<string, string>;
  childNodes: FakeNode[];
  parentNode: FakeNode | null;
  getAttribute?(name: string): string | null;
}

function makeText(text: string): FakeNode {
  return { nodeType: 3, textContent: text, childNodes: [], parentNode: null };
}

function makeEl(
  tagName: string,
  children: FakeNode[] = [],
  opts?: { className?: string; attrs?: Record<string, string> },
): FakeNode {
  const el: FakeNode = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    className: opts?.className ?? "",
    attrs: opts?.attrs ?? {},
    textContent: "",
    childNodes: children,
    parentNode: null,
    getAttribute(name: string) {
      return this.attrs?.[name] ?? null;
    },
  };
  for (const child of children) child.parentNode = el;
  Object.defineProperty(el, "textContent", {
    get() {
      return this.childNodes.map((c: FakeNode) => c.textContent).join("");
    },
  });
  return el;
}

function makeRange(
  startContainer: FakeNode,
  startOffset: number,
  endContainer: FakeNode,
  endOffset: number,
  text?: string,
): Range {
  const str =
    text ??
    (startContainer === endContainer && startContainer.nodeType === 3
      ? startContainer.textContent.slice(startOffset, endOffset)
      : "");
  const r = {
    startContainer,
    startOffset,
    endContainer,
    endOffset,
    collapsed: startContainer === endContainer && startOffset === endOffset,
    toString: () => str,
    cloneRange: () => makeRange(startContainer, startOffset, endContainer, endOffset, str),
  };
  return r as unknown as Range;
}

test("Phase 2.1: editor-offsets resolves exact on matching revision, relocates on unambiguous shift, and downgrades on ambiguous edit", () => {
  const full = "---\ntitle: Test\n---\n\nAlpha target beta.\nAlpha target gamma.";
  const targetStart = full.indexOf("target", full.indexOf("gamma") - 15);
  const targetEnd = targetStart + "target".length;

  const cap = captureFromEditor({
    operationId: "op_ed_1",
    action: "extract",
    surface: "markdown-source",
    sourcePath: "Notes/Test.md",
    rawBuffer: full,
    fromOffset: targetStart,
    toOffset: targetEnd,
  });
  assert.equal(cap.ok, true);
  if (!cap.ok) return;

  // 1) Same revision -> exact anchor at second occurrence
  const exact = resolveSelectionProvenance(cap.capture, { currentFullText: full });
  assert.equal(exact.kind, "anchored");
  if (exact.kind !== "anchored") return;
  assert.equal(exact.strength, "exact");
  assert.equal(exact.stage, "editor-offsets");
  assert.equal(exact.sourcePath, "Notes/Test.md");
  assert.equal(exact.rawText, "target");
  assert.ok(exact.anchor.quote.suffix.includes("gamma"));

  // 2) Unambiguous shift (header inserted above, context intact) -> contextual relocation
  const shifted = "---\ntitle: Test\n---\n\nNew heading\n\nAlpha target beta.\nAlpha target gamma.";
  const relocated = resolveSelectionProvenance(cap.capture, { currentFullText: shifted });
  assert.equal(relocated.kind, "anchored");
  if (relocated.kind !== "anchored") return;
  assert.equal(relocated.strength, "contextual");
  assert.equal(relocated.stage, "context-quote");
  assert.ok(relocated.anchor.quote.suffix.includes("gamma"));

  // 3) Truly ambiguous edit (both duplicates have identical altered context) -> downgrade, never stale offsets
  const ambiguous = "---\ntitle: Test\n---\n\nSame prefix target same suffix.\nSame prefix target same suffix.";
  const downgraded = resolveSelectionProvenance(cap.capture, { currentFullText: ambiguous });
  assert.equal(downgraded.kind, "source-snapshot");
  if (downgraded.kind !== "source-snapshot") return;
  assert.equal(downgraded.strength, "source-identified");
  assert.equal(downgraded.sourcePath, "Notes/Test.md");
  assert.equal(downgraded.text, "target");
  assert.equal(downgraded.reason, "ambiguous-source");
});

test("Phase 2.2: non-host DOM (generated, transclusion, backlinks, math, cross-file) never maps to coincidental host prose", () => {
  const hostBody = "Coincidental host prose appears verbatim here.\nAnd x = y + 1 is also here.";

  // 1) Generated Dataview block containing exact host prose
  const dvText = makeText("Coincidental host prose");
  const dvBlock = makeEl("div", [makeEl("p", [dvText])], { className: "block-language-dataview" });
  const rootDv = makeEl("div", [dvBlock]);
  const capDv = captureFromRenderedDom({
    operationId: "op_dv",
    action: "extract",
    surface: "markdown-reading",
    sourcePath: "Notes/Host.md",
    root: rootDv as unknown as HTMLElement,
    range: makeRange(dvText, 0, dvText, dvText.textContent.length),
  });
  assert.equal(capDv.ok, true);
  if (!capDv.ok) return;
  const resDv = resolveSelectionProvenance(capDv.capture, { currentBody: hostBody });
  assert.equal(resDv.kind, "source-snapshot");
  if (resDv.kind !== "source-snapshot") return;
  assert.equal(resDv.reason, "generated-content");
  assert.equal(resDv.text, "Coincidental host prose");

  // 2) Transclusion with resolved embedded source -> anchors to EMBEDDED source, not host
  const trText = makeText("Coincidental host prose");
  const embed = makeEl("div", [makeEl("p", [trText])], {
    className: "internal-embed markdown-embed",
    attrs: { src: "Notes/Embedded.md" },
  });
  const rootTr = makeEl("div", [embed]);
  const capTr = captureFromRenderedDom({
    operationId: "op_tr",
    action: "extract",
    surface: "markdown-reading",
    sourcePath: "Notes/Host.md",
    root: rootTr as unknown as HTMLElement,
    range: makeRange(trText, 0, trText, trText.textContent.length),
  });
  assert.equal(capTr.ok, true);
  if (!capTr.ok) return;

  const resTrAnchored = resolveSelectionProvenance(capTr.capture, {
    currentBody: hostBody,
    resolveTransclusionBody: (src: string) =>
      src === "Notes/Embedded.md"
        ? { sourcePath: "Notes/Embedded.md", body: "Intro. Coincidental host prose in embed." }
        : null,
  });
  assert.equal(resTrAnchored.kind, "anchored");
  if (resTrAnchored.kind !== "anchored") return;
  assert.equal(resTrAnchored.sourcePath, "Notes/Embedded.md");
  assert.equal(resTrAnchored.stage, "transclusion");

  // 3) Unresolved transclusion -> downgrades, NEVER matches hostBody!
  const resTrUnresolved = resolveSelectionProvenance(capTr.capture, {
    currentBody: hostBody,
  });
  assert.equal(resTrUnresolved.kind, "source-snapshot");
  if (resTrUnresolved.kind !== "source-snapshot") return;
  assert.equal(resTrUnresolved.reason, "transclusion-unresolved");

  // 4) MathJax block containing host text -> generated-content snapshot
  const mathText = makeText("x = y + 1");
  const mjx = makeEl("mjx-container", [mathText], { className: "MathJax" });
  const rootMath = makeEl("div", [mjx]);
  const capMath = captureFromRenderedDom({
    operationId: "op_math",
    action: "extract",
    surface: "markdown-reading",
    sourcePath: "Notes/Host.md",
    root: rootMath as unknown as HTMLElement,
    range: makeRange(mathText, 0, mathText, mathText.textContent.length),
  });
  assert.equal(capMath.ok, true);
  if (!capMath.ok) return;
  const resMath = resolveSelectionProvenance(capMath.capture, { currentBody: hostBody });
  assert.equal(resMath.kind, "source-snapshot");
  if (resMath.kind !== "source-snapshot") return;
  assert.equal(resMath.reason, "generated-content");

  // 5) External view without sourcePath -> detached snapshot
  const capExt = captureFromExternalView({
    operationId: "op_ext",
    action: "extract",
    selectedText: "Selected from third-party view",
  });
  assert.equal(capExt.ok, true);
  if (!capExt.ok) return;
  const resExt = resolveSelectionProvenance(capExt.capture);
  assert.equal(resExt.kind, "detached");
  if (resExt.kind !== "detached") return;
  assert.equal(resExt.reason, "external-view");
  assert.equal(resExt.text, "Selected from third-party view");
});

test("Phase 2.3: PDF text-layer, PDF region, and PDF OCR without selector resolve cleanly", () => {
  const capPdf = captureFromPdf({
    operationId: "op_pdf_1",
    action: "extract",
    surface: "pdf-text",
    sourcePath: "Papers/Attention.pdf",
    selectedText: "Scaled Dot-Product Attention",
    selector: { page: 4, selection: [12, 0, 14, 9] },
  });
  assert.equal(capPdf.ok, true);
  if (!capPdf.ok) return;
  const resPdf = resolveSelectionProvenance(capPdf.capture);
  assert.equal(resPdf.kind, "pdf");
  if (resPdf.kind !== "pdf") return;
  assert.equal(resPdf.stage, "pdf-selector");
  assert.equal(resPdf.selector.page, 4);

  // PDF OCR text without stable text-layer selector -> source-snapshot with pdf-ocr reason and pageHint
  const capOcr = captureFromPdf({
    operationId: "op_pdf_ocr",
    action: "extract",
    surface: "pdf-text",
    sourcePath: "Papers/Scanned.pdf",
    selectedText: "OCR extracted theorem",
    selector: null,
    pageHint: 7,
  });
  assert.equal(capOcr.ok, true);
  if (!capOcr.ok) return;
  const resOcr = resolveSelectionProvenance(capOcr.capture);
  assert.equal(resOcr.kind, "source-snapshot");
  if (resOcr.kind !== "source-snapshot") return;
  assert.equal(resOcr.reason, "pdf-ocr");
  assert.equal(resOcr.sourceHint?.pdfPageHint, 7);
});

test("Phase 2.4: sanitizeSnapshotText strips active HTML, remote images, and control chars while keeping prose", () => {
  const dirty =
    'Hello\u0007 <script>alert(1)</script><iframe src="https://evil.test">x</iframe>' +
    '<img src="https://tracker.test/p.png" alt="px"> ' +
    '![diagram](https://cdn.example.com/a.png) [click](javascript:alert(1)) world';
  const clean = sanitizeSnapshotText(dirty);
  assert.ok(!clean.includes("<script"));
  assert.ok(!clean.includes("<iframe"));
  assert.ok(!clean.includes("tracker.test"));
  assert.ok(!clean.includes("cdn.example.com"));
  assert.ok(!clean.includes("javascript:"));
  assert.ok(!clean.includes("\u0007"));
  assert.ok(clean.includes("Hello"));
  assert.ok(clean.includes("diagram"));
  assert.ok(clean.includes("click"));
  assert.ok(clean.includes("world"));
});

test("Phase 2.5 (Sabotage): disabling each resolver stage in turn never breaks the creation guarantee", () => {
  const body = "First paragraph.\n\nThe **quick brown** fox jumps over the lazy dog.\n\nLast paragraph.";
  const pText1 = makeText("The ");
  const strongText = makeText("quick brown");
  const pText2 = makeText(" fox jumps over the lazy dog.");
  const p = makeEl("p", [pText1, makeEl("strong", [strongText]), pText2]);
  const root = makeEl("div", [makeEl("p", [makeText("First paragraph.")]), p]);
  const range = makeRange(
    strongText,
    0,
    pText2,
    4,
    "quick brown fox",
  );

  const capDom = captureFromRenderedDom({
    operationId: "op_sab_dom",
    action: "extract",
    surface: "markdown-reading",
    sourcePath: "Notes/Fox.md",
    root: root as unknown as HTMLElement,
    range,
  });
  assert.equal(capDom.ok, true);
  if (!capDom.ok) return;

  const stages: ProvenanceResolverStage[] = [
    "editor-offsets",
    "exact-body-quote",
    "rendered-index",
    "context-quote",
    "block-line-reconstruction",
    "transclusion",
    "pdf-selector",
  ];

  // Disable one stage at a time -> must still resolve to anchored or snapshot, never empty
  for (const stage of stages) {
    const res = resolveSelectionProvenance(capDom.capture, {
      currentBody: body,
      disabledStages: new Set([stage]),
    });
    assert.notEqual(res.kind, "empty", `disabling ${stage} must not return empty`);
    if (res.kind === "empty") continue;
    assert.ok(res.text.includes("quick brown"), `disabling ${stage} must preserve text`);
  }

  // Disable ALL anchoring stages simultaneously -> must still fall forward to source-snapshot
  const resAllDisabled = resolveSelectionProvenance(capDom.capture, {
    currentBody: body,
    disabledStages: new Set(stages),
  });
  assert.equal(resAllDisabled.kind, "source-snapshot");
  if (resAllDisabled.kind === "source-snapshot") {
    assert.equal(resAllDisabled.text, "quick brown fox");
  }
});

test("Phase 2.6 (Property/fuzz): random markdown wrappers, Unicode, and duplicates preserve anchored-slice invariant", () => {
  // Deterministic LCG PRNG
  let seed = 0x51a7c3d1;
  const nextInt = (max: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };

  const tokens = [
    "spaced repetition",
    "café naïve résumé",
    "🧠 memory palace",
    "مرحبا بالعالم",
    "alpha_beta-gamma",
    "smart “quotes” & em—dash",
  ];
  const wrappers: Array<[string, string]> = [
    ["", ""],
    ["**", "**"],
    ["*", "*"],
    ["==", "=="],
    ["`", "`"],
    ["~~", "~~"],
  ];

  for (let i = 0; i < 120; i++) {
    const token = tokens[nextInt(tokens.length)]!;
    const [wL, wR] = wrappers[nextInt(wrappers.length)]!;
    const repeat = nextInt(3) === 0;
    const useCrlf = nextInt(2) === 0;
    const nl = useCrlf ? "\r\n" : "\n";
    const body = repeat
      ? `Intro ${i}${nl}${nl}Prefix ${wL}${token}${wR} suffix.${nl}${nl}Prefix ${wL}${token}${wR} suffix.`
      : `Intro ${i}${nl}${nl}Unique left ${i} ${wL}${token}${wR} unique right ${i}.`;

    const cap = captureFromReview({
      operationId: `op_fuzz_${i}`,
      action: i % 2 === 0 ? "extract" : "cloze",
      surface: "review-source-context",
      slotId: "el_slot_1" as ElementId,
      renderGeneration: 1,
      sourcePath: "Notes/Fuzz.md",
      selectedText: token,
      renderedContext: repeat
        ? { left: "Prefix ", right: " suffix." }
        : { left: `Unique left ${i} `, right: ` unique right ${i}.` },
    });
    assert.equal(cap.ok, true);
    if (!cap.ok) continue;

    const resolved = resolveSelectionProvenance(cap.capture, { currentBody: body });
    assert.notEqual(resolved.kind, "empty");

    if (resolved.kind === "anchored") {
      // Strict invariant: anchored slice must be in-bounds and normalize-equivalent to captured text
      assert.ok(resolved.bodyRange.start >= 0);
      assert.ok(resolved.bodyRange.end <= body.length);
      assert.ok(resolved.bodyRange.end > resolved.bodyRange.start);
      const sliced = body.slice(resolved.bodyRange.start, resolved.bodyRange.end);
      assert.equal(sliced, resolved.rawText);
      const normSlice = normalizeNeedle(stripExtractMarks(sliced));
      const normCap = normalizeNeedle(token);
      if (normCap.length > 0) {
        assert.ok(
          normSlice.includes(normCap),
          `anchored slice "${sliced}" did not normalize-match "${token}"`,
        );
      }
      // Ambiguous repeated identical context must NEVER produce an anchored result
      assert.equal(repeat, false, `ambiguous duplicate case ${i} must not anchor`);
    } else {
      assert.ok(resolved.kind === "source-snapshot" || resolved.kind === "detached");
      assert.equal(resolved.text, sanitizeSnapshotText(token));
    }
  }
});

test("Phase 2.7: body-only editor revision match emits exact provenance and snapshot sanitizer strips svg/video/unquoted-img/angle-remote-images while preserving generics", () => {
  const body = "Alpha sentence. Target fact about spaced repetition. Omega sentence.";
  const edCap = captureFromEditor({
    operationId: "op_body_rev_exact",
    action: "extract",
    surface: "markdown-source",
    sourcePath: "Notes/Study.md",
    rawBuffer: body,
    fromOffset: body.indexOf("Target fact"),
    toOffset: body.indexOf("Target fact") + "Target fact about spaced repetition.".length,
  });
  assert.equal(edCap.ok, true);
  if (!edCap.ok) return;

  const exactRes = resolveSelectionProvenance(edCap.capture, {
    currentBody: body,
  });
  assert.equal(exactRes.kind, "anchored");
  if (exactRes.kind === "anchored") {
    assert.equal(exactRes.strength, "exact");
    assert.equal(exactRes.stage, "editor-offsets");
  }

  const hostile = [
    "Keep Array<T> and Map<K, V> intact.",
    '<svg onload="alert(1)"><script>x()</script></svg>',
    '<video src="https://evil.example/a.mp4">bad</video>',
    "<img src=https://evil.example/pixel.gif>",
    "![diagram](<https://evil.example/track.png>)",
    "![[local-figure.png]]",
  ].join("\n");
  const clean = sanitizeSnapshotText(hostile);
  assert.match(clean, /Array<T> and Map<K, V>/);
  assert.match(clean, /!\[\[local-figure\.png\]\]/);
  assert.match(clean, /diagram/);
  assert.doesNotMatch(clean, /<svg|<video|<img|onload=|evil\.example/i);
});

test("Phase 2.8 (Security): makeSnapshotFallback never restores raw unsanitized HTML or remote image beacons when sanitization strips everything", () => {
  const hostilePayloads = [
    "<script>alert(1)</script>",
    '<img src="https://evil.example/pixel.png">',
    "![](https://evil.example/beacon.gif)",
    "<!-- hidden tracking comment -->",
    "<svg onload=alert(1)></svg>",
  ];

  for (const payload of hostilePayloads) {
    const cap = captureFromReview({
      operationId: `op_hostile_${payload.length}`,
      action: "extract",
      surface: "review-body",
      slotId: "el_slot_sec" as ElementId,
      renderGeneration: 1,
      sourcePath: "Notes/Hostile.md",
      selectedText: payload,
      domClassification: { kind: "generated" },
    });
    assert.equal(cap.ok, true);
    if (!cap.ok) continue;

    const resolved = resolveSelectionProvenance(cap.capture, {
      currentBody: "Benign host prose.",
    });
    assert.equal(
      resolved.kind,
      "empty",
      `hostile payload ${JSON.stringify(payload)} must resolve to empty, never raw snapshot`,
    );
  }
});
