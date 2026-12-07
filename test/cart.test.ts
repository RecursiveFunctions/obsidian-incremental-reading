import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CART_MAX_BYTES,
  CART_MAX_ITEMS,
  PendingSelections,
  bundleBytes,
  mergeWithLive,
  selectionSourcePath,
  selectionText,
  type HeldSelection,
} from "../src/ir/multi-select";
import { buildBundleBody, bundleTextLength, bundleTextSpans } from "../src/ir/bundle";
import { resolveSpanSeparator } from "../src/ir/separator";
import { buildExtractEvent } from "../src/ir/extract";
import { resolveAnchor } from "../src/ir/anchor";
import { newElementId, newEventId, type DeviceId } from "../src/ir/ids";
import type { IrElement } from "../src/ir/model";

const body = (text: string, start: number, end: number): HeldSelection => ({
  kind: "body",
  sourcePath: "n.md",
  text,
  start,
  end,
});

const image = (sourcePath = "n.md"): HeldSelection => ({
  kind: "note-image",
  sourcePath,
  markup: "![[pic.png]]",
  imagePath: "pic.png",
});

const region = (sourcePath = "n.md"): HeldSelection => ({
  kind: "region",
  sourcePath,
  png: new ArrayBuffer(8),
  nameHint: "pic crop",
  rect: { x: 0, y: 0, w: 0.5, h: 0.5 },
  anchorImagePath: "pic.png",
  anchorMarkup: "![[pic.png]]",
});

test("cart holds text, whole images, and regions in capture order", () => {
  const p = new PendingSelections();
  assert.equal(p.add(body("first", 0, 5)), true);
  assert.equal(p.add(image()), true);
  assert.equal(p.add(region()), true);
  assert.equal(p.size, 3);
  assert.deepEqual(
    p.list().map((s) => s.kind),
    ["body", "note-image", "region"],
  );
  assert.equal(p.add(image()), false);
  assert.equal(p.add(region()), false);
  assert.equal(p.body("n.md").length, 1);
  p.clear();
  assert.equal(p.size, 0);
});

test("cart keeps the single-source rule for image and region items", () => {
  const p = new PendingSelections();
  assert.equal(p.add(body("first", 0, 5)), true);
  assert.deepEqual(p.tryAdd(image("m.md")), {
    ok: false,
    reason: "source-mismatch",
    heldSourcePath: "n.md",
  });
  assert.deepEqual(p.tryAdd(region("m.md")), {
    ok: false,
    reason: "source-mismatch",
    heldSourcePath: "n.md",
  });
  assert.equal(p.size, 1);
});

test("cart target is set on the first add and cleared with the cart", () => {
  const p = new PendingSelections();
  const t = { key: "n.md", kind: "note" as const, notePath: "n.md" };
  assert.deepEqual(p.tryAddWithTarget(body("first", 0, 5), t), { ok: true });
  assert.equal(p.getTarget()?.key, "n.md");
  assert.equal(p.sourcePath(), "n.md");
  p.pop();
  assert.equal(p.getTarget(), null);
  assert.equal(p.sourcePath(), null);
});

const pdfSpan = (text: string, page = 1): HeldSelection => ({
  kind: "pdf",
  pdfPath: "a.pdf",
  text,
  segments: [{ page, selection: [0, 0, 1, 1] }],
});

test("cart holds PDF spans and refuses items from another source", () => {
  const p = new PendingSelections();
  const t = { key: "a.pdf", kind: "pdf" as const, pdfPath: "a.pdf" };
  assert.deepEqual(p.tryAddWithTarget(pdfSpan("one"), t), { ok: true });
  assert.deepEqual(p.tryAddWithTarget(pdfSpan("one"), t), {
    ok: false,
    reason: "duplicate",
  });
  assert.deepEqual(
    p.tryAddWithTarget(body("x", 0, 1), { key: "n.md", kind: "note" as const }),
    { ok: false, reason: "source-mismatch", heldSourcePath: "a.pdf" },
  );
  assert.equal(p.pdf("a.pdf").length, 1);
  assert.equal(p.pdf("b.pdf").length, 0);
  assert.equal(selectionSourcePath(pdfSpan("one")), "a.pdf");
  assert.equal(selectionText(pdfSpan("one")), "one");
  assert.equal(selectionText(image()), "");
  assert.equal(selectionText(region()), "");
  p.clear();
  assert.equal(p.getTarget(), null);
  assert.equal(p.sourcePath(), null);
});

