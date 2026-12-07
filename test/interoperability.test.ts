import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { normalizeItemTextForAnki, toAnkiTsv } from "../src/ir/anki-export";
import { readReferenceFromFrontmatter } from "../src/ir/concepts-references";
import { diagnostics } from "../src/ir/diagnostics";
import { newElementId, newEventId, type DeviceId } from "../src/ir/ids";
import {
  consumeInboxFilesWithPort,
  parseInboxEnvelope,
  type InboxFsPort,
} from "../src/ir/inbox-capture";
import { IrLedger, type VaultFs } from "../src/ir/ledger";
import {
  newElement,
  validateIrEvent,
  validateIrEventForRead,
  type IrElement,
  type IrEvent,
} from "../src/ir/model";
import { foldSidecarEvents, parseSidecarJsonl } from "../src/ir/sidecar-log";
import { delphiDateToEpochMs, epochMsToDelphiDate } from "../src/ir/sm-collection-import";
import {
  exportSuperMemoXmlCollection,
  parseExchangeDateMs,
  parseSuperMemoXmlCollection,
} from "../src/ir/sm20-exchange";

function createMemFs(): VaultFs & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async exists(path: string): Promise<boolean> {
      if (files.has(path)) return true;
      const prefix = path.replace(/\/+$/, "") + "/";
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) return true;
      }
      return false;
    },
    async read(path: string): Promise<string> {
      const val = files.get(path);
      if (val === undefined) throw new Error(`ENOENT: ${path}`);
      return val;
    },
    async write(path: string, content: string): Promise<void> {
      files.set(path, content);
    },
    async append(path: string, content: string): Promise<void> {
      files.set(path, (files.get(path) ?? "") + content);
    },
    async list(dir: string): Promise<string[]> {
      const prefix = dir.replace(/\/+$/, "") + "/";
      const out: string[] = [];
      for (const k of files.keys()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes("/")) {
          out.push(k);
        }
      }
      return out.sort();
    },
    async remove(path: string): Promise<void> {
      files.delete(path);
    },
  };
}

