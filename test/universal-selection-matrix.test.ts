import test from "node:test";
import assert from "node:assert/strict";
import { toAnkiTsv } from "../src/ir/anki-export";
import { buildPromoteEvent } from "../src/ir/extract";
import type { DeviceId, ElementId, EventId } from "../src/ir/ids";
import { compact, fold } from "../src/ir/log";
import { validElement, validateIrEvent, type IrElement, type IrEvent } from "../src/ir/model";
import { SelectionActionService } from "../src/ir/selection-action";
import {
  captureFromEditor,
  captureFromExternalView,
  captureFromPdf,
  captureFromRenderedDom,
  captureFromReview,
  newOperationId,
} from "../src/ir/selection-capture";
import {
  resolveSelectionProvenance,
  type ProvenanceResolverStage,
} from "../src/ir/selection-provenance";

interface FakeNode {
  nodeType: number;
  tagName?: string;
  textContent: string | null;
  parentNode: FakeNode | null;
  childNodes: FakeNode[];
  classList?: { contains(c: string): boolean };
  getAttribute?(name: string): string | null;
  contains?(other: FakeNode | null): boolean;
}

function makeText(text: string): FakeNode {
  return {
    nodeType: 3,
    textContent: text,
    parentNode: null,
    childNodes: [],
  };
}