test("cap constants are pinned and the byte budget is cumulative", () => {
  assert.equal(CART_MAX_ITEMS, 500);
  assert.equal(CART_MAX_BYTES, 1073741824);
  const p = new PendingSelections();
  const half = { byteLength: CART_MAX_BYTES / 2 } as unknown as ArrayBuffer;
  const over = { byteLength: CART_MAX_BYTES / 2 + 1 } as unknown as ArrayBuffer;
  assert.deepEqual(
    p.tryAdd({ kind: "region", sourcePath: "n.md", png: half, nameHint: "a", anchorImagePath: "p.png" }),
    { ok: true },
  );
  assert.deepEqual(
    p.tryAdd({ kind: "region", sourcePath: "n.md", png: over, nameHint: "b", anchorImagePath: "p2.png" }),
    { ok: false, reason: "full" },
  );
  assert.equal(p.size, 1);
  assert.equal(bundleBytes(p.list()), CART_MAX_BYTES / 2);
});

test("cap tests: a 501st body item is refused", () => {
  const p = new PendingSelections();
  for (let i = 0; i < CART_MAX_ITEMS; i++) {
    assert.deepEqual(p.tryAdd(body(`t${i}`, i * 10, i * 10 + 3)), { ok: true });
  }
  assert.deepEqual(p.tryAdd(body("one too many", 0, 3)), {
    ok: false,
    reason: "full",
  });
  assert.equal(p.size, CART_MAX_ITEMS);

  const q = new PendingSelections();
  const huge = { byteLength: CART_MAX_BYTES + 1 } as unknown as ArrayBuffer;
  assert.deepEqual(
    q.tryAdd({ kind: "region", sourcePath: "n.md", png: huge, nameHint: "huge" }),
    { ok: false, reason: "full" },
  );
  const small = { byteLength: 1024 } as unknown as ArrayBuffer;
  assert.deepEqual(
    q.tryAdd({ kind: "region", sourcePath: "n.md", png: small, nameHint: "s" }),
    { ok: true },
  );
  assert.equal(bundleBytes(q.list()), 1024);
});

test("mergeWithLive appends a live text span but ignores live image items", () => {
  const held = [image()];
  const liveText = body("live", 10, 14);
  assert.deepEqual(
    mergeWithLive(held, liveText).map((s) => s.kind),
    ["note-image", "body"],
  );
  assert.deepEqual(mergeWithLive(held, image()), held);
});

test("cart rejects empty image markup and empty region bytes", () => {
  const p = new PendingSelections();
  assert.deepEqual(
    p.tryAdd({
      kind: "note-image",
      sourcePath: "n.md",
      markup: "  ",
      imagePath: "pic.png",
    }),
    { ok: false, reason: "empty" },
  );
  assert.deepEqual(
    p.tryAdd({
      kind: "note-image",
      sourcePath: "n.md",
      markup: "![[pic.png]]",
      imagePath: " ",
    }),
    { ok: false, reason: "empty" },
  );
  assert.deepEqual(
    p.tryAdd({
      kind: "region",
      sourcePath: "n.md",
      png: new ArrayBuffer(0),
      nameHint: "x",
    }),
    { ok: false, reason: "empty" },
  );
  assert.equal(p.size, 0);
});

test("pop keeps the remaining items and their raster bytes", () => {
  const p = new PendingSelections();
  const t = { key: "n.md", kind: "note" as const, notePath: "n.md" };
  p.tryAddWithTarget(region(), t);
  p.tryAddWithTarget(image(), t);
  assert.equal(bundleBytes(p.list()), 8);
  assert.ok(p.pop());
  assert.equal(p.size, 1);
  assert.equal(bundleBytes(p.list()), 8);
  assert.equal(p.getTarget()?.key, "n.md");
  p.pop();
  assert.equal(bundleBytes(p.list()), 0);
  assert.equal(p.getTarget(), null);
  p.clear();
  assert.equal(bundleBytes(p.list()), 0);
});

test("region and image dedupe keys discriminate content", () => {
  const p = new PendingSelections();
  const t = { key: "n.md", kind: "note" as const, notePath: "n.md" };
  // Same markup, different resolved file: both held.
  p.tryAddWithTarget(image(), t);
  assert.deepEqual(
    p.tryAddWithTarget(
      {
        kind: "note-image",
        sourcePath: "n.md",
        markup: "![[pic.png]]",
        imagePath: "other.png",
      },
      t,
    ),
    { ok: true },
  );
  assert.equal(p.size, 2);
  // Two different rects on one page: both held.
  p.tryAddWithTarget(region(), t);
  assert.deepEqual(
    p.tryAddWithTarget(
      {
        kind: "region",
        sourcePath: "n.md",
        png: new ArrayBuffer(8),
        nameHint: "pic crop",
        rect: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        anchorImagePath: "pic.png",
        anchorMarkup: "![[pic.png]]",
      },
      t,
    ),
    { ok: true },
  );
  assert.equal(p.size, 4);
  // The identical region again: rejected as a duplicate.
  assert.deepEqual(p.tryAddWithTarget(region(), t), {
    ok: false,
    reason: "duplicate",
  });
});