test("cross-version ledger & sidecar sync: tolerates future event kinds, logs warnings, and keeps future events uncovered for later upgrades", async () => {
  diagnostics.clear();
  const fs = createMemFs();
  const ledger = new IrLedger(fs);
  await ledger.init({ localDeviceId: "dev_phone_old" });

  const elId = newElementId();
  const otherId = newElementId();
  const topic = {
    ...newElement({ id: elId, type: "topic", priority: 40, text: "Topic body", now: 1_000 }),
    schedule: { due: 86_401_000, interval: 1, aFactor: 2.0 },
  };
  const otherTopic = {
    ...newElement({ id: otherId, type: "topic", priority: 25, text: "Peer topic", now: 1_000 }),
    schedule: { due: 86_401_000, interval: 1, aFactor: 2.0 },
  };
  const evCreated: IrEvent = {
    id: "ev_001" as ReturnType<typeof newEventId>,
    ts: 1_000,
    lamport: 1,
    device: "dev_desktop_new" as DeviceId,
    kind: "element-created",
    target: elId,
    payload: { element: topic },
  };
  const evCreatedOther: IrEvent = {
    id: "ev_001b" as ReturnType<typeof newEventId>,
    ts: 1_500,
    lamport: 2,
    device: "dev_desktop_new" as DeviceId,
    kind: "element-created",
    target: otherId,
    payload: { element: otherTopic },
  };
  const evFuture = {
    id: "ev_002",
    ts: 2_000,
    lamport: 3,
    device: "dev_desktop_new",
    kind: "future-summary-pinned",
    target: elId,
    payload: { summary: "from newer plugin version" },
  };
  const evPriority: IrEvent = {
    id: "ev_003" as ReturnType<typeof newEventId>,
    ts: 3_000,
    lamport: 4,
    device: "dev_desktop_new" as DeviceId,
    kind: "priority-set",
    target: elId,
    payload: { priority: 10 },
  };

  // Strict local validator still rejects unknown kinds on local appendEvents
  assert.equal(validateIrEvent(evFuture), "kind is unsupported");
  assert.deepEqual(validateIrEventForRead(evFuture), {
    issue: null,
    unknownKind: "future-summary-pinned",
  });
  // Prototype-pollution or malformed future kinds still fail closed on read
  assert.notEqual(validateIrEventForRead({ ...evFuture, kind: "__proto__" }).issue, null);
  assert.notEqual(validateIrEventForRead({ ...evFuture, kind: "Bad_Kind" }).issue, null);

  await fs.write(
    ".ir/log/dev_desktop_new.jsonl",
    [evCreated, evCreatedOther, evFuture, evPriority]
      .map((e) => JSON.stringify(e) + "\n")
      .join(""),
  );

  const view = await ledger.loadView();
  assert.ok(
    view.state.elements.get(elId)!.priority < view.state.elements.get(otherId)!.priority,
    "priority-set after unknown future event still folds and ranks elId ahead of otherId",
  );
  assert.equal(await ledger.nextLamport(), 5);
  assert.ok(
    diagnostics
      .snapshot()
      .some((d) => d.level === "warn" && d.message.includes("future-summary-pinned")),
  );

  // Sidecar forward-compatibility check
  const sidecarLines = [
    JSON.stringify({
      id: "sc_1",
      ts: 1_000,
      lamport: 5,
      device: "dev_desktop_new",
      kind: "bookmark-set",
      key: elId,
      payload: {
        bookmark: { elementId: elId, line: 4, ch: 0, scrollTop: 120, updatedAt: 1_000 },
      },
    }),
    JSON.stringify({
      id: "sc_2",
      ts: 2_000,
      lamport: 9,
      device: "dev_desktop_new",
      kind: "future-reading-ruler",
      key: "ruler",
      payload: { enabled: true },
    }),
  ].join("\n") + "\n";

  const parsedSidecar = parseSidecarJsonl(".ir/sidecar-log/dev_desktop_new.jsonl", sidecarLines);
  assert.equal(parsedSidecar.length, 2);
  const foldedSidecar = foldSidecarEvents(parsedSidecar);
  assert.equal(foldedSidecar.bookmarks[elId]?.line, 4);
  assert.equal(foldedSidecar.maxLamport, 9);
  assert.ok(
    diagnostics
      .snapshot()
      .some((d) => d.tag === "sidecar-log" && d.message.includes("future-reading-ruler")),
  );
});

test("Anki TSV export translates typed clozes, ir-mcq, ir-order, wikilinks, image embeds, and HTML line breaks", () => {
  const mkItem = (id: string, text: string): IrElement =>
    newElement({ id: id as ReturnType<typeof newElementId>, type: "item", priority: 25, text, now: 0 });

  const typed = mkItem(
    "el_1",
    "Spell {{c1:=Mitochondria::organelle}} in [[Biology/Cell Structure|Cell Biology]].",
  );
  const mcq = mkItem(
    "el_2",
    "```ir-mcq\nWhich ion depolarizes the axon?\n- K+\n* Na+\n- Cl-\n```",
  );
  const order = mkItem(
    "el_3",
    "```ir-order\nMitosis phases:\n1. Prophase\n2. Metaphase\n3. Anaphase\n```",
  );
  const rich = mkItem(
    "el_4",
    "Generic <T> safety\n![[Folder/synapse.png|320]]\nAnswer: {{c1::ok}}",
  );

  const htmlTsv = toAnkiTsv([typed, mcq, order, rich], { deck: "Neuro", html: true });
  assert.ok(htmlTsv.includes("#html:true\n"));
  assert.ok(htmlTsv.includes("Spell {{c1::Mitochondria::organelle}} in Cell Biology.\tel_1"));
  assert.ok(
    htmlTsv.includes(
      "Which ion depolarizes the axon?<br>{{c1::Na+}}<br>Options: K+ | Na+ | Cl-\tel_2",
    ),
  );
  assert.ok(
    htmlTsv.includes("Mitosis phases:<br>{{c1::1. Prophase -&gt; 2. Metaphase -&gt; 3. Anaphase}}\tel_3"),
  );
  assert.ok(
    htmlTsv.includes('Generic &lt;T&gt; safety<br><img src="synapse.png"><br>Answer: {{c1::ok}}\tel_4'),
  );

  // Plain-text mode also normalizes IR syntax while keeping single-line plain prose
  assert.equal(
    normalizeItemTextForAnki("[[Folder/Note#Intro]] {{c2:=ATP}}", false),
    "Note > Intro {{c2::ATP}}",
  );
});

