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

  const previewRootStart = mainSrc.indexOf("private previewRoot(mv: MarkdownView)");
  const previewRootEnd = mainSrc.indexOf("private previewSelectionRange(", previewRootStart);
  assert.ok(previewRootStart !== -1 && previewRootEnd > previewRootStart);
  const previewRootSlice = mainSrc.slice(previewRootStart, previewRootEnd);
  assert.ok(
    previewRootSlice.includes(".markdown-reading-view > .markdown-preview-view"),
    "previewRoot must target .markdown-reading-view > .markdown-preview-view so hidden Live Preview embeds do not hijack Reading-mode selection",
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

  // Detached snapshot cards in Review must create detached snapshot children
  // (preserving provenanceSourcePath) rather than fake host-file anchors.
  const extFromSelStart = reviewSrc.indexOf("const isDetachedCardBody =");
  assert.ok(
    extFromSelStart !== -1,
    "review-view must guard detached snapshot card bodies from inheriting host-file anchors",
  );
  const extSpanStart = reviewSrc.indexOf("private async extractSpanInReview(");
  const extSpanEnd = reviewSrc.indexOf("private async commitCloze(", extSpanStart);
  assert.ok(extSpanStart !== -1 && extSpanEnd > extSpanStart);
  const extSpanSlice = reviewSrc.slice(extSpanStart, extSpanEnd);
  assert.ok(
    extSpanSlice.includes('slot.element.anchorState === "detached"'),
    "extractSpanInReview must route detached snapshot card bodies through SelectionActionService",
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
      viewType: "pdf",
      hasCanvas: true,
      hasSelectablePdfText: true,
      selectedText: "",
    }),
    { kind: "none" },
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

