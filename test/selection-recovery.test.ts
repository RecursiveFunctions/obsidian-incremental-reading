import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildRecoveryDraft,
  cancelRecoveryDraft,
  classifyUnreadableLeaf,
  submitRecoveryDraft,
} from "../src/ir/selection-recovery";
import { SelectionActionService } from "../src/ir/selection-action";
import { validElement, validateIrEvent, type IrEvent } from "../src/ir/model";
import type { DeviceId } from "../src/ir/ids";

function makeMemoryService() {
  const events: IrEvent[] = [];
  let lamport = 1;
  const service = new SelectionActionService({
    deviceId: "dev_rec" as DeviceId,
    nextLamport: () => lamport++,
    now: () => 1_700_000_000_000,
    appendEvent: async (ev) => {
      events.push(ev);
    },
  });
  return { service, events };
}

test("Phase 5.1: buildRecoveryDraft pre-populates reason, text, and context for unreadable/manual recovery", () => {
  const iframeDraft = buildRecoveryDraft({
    action: "extract",
    reason: "cross-origin-iframe",
    sourcePath: "Notes/Embed.md",
  });
  assert.equal(iframeDraft.action, "extract");
  assert.equal(iframeDraft.sourcePath, "Notes/Embed.md");
  assert.match(iframeDraft.explanation, /iframe|embedded/i);

  const clozeDraft = buildRecoveryDraft({
    action: "cloze",
    reason: "cloze-needs-context",
    prefillText: "mitochondria",
    contextText: "The mitochondria generates ATP.",
  });
  assert.equal(clozeDraft.action, "cloze");
  assert.equal(clozeDraft.text, "mitochondria");
  assert.equal(clozeDraft.contextText, "The mitochondria generates ATP.");
});

test("Phase 5.2: submitRecoveryDraft creates valid detached extract/cloze via SelectionActionService and sanitizes input", async () => {
  const { service, events } = makeMemoryService();

  const extractRes = await submitRecoveryDraft(service, {
    action: "extract",
    text: "Pasted from scanned PDF <script>evil()</script>",
    sourcePath: "Papers/Scan.pdf",
    parentId: null,
    priority: 45,
  });
  assert.equal(extractRes.kind, "created");
  if (extractRes.kind !== "created") return;
  assert.equal(extractRes.element.type, "extract");
  assert.equal(extractRes.element.anchorState, "detached");
  assert.equal(extractRes.element.captureProvenance?.surface, "manual-recovery");
  assert.equal(extractRes.element.text, "Pasted from scanned PDF");
  assert.equal(validElement(extractRes.element), true);
  assert.equal(validateIrEvent(extractRes.event), null);
  assert.equal(events.length, 1);

  const clozeRes = await submitRecoveryDraft(service, {
    action: "cloze",
    text: "ATP",
    contextText: "The mitochondria generates ATP in eukaryotes.",
    hint: "energy molecule",
    parentId: null,
    priority: 30,
  });
  assert.equal(clozeRes.kind, "created");
  if (clozeRes.kind !== "created") return;
  assert.equal(clozeRes.element.type, "item");
  assert.equal(clozeRes.element.anchorState, "detached");
  assert.equal(
    clozeRes.element.text,
    "The mitochondria generates {{c1::ATP::energy molecule}} in eukaryotes.",
  );
  assert.equal(validElement(clozeRes.element), true);
  assert.equal(events.length, 2);
});

test("Phase 5.3: cancelRecoveryDraft (Escape) and empty submit perform zero writes", async () => {
  const { service, events } = makeMemoryService();

  const cancelled = cancelRecoveryDraft();
  assert.equal(cancelled.kind, "cancelled");
  assert.equal(events.length, 0);

  const emptySubmit = await submitRecoveryDraft(service, {
    action: "extract",
    text: "   \n  ",
    parentId: null,
    priority: 50,
  });
  assert.equal(emptySubmit.kind, "needs-recovery");
  assert.equal(events.length, 0);
});