function makeEl(
  tagName: string,
  classes: string[] = [],
  children: FakeNode[] = [],
  attrs: Record<string, string> = {},
): FakeNode {
  const cls = new Set(classes);
  const el: FakeNode = {
    nodeType: 1,
    tagName,
    textContent: null,
    parentNode: null,
    childNodes: [],
    classList: { contains: (c) => cls.has(c) },
    getAttribute: (name) => attrs[name] ?? null,
    contains(other) {
      let cur: FakeNode | null = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
  };
  for (const child of children) {
    child.parentNode = el;
    el.childNodes.push(child);
  }
  return el;
}

function rangeBetween(
  startContainer: FakeNode,
  startOffset: number,
  endContainer: FakeNode,
  endOffset: number,
  visibleText: string,
): Range {
  const r = {
    startContainer,
    startOffset,
    endContainer,
    endOffset,
    toString: () => visibleText,
    cloneRange: () => r,
  };
  return r as unknown as Range;
}

function makeService() {
  const events: IrEvent[] = [];
  let lamport = 1;
  const service = new SelectionActionService({
    deviceId: "dev_matrix" as DeviceId,
    nextLamport: () => lamport++,
    now: () => 1_700_000_000_000,
    appendEvent: async (ev) => {
      events.push(ev);
    },
  });
  return { service, events };
}

test("Matrix 1: parametric Reading-view DOM matrix preserves creation guarantee and non-host anchor discipline", async () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    interface Case {
      readonly name: string;
      readonly raw: string;
      readonly buildDom: () => { root: FakeNode; range: Range };
      readonly forbidHostAnchor?: boolean;
      readonly expectedVisible: string;
    }

    const cases: Case[] = [
      {
        name: "plain paragraph with trailing skipped footer node",
        raw: "First paragraph with unique insight.",
        expectedVisible: "unique insight",
        buildDom: () => {
          const t = makeText("First paragraph with unique insight.");
          const footer = makeEl("DIV", ["mod-footer"], [makeText("Backlinks")]);
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("DIV", ["el-p"], [makeEl("P", [], [t])]),
            footer,
          ]);
          return { root, range: rangeBetween(t, 21, t, 35, "unique insight") };
        },
      },
      {
        name: "inline bold, italic, wikilink, code, highlight, and tag",
        raw: "Read **bold** *italic* [[Target|alias]] `code` ==lit== #topic today.",
        expectedVisible: "bold italic alias code lit #topic",
        buildDom: () => {
          const t = makeText("Read bold italic alias code lit #topic today.");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("P", [], [t]),
          ]);
          return {
            root,
            range: rangeBetween(t, 5, t, 38, "bold italic alias code lit #topic"),
          };
        },
      },
      {
        name: "nested task list item",
        raw: "- [x] Parent task\n  - [ ] Nested child item with detail",
        expectedVisible: "Nested child item with detail",
        buildDom: () => {
          const t = makeText("Nested child item with detail");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("UL", [], [makeEl("LI", [], [t])]),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Nested child item with detail") };
        },
      },
      {
        name: "blockquote and callout body",
        raw: "> [!note] Callout\n> Remember the spacing effect in study.",
        expectedVisible: "Remember the spacing effect in study.",
        buildDom: () => {
          const t = makeText("Remember the spacing effect in study.");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("DIV", ["callout"], [makeEl("P", [], [t])]),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Remember the spacing effect in study.") };
        },
      },
      {
        name: "table cell and footnote",
        raw: "| Term | Meaning |\n| --- | --- |\n| Stability | Interval at 90% retrievability |\n\nFootnote[^1]\n[^1]: Extra note.",
        expectedVisible: "Interval at 90% retrievability",
        buildDom: () => {
          const t = makeText("Interval at 90% retrievability");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("TABLE", [], [makeEl("TR", [], [makeEl("TD", [], [t])])]),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Interval at 90% retrievability") };
        },
      },
      {
        name: "obsidian comment hidden from rendered text",
        raw: "Alpha %%secret comment%% omega.",
        expectedVisible: "Alpha omega.",
        buildDom: () => {
          const t = makeText("Alpha omega.");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("P", [], [t]),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Alpha omega.") };
        },
      },
      {
        name: "smart punctuation, escapes, NBSP, and zero-width characters",
        raw: "Don't escape \\[brackets\\] --- \"quoted\" prose.",
        expectedVisible: "Don’t escape [brackets] — “quoted”\u00A0prose.",
        buildDom: () => {
          const vis = "Don’t escape [brackets] — “quoted”\u00A0prose.";
          const t = makeText(vis);
          const root = makeEl("DIV", ["markdown-preview-view"], [makeEl("P", [], [t])]);
          return { root, range: rangeBetween(t, 0, t, vis.length, vis) };
        },
      },
      {
        name: "CRLF, BOM, emoji surrogate pair, combining mark, and RTL Arabic",
        raw: "\uFEFFLine one\r\nCafé 🚀 مرحبا بالعالم\r\nLine three",
        expectedVisible: "Café 🚀 مرحبا بالعالم",
        buildDom: () => {
          const vis = "Café 🚀 مرحبا بالعالم";
          const t = makeText(vis);
          const root = makeEl("DIV", ["markdown-preview-view"], [makeEl("P", [], [t])]);
          return { root, range: rangeBetween(t, 0, t, vis.length, vis) };
        },
      },
      {
        name: "ambiguous repeated text without distinguishing context downgrades cleanly",
        raw: "Same phrase.\n\nSame phrase.\n\nSame phrase.",
        expectedVisible: "Same phrase.",
        forbidHostAnchor: true,
        buildDom: () => {
          const t = makeText("Same phrase.");
          const root = makeEl("DIV", ["markdown-preview-view"], [makeEl("P", [], [t])]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Same phrase.") };
        },
      },
      {
        name: "transcluded internal-embed with coincidental host text never host-anchors",
        raw: "Coincidental host prose appears here.",
        expectedVisible: "Coincidental host prose",
        forbidHostAnchor: true,
        buildDom: () => {
          const t = makeText("Coincidental host prose");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("DIV", ["internal-embed", "markdown-embed"], [makeEl("P", [], [t])], {
              src: "OtherNote",
            }),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Coincidental host prose") };
        },
      },
      {
        name: "dataview generated block with coincidental host text never host-anchors",
        raw: "Coincidental host prose appears here.",
        expectedVisible: "Coincidental host prose",
        forbidHostAnchor: true,
        buildDom: () => {
          const t = makeText("Coincidental host prose");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("DIV", ["block-language-dataview"], [makeEl("P", [], [t])]),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Coincidental host prose") };
        },
      },
      {
        name: "katex math span with coincidental host text never host-anchors",
        raw: "x + y = z",
        expectedVisible: "x + y = z",
        forbidHostAnchor: true,
        buildDom: () => {
          const t = makeText("x + y = z");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("P", [], [makeEl("SPAN", ["katex"], [t])]),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "x + y = z") };
        },
      },
      {
        name: "embedded backlinks pane never host-anchors",
        raw: "Shared line in host",
        expectedVisible: "Shared line in host",
        forbidHostAnchor: true,
        buildDom: () => {
          const t = makeText("Shared line in host");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("DIV", ["embedded-backlinks"], [makeEl("DIV", [], [t])]),
          ]);
          return { root, range: rangeBetween(t, 0, t, t.textContent!.length, "Shared line in host") };
        },
      },
      {
        name: "cross-block selection across <br> and <hr>",
        raw: "First line\nSecond line\n\n---\n\nThird line",
        expectedVisible: "First line\nSecond line",
        buildDom: () => {
          const t1 = makeText("First line");
          const br = makeEl("BR");
          const t2 = makeText("Second line");
          const hr = makeEl("HR");
          const root = makeEl("DIV", ["markdown-preview-view"], [
            makeEl("P", [], [t1, br, t2]),
            hr,
          ]);
          return { root, range: rangeBetween(t1, 0, t2, t2.textContent!.length, "First line\nSecond line") };
        },
      },
    ];

    const { service } = makeService();
    for (const c of cases) {
      const { root, range } = c.buildDom();
      const capRes = captureFromRenderedDom({
        operationId: newOperationId(),
        action: "extract",
        surface: "markdown-reading",
        sourcePath: "Notes/Matrix.md",
        root: root as unknown as HTMLElement,
        range,
      });
      assert.equal(capRes.ok, true, `case ${c.name} must capture`);
      if (!capRes.ok) continue;

      const resolved = resolveSelectionProvenance(capRes.capture, {
        currentBody: c.raw,
      });
      assert.notEqual(resolved.kind, "empty", `case ${c.name} must never return empty`);
      if (c.forbidHostAnchor) {
        assert.notEqual(
          resolved.kind,
          "anchored",
          `case ${c.name} must never emit a host anchor`,
        );
      } else if (resolved.kind === "anchored") {
        assert.ok(
          resolved.bodyRange.start >= 0 &&
            resolved.bodyRange.end > resolved.bodyRange.start &&
            resolved.bodyRange.end <= c.raw.length,
          `case ${c.name} anchor bounds invalid`,
        );
      }

      const outcome = await service.execute(capRes.capture, {
        parentId: "el_root" as ElementId,
        priority: 40,
        preResolved: resolved,
      });
      assert.equal(outcome.kind, "created", `case ${c.name} must create an item`);
      if (outcome.kind === "created") {
        assert.equal(validElement(outcome.element), true, `case ${c.name} element valid`);
        assert.equal(validateIrEvent(outcome.event), null, `case ${c.name} event valid`);
        assert.ok(outcome.element.text && outcome.element.text.trim().length > 0);
      }
    }
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("Matrix 2: stage-degradation resilience guarantees creation as evidence weakens from exact to snapshot", async () => {
  const body = "Alpha sentence. Target fact about spaced repetition. Omega sentence.";
  const { service } = makeService();

  // Stage 1: Exact editor capture
  const edCap = captureFromEditor({
    operationId: newOperationId(),
    action: "extract",
    surface: "markdown-source",
    sourcePath: "Notes/Study.md",
    rawBuffer: body,
    fromOffset: body.indexOf("Target fact"),
    toOffset: body.indexOf("Target fact") + "Target fact about spaced repetition.".length,
  });
  assert.equal(edCap.ok, true);
  if (!edCap.ok) return;
  const exactRes = await service.execute(edCap.capture, {
    parentId: null,
    priority: 50,
    resolveOptions: { currentBody: body },
  });
  assert.equal(exactRes.kind, "created");
  if (exactRes.kind === "created") {
    assert.equal(exactRes.provenance, "exact");
    assert.equal(exactRes.element.anchorState, "ok");
  }

  // Stage 2: Stale editor revision (source rewritten before commit) -> downgrades to snapshot, never stale offsets
  const staleRes = await service.execute(
    { ...edCap.capture, operationId: newOperationId() },
    {
      parentId: null,
      priority: 50,
      resolveOptions: { currentBody: "Completely rewritten document without the original quote." },
    },
  );
  assert.equal(staleRes.kind, "created");
  if (staleRes.kind === "created") {
    assert.equal(staleRes.provenance, "source-identified");
    assert.equal(staleRes.element.anchorState, "detached");
    assert.equal(staleRes.element.anchor, undefined);
    assert.equal(staleRes.element.text, "Target fact about spaced repetition.");
  }

  // Stage 3: PDF OCR without coordinates -> source-identified snapshot with page hint
  const pdfCap = captureFromPdf({
    operationId: newOperationId(),
    action: "extract",
    surface: "pdf-text",
    sourcePath: "Papers/Scan.pdf",
    pageHint: 7,
    selectedText: "OCR extracted line without bounding coordinates",
  });
  assert.equal(pdfCap.ok, true);
  if (!pdfCap.ok) return;
  const pdfRes = await service.execute(pdfCap.capture, {
    parentId: null,
    priority: 50,
  });
  assert.equal(pdfRes.kind, "created");
  if (pdfRes.kind === "created") {
    assert.equal(pdfRes.element.anchorState, "detached");
    assert.equal(pdfRes.element.captureProvenance?.pdfPageHint, 7);
  }

  // Stage 4: External view with no source path -> detached snapshot
  const extCap = captureFromExternalView({
    operationId: newOperationId(),
    action: "extract",
    selectedText: "Text selected in third-party canvas card",
  });
  assert.equal(extCap.ok, true);
  if (!extCap.ok) return;
  const extRes = await service.execute(extCap.capture, {
    parentId: null,
    priority: 50,
  });
  assert.equal(extRes.kind, "created");
  if (extRes.kind === "created") {
    assert.equal(extRes.provenance, "snapshot-only");
    assert.equal(extRes.element.anchorState, "detached");
  }
});

