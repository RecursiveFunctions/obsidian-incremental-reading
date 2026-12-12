import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildBugReport,
  buildBugReportIssueUrl,
  buildBugReportMetadata,
  diagnostics,
  DiagnosticRing,
  formatActionBreadcrumb,
  hubActionSlug,
  installConsoleErrorTap,
  MAX_ENTRIES,
  MAX_EXTERNAL_ENTRIES,
  MAX_ISSUE_URL_CHARS,
  MAX_RESERVED_ACTION_SLOTS,
  MAX_RESERVED_ERROR_SLOTS,
  recordWindowError,
  redactSecrets,
  redactSettingsForBugReport,
  resolveDiagnosticSurface,
  wrapCommandCallbacks,
  wrapHubEntries,
} from "../src/ir/diagnostics";
import { newEventId, type DeviceId, type ElementId } from "../src/ir/ids";
import {
  consumeInboxFilesWithPort,
  parseInboxEnvelope,
  type InboxFsPort,
} from "../src/ir/inbox-capture";
import { IrLedger, type VaultFs } from "../src/ir/ledger";
import { newElement } from "../src/ir/model";

test("slice 1a: formatActionBreadcrumb emits canonical coarse key=value tokens and redacts content, paths, URLs, filenames, clipboard, and media IDs", () => {
  const formatted = formatActionBreadcrumb("extract.blocked", {
    reason: "unmapped-selection",
    surface: "markdown-reading",
    mode: "anchored",
    chars: 84,
    promoted: false,
    // Forbidden content/path keys must be stripped completely:
    text: "Secret journal entry about diagnosis",
    selectedText: "selected prose",
    path: "Private/Therapy/2026-12-10 Session.md",
    filename: "lecture-notes.pdf",
    url: "https://private.example.org/watch?v=dQw4w9WgXcQ",
    clipboard: "copied password or prose",
    mediaId: "dQw4w9WgXcQ",
    // Non-coarse values under arbitrary keys must be redacted:
    detailPath: "Folder/Subfolder/Note",
    detailFile: "paper.epub",
    detailUri: "obsidian://open?vault=Secret&file=Note",
    detailMedia: "dQw4w9WgXcQ",
    detailElem: "el_mig_5365637265742e6d64",
    detailCap: "cap_my_secret_clip",
    detailProse: "two words",
  });

  assert.match(
    formatted,
    /^extract\.blocked surface=markdown-reading mode=anchored reason=unmapped-selection chars=84 detailCap=\[REDACTED\] detailElem=\[REDACTED\] detailFile=\[REDACTED\] detailMedia=\[REDACTED\] detailPath=\[REDACTED\]/,
  );

  for (const forbidden of [
    "Secret",
    "diagnosis",
    "selected prose",
    "Therapy",
    "Session.md",
    "lecture-notes.pdf",
    "private.example.org",
    "dQw4w9WgXcQ",
    "copied password",
    "Folder/Subfolder",
    "paper.epub",
    "obsidian://",
    "5365637265742e6d64",
    "my_secret_clip",
    "two words",
  ]) {
    assert.ok(
      !formatted.includes(forbidden),
      `expected "${forbidden}" to be redacted from "${formatted}"`,
    );
  }
});