test("drop removes image and region items and resets the target", () => {
  const p = new PendingSelections();
  const t = { key: "n.md", kind: "note" as const, notePath: "n.md" };
  p.tryAddWithTarget(image(), t);
  p.tryAddWithTarget(region(), t);
  p.drop("other.md");
  assert.equal(p.size, 2);
  assert.equal(p.getTarget()?.key, "n.md");
  p.drop("n.md");
  assert.equal(p.size, 0);
  assert.equal(p.getTarget(), null);
});

test("tryAddWithTarget records the target only on a successful first add", () => {
  const p = new PendingSelections();
  const t = { key: "n.md", kind: "note" as const, notePath: "n.md" };
  assert.deepEqual(p.tryAddWithTarget(body("   ", 0, 3), t), {
    ok: false,
    reason: "empty",
  });
  assert.equal(p.getTarget(), null);
  assert.equal(p.conflictSourcePath("m.md"), null);
  assert.deepEqual(p.tryAddWithTarget(body("ok", 0, 2), t), { ok: true });
  assert.equal(p.getTarget()?.key, "n.md");
  // A later add from another surface keeps the first target.
  p.tryAddWithTarget(image("m.md"), { key: "m.md", kind: "note" as const });
  assert.equal(p.getTarget()?.key, "n.md");
});

test("end-to-end bundle assembly: text + image + region + live selection keeps capture order, custom separator, and multi-span anchors", () => {
  const sourceBody = "First paragraph here.\n\n![[pic.png]]\n\nSecond paragraph there.\n\nFinal live sentence.";
  const p = new PendingSelections();
  const target = { key: "n.md", kind: "note" as const, notePath: "n.md" };

  assert.equal(p.tryAddWithTarget(body("First paragraph here.", 0, 21), target).ok, true);
  assert.equal(p.tryAddWithTarget(image("n.md"), target).ok, true);
  assert.equal(p.tryAddWithTarget(region("n.md"), target).ok, true);
  assert.equal(p.tryAddWithTarget(body("Second paragraph there.", 37, 60), target).ok, true);

  // Snapshot immunity: mutating pending after list() does not alter held snapshot
  const heldSnapshot = p.list();
  p.clear();
  assert.equal(heldSnapshot.length, 4);

  const live = body("Final live sentence.", 62, 82);
  const items = mergeWithLive(heldSnapshot, live);
  const sep = resolveSpanSeparator("ellipsis", "");
  const extractBody = buildBundleBody(items, () => "![[crops/pic-crop.png]]", sep);

  // Text-to-text uses `{...}`, while images/regions always break blocks cleanly
  assert.equal(
    extractBody,
    [
      "First paragraph here.",
      "![[pic.png]]",
      "![[crops/pic-crop.png]]",
      "Second paragraph there. {...} Final live sentence.",
    ].join("\n\n"),
  );

  const spans = bundleTextSpans(items);
  assert.equal(spans.length, 3, "held spans + merged live span all get anchored");
  assert.equal(
    bundleTextLength(items),
    "First paragraph here.".length + "Second paragraph there.".length + "Final live sentence.".length,
  );

  const ev = buildExtractEvent({
    sourcePath: "n.md",
    sourceText: sourceBody,
    selStart: spans[0]!.start,
    selEnd: spans[0]!.end,
    textOverride: extractBody,
    spans,
    parentId: newElementId(),
    priority: 12,
    elementId: newElementId(),
    eventId: newEventId(),
    device: "dev_1" as DeviceId,
    lamport: 1,
    now: 1_000,
  });
  const created = ev.payload.element as IrElement;
  assert.equal(created.priority, 12);
  assert.equal(created.text, extractBody);
  assert.equal(created.anchor?.spans?.length, 3);

  // Every span in the bundle relocates cleanly after source edits above it
  const editedSource = "Inserted lead.\n\n" + sourceBody;
  for (const sp of created.anchor!.spans!) {
    const resolved = resolveAnchor(
      { sourcePath: "n.md", quote: sp.quote, position: sp.position },
      editedSource,
    );
    assert.equal(resolved.status, "ok");
  }
});