test("Matrix 3: detached snapshot extract and cloze survive fold, compaction, promotion, Anki export, and older-reader strip", async () => {
  const { service, events } = makeService();

  const extractCap = captureFromReview({
    operationId: newOperationId(),
    action: "extract",
    surface: "review-body",
    slotId: "el_parent" as ElementId,
    renderGeneration: 1,
    sourcePath: "Notes/Source.md",
    selectedText: "Snapshot extract prose from generated review DOM.",
    domClassification: { kind: "generated" },
  });
  assert.equal(extractCap.ok, true);
  if (!extractCap.ok) return;
  const extractOut = await service.execute(extractCap.capture, {
    parentId: "el_parent" as ElementId,
    priority: 35,
  });
  assert.equal(extractOut.kind, "created");
  if (extractOut.kind !== "created") return;

  const clozeCap = captureFromReview({
    operationId: newOperationId(),
    action: "cloze",
    surface: "review-body",
    slotId: "el_parent" as ElementId,
    renderGeneration: 1,
    sourcePath: "Notes/Source.md",
    selectedText: "hippocampus",
    renderedContext: {
      left: "Memory consolidation depends on the ",
      right: " during sleep.",
      blockText: "Memory consolidation depends on the hippocampus during sleep.",
    },
    domClassification: { kind: "generated" },
  });
  assert.equal(clozeCap.ok, true);
  if (!clozeCap.ok) return;
  const clozeOut = await service.execute(clozeCap.capture, {
    parentId: "el_parent" as ElementId,
    priority: 25,
    clozeHint: "brain region",
  });
  assert.equal(clozeOut.kind, "created");
  if (clozeOut.kind !== "created") return;

  // Promote the snapshot extract
  const promoteEv = buildPromoteEvent({
    elementId: extractOut.element.id,
    notePath: "Extracts/Snapshot Extract.md",
    eventId: "ev_promote_1" as EventId,
    device: "dev_matrix" as DeviceId,
    lamport: 99,
    now: 1_700_000_005_000,
  });
  events.push(promoteEv);

  // Fold & compact
  const folded = fold(events);
  const foldedExtract = folded.elements.get(extractOut.element.id);
  const foldedCloze = folded.elements.get(clozeOut.element.id);
  assert.ok(foldedExtract);
  assert.ok(foldedCloze);
  assert.equal(foldedExtract.notePath, "Extracts/Snapshot Extract.md");
  assert.equal(foldedExtract.captureProvenance?.sourcePath, "Notes/Source.md");
  assert.equal(foldedCloze.anchorState, "detached");
  assert.match(foldedCloze.text ?? "", /\{\{c1::hippocampus::brain region\}\}/);

  const compacted = compact(events, 1_700_000_010_000, { maxEvents: 0 });
  assert.deepEqual(
    compacted.snapshot.elements.get(clozeOut.element.id)?.captureProvenance,
    foldedCloze.captureProvenance,
  );
  assert.deepEqual(
    compacted.snapshot.elements.get(extractOut.element.id)?.captureProvenance,
    foldedExtract.captureProvenance,
  );

  // Anki TSV export includes the snapshot cloze item
  const tsv = toAnkiTsv([foldedCloze], { deck: "IR::Snapshots" });
  assert.match(tsv, /hippocampus/);
  assert.match(tsv, /\{\{c1::hippocampus::brain region\}\}/);

  // Older reader compatibility: stripping captureProvenance leaves a valid detached element
  const legacyReaderCopy: IrElement = { ...foldedCloze };
  delete (legacyReaderCopy as { captureProvenance?: unknown }).captureProvenance;
  assert.equal(validElement(legacyReaderCopy), true);
  assert.equal(legacyReaderCopy.anchorState, "detached");
  assert.match(legacyReaderCopy.text ?? "", /hippocampus/);
});