test("slice 1b: redactSecrets scrubs vault filenames, obsidian URIs, reversible el_mig hex IDs, wikilinks, and clozes while keeping app bundle frames", () => {
  const raw = [
    "Error reading Research/Neuroscience/Kandel Chapter 4.md and Papers/Attention.pdf",
    "clip Media/Lecture_01.mp4 image Diagrams/synapse.png book Library/Plato.epub",
    "uri obsidian://ir-capture?payload=eyJ0aXRsZSI6IlNlY3JldCJ9",
    "target=el_mig_4a6f75726e616c2f5365637265742e6d64 event=ev_mig_4a6f7572",
    "link [[My Private Note|Alias]] and cloze {{c1::mitochondria::organelle}} and typed {{c2:=atp}}",
    "at app://obsidian.md/app.js:1:200",
  ].join(" | ");

  const clean = redactSecrets(raw);

  for (const leaked of [
    "Kandel",
    "Chapter 4.md",
    "Attention.pdf",
    "Lecture_01.mp4",
    "synapse.png",
    "Plato.epub",
    "eyJ0aXRsZSI6IlNlY3JldCJ9",
    "4a6f75726e616c2f5365637265742e6d64",
    "4a6f7572",
    "My Private Note",
    "Alias",
    "mitochondria",
    "organelle",
    "atp",
  ]) {
    assert.ok(!clean.includes(leaked), `leaked "${leaked}" in "${clean}"`);
  }

  assert.match(clean, /obsidian:\/\/\[REDACTED\]/);
  assert.match(clean, /el_mig_\[REDACTED\]/);
  assert.match(clean, /ev_mig_\[REDACTED\]/);
  assert.match(clean, /\[\[REDACTED\]\]/);
  assert.match(clean, /\{\{cloze:\[REDACTED\]\}\}/);
  assert.match(clean, /obsidian\.md/);
});

test("slice 1c: redactSettingsForBugReport masks custom vault folder, deck name, and custom separator strings", () => {
  const defaults = {
    primaryScheduler: "sm20",
    extractFolder: "",
    ankiDeckName: "IR",
    spanSeparatorCustom: "{...} ",
  };
  const current = {
    primaryScheduler: "fsrs",
    extractFolder: "02 Private/Medical Extracts",
    ankiDeckName: "Cardiology::Private",
    spanSeparatorCustom: "--- secret marker ---",
  };

  const safe = redactSettingsForBugReport(current, defaults);
  assert.equal(safe.primaryScheduler, "fsrs");
  assert.equal(safe.extractFolder, "(custom)");
  assert.equal(safe.ankiDeckName, "(custom)");
  assert.equal(safe.spanSeparatorCustom, "(custom)");
});

test("slice 2a: debug-disabled behavior records action, warn, and error while dropping debug and info", () => {
  const ring = new DiagnosticRing();
  ring.enabled = false;

  ring.debug("ledger", "append graded");
  ring.info("startup", "verbose startup line");
  ring.action("cmd", "command.invoke", { id: "start-review", surface: "markdown-reading" });
  ring.action("review", "review.session", { phase: "due", outcome: "opened", count: 12 });
  ring.warn(
    "extract",
    formatActionBreadcrumb("extract.blocked", {
      surface: "review",
      reason: "unmapped-selection",
      chars: 40,
    }),
  );
  ring.error("review", "review action failed");

  const snap = ring.snapshot();
  assert.deepEqual(
    snap.map((e) => e.level),
    ["action", "action", "warn", "error"],
  );
  assert.equal(snap[0]!.message, "command.invoke id=start-review surface=markdown-reading");
  assert.equal(snap[1]!.message, "review.session phase=due outcome=opened count=12");
});

test("slice 2b: ring eviction keeps protected error slots intact under heavy action breadcrumb traffic", () => {
  const ring = new DiagnosticRing();
  ring.enabled = false;

  ring.error("ledger", "EARLY_ERROR_0");
  ring.error("review", "EARLY_ERROR_1");
  for (let i = 0; i < MAX_ENTRIES + 150; i++) {
    ring.action("review", "review.grade", { phase: "due", grade: (i % 4) + 1, step: i });
  }

  const snap = ring.snapshot();
  assert.equal(snap.length, MAX_ENTRIES);
  assert.equal(snap[0]!.level, "error");
  assert.equal(snap[0]!.message, "EARLY_ERROR_0");
  assert.equal(snap[1]!.level, "error");
  assert.equal(snap[1]!.message, "EARLY_ERROR_1");
  assert.match(snap[snap.length - 1]!.message, new RegExp(`step=${MAX_ENTRIES + 149}$`));
});

