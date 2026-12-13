import test from "node:test";
import assert from "node:assert/strict";
import {
  captureFromEditor,
  captureFromRenderedDom,
  captureFromExternalView,
  captureFromReview,
} from "../src/ir/selection-capture";
import {
  SelectionActionService,
  type SelectionActionPort,
} from "../src/ir/selection-action";
import { validElement, validateIrEvent, type IrEvent } from "../src/ir/model";
import { diagnostics } from "../src/ir/diagnostics";
import type { DeviceId, ElementId } from "../src/ir/ids";

if (typeof (globalThis as { Node?: unknown }).Node === "undefined") {
  (globalThis as { Node?: unknown }).Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
}

interface FakeNode {
  nodeType: number;
  textContent: string;
  tagName?: string;
  className?: string;
  childNodes: FakeNode[];
  parentNode: FakeNode | null;
  getAttribute?(name: string): string | null;
}

function makeText(text: string): FakeNode {
  return { nodeType: 3, textContent: text, childNodes: [], parentNode: null };
}

function makeEl(tag: string, children: FakeNode[], className = ""): FakeNode {
  const el: FakeNode = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className,
    textContent: "",
    childNodes: children,
    parentNode: null,
    getAttribute: () => null,
  };
  for (const c of children) c.parentNode = el;
  Object.defineProperty(el, "textContent", {
    get() {
      return this.childNodes.map((c: FakeNode) => c.textContent).join("");
    },
  });
  return el;
}

function makeRange(start: FakeNode, sOff: number, end: FakeNode, eOff: number): Range {
  const str = start === end && start.nodeType === 3 ? start.textContent.slice(sOff, eOff) : "";
  return {
    startContainer: start,
    startOffset: sOff,
    endContainer: end,
    endOffset: eOff,
    collapsed: start === end && sOff === eOff,
    toString: () => str,
    cloneRange: () => makeRange(start, sOff, end, eOff),
  } as unknown as Range;
}

function makeMemoryPort(overrides?: Partial<SelectionActionPort>): {
  port: SelectionActionPort;
  events: IrEvent[];
  rolledBack: string[];
} {
  const events: IrEvent[] = [];
  const rolledBack: string[] = [];
  let lamport = 1;
  const port: SelectionActionPort = {
    deviceId: "dev_test" as DeviceId,
    nextLamport: () => lamport++,
    now: () => 1_700_000_000_000,
    appendEvent: async (ev) => {
      events.push(ev);
    },
    rollbackAttachment: async (path) => {
      rolledBack.push(path);
    },
    ...overrides,
  };
  return { port, events, rolledBack };
}

test("Phase 4.1: unified service creates anchored extract, enforces #157 duplicate guard, and deduplicates by operationId", async () => {
  const full = "Intro paragraph.\n\nSpaced repetition builds durable memory.\n\nOutro.";
  const start = full.indexOf("Spaced repetition");
  const end = start + "Spaced repetition builds durable memory.".length;

  const cap = captureFromEditor({
    operationId: "op_extract_1",
    action: "extract",
    surface: "markdown-source",
    sourcePath: "Notes/Memory.md",
    rawBuffer: full,
    fromOffset: start,
    toOffset: end,
  });
  assert.equal(cap.ok, true);
  if (!cap.ok) return;

  const { port, events } = makeMemoryPort();
  const svc = new SelectionActionService(port);

  const r1 = await svc.execute(cap.capture, {
    resolveOptions: { currentFullText: full },
    parentId: null,
    priority: 40,
  });
  assert.equal(r1.kind, "created");
  if (r1.kind !== "created") return;
  assert.equal(r1.provenance, "exact");
  assert.equal(r1.element.anchorState, "ok");
  assert.equal(r1.element.captureProvenance?.strength, "exact");
  assert.equal(validElement(r1.element), true);
  assert.equal(validateIrEvent(r1.event), null);
  assert.equal(events.length, 1);

  // Same operationId -> idempotent replay, no second ledger append
  const rDupOp = await svc.execute(cap.capture, {
    resolveOptions: { currentFullText: full },
    parentId: null,
    priority: 40,
  });
  assert.equal(rDupOp.kind, "created");
  if (rDupOp.kind !== "created") return;
  assert.equal(rDupOp.deduplicated, true);
  assert.equal(rDupOp.element.id, r1.element.id);
  assert.equal(events.length, 1);

  // New operationId on already-extracted span -> #157 duplicate-blocked
  const cap2 = captureFromEditor({
    operationId: "op_extract_2",
    action: "extract",
    surface: "markdown-source",
    sourcePath: "Notes/Memory.md",
    rawBuffer: full,
    fromOffset: start,
    toOffset: end,
  });
  assert.equal(cap2.ok, true);
  if (!cap2.ok) return;
  const rBlocked = await svc.execute(cap2.capture, {
    resolveOptions: { currentFullText: full },
    parentId: null,
    priority: 40,
    existingExtractRanges: [{ start, end }],
  });
  assert.equal(rBlocked.kind, "duplicate-blocked");
  assert.equal(events.length, 1);
});