test("Phase 5.4: Reading-view and Review-view cloze paths wire universal snapshot cloze fallback without flipping to Edit mode", () => {
  const mainSrc = readFileSync(join(process.cwd(), "main.ts"), "utf8");
  const reviewSrc = readFileSync(join(process.cwd(), "src/review-view.ts"), "utf8");

  const clozeMdStart = mainSrc.indexOf("private async clozeFromMarkdownView(");
  const clozeMdEnd = mainSrc.indexOf("private async extractSelection(", clozeMdStart);
  assert.ok(clozeMdStart !== -1 && clozeMdEnd > clozeMdStart);
  const clozeMdSlice = mainSrc.slice(clozeMdStart, clozeMdEnd);
  assert.ok(
    clozeMdSlice.includes("SelectionActionService"),
    "clozeFromMarkdownView must wire SelectionActionService fallback",
  );
  assert.ok(
    !clozeMdSlice.includes("switchMarkdownToSource"),
    "clozeFromMarkdownView must never flip Reading mode to Edit mode (#153)",
  );

  const clozeRevStart = reviewSrc.indexOf("private async handleClozeNow()");
  const clozeRevEnd = reviewSrc.indexOf("this.contentEl.querySelector(\".ir-review-dock\")", clozeRevStart);
  assert.ok(clozeRevStart !== -1 && clozeRevEnd > clozeRevStart);
  const clozeRevSlice = reviewSrc.slice(clozeRevStart, clozeRevEnd);
  assert.ok(
    clozeRevSlice.includes("SelectionActionService"),
    "handleClozeNow must wire SelectionActionService fallback",
  );
  assert.ok(
    !clozeRevSlice.includes("switchToEditForExactSelection"),
    "handleClozeNow must never flip Review mode to Edit mode (#153)",
  );
});

test("Phase 5.5: classifyUnreadableLeaf distinguishes readable external selection from cross-origin iframe, canvas, and image-only PDF", () => {
  assert.deepEqual(
    classifyUnreadableLeaf({
      viewType: "canvas",
      hasCanvas: true,
      selectedText: "  Card text on canvas  ",
    }),
    { kind: "readable-external", text: "Card text on canvas" },
  );

  assert.deepEqual(
    classifyUnreadableLeaf({
      viewType: "pdf",
      hasCanvas: true,
      hasSelectablePdfText: false,
      selectedText: "",
    }),
    { kind: "unreadable", reason: "pdf-no-ocr" },
  );

  assert.deepEqual(
    classifyUnreadableLeaf({
      viewType: "webview",
      hasIframe: true,
      selectedText: "   ",
    }),
    { kind: "unreadable", reason: "cross-origin-iframe" },
  );

  assert.deepEqual(
    classifyUnreadableLeaf({
      viewType: "canvas",
      hasCanvas: true,
      selectedText: "",
    }),
    { kind: "unreadable", reason: "canvas-unreadable" },
  );

  assert.deepEqual(
    classifyUnreadableLeaf({
      viewType: "empty",
      selectedText: "",
    }),
    { kind: "none" },
  );
});

test("Phase 5.6: main.ts and review-view.ts share SelectionActionService, wire openSelectionRecoveryModal, reconcile after snapshot creation, and remove terminal cart dead-end", () => {
  const mainSrc = readFileSync(join(process.cwd(), "main.ts"), "utf8");
  const reviewSrc = readFileSync(join(process.cwd(), "src/review-view.ts"), "utf8");

  assert.match(mainSrc, /openSelectionRecoveryModal/);
  assert.match(mainSrc, /getSelectionActionService\(/);
  assert.match(mainSrc, /captureFromExternalView\(/);
  assert.match(mainSrc, /classifyUnreadableLeaf\(/);
  assert.doesNotMatch(
    mainSrc,
    /Incremental Reading: could not map that selection to the note body\./,
  );

  assert.match(reviewSrc, /openSelectionRecoveryModal/);
  assert.match(reviewSrc, /getSelectionActionService\(/);
});

test("Phase 5.7: buildRecoveryDraft maps both capture NoSelectionReason and recovery reason codes to specific explanations", () => {
  const iframeDraft = buildRecoveryDraft({
    action: "extract",
    reason: "cross-origin-unreadable",
  });
  assert.match(iframeDraft.explanation, /iframe/i);

  const ocrDraft = buildRecoveryDraft({
    action: "cloze",
    reason: "image-only-no-ocr",
  });
  assert.match(ocrDraft.explanation, /text layer|PDF/i);
});