test("slice 2c: ring eviction keeps both reserved errors and reserved action breadcrumbs under verbose debug floods", () => {
  const ring = new DiagnosticRing();
  ring.enabled = true;
  assert.ok(MAX_RESERVED_ERROR_SLOTS >= 50);
  assert.ok(MAX_RESERVED_ACTION_SLOTS >= 40);

  ring.error("ledger", "PROTECTED_ERR");
  for (let i = 0; i < 12; i++) {
    ring.action("cmd", "command.invoke", { id: "extract-selection", seq: i });
  }
  for (let i = 0; i < MAX_ENTRIES + 250; i++) {
    ring.debug("tree", `scroll frame ${i}`);
  }

  const snap = ring.snapshot();
  assert.equal(snap.length, MAX_ENTRIES);
  assert.equal(snap[0]!.message, "PROTECTED_ERR");
  const actions = snap.filter((e) => e.level === "action");
  assert.equal(actions.length, 12, "all 12 recent action breadcrumbs should survive debug flood");
  assert.match(actions[0]!.message, /seq=0$/);
  assert.match(actions[11]!.message, /seq=11$/);
});

const sampleMeta = {
  pluginVersion: "0.18.3",
  obsidianVersion: "1.15.1 (installer 1.13.7)",
  platform: "Windows (desktop app)",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) obsidian/1.13.7 Electron/43.3.0",
  capturedAt: "2026-12-10T19:48:51.494Z",
  activeView: "ir-review-view",
  ledgerReady: true,
  scheduler: "sm20",
  gradingScale: "4-point",
  debugLogging: false,
};

test("slice 3a: BRAT console errors mentioning obsidian-incremental-reading are classified external, capped, and never crowd out IR actions or errors under URL limits", () => {
  const ring = new DiagnosticRing();
  ring.enabled = false;
  const fakeConsole = {
    error(..._args: unknown[]) {},
    warn(..._args: unknown[]) {},
  };
  const restore = installConsoleErrorTap(ring, fakeConsole);
  try {
    ring.action("lifecycle", "plugin.load", { scheduler: "sm20", scale: "4-point", mobile: false });
    ring.action("cmd", "command.invoke", { id: "start-review", surface: "markdown-reading" });
    ring.action("review", "review.session", { phase: "due", outcome: "opened", count: 103 });
    ring.action("cmd", "command.invoke", { id: "extract-selection", surface: "review" });
    ring.warn(
      "extract",
      formatActionBreadcrumb("extract.blocked", {
        surface: "review",
        mode: "anchored",
        reason: "unmapped-selection",
        chars: 72,
      }),
    );

    for (let i = 0; i < 80; i++) {
      fakeConsole.error(
        `BRAT: validateRepository Error #${i}: GitHub API rate limit exceeded. Reset in 1 minutes.`,
      );
      fakeConsole.error(
        `BRAT: Error adding plugin RecursiveFunctions/obsidian-incremental-reading: {"error":{"limit":60,"remaining":0,"reset":1796914504,"url":"https://api.github.com/repos/RecursiveFunctions/obsidian-incremental-reading"},"attempt":${i}}`,
      );
    }
  } finally {
    restore();
  }

  const snap = ring.snapshot();
  const externalEntries = snap.filter((e) => e.origin === "external");
  const pluginEntries = snap.filter((e) => e.origin !== "external");

  assert.equal(externalEntries.length, MAX_EXTERNAL_ENTRIES);
  assert.equal(pluginEntries.length, 5, "all 5 IR breadcrumbs/warnings must survive BRAT flood");
  assert.ok(
    externalEntries.every((e) => !e.message.includes("api.github.com")),
    "external console URLs must be scrubbed on ingest",
  );

  const built = buildBugReportIssueUrl(sampleMeta, snap, { maxUrlChars: 2600 });
  assert.ok(built.url.length <= 2600, `URL length ${built.url.length} exceeded 2600`);
  assert.ok(built.url.length <= MAX_ISSUE_URL_CHARS);

  const parsed = new URL(built.url);
  const consoleBox = parsed.searchParams.get("console") ?? "";

  assert.match(consoleBox, /command\.invoke id=start-review surface=markdown-reading/);
  assert.match(consoleBox, /review\.session phase=due outcome=opened count=103/);
  assert.match(consoleBox, /command\.invoke id=extract-selection surface=review/);
  assert.match(consoleBox, /extract\.blocked surface=review mode=anchored reason=unmapped-selection chars=72/);

  const idxPlugin = consoleBox.indexOf("extract.blocked");
  const idxExt = consoleBox.indexOf("[ext error");
  if (idxExt !== -1) {
    assert.ok(idxPlugin < idxExt, "plugin breadcrumbs/warnings must precede external console errors");
  }

  const markdown = buildBugReport(sampleMeta, snap);
  assert.doesNotMatch(markdown, /- Vault:/);
  const mdPluginIdx = markdown.indexOf("command.invoke id=extract-selection");
  const mdExtIdx = markdown.indexOf("[ext error");
  assert.ok(mdPluginIdx !== -1 && mdExtIdx !== -1 && mdPluginIdx < mdExtIdx);
});