test("Phase 4.2: generated DOM and external view create valid detached snapshot extracts instead of failing", async () => {
  diagnostics.clear();
  const dvText = makeText("Dataview query result row");
  const root = makeEl("div", [makeEl("div", [makeEl("p", [dvText])], "block-language-dataview")]);
  const capDv = captureFromRenderedDom({
    operationId: "op_snap_dv",
    action: "extract",
    surface: "markdown-reading",
    sourcePath: "Notes/Dashboard.md",
    root: root as unknown as HTMLElement,
    range: makeRange(dvText, 0, dvText, dvText.textContent.length),
  });
  assert.equal(capDv.ok, true);
  if (!capDv.ok) return;

  const { port, events } = makeMemoryPort();
  const svc = new SelectionActionService(port);
  const res = await svc.execute(capDv.capture, {
    resolveOptions: { currentBody: "Dataview query result row" },
    parentId: null,
    priority: 50,
  });

  assert.equal(res.kind, "created");
  if (res.kind !== "created") return;
  assert.equal(res.provenance, "source-identified");
  assert.equal(res.fallbackReason, "generated-content");
  assert.equal(res.element.anchorState, "detached");
  assert.equal(res.element.anchor, undefined);
  assert.equal(res.element.captureProvenance?.reason, "generated-content");
  assert.equal(res.element.captureProvenance?.sourcePath, "Notes/Dashboard.md");
  assert.equal(validElement(res.element), true);
  assert.equal(validateIrEvent(res.event), null);
  assert.equal(events.length, 1);

  const counters = diagnostics.selectionCounters();
  assert.equal(counters.byFallback["generated-content"], 1);

  // External view -> snapshot-only detached extract
  const capExt = captureFromExternalView({
    operationId: "op_snap_ext",
    action: "extract",
    selectedText: "Text from web viewer <script>alert(1)</script>",
  });
  assert.equal(capExt.ok, true);
  if (!capExt.ok) return;
  const resExt = await svc.execute(capExt.capture, {
    parentId: null,
    priority: 50,
  });
  assert.equal(resExt.kind, "created");
  if (resExt.kind !== "created") return;
  assert.equal(resExt.provenance, "snapshot-only");
  assert.equal(resExt.element.anchorState, "detached");
  assert.ok(!resExt.element.text.includes("<script>"));
  assert.equal(resExt.element.text, "Text from web viewer");
});

test("Phase 4.3: append failure triggers attachment rollback and does not poison operationId idempotency", async () => {
  let failOnce = true;
  const { port, events, rolledBack } = makeMemoryPort({
    appendEvent: async (ev) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("disk full");
      }
      events.push(ev);
    },
  });
  const svc = new SelectionActionService(port);
  const cap = captureFromExternalView({
    operationId: "op_retry_1",
    action: "extract",
    selectedText: "Retryable snapshot",
  });
  assert.equal(cap.ok, true);
  if (!cap.ok) return;

  const failed = await svc.execute(cap.capture, {
    parentId: null,
    priority: 50,
    createdAttachments: ["Attachments/region-1.png"],
  });
  assert.equal(failed.kind, "error");
  assert.deepEqual(rolledBack, ["Attachments/region-1.png"]);
  assert.equal(events.length, 0);

  // Retry with same operationId now succeeds
  const retried = await svc.execute(cap.capture, {
    parentId: null,
    priority: 50,
  });
  assert.equal(retried.kind, "created");
  assert.equal(events.length, 1);
});

