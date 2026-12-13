import test from "node:test";
import assert from "node:assert/strict";
import {
  validElement,
  validateIrEvent,
  validateIrEventForRead,
  type CaptureProvenance,
  type IrElement,
  type IrEvent,
} from "../src/ir/model";
import {
  compact,
  deserializeFoldIntermediate,
  finalizeFold,
  fold,
  foldIntermediate,
  serializeFoldIntermediate,
} from "../src/ir/log";
import type { DeviceId, ElementId, EventId } from "../src/ir/ids";

function makeSnapshotElement(
  id: string,
  captureProvenance?: CaptureProvenance,
): IrElement {
  return {
    id: id as ElementId,
    type: "extract",
    priority: 50,
    parentId: null,
    dismissed: false,
    created: 1_700_000_000_000,
    text: "Snapshot prose from generated block",
    anchorState: "detached",
    ...(captureProvenance ? { captureProvenance } : {}),
  };
}

test("Phase 3.1: validElement validates additive captureProvenance and rejects unsafe paths/enums", () => {
  const good = makeSnapshotElement("el_snap_1", {
    surface: "markdown-reading",
    strength: "source-identified",
    reason: "generated-content",
    sourcePath: "Notes/Source.md",
  });
  assert.equal(validElement(good), true);

  const goodPdfOcr = makeSnapshotElement("el_snap_pdf", {
    surface: "pdf-text",
    strength: "source-identified",
    reason: "pdf-ocr",
    sourcePath: "Papers/Scan.pdf",
    pdfPageHint: 12,
  });
  assert.equal(validElement(goodPdfOcr), true);

  // Path traversal must be rejected
  const badTraversal = makeSnapshotElement("el_snap_bad1", {
    surface: "markdown-reading",
    strength: "source-identified",
    sourcePath: "../etc/passwd",
  });
  assert.equal(validElement(badTraversal), false);

  // External URL in sourcePath must be rejected
  const badUrl = makeSnapshotElement("el_snap_bad2", {
    surface: "rendered-external",
    strength: "source-identified",
    sourcePath: "https://example.com/page",
  });
  assert.equal(validElement(badUrl), false);

  // Invalid surface enum
  const badSurface = makeSnapshotElement("el_snap_bad3", {
    surface: "unknown-surface" as CaptureProvenance["surface"],
    strength: "snapshot-only",
  });
  assert.equal(validElement(badSurface), false);

  // Invalid pdfPageHint (0 or float)
  const badPage = makeSnapshotElement("el_snap_bad4", {
    surface: "pdf-text",
    strength: "source-identified",
    pdfPageHint: 0,
  });
  assert.equal(validElement(badPage), false);
});

test("Phase 3.2: snapshot-backed elements survive fold, checkpoint, compaction, promote, rename, and anchor-repaired upgrade", () => {
  const elId = "el_snap_life" as ElementId;
  const createdEl = makeSnapshotElement(elId, {
    surface: "markdown-reading",
    strength: "source-identified",
    reason: "transclusion-unresolved",
    sourcePath: "Notes/Old.md",
  });

  const events: IrEvent[] = [
    {
      id: "ev_1" as EventId,
      ts: 1000,
      lamport: 1,
      device: "dev_a" as DeviceId,
      kind: "element-created",
      target: elId,
      payload: { element: createdEl },
    },
    {
      id: "ev_2" as EventId,
      ts: 2000,
      lamport: 2,
      device: "dev_a" as DeviceId,
      kind: "source-renamed",
      target: elId,
      payload: { oldPath: "Notes/Old.md", newPath: "Notes/New.md" },
    },
    {
      id: "ev_3" as EventId,
      ts: 3000,
      lamport: 3,
      device: "dev_a" as DeviceId,
      kind: "promoted",
      target: elId,
      payload: { notePath: "Extracts/Snapshot.md" },
    },
  ];

  for (const ev of events) {
    assert.equal(validateIrEvent(ev), null);
    assert.equal(validateIrEventForRead(ev).issue, null);
  }

  // Fold + checkpoint round-trip
  const inter = foldIntermediate(events);
  const cp = deserializeFoldIntermediate(serializeFoldIntermediate(inter));
  const state = finalizeFold(cp);
  const folded = state.elements.get(elId);
  assert.ok(folded);
  assert.equal(folded.anchorState, "detached");
  assert.equal(folded.notePath, "Extracts/Snapshot.md");
  assert.equal(folded.captureProvenance?.sourcePath, "Notes/New.md");
  assert.equal(folded.captureProvenance?.reason, "transclusion-unresolved");

  // Compaction preserves captureProvenance
  const compacted = compact(events, 5000, { maxEvents: 0 });
  const snapEl = compacted.snapshot.elements.get(elId);
  assert.ok(snapEl);
  assert.equal(snapEl.captureProvenance?.sourcePath, "Notes/New.md");

  // Later anchor-repaired upgrades detached snapshot to anchored ok
  const repairedEvent: IrEvent = {
    id: "ev_4" as EventId,
    ts: 4000,
    lamport: 4,
    device: "dev_a" as DeviceId,
    kind: "anchor-repaired",
    target: elId,
    payload: {
      anchor: {
        sourcePath: "Notes/New.md",
        quote: { exact: "Snapshot prose from generated block", prefix: "", suffix: "" },
        position: { start: 0, end: 35 },
      },
    },
  };
  assert.equal(validateIrEvent(repairedEvent), null);
  const repairedState = fold([...events, repairedEvent]);
  const repaired = repairedState.elements.get(elId);
  assert.ok(repaired);
  assert.equal(repaired.anchorState, "ok");
  assert.equal(repaired.anchor?.sourcePath, "Notes/New.md");
  assert.equal(repaired.captureProvenance?.strength, "contextual");
  assert.equal(repaired.captureProvenance?.reason, undefined);
});

test("Phase 3.3: cross-version interoperability (old reader strips unknown captureProvenance and still folds valid detached element)", () => {
  const el = makeSnapshotElement("el_compat_1", {
    surface: "rendered-external",
    strength: "snapshot-only",
    reason: "external-view",
  });
  const ev: IrEvent = {
    id: "ev_compat_1" as EventId,
    ts: 1000,
    lamport: 1,
    device: "dev_new" as DeviceId,
    kind: "element-created",
    target: el.id,
    payload: { element: el },
  };

  // Simulate older plugin version that ignores additive captureProvenance field
  const oldReaderCopy = JSON.parse(JSON.stringify(ev)) as IrEvent;
  delete (oldReaderCopy.payload.element as Record<string, unknown>).captureProvenance;
  assert.equal(validateIrEvent(oldReaderCopy), null);
  const oldFold = fold([oldReaderCopy]);
  const oldEl = oldFold.elements.get(el.id);
  assert.ok(oldEl);
  assert.equal(oldEl.anchorState, "detached");
  assert.equal(oldEl.text, "Snapshot prose from generated block");
});