test("Matrix 4 (Sabotage): disabling each resolver stage in turn never breaks extract or cloze creation", async () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const raw = "Lead-in sentence. Unique scientific principle here. Trailing context.";
    const t = makeText(raw);
    const root = makeEl("DIV", ["markdown-preview-view"], [makeEl("P", [], [t])]);
    const phrase = "Unique scientific principle here.";
    const start = raw.indexOf(phrase);
    const range = rangeBetween(t, start, t, start + phrase.length, phrase);

    const stages: ProvenanceResolverStage[] = [
      "editor-offsets",
      "exact-body-quote",
      "rendered-index",
      "context-quote",
      "block-line-reconstruction",
      "transclusion",
      "pdf-selector",
    ];

    const { service } = makeService();
    // Single-stage disable AND cumulative all-anchor-stages disable
    const stageSets: ReadonlyArray<ReadonlySet<ProvenanceResolverStage>> = [
      ...stages.map((s) => new Set<ProvenanceResolverStage>([s])),
      new Set<ProvenanceResolverStage>(stages),
    ];

    for (const disabledStages of stageSets) {
      for (const action of ["extract", "cloze"] as const) {
        const cap = captureFromRenderedDom({
          operationId: newOperationId(),
          action,
          surface: "markdown-reading",
          sourcePath: "Notes/Sabotage.md",
          root: root as unknown as HTMLElement,
          range,
        });
        assert.equal(cap.ok, true);
        if (!cap.ok) continue;

        const outcome = await service.execute(cap.capture, {
          parentId: "el_root" as ElementId,
          priority: 45,
          resolveOptions: {
            currentBody: raw,
            disabledStages,
          },
        });
        assert.equal(
          outcome.kind,
          "created",
          `action=${action} disabled=${[...disabledStages].join(",")} must still create`,
        );
        if (outcome.kind === "created") {
          assert.equal(validElement(outcome.element), true);
          assert.equal(validateIrEvent(outcome.event), null);
          assert.ok(outcome.element.text.includes(phrase));
          if (disabledStages.size === stages.length) {
            assert.equal(outcome.element.anchorState, "detached");
            assert.equal(outcome.element.anchor, undefined);
          }
        }
      }
    }
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});