test("SuperMemo XML & Delphi TDateTime round-trip: inline clozes, <RepHist>, European dates, <T> generics, and evening local calendar days", () => {
  const eveningLocalMs = new Date(2026, 11, 6, 21, 30, 15, 0).getTime();
  const noonSameDayMs = new Date(2026, 11, 6, 12, 0, 0, 0).getTime();
  const tEvening = epochMsToDelphiDate(eveningLocalMs);
  const tNoon = epochMsToDelphiDate(noonSameDayMs);
  assert.equal(
    Math.floor(tEvening),
    Math.floor(tNoon),
    "9:30 PM local review stays on the same Delphi calendar day instead of rolling to UTC tomorrow",
  );
  assert.equal(delphiDateToEpochMs(tEvening), eveningLocalMs);

  // Multi-locale exchange date parsing
  const expectedNov18 = new Date(2025, 10, 18).getTime();
  assert.equal(parseExchangeDateMs("2025-11-18"), expectedNov18);
  assert.equal(parseExchangeDateMs("18.11.2025"), expectedNov18);
  assert.equal(parseExchangeDateMs("18-11-2025"), expectedNov18);
  assert.equal(parseExchangeDateMs("11/18/2025"), expectedNov18);
  assert.equal(parseExchangeDateMs("18/11/2025"), expectedNov18);

  // Full XML round-trip with inline cloze, <T> generics, and <RepHist>
  const itemId = newElementId();
  const rev1Ms = new Date(2026, 10, 1, 10, 0, 0).getTime();
  const rev2Ms = new Date(2026, 10, 7, 10, 0, 0).getTime();
  const itemEl: IrElement = {
    ...newElement({
      id: itemId,
      type: "item",
      priority: 20,
      text: "Array<T> maps {{c1::$100}} in O(n).",
      now: rev1Ms,
    }),
    card: {
      due: rev2Ms + 18 * 86_400_000,
      stability: 18,
      difficulty: 4.5,
      elapsedDays: 6,
      scheduledDays: 18,
      reps: 2,
      lapses: 0,
      state: 2,
      lastReview: rev2Ms,
    },
  };
  const reviewEvents: IrEvent[] = [
    {
      id: newEventId(),
      ts: rev1Ms,
      lamport: 2,
      device: "dev_1" as DeviceId,
      kind: "graded",
      target: itemId,
      payload: {
        card: { ...itemEl.card!, scheduledDays: 6, reps: 1, lastReview: rev1Ms },
        grade: 3,
        smGrade: 4,
      },
    },
    {
      id: newEventId(),
      ts: rev2Ms,
      lamport: 3,
      device: "dev_1" as DeviceId,
      kind: "graded",
      target: itemId,
      payload: {
        card: itemEl.card!,
        grade: 4,
        smGrade: 5,
      },
    },
  ];

  const xml = exportSuperMemoXmlCollection([itemEl], [], rev2Ms, reviewEvents);
  const imported = parseSuperMemoXmlCollection(xml, rev2Ms, "dev_imp" as DeviceId);
  assert.equal(imported.elements.length, 1);
  assert.equal(imported.elements[0]!.text, "Array<T> maps {{c1::$100}} in O(n).");

  const gradedEvents = imported.events.filter((e) => e.kind === "graded");
  assert.equal(gradedEvents.length, 2);
  for (const ev of imported.events) {
    assert.equal(validateIrEvent(ev), null);
  }
  assert.equal(gradedEvents[0]!.payload.smGrade, 4);
  assert.equal(gradedEvents[1]!.payload.smGrade, 5);
});

