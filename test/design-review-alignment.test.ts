import { test } from "node:test";
import assert from "node:assert/strict";
import { IrLedger, type VaultFs } from "../src/ir/ledger";
import { fold } from "../src/ir/log";
import { resolveAnchor, normalizeForMatch } from "../src/ir/anchor";
import {
  checkGradeDivergence,
  relaxSm20AlertThresholds,
  SM20_DEFAULT_INTERVAL_ALERTS,
} from "../src/ir/grade-divergence";
import { sanitizeCard } from "../src/fsrs";
import { State, createEmptyCard } from "ts-fsrs";
import {
  isSafeLedgerId,
  isSafeElementId,
  isSafeEventId,
  newElement,
  validateIrEvent,
  type IrEvent,
} from "../src/ir/model";
import { newElementId, newEventId, type DeviceId } from "../src/ir/ids";
import { buildRecordedNoteEvents } from "../src/ir/record-note";
import { resolveSettings } from "../src/ir/settings-resolve";
import { htmlToMarkdown } from "../src/ir/html-to-markdown";
import {
  SAFE_INBOX_FILE_RE,
  parseInboxEnvelope,
  formatCapturedClozeBody,
} from "../src/ir/inbox-capture";
import {
  exportSuperMemoXmlCollection,
  exportSm20BinaryPackage,
} from "../src/ir/sm20-exchange";
import { parseRepetitionHistory } from "../src/sm18-format-read";
import { createEmptySm20Matrix, snapshotSm20Matrix } from "../src/ir/sm20-matrix";
import { createExtract } from "../src/ir-note";
import { FakeApp } from "./fake-obsidian";