test("slice 3b: recordWindowError classifies plugin vs external uncaught errors/rejections and scrubs URLs while keeping app://obsidian.md", () => {
  const ring = new DiagnosticRing();
  const bratErr = new Error("Rate limit from https://api.github.com/repos/foo/bar");
  bratErr.stack = "Error: Rate limit\n    at eval (plugin:obsidian42-brat:120:15)\n    at app://obsidian.md/app.js:1:20";
  recordWindowError(ring, { error: bratErr, message: bratErr.message });

  const irErr = new Error("Ledger fold invariant failed at https://internal.example/doc");
  irErr.stack = "Error: Ledger fold\n    at IrLedger.load (plugin:obsidian-incremental-reading:850:9)";
  recordWindowError(ring, { reason: irErr, unhandledRejection: true });

  const snap = ring.snapshot();
  assert.equal(snap.length, 2);
  assert.equal(snap[0]!.origin, "external");
  assert.ok(!snap[0]!.message.includes("api.github.com"));
  assert.match(snap[0]!.message, /obsidian\.md/);

  assert.equal(snap[1]!.origin, undefined);
  assert.equal(snap[1]!.level, "error");
  assert.ok(!snap[1]!.message.includes("internal.example"));
  assert.match(snap[1]!.message, /unhandled rejection:/);
});

test("slice 4a: wrapCommandCallbacks ignores checking=true, false checkCallbacks, and report-bug, orders command.invoke before synchronous workflow logs, and records command.error", async () => {
  const ring = new DiagnosticRing();
  ring.enabled = false;
  let surface = "markdown-reading";
  let invocations = 0;

  const extractCmd = wrapCommandCallbacks(
    {
      id: "extract-selection",
      name: "Extract selection",
      checkCallback: (checking: boolean) => {
        if (surface === "none") return false;
        if (!checking) {
          invocations++;
          ring.warn(
            "extract",
            formatActionBreadcrumb("extract.blocked", {
              surface,
              reason: "unmapped-selection",
            }),
          );
        }
        return true;
      },
    },
    ring,
    () => surface,
  );

  assert.equal(extractCmd.checkCallback!(true), true);
  assert.equal(ring.count(), 0);

  surface = "none";
  assert.equal(extractCmd.checkCallback!(false), false);
  assert.equal(ring.count(), 0);

  surface = "markdown-reading";
  assert.equal(extractCmd.checkCallback!(false), true);
  assert.equal(invocations, 1, "checkCallback(false) must run once");
  const snap = ring.snapshot();
  assert.equal(snap.length, 2);
  assert.equal(snap[0]!.level, "action");
  assert.equal(snap[0]!.tag, "cmd");
  assert.equal(snap[0]!.message, "command.invoke id=extract-selection surface=markdown-reading");
  assert.equal(snap[1]!.level, "warn");
  assert.equal(snap[1]!.message, "extract.blocked surface=markdown-reading reason=unmapped-selection");

  const reportCmd = wrapCommandCallbacks(
    {
      id: "report-bug",
      name: "Report a bug",
      callback: () => {},
    },
    ring,
    () => "review",
  );
  reportCmd.callback!();
  assert.equal(ring.count(), 2);

  const failingCmd = wrapCommandCallbacks(
    {
      id: "import-sm-collection",
      name: "Import SM",
      callback: async () => {
        throw new Error("corrupt header");
      },
    },
    ring,
    () => "collection",
  );
  await assert.rejects(() => failingCmd.callback!() as Promise<unknown>, /corrupt header/);
  const afterErr = ring.snapshot();
  assert.ok(afterErr.some((e) => e.level === "action" && e.message.includes("id=import-sm-collection")));
  assert.ok(afterErr.some((e) => e.level === "error" && e.message.includes("command.error id=import-sm-collection")));
});