test("Phase 5.8: sibling surfaces wire synchronous pre-await capture, stale bundle downgrade, touch/PDF fallbacks, and styled recovery UX", () => {
  const mainSrc = readFileSync(join(process.cwd(), "main.ts"), "utf8");
  const reviewSrc = readFileSync(join(process.cwd(), "src/review-view.ts"), "utf8");
  const modalSrc = readFileSync(join(process.cwd(), "src/selection-recovery-view.ts"), "utf8");
  const stylesSrc = readFileSync(join(process.cwd(), "styles.css"), "utf8");

  // 1. Synchronous capture before await cachedRead in extractFromMarkdownView and clozeFromMarkdownView
  const exStart = mainSrc.indexOf("private async extractFromMarkdownView(");
  const exEnd = mainSrc.indexOf("private async extractMappedBodyRange(", exStart);
  const exSlice = mainSrc.slice(exStart, exEnd);
  assert.ok(
    exSlice.indexOf("captureFromRenderedDom(") > -1 &&
      exSlice.indexOf("captureFromRenderedDom(") < exSlice.indexOf("await this.app.vault.cachedRead("),
    "extractFromMarkdownView must capture rendered DOM synchronously before awaiting cachedRead",
  );

  const clStart = mainSrc.indexOf("private async clozeFromMarkdownView(");
  const clEnd = mainSrc.indexOf("private async extractSelection(", clStart);
  const clSlice = mainSrc.slice(clStart, clEnd);
  assert.ok(
    clSlice.indexOf("captureFromRenderedDom(") > -1 &&
      clSlice.indexOf("captureFromRenderedDom(") < clSlice.indexOf("await this.app.vault.cachedRead("),
    "clozeFromMarkdownView must capture rendered DOM synchronously before awaiting cachedRead",
  );

  // 2. main.ts SelectionActionService routes element-created through appendCreatedWithPlacement
  const svcStart = mainSrc.indexOf("private getSelectionActionService(");
  const svcEnd = mainSrc.indexOf("private inspectExternalOrUnreadableLeaf(", svcStart);
  assert.match(mainSrc.slice(svcStart, svcEnd), /appendCreatedWithPlacement/);

  // 3. Stale bundle downgrade in main.ts commitCart and review-view.ts commitBundle
  const cartStart = mainSrc.indexOf("const anchor = await this.bundleBodyAnchor(file, items);");
  const cartSlice = mainSrc.slice(cartStart, cartStart + 1800);
  assert.match(cartSlice, /getSelectionActionService\(/);

  const rvBundleStart = reviewSrc.indexOf("const anchorRes = resolveBundleBodyAnchor(bodyBeforeExtract, cartItems);");
  const rvBundleSlice = reviewSrc.slice(rvBundleStart, rvBundleStart + 2000);
  assert.match(rvBundleSlice, /getSelectionActionService\(/);

  // 4. Review touch extract falls back to snapshot instead of terminal dead end
  const touchExStart = reviewSrc.indexOf("private async handleTouchExtract(");
  const touchExEnd = reviewSrc.indexOf("private async handleTouchCloze(", touchExStart);
  const touchExSlice = reviewSrc.slice(touchExStart, touchExEnd);
  assert.match(touchExSlice, /getSelectionActionService\(/);

  // 5. Review captures bind live renderSeq rather than hardcoded 0
  assert.doesNotMatch(reviewSrc, /renderGeneration:\s*0\b/);
  assert.match(reviewSrc, /renderGeneration:\s*this\.renderSeq\b/);

  // 6. PDF cloze command path wired in main.ts
  const clozeCmdStart = mainSrc.indexOf('id: "cloze-selection"');
  const clozeCmdEnd = mainSrc.indexOf('id: "ir-actions-hub"', clozeCmdStart);
  assert.match(mainSrc.slice(clozeCmdStart, clozeCmdEnd), /activePdfSelection\(/);

  // 7. Recovery modal supports keyboard submit, copy without setClipboard, and native CSS styling
  assert.match(modalSrc, /Ctrl|metaKey|ctrlKey/);
  assert.match(modalSrc, /navigator\.clipboard/);
  assert.doesNotMatch(modalSrc, /setClipboard/);
  assert.match(modalSrc, /role", "alert"/);
  assert.match(modalSrc, /ir-recovery-error/);
  assert.match(stylesSrc, /\.ir-selection-recovery-modal\b/);
  assert.match(stylesSrc, /\.ir-recovery-textarea\b/);
  assert.match(stylesSrc, /\.ir-recovery-error\b/);
  assert.match(stylesSrc, /\.ir-recovery-actions\b/);
});

test("Phase 5.9 (Adversarial review fixes): detached Review snapshot items support extract/bundle/cloze, Review service attaches priority placement, and main.ts passes existingExtractRanges & recovery ok-flag", () => {
  const mainSrc = readFileSync(join(process.cwd(), "main.ts"), "utf8");
  const reviewSrc = readFileSync(join(process.cwd(), "src/review-view.ts"), "utf8");

  // 1. resolveProvenanceSourcePath checks captureProvenance?.sourcePath
  const provStart = reviewSrc.indexOf("private resolveProvenanceSourcePath(");
  const provEnd = reviewSrc.indexOf("private isClozeLike(", provStart);
  assert.match(reviewSrc.slice(provStart, provEnd), /captureProvenance\?\.sourcePath/);

  // 2. Review getSelectionActionService attaches buildPriorityPlacement
  const rvSvcStart = reviewSrc.indexOf("private getSelectionActionService(");
  const rvSvcEnd = reviewSrc.indexOf("private readonly touchSelection", rvSvcStart);
  assert.match(reviewSrc.slice(rvSvcStart, rvSvcEnd), /buildPriorityPlacement\(/);

  // 3. Detached snapshot items in Review (no sourcePath / no vault placement) fall back to snapshot extract/bundle/cloze
  const bundleNoPathStart = reviewSrc.indexOf("if (!sourcePath) {", reviewSrc.indexOf("async commitBundle("));
  assert.match(reviewSrc.slice(bundleNoPathStart, bundleNoPathStart + 1400), /getSelectionActionService\(/);

  const extractNoPathStart = reviewSrc.indexOf("if (!sourcePath) {", reviewSrc.indexOf("private async handleExtractNow("));
  assert.match(reviewSrc.slice(extractNoPathStart, extractNoPathStart + 1400), /getSelectionActionService\(/);

  const clozeNoPlacementStart = reviewSrc.indexOf("if (!placement) {", reviewSrc.indexOf("private async commitCloze("));
  assert.match(reviewSrc.slice(clozeNoPlacementStart, clozeNoPlacementStart + 1600), /getSelectionActionService\(/);

  // 4. main.ts extractFromMarkdownView passes existingExtractRanges to svc.execute
  const exStart = mainSrc.indexOf("private async extractFromMarkdownView(");
  const exEnd = mainSrc.indexOf("private async extractMappedBodyRange(", exStart);
  assert.match(mainSrc.slice(exStart, exEnd), /existingExtractRanges\b/);

  // 5. main.ts commitCart tracks created outcome even across SelectionRecoveryModal
  const cartStart = mainSrc.indexOf("const anchor = await this.bundleBodyAnchor(file, items);");
  assert.match(mainSrc.slice(cartStart, cartStart + 2500), /onCreated:/);
});

test("Phase 5.10: canMakeChild enables detached snapshot extracts and extractSpanInReview falls back to snapshot creation when sourcePath is null", () => {
  const reviewSrc = readFileSync(join(process.cwd(), "src/review-view.ts"), "utf8");

  const canMakeStart = reviewSrc.indexOf("private canMakeChild(): boolean {");
  const canMakeEnd = reviewSrc.indexOf("private canMakeClozeChild(): boolean {", canMakeStart);
  assert.match(
    reviewSrc.slice(canMakeStart, canMakeEnd),
    /universalSelectionFallback !== false/,
    "canMakeChild must allow non-empty detached snapshot extracts when universalSelectionFallback is enabled",
  );

  const spanStart = reviewSrc.indexOf("private async extractSpanInReview(");
  const spanEnd = reviewSrc.indexOf("private async commitCloze(", spanStart);
  assert.match(
    reviewSrc.slice(spanStart, spanEnd),
    /getSelectionActionService\(/,
    "extractSpanInReview must fall back to SelectionActionService when sourcePath is null",
  );
});