test("Phase 4.4: snapshot cloze creates valid detached item with {{c1::...}} or requests recovery when context required", async () => {
  const { port, events } = makeMemoryPort();
  const svc = new SelectionActionService(port);

  // 1) Snapshot cloze with surrounding blockText creates a valid detached cloze item
  const capWithCtx = captureFromReview({
    operationId: "op_cloze_1",
    action: "cloze",
    surface: "review-body",
    slotId: "el_parent" as ElementId,
    renderGeneration: 1,
    sourcePath: "Notes/Bio.md",
    selectedText: "mitochondria",
    renderedContext: {
      left: "The ",
      right: " is the powerhouse of the cell.",
      blockText: "The mitochondria is the powerhouse of the cell.",
    },
  });
  assert.equal(capWithCtx.ok, true);
  if (!capWithCtx.ok) return;

  const rCloze = await svc.execute(capWithCtx.capture, {
    resolveOptions: { isLedgerOnlyReview: true },
    parentId: "el_parent" as ElementId,
    priority: 30,
    clozeHint: "organelle",
  });
  assert.equal(rCloze.kind, "created");
  if (rCloze.kind !== "created") return;
  assert.equal(rCloze.element.type, "item");
  assert.equal(rCloze.element.anchorState, "detached");
  assert.equal(
    rCloze.element.text,
    "The {{c1::mitochondria::organelle}} is the powerhouse of the cell.",
  );
  assert.ok(rCloze.element.card);
  assert.equal(validElement(rCloze.element), true);
  assert.equal(validateIrEvent(rCloze.event), null);
  assert.equal(events.length, 1);

  // 2) Isolated selection without block context when requireClozeContext=true -> needs-recovery with zero writes
  const capNoCtx = captureFromExternalView({
    operationId: "op_cloze_noctx",
    action: "cloze",
    selectedText: "ATP synthase",
  });
  assert.equal(capNoCtx.ok, true);
  if (!capNoCtx.ok) return;

  const rRecover = await svc.execute(capNoCtx.capture, {
    parentId: null,
    priority: 30,
    requireClozeContext: true,
  });
  assert.equal(rRecover.kind, "needs-recovery");
  if (rRecover.kind !== "needs-recovery") return;
  assert.equal(rRecover.prefillText, "ATP synthase");
  assert.equal(events.length, 1);
});

test("Phase 4.5 (Concurrency, rollback & security): in-flight operationId dedupes concurrent calls, pre-append failure rolls back attachments, and pure hostile HTML requests recovery with zero writes", async () => {
  const events: IrEvent[] = [];
  let lamport = 1;
  let releaseAppend!: () => void;
  let startedCount = 0;
  const gate = new Promise<void>((resolve) => {
    releaseAppend = resolve;
  });

  const svc = new SelectionActionService({
    getDeviceId: async () => "dev_race" as DeviceId,
    nextLamport: async () => lamport++,
    now: () => 1_700_000_000_000,
    appendEvent: async (ev) => {
      startedCount += 1;
      await gate;
      events.push(ev);
    },
  });

  const cap = captureFromExternalView({
    operationId: "op_concurrent_race",
    action: "extract",
    selectedText: "Concurrent deduplicated passage.",
  });
  assert.equal(cap.ok, true);
  if (!cap.ok) return;

  const p1 = svc.execute(cap.capture, { parentId: null, priority: 40 });
  const p2 = svc.execute(cap.capture, { parentId: null, priority: 40 });
  await Promise.resolve();
  await Promise.resolve();
  releaseAppend();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(startedCount, 1, "concurrent identical operationId must append only once");
  assert.equal(events.length, 1);
  assert.equal(r1.kind, "created");
  assert.equal(r2.kind, "created");
  if (r1.kind === "created" && r2.kind === "created") {
    assert.equal(r1.element.id, r2.element.id);
    assert.equal(r1.deduplicated || r2.deduplicated, true);
  }

  // Pre-append port failure (nextLamport throws) still rolls back attachments
  const rolledBack: string[] = [];
  const failingPreAppend = new SelectionActionService({
    getDeviceId: async () => "dev_race" as DeviceId,
    nextLamport: async () => {
      throw new Error("lamport storage unavailable");
    },
    now: () => 1_700_000_000_000,
    appendEvent: async () => {},
    rollbackAttachment: async (path: string) => {
      rolledBack.push(path);
    },
  });
  const cap2 = captureFromExternalView({
    operationId: "op_pre_append_fail",
    action: "extract",
    selectedText: "Passage with staged crop",
  });
  assert.equal(cap2.ok, true);
  if (!cap2.ok) return;
  const failRes = await failingPreAppend.execute(cap2.capture, {
    parentId: null,
    priority: 40,
    createdAttachments: ["attachments/staged-crop.png"],
  });
  assert.equal(failRes.kind, "error");
  assert.deepEqual(rolledBack, ["attachments/staged-crop.png"]);

  // Pure hostile HTML/beacon must route to needs-recovery with zero writes
  const hostileEvents: IrEvent[] = [];
  const secSvc = new SelectionActionService({
    getDeviceId: async () => "dev_sec" as DeviceId,
    nextLamport: async () => 1,
    now: () => 1_700_000_000_000,
    appendEvent: async (ev) => {
      hostileEvents.push(ev);
    },
  });
  const hostileCap = captureFromExternalView({
    operationId: "op_hostile_only",
    action: "extract",
    selectedText: "<script>alert(1)</script>",
  });
  assert.equal(hostileCap.ok, true);
  if (!hostileCap.ok) return;
  const secRes = await secSvc.execute(hostileCap.capture, {
    parentId: null,
    priority: 50,
  });
  assert.equal(secRes.kind, "needs-recovery");
  assert.equal(hostileEvents.length, 0);
});