function fullMemFs(): VaultFs & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    exists: async (p) => files.has(p),
    read: async (p) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT ${p}`);
      return v;
    },
    write: async (p, d) => {
      files.set(p, d);
    },
    append: async (p, d) => {
      files.set(p, (files.get(p) ?? "") + d);
    },
    list: async (dir) => {
      const pre = dir.endsWith("/") ? dir : `${dir}/`;
      return [...files.keys()].filter(
        (k) => k.startsWith(pre) && !k.slice(pre.length).includes("/"),
      );
    },
    remove: async (p) => {
      files.delete(p);
    },
  };
}

test("multi-device mobile init: two 'unknown' mobile hosts mint distinct device IDs and merge event-logged sidecars without clobbering", async () => {
  const fs = fullMemFs();
  let savedPhoneId: string | null = null;
  let savedTabletId: string | null = null;

  const phone = new IrLedger(fs, { conflict: "clock-order" });
  await phone.init({
    hostname: "unknown",
    localDeviceId: null,
    onPersistLocalDeviceId: (id) => {
      savedPhoneId = id;
    },
  });

  const tablet = new IrLedger(fs, { conflict: "clock-order" });
  await tablet.init({
    hostname: "unknown",
    localDeviceId: null,
    onPersistLocalDeviceId: (id) => {
      savedTabletId = id;
    },
  });

  const phoneId = await phone.getDeviceId();
  const tabletId = await tablet.getDeviceId();
  assert.notEqual(phoneId, tabletId, "phone and tablet must never share devices['unknown']");
  assert.equal(savedPhoneId, phoneId);
  assert.equal(savedTabletId, tabletId);

  // Subsequent reload with localDeviceId reuses exact device shard without rewriting device.json
  const phoneReloaded = new IrLedger(fs, { conflict: "clock-order", deviceId: savedPhoneId });
  await phoneReloaded.init({ hostname: "unknown", localDeviceId: savedPhoneId });
  assert.equal(await phoneReloaded.getDeviceId(), phoneId);

  // Concurrent offline bookmark + concept edits on phone and tablet merge per-key via .ir/sidecar-log/
  const el1 = newElementId();
  const el2 = newElementId();
  await phone.saveBookmarks({
    [el1]: { elementId: el1, line: 10, ch: 0, scrollTop: 120, updatedAt: 1000 },
  });
  await tablet.saveBookmarks({
    [el2]: { elementId: el2, line: 25, ch: 4, scrollTop: 340, updatedAt: 2000, page: 3 },
  });

  const mergedBm = await phone.loadBookmarks();
  assert.equal(mergedBm[el1]?.line, 10);
  assert.equal(mergedBm[el2]?.page, 3);
  assert.equal(fs.files.has(".ir/bookmarks.json"), false, "no shared bookmarks.json overwrite");
  assert.equal((await phone.loadEvents()).length, 0, "sidecar log never pollutes loadEvents()");

  // Concurrent SM-20 baseline import on phone survives subsequent grade cache write on tablet
  const baseMatrix = createEmptySm20Matrix();
  baseMatrix.arenaCases = 42;
  const baseSnap = snapshotSm20Matrix(baseMatrix);
  await phone.writeSm20Matrix({
    schemaVersion: 4,
    matrix: baseSnap,
    baseline: baseSnap,
    baselineCursorEventId: "ev_imported_head",
    headEventId: "ev_imported_head",
    eventCount: 5,
  });
  // Tablet writes its own matrix cache without baseline field -> baseline still survives via sidecar-log
  await tablet.writeSm20Matrix({
    schemaVersion: 4,
    matrix: snapshotSm20Matrix(createEmptySm20Matrix()),
    headEventId: "ev_next",
    eventCount: 6,
  });
  const loadedOnTablet = await tablet.readSm20Matrix();
  assert.equal(loadedOnTablet?.baseline?.arenaCases, 42);
  assert.equal(loadedOnTablet?.baselineCursorEventId, "ev_imported_head");
});

test("review-history powers loadReviewHistory & SM XML/binary exports, archive coalescing prunes prior tx archives, and tampered checkpoints rebuild", async () => {
  const fs = fullMemFs();
  const ledger = new IrLedger(fs, { conflict: "clock-order" });
  await ledger.init({ hostname: "desktop-a" });
  const dev = await ledger.getDeviceId();

  const itemId = newElementId();
  const createdEv: IrEvent = {
    id: newEventId(),
    ts: 1_000,
    lamport: 1,
    device: dev,
    kind: "element-created",
    target: itemId,
    payload: {
      element: {
        ...newElement({ id: itemId, type: "item", priority: 20, text: "Q {{c1::A}}", now: 1_000 }),
        card: {
          due: 2_000,
          stability: 5,
          difficulty: 5,
          elapsedDays: 0,
          scheduledDays: 5,
          reps: 0,
          lapses: 0,
          state: 0,
        },
      },
    },
  };
  await ledger.appendEvent(createdEv);

  for (let i = 1; i <= 8; i += 1) {
    await ledger.appendEvent({
      id: newEventId(),
      ts: 1_000 + i * 86_400_000,
      lamport: 1 + i,
      device: dev,
      kind: "graded",
      target: itemId,
      payload: {
        grade: 3,
        smGrade: 4,
        card: {
          due: 1_000 + (i + 5) * 86_400_000,
          stability: 5 + i * 2,
          difficulty: 5,
          elapsedDays: 5,
          scheduledDays: 5 + i,
          reps: i,
          lapses: 0,
          state: 2,
          lastReview: 1_000 + i * 86_400_000,
        },
      },
    });
  }

  // First compaction
  const c1 = await ledger.compactLocalShard(1_000 + 30 * 86_400_000, { maxEvents: 2, maxAgeDays: 7 });
  assert.equal(c1.compacted, true);

  // Append more events and run second compaction -> coalesces first tx archive into <dev>-base.jsonl
  for (let i = 9; i <= 14; i += 1) {
    await ledger.appendEvent({
      id: newEventId(),
      ts: 1_000 + i * 86_400_000,
      lamport: 1 + i,
      device: dev,
      kind: "priority-set",
      target: itemId,
      payload: { priority: 15 },
    });
  }
  const c2 = await ledger.compactLocalShard(1_000 + 60 * 86_400_000, { maxEvents: 2, maxAgeDays: 7 });
  assert.equal(c2.compacted, true);

  const compFiles = [...fs.files.keys()].filter((p) => p.startsWith(".ir/compaction/"));
  assert.equal(compFiles.some((p) => p.endsWith("-base.jsonl")), true, "coalesced base archive written");
  assert.equal(compFiles.length, 2, "at most base.jsonl + latest torn-shard tx archive remain");

  const rhist = await ledger.loadReviewHistory();
  assert.equal(rhist.filter((e) => e.kind === "graded").length, 8);

  const state = await ledger.load();
  const xml = exportSuperMemoXmlCollection(state.elements.values(), [], Date.now(), rhist);
  assert.match(xml, /<RepHist>Rep=1 /);
  const binPkg = exportSm20BinaryPackage({
    elements: state.elements.values(),
    reviewEvents: rhist,
    nowMs: Date.now(),
  });
  const repDat = binPkg.get("info/RepetitionHistory.dat");
  assert.ok(repDat, "binary export includes info/RepetitionHistory.dat");
  assert.equal(parseRepetitionHistory(repDat!).length, 8);

  // Tampering with checkpoint payload without updating digest fails verification and rebuilds cleanly
  const cpFiles = [...fs.files.keys()].filter((p) => p.startsWith(".ir/checkpoint/"));
  for (const cp of cpFiles) {
    const parsed = JSON.parse(fs.files.get(cp)!);
    parsed.payload.watermark = 999_999;
    fs.files.set(cp, JSON.stringify(parsed));
  }
  const freshLedger = new IrLedger(fs, { conflict: "clock-order", deviceId: dev });
  await freshLedger.init({ localDeviceId: dev });
  const rebuiltState = await freshLedger.load();
  assert.equal(rebuiltState.elements.get(itemId)?.card?.reps, 8);
});

test("coveredElementIds prevents recreated notes at deleted paths from reusing archived ElementIds", async () => {
  const fs = fullMemFs();
  const ledger = new IrLedger(fs, { conflict: "clock-order" });
  await ledger.init({ hostname: "host-1" });
  const dev = await ledger.getDeviceId();

  // Element originally created with a non-ev_mig random EventId at el_mig_Note.md, then deleted & compacted
  const migElId = "el_mig_Note_md" as ReturnType<typeof newElementId>;
  await ledger.appendEvent({
    id: newEventId(),
    ts: 1_000,
    lamport: 1,
    device: dev,
    kind: "element-created",
    target: migElId,
    payload: {
      element: newElement({ id: migElId, type: "topic", priority: 30, notePath: "Note.md", now: 1_000 }),
    },
  });
  await ledger.appendEvent({
    id: newEventId(),
    ts: 2_000,
    lamport: 2,
    device: dev,
    kind: "element-deleted",
    target: migElId,
    payload: {},
  });
  for (let i = 0; i < 6; i += 1) {
    const dummy = newElementId();
    await ledger.appendEvent({
      id: newEventId(),
      ts: 3_000 + i,
      lamport: 3 + i,
      device: dev,
      kind: "element-created",
      target: dummy,
      payload: { element: newElement({ id: dummy, type: "extract", priority: 50, now: 3_000 + i }) },
    });
  }
  await ledger.compactLocalShard(100_000_000_000, { maxEvents: 2, maxAgeDays: 1 });

  const snap = await ledger.loadSnapshot();
  assert.equal(snap.coveredElementIds.has(migElId), true);
  const rec = buildRecordedNoteEvents(
    { path: "Note.md", frontmatter: { "ir-type": "topic", "ir-priority": 25 } },
    50_000,
    {
      liveElements: snap.state.elements.values(),
      historicalEvents: snap.events,
      coveredEventIds: snap.coveredEventDigests,
      coveredElementIds: snap.coveredElementIds,
    },
  );
  assert.equal(rec.events.length, 1);
  assert.notEqual(rec.element?.id, migElId, "must mint fresh ElementId rather than inheriting deleted element");
});

test("untouched source notes & anchor ambiguity: ledger-only parent extract leaves source untouched, deleted context degrades to needs-reanchor, and nbsp normalizes", async () => {
  const app = new FakeApp();
  const src = app.seed("Articles/Source.md", { tags: ["neuro"] }, "Body text stays pristine.");
  const res = await createExtract(app.asApp(), src as any, "Body text", {
    defaultPriority: 33,
    extractFolder: "Extracts",
    topicFirstInterval: 1,
    topicAFactor: 2,
    topicMaxInterval: 1825,
    parentElement: {
      type: "topic",
      priority: 15,
      schedule: { due: 1_000, interval: 1, aFactor: 2.0 },
    },
  });
  assert.ok(res.file, res.error);
  assert.equal("ir-type" in (app.frontmatterOf("Articles/Source.md") ?? {}), false, "source note gets zero ir-* YAML");

  // Duplicate quote whose original surrounding context was deleted degrades to needs-reanchor instead of guessing stale offset
  const rAmbig = resolveAnchor(
    {
      sourcePath: "Note.md",
      quote: { exact: "key claim", prefix: "Deleted intro: ", suffix: " (removed)" },
      position: { start: 10, end: 19 },
    },
    "Paragraph A has key claim here. Paragraph B also has key claim there.",
  );
  assert.deepEqual(rAmbig, { status: "needs-reanchor" });

  // Reflowed duplicate quote with matching normalized context resolves cleanly
  const rNorm = resolveAnchor(
    {
      sourcePath: "Note.md",
      quote: { exact: "key claim", prefix: "Paragraph B also has ", suffix: " there." },
    },
    "Paragraph A has **key\nclaim** here. Paragraph B also\nhas **key\u00a0claim** there.",
  );
  assert.equal(rNorm.status, "ok");
  assert.equal(normalizeForMatch("hello\u00a0world"), "hello world");

  // anchor-needs-reanchor event folds onto element.anchorState
  const exId = newElementId();
  const folded = fold([
    {
      id: newEventId(),
      ts: 1,
      lamport: 1,
      device: "dev_1" as DeviceId,
      kind: "element-created",
      target: exId,
      payload: { element: newElement({ id: exId, type: "extract", priority: 30, now: 1 }) },
    },
    {
      id: newEventId(),
      ts: 2,
      lamport: 2,
      device: "dev_1" as DeviceId,
      kind: "anchor-needs-reanchor",
      target: exId,
      payload: {},
    },
  ]);
  assert.equal(folded.elements.get(exId)?.anchorState, "needs-reanchor");
});

test("SM-20 Interval Alerts (5 models, 14d/40%/2.5x, Ask less) and FSRS >36,500d stability clamping", () => {
  const NOW = 1_700_000_000_000;
  const DAY = 86_400_000;
  const card = {
    due: NOW,
    stability: 20,
    difficulty: 4,
    elapsedDays: 20,
    scheduledDays: 20,
    reps: 4,
    lapses: 0,
    state: 2,
    lastReview: NOW - 20 * DAY,
  };
  const nextPrimary = { ...card, due: NOW + 65 * DAY, scheduledDays: 65, stability: 65, reps: 5 };
  const alertHit = checkGradeDivergence(card, nextPrimary, "easy", NOW, undefined, undefined, 25, {
    primaryScheduler: "sm20",
    effectiveRetention: 0.9,
    sm20Alerts: SM20_DEFAULT_INTERVAL_ALERTS,
  });
  assert.ok(alertHit, "2.5x jump / model discrepancy above 14d triggers SM-20 alert");
  assert.deepEqual(
    alertHit!.config.members.map((m) => m.id),
    ["FSRS", "SM-15", "SM-19", "SM-2", "SM-20"],
  );

  const relaxed = relaxSm20AlertThresholds(SM20_DEFAULT_INTERVAL_ALERTS);
  assert.deepEqual(relaxed, { minDays: 23, diffPct: 76, factor: 3.13 });

  // Mature SM-20 card (stability = 44,530 > FSRS 36,500 ceiling) clamps to 36,500 instead of resetting to New
  const mature = createEmptyCard(new Date(NOW));
  mature.state = State.Review;
  mature.stability = 44_530;
  mature.difficulty = 4.5;
  mature.reps = 18;
  mature.lapses = 1;
  mature.scheduled_days = 40_000;
  const clamped = sanitizeCard(mature);
  assert.equal(clamped.state, State.Review);
  assert.equal(clamped.stability, 36_500);
  assert.equal(clamped.reps, 18);
});

test("security guards: pre/code entity fence breakout, strict cap_*.json inbox, title/hint scrubbing, forbidden IDs, and extractFolder confinement", () => {
  // <pre><code> containing &#96;&#96;&#96; uses 4-backtick fence so inner content cannot close code block
  const md = htmlToMarkdown("<pre><code>&#96;&#96;&#96;\n&lt;img src=x onerror=alert(1)&gt;</code></pre>");
  assert.match(md, /^````/m);

  // Inbox enforces cap_*.json and scrubs title/parentTitle/clozeHint
  assert.equal(SAFE_INBOX_FILE_RE.test(".ir/inbox/cap_123.json"), true);
  assert.equal(SAFE_INBOX_FILE_RE.test(".ir/inbox/evil.json"), false);
  const env = parseInboxEnvelope(
    JSON.stringify({
      schemaVersion: 1,
      items: [
        {
          kind: "cloze",
          url: "https://example.com/a",
          title: 'Title <script>alert(1)</script> ![](https://tracker.invalid/p.png)',
          selectionMarkdown: " Mitochondria ",
          clozeHint: 'powerhouse <img src="https://tracker.invalid/h.png"> }}',
        },
      ],
    }),
  );
  assert.ok(env);
  const item = env!.items[0]!;
  assert.equal(item.kind, "cloze");
  if (item.kind === "cloze") {
    assert.equal(item.parentTitle.includes("<script>"), false);
    assert.equal(item.parentTitle.includes("tracker.invalid"), false);
    const body = formatCapturedClozeBody(item.selectionMarkdown, item.clozeHint);
    assert.equal(body.includes("tracker.invalid"), false);
    assert.match(body, /^\{\{c1::Mitochondria::powerhouse\}\}$/);
  }

  // Prototype-pollution IDs & traversal paths rejected
  assert.equal(isSafeLedgerId("__proto__"), false);
  assert.equal(isSafeElementId("constructor"), false);
  assert.equal(isSafeEventId("prototype"), false);
  assert.notEqual(
    validateIrEvent({
      id: "ev_1",
      ts: 1,
      lamport: 1,
      device: "dev_1",
      kind: "promoted",
      target: "el_1",
      payload: { notePath: "../escape.md" },
    }),
    null,
  );
  assert.equal(resolveSettings({ extractFolder: "../outside" }).extractFolder, "");
});