test("Inbox capture schema parity and Postel's Law diagnostic logging", async () => {
  const pluginSchema = JSON.parse(
    readFileSync(join(process.cwd(), "schemas/ir-inbox-envelope.schema.json"), "utf8"),
  ) as { properties: { id: { pattern: string } }; $defs: Record<string, unknown> };
  assert.equal(pluginSchema.properties.id.pattern, "^cap_[A-Za-z0-9_.-]{1,156}$");

  diagnostics.clear();
  diagnostics.enabled = true;
  try {
    const env = parseInboxEnvelope(
      JSON.stringify({
        schemaVersion: "1.0",
        id: "cli_clip_42",
        createdAt: 1_765_000_000, // epoch seconds -> ms
        items: [
          {
            kind: "topic",
            url: "https://example.com/article?utm_source=rss",
            title: "Example Article",
            markdown: "Clean body",
            priority: "18.5%",
            reference: { link: "https://example.com/article" },
          },
          { kind: "unknown-future-item" },
        ],
      }),
    );
    assert.ok(env);
    assert.equal(env.id, "cap_cli_clip_42");
    assert.equal(env.schemaVersion, 1);
    assert.equal(env.createdAt, 1_765_000_000_000);
    assert.equal(env.items.length, 1);
    assert.equal(env.items[0]!.priority, 18.5);

    const snap = diagnostics.snapshot();
    assert.ok(snap.some((d) => d.tag === "inbox" && d.message.includes("cap_cli_clip_42")));
    assert.ok(snap.some((d) => d.level === "warn" && d.message.includes("skipped 1 invalid item")));

    const inboxFiles = new Map<string, string>([
      [".ir/inbox/not_prefixed.json", "{}"],
      [".ir/inbox/cap_torn.json", '{"schemaVersion":1,"items":['],
    ]);
    const port: InboxFsPort = {
      async exists(p) {
        return p === ".ir/inbox" || inboxFiles.has(p);
      },
      async list() {
        return { files: [...inboxFiles.keys()], folders: [] };
      },
      async read(p) {
        return inboxFiles.get(p) ?? "";
      },
      async remove(p) {
        inboxFiles.delete(p);
      },
    };
    const summary = await consumeInboxFilesWithPort(port, async () => 1);
    assert.equal(summary.skippedFiles, 1);
    assert.equal(inboxFiles.size, 2, "neither non-conformant nor torn file is deleted");
    assert.ok(
      diagnostics.snapshot().some((d) => d.message.includes("non-conformant filename")),
    );
  } finally {
    diagnostics.enabled = false;
  }
});

test("Zotero / Citations / CSL-JSON bibliography frontmatter harvests read-only without polluting plain notes", () => {
  assert.equal(readReferenceFromFrontmatter({ title: "Grocery List" }), null);

  const zoteroFm = {
    title: "[[Principles of Neural Science]]",
    authors: ["[[Eric Kandel|Eric R. Kandel]]", { given: "James H.", family: "Schwartz" }],
    publication: "[[McGraw-Hill]]",
    year: 2021,
    doi: "10.1036/9781259642234",
    citekey: "kandel2021principles",
  };
  assert.deepEqual(readReferenceFromFrontmatter(zoteroFm), {
    title: "Principles of Neural Science",
    author: "Eric R. Kandel; James H. Schwartz",
    source: "McGraw-Hill",
    date: "2021",
    link: "doi:10.1036/9781259642234",
  });
});