test("slice 4b: wrapHubEntries, hubActionSlug, resolveDiagnosticSurface, and coarse review metadata cover Markdown, Review, PDF, and mobile surfaces without leaking titles", () => {
  assert.equal(resolveDiagnosticSurface("markdown", "reading"), "markdown-reading");
  assert.equal(resolveDiagnosticSurface("markdown", "live-preview"), "markdown-live-preview");
  assert.equal(resolveDiagnosticSurface("markdown", "source"), "markdown-source");
  assert.equal(resolveDiagnosticSurface("ir-review-view"), "review");
  assert.equal(resolveDiagnosticSurface("pdf"), "pdf");
  assert.equal(hubActionSlug("Extract to standalone note"), "extract-standalone");
  assert.equal(hubActionSlug("Extract every paragraph (4)"), "extract-paragraphs");
  assert.equal(hubActionSlug("Unexpected Dynamic Note Title.md"), "other-hub-action");

  const ring = new DiagnosticRing();
  let ran = 0;
  const wrapped = wrapHubEntries(
    [
      {
        title: "Cloze selection",
        run: () => {
          ran++;
        },
      },
      {
        title: "Secret Note Name.md",
        run: () => {
          ran++;
        },
      },
    ],
    ring,
    { mode: "sheet", surface: "markdown-reading" },
  );

  wrapped[0]!.run();
  wrapped[1]!.run();
  assert.equal(ran, 2);
  const snap = ring.snapshot();
  assert.equal(snap.length, 2);
  assert.equal(snap[0]!.message, "hub.select action=cloze-selection surface=markdown-reading mode=sheet");
  assert.equal(snap[1]!.message, "hub.select action=other-hub-action surface=markdown-reading mode=sheet");
  assert.ok(!snap[1]!.message.includes("Secret"));

  const metaJson = JSON.parse(
    buildBugReportMetadata({
      ...sampleMeta,
      heldSelectionCount: 3,
      reviewSession: {
        phase: "due",
        cardType: "extract",
        editing: false,
        revealed: false,
        queueLength: 42,
        cursor: 5,
      },
    }),
  ) as Record<string, unknown>;

  assert.equal(metaJson.heldSelectionCount, 3);
  assert.deepEqual(metaJson.reviewSession, {
    cardType: "extract",
    cursor: 5,
    editing: false,
    phase: "due",
    queueLength: 42,
    revealed: false,
  });
});