test("Matrix 5 (DOM wrapper fuzz): random skipped nodes and inline wrappers never emit out-of-bounds or mismatched host anchors", async () => {
  const prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    let seed = 0x7f4a7c15;
    const nextInt = (max: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % max;
    };

    const phrases = [
      "active recall strengthens retrieval",
      "naïve café — résumé",
      "🎯 spaced review",
      "α + β = γ",
      "RTL سلام دنیا",
    ];
    const skippedClasses = ["mod-footer", "copy-code-button", "callout-fold", "mod-header"];
    const inlineTags = ["SPAN", "STRONG", "EM", "MARK", "CODE"];

    for (let i = 0; i < 60; i++) {
      const phrase = phrases[nextInt(phrases.length)]!;
      const nl = nextInt(2) === 0 ? "\r\n" : "\n";
      const dup = nextInt(3) === 0;
      const raw = dup
        ? `Intro ${i}${nl}${nl}${phrase}${nl}${nl}${phrase}`
        : `Intro ${i}${nl}${nl}Before ${i} ${phrase} after ${i}.`;

      const tag = inlineTags[nextInt(inlineTags.length)]!;
      const skipCls = skippedClasses[nextInt(skippedClasses.length)]!;
      const t = makeText(phrase);
      const wrapped = makeEl(tag, [], [t]);
      const skipped = makeEl("DIV", [skipCls], [makeText("UI chrome")]);
      const root = makeEl("DIV", ["markdown-preview-view"], [
        makeEl("DIV", ["el-p"], [
          makeEl("P", [], [
            makeText(dup ? "" : `Before ${i} `),
            wrapped,
            makeText(dup ? "" : ` after ${i}.`),
          ]),
        ]),
        skipped,
      ]);

      const cap = captureFromRenderedDom({
        operationId: newOperationId(),
        action: i % 2 === 0 ? "extract" : "cloze",
        surface: "markdown-reading",
        sourcePath: "Notes/DomFuzz.md",
        root: root as unknown as HTMLElement,
        range: rangeBetween(t, 0, t, phrase.length, phrase),
      });
      assert.equal(cap.ok, true);
      if (!cap.ok) continue;

      const resolved = resolveSelectionProvenance(cap.capture, { currentBody: raw });
      assert.notEqual(resolved.kind, "empty");
      if (resolved.kind === "anchored") {
        assert.ok(resolved.bodyRange.start >= 0 && resolved.bodyRange.end <= raw.length);
        assert.equal(raw.slice(resolved.bodyRange.start, resolved.bodyRange.end), resolved.rawText);
        assert.equal(dup, false, `ambiguous duplicate DOM fuzz case ${i} must downgrade`);
      } else {
        assert.ok(resolved.kind === "source-snapshot" || resolved.kind === "detached");
        assert.equal(resolved.text, phrase);
      }
    }
  } finally {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
});