test("slice 5a: ledger debug traces and inbox parser/scanner warnings never interpolate reversible migration IDs, custom envelope IDs, or filenames", async () => {
  const files = new Map<string, string>();
  const fs: VaultFs = {
    async exists(p) {
      return files.has(p);
    },
    async read(p) {
      const v = files.get(p);
      if (v === undefined) throw new Error("ENOENT");
      return v;
    },
    async write(p, data) {
      files.set(p, data);
    },
    async append(p, data) {
      files.set(p, (files.get(p) ?? "") + data);
    },
    async list(dir) {
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      return [...files.keys()].filter((k) => k.startsWith(prefix));
    },
    async remove(p) {
      files.delete(p);
    },
  };

  diagnostics.clear();
  diagnostics.enabled = true;
  try {
    const ledger = new IrLedger(fs);
    await ledger.init({ localDeviceId: "dev_test" });
    const migTarget = "el_mig_466f6c6465722f5365637265742e6d64" as ElementId;
    await ledger.appendEvent({
      id: newEventId(),
      ts: 1_765_000_000_000,
      lamport: 1,
      device: "dev_test" as DeviceId,
      kind: "element-created",
      target: migTarget,
      payload: {
        element: newElement({
          id: migTarget,
          type: "topic",
          priority: 30,
          now: 1_765_000_000_000,
        }),
      },
    });

    diagnostics.enabled = false;
    parseInboxEnvelope(
      JSON.stringify({
        schemaVersion: "0.1.0",
        id: "My_Therapy_Clip_2026",
        createdAt: "2026-12-01T00:00:00Z",
        items: [
          {
            kind: "topic",
            url: "https://example.com/a",
            title: "A",
            markdown: "Body",
          },
          {
            kind: "unknown-future-kind",
          },
        ],
      }),
    );
    diagnostics.enabled = true;

    const inboxPort: InboxFsPort = {
      async exists(p) {
        return p === ".ir/inbox" || p.startsWith(".ir/inbox/");
      },
      async list() {
        return {
          files: [".ir/inbox/MyPrivateNote.json", ".ir/inbox/cap_secret_clip.json"],
          folders: [],
        };
      },
      async read() {
        return '{"schemaVersion":1,"items":[';
      },
      async remove() {},
    };
    await consumeInboxFilesWithPort(inboxPort, async () => 0);

    const dump = JSON.stringify(diagnostics.snapshot());
    assert.ok(dump.includes("append element-created"), "coarse ledger event kind should still trace when debug enabled");
    for (const forbidden of [
      "466f6c646572",
      "target=",
      "My_Therapy_Clip_2026",
      "MyPrivateNote",
      "cap_secret_clip",
    ]) {
      assert.ok(!dump.includes(forbidden), `expected "${forbidden}" to be absent from ${dump}`);
    }
  } finally {
    diagnostics.enabled = false;
    diagnostics.clear();
  }
});

test("slice 5b: plugin entrypoints wire centralized command, hub, menu, PDF, occlusion, and window-error breadcrumbs and scrub console selection/path leaks", () => {
  const root = process.cwd();
  const mainSrc = readFileSync(join(root, "main.ts"), "utf8");
  const reviewSrc = readFileSync(join(root, "src/review-view.ts"), "utf8");

  assert.match(mainSrc, /wrapCommandCallbacks\(/);
  assert.match(mainSrc, /wrapHubEntries\(/);
  assert.match(mainSrc, /recordWindowError\(/);
  assert.match(mainSrc, /redactSettingsForBugReport\(/);
  assert.match(mainSrc, /plugin\.load/);
  assert.match(mainSrc, /pdf\.region/);
  assert.match(mainSrc, /occlusion\.open/);
  assert.match(mainSrc, /occlusion\.commit/);
  assert.match(reviewSrc, /getDiagnosticState\(\)/);
  assert.match(reviewSrc, /diagnostics\.action\("review"/);

  assert.doesNotMatch(mainSrc, /unmapped reading-mode selection:",\s*JSON\.stringify/);
  assert.doesNotMatch(mainSrc, /unmapped reading-mode cloze selection:",\s*JSON\.stringify/);
  assert.doesNotMatch(mainSrc, /console\.error\("Incremental Reading: bulk mark failed",\s*ref\.path/);
  assert.doesNotMatch(mainSrc, /console\.warn\(\s*"Incremental Reading: bulk mark runtime failures",\s*failures/);
  assert.doesNotMatch(mainSrc, /bulk extract failed for span",\s*span/);
  assert.doesNotMatch(mainSrc, /nuke could not trash",\s*file\.path/);
  assert.doesNotMatch(reviewSrc, /unmapped review selection:",\s*JSON\.stringify/);
  assert.doesNotMatch(reviewSrc, /unmapped review cloze selection:",\s*JSON\.stringify/);
});
