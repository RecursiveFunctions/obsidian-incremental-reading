import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildBugReport,
  buildBugReportIssueUrl,
  buildBugReportMetadata,
  computeSettingsOverrides,
  DiagnosticRing,
  extractObsidianVersion,
  formatLogLines,
  installConsoleErrorTap,
  ISSUE_REPORT_BASE_URL,
  MAX_ENTRIES,
  MAX_ISSUE_URL_CHARS,
  MAX_MESSAGE_CHARS,
  resolvePlatformLabel,
  truncateMessage,
} from "../src/ir/diagnostics";

const meta = {
  pluginVersion: "0.12.3",
  obsidianVersion: "1.12.3",
  platform: "desktop app",
  userAgent: "Mozilla/5.0 Obsidian/1.12.3",
  vaultName: "test-vault",
  capturedAt: "2026-01-01T00:00:00.000Z",
};

test("ring drops verbose levels while disabled, keeps errors", () => {
  const ring = new DiagnosticRing();
  ring.enabled = false;
  ring.debug("ledger", "append graded target=x");
  ring.info("startup", "loaded");
  ring.warn("review", "slow fold");
  ring.error("console", "boom");
  const snap = ring.snapshot();
  assert.equal(snap.length, 2);
  assert.deepEqual(snap.map((e) => e.level), ["warn", "error"]);
});

test("ring records verbose levels when enabled and truncates long messages", () => {
  const ring = new DiagnosticRing();
  ring.enabled = true;
  ring.debug("ledger", "x".repeat(MAX_MESSAGE_CHARS * 2));
  const entry = ring.snapshot()[0];
  assert.equal(entry.message.length, MAX_MESSAGE_CHARS);
  assert.ok(entry.message.endsWith("…"));
});

test("ring is bounded to MAX_ENTRIES dropping oldest", () => {
  const ring = new DiagnosticRing();
  for (let i = 0; i < MAX_ENTRIES + 50; i++) ring.error("t", `e${i}`);
  const snap = ring.snapshot();
  assert.equal(snap.length, MAX_ENTRIES);
  assert.equal(snap[0].message, "e50");
  assert.equal(snap[snap.length - 1].message, `e${MAX_ENTRIES + 49}`);
});

test("report includes environment, log lines, and settings", () => {
  const ring = new DiagnosticRing();
  ring.enabled = true;
  ring.info("startup", "loaded v0.12.3");
  ring.error("review", "review action failed");
  const report = buildBugReport({ ...meta, settingsJson: '{"a":1}' }, ring.snapshot());
  assert.match(report, /Plugin version: 0\.12\.3/);
  assert.match(report, /Obsidian version: 1\.12\.3/);
  assert.match(report, /Vault: test-vault/);
  assert.match(report, /\[ir error .+ review\] review action failed/);
  assert.match(report, /"a":1/);
  assert.match(report, /## What happened/);
});

test("report notes an empty log and omits settings when not provided", () => {
  const report = buildBugReport(meta, []);
  assert.match(report, /no entries/);
  assert.doesNotMatch(report, /### Settings/);
});

test("report caps included log lines at the newest 200", () => {
  const ring = new DiagnosticRing();
  for (let i = 0; i < MAX_ENTRIES; i++) ring.error("t", `e${i}`);
  const lines = formatLogLines(ring.snapshot());
  assert.equal(lines.length, 200);
  assert.match(lines[lines.length - 1], /e499$/);
});

test("extractObsidianVersion prefers the app manifest, falls back to UA", () => {
  assert.equal(
    extractObsidianVersion({ manifests: { obsidian: { version: "1.9.5" } } }, "x"),
    "1.9.5",
  );
  assert.equal(extractObsidianVersion(undefined, "Mozilla/5.0 Obsidian/1.10.1 (Alpha)"), "1.10.1");
  assert.equal(extractObsidianVersion(undefined, "Firefox"), "unknown");
});

test("console.error tap records entries and passes through, restoring cleanly", () => {
  const ring = new DiagnosticRing();
  const seen: unknown[][] = [];
  const fake = {
    error(...args: unknown[]) {
      seen.push(args);
    },
  };
  const restore = installConsoleErrorTap(ring, fake);
  const err = new Error("kaboom");
  fake.error("Incremental Reading: undo failed", err);
  assert.equal(seen.length, 1); // passthrough happened
  const entry = ring.snapshot()[0];
  assert.equal(entry.level, "error");
  assert.match(entry.message, /undo failed/);
  assert.match(entry.message, /kaboom/);
  restore();
  fake.error("after restore");
  assert.equal(ring.count(), 1); // no longer tapping
});

test("console tap captures warnings and IR-prefixed verbose logs while ignoring third-party info", () => {
  const ring = new DiagnosticRing();
  const seen: string[] = [];
  const fake = {
    error(...args: unknown[]) {
      seen.push(`error:${String(args[0])}`);
    },
    warn(...args: unknown[]) {
      seen.push(`warn:${String(args[0])}`);
    },
    info(...args: unknown[]) {
      seen.push(`info:${String(args[0])}`);
    },
  };
  const restore = installConsoleErrorTap(ring, fake);
  fake.warn("Incremental Reading: slow checkpoint");
  fake.info("Incremental Reading: hidden while disabled");
  ring.enabled = true;
  fake.info("OtherPlugin: private note body");
  fake.info("Incremental Reading: imported 4 elements");

  assert.equal(seen.length, 4);
  const snap = ring.snapshot();
  assert.equal(snap.length, 2);
  assert.deepEqual(snap.map((e) => e.level), ["warn", "info"]);
  assert.match(snap[0].message, /slow checkpoint/);
  assert.match(snap[1].message, /imported 4 elements/);

  restore();
  fake.warn("after restore warn");
  assert.equal(ring.count(), 2);
});

test("resolvePlatformLabel distinguishes desktop OSes and iOS/Android mobile devices", () => {
  assert.equal(
    resolvePlatformLabel({ isDesktop: true, isDesktopApp: true, isLinux: true }, "Mozilla/5.0"),
    "Linux (desktop app)",
  );
  assert.equal(
    resolvePlatformLabel({ isDesktop: true, isDesktopApp: true, isWin: true }, "Mozilla/5.0"),
    "Windows (desktop app)",
  );
  assert.equal(
    resolvePlatformLabel({ isDesktop: true, isDesktopApp: true, isMacOS: true }, "Mozilla/5.0"),
    "macOS (desktop app)",
  );
  // Obsidian sets isMacOS = true on iPadOS; isIosApp must win.
  assert.equal(
    resolvePlatformLabel(
      { isMobile: true, isMobileApp: true, isIosApp: true, isMacOS: true, isTablet: true },
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    ),
    "iOS (mobile app, tablet)",
  );
  assert.equal(
    resolvePlatformLabel(
      { isMobile: true, isMobileApp: true, isAndroidApp: true, isPhone: true },
      "Mozilla/5.0 (Linux; Android 15)",
    ),
    "Android (mobile app, phone)",
  );
  assert.equal(
    resolvePlatformLabel(undefined, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"),
    "Windows",
  );
});

test("computeSettingsOverrides returns only changed settings with rounded FSRS weights", () => {
  const defaults = {
    primaryScheduler: "sm20",
    reviewsPerReading: 3,
    extractFolder: "",
    notices: { sm20SchedulerOffer: true },
  };
  const current = {
    primaryScheduler: "fsrs",
    reviewsPerReading: 3,
    extractFolder: "Notes?token=supersecret123",
    notices: { sm20SchedulerOffer: false },
    fsrsPreviousParams: { w: [1, 2, 3] },
    fsrsParams: {
      w: [0.123456789, 1.987654321],
      fsrsVersion: 6,
    },
  };
  const diff = computeSettingsOverrides(current, defaults);
  assert.deepEqual(diff, {
    extractFolder: "Notes?token=[REDACTED]",
    fsrsParams: {
      fsrsVersion: 6,
      w: [0.1235, 1.9877],
    },
    primaryScheduler: "fsrs",
  });
});

test("buildBugReportIssueUrl populates GitHub bug_report.yml form boxes and leaves user boxes editable", () => {
  const yml = readFileSync(".github/ISSUE_TEMPLATE/bug_report.yml", "utf8");
  const templateIds = new Set(
    Array.from(yml.matchAll(/^\s*id:\s*([A-Za-z0-9_-]+)\s*$/gm), (m) => m[1]),
  );
  for (const expectedId of [
    "what-happened",
    "plugin-version",
    "obsidian-version",
    "os",
    "console",
    "metadata",
    "extra",
  ]) {
    assert.ok(templateIds.has(expectedId), `bug_report.yml missing field id: ${expectedId}`);
  }
  assert.doesNotMatch(yml, /type:\s*dropdown[\s\S]{0,80}id:\s*os/);

  const ring = new DiagnosticRing();
  ring.enabled = true;
  ring.info("startup", "Incremental Reading v0.18.0 loaded");
  ring.error("console", "Incremental Reading: Alt+X commit failed Bearer secret_token_12345678");

  const richMeta = {
    ...meta,
    pluginVersion: "0.18.0",
    platform: "Linux (desktop app)",
    activeView: "ir-review",
    theme: "dark",
    viewport: "1920x1080 @1x",
    scheduler: "sm20",
    gradingScale: "4-point",
    debugLogging: true,
    enabledPluginCount: 4,
    trackedNotes: { topics: 3, extracts: 12, items: 25 },
    dueCount: 7,
    settingsOverrides: { reviewsPerReading: 5 },
  };

  const res = buildBugReportIssueUrl(richMeta, ring.snapshot());
  assert.equal(res.includedLogCount, 2);
  assert.equal(res.truncatedLog, false);
  assert.ok(res.url.startsWith(`${ISSUE_REPORT_BASE_URL}?`));
  assert.ok(res.url.length <= MAX_ISSUE_URL_CHARS);

  const parsed = new URL(res.url);
  assert.equal(parsed.searchParams.get("template"), "bug_report.yml");
  assert.equal(parsed.searchParams.get("plugin-version"), "0.18.0");
  assert.equal(parsed.searchParams.get("obsidian-version"), "1.12.3");
  assert.equal(parsed.searchParams.get("os"), "Linux (desktop app)");
  assert.equal(parsed.searchParams.get("title"), null);
  assert.equal(parsed.searchParams.get("what-happened"), null);
  assert.equal(parsed.searchParams.get("extra"), null);

  const consoleBox = parsed.searchParams.get("console") ?? "";
  assert.match(consoleBox, /Alt\+X commit failed/);
  assert.ok(!consoleBox.includes("secret_token_12345678"));
  assert.match(consoleBox, /Bearer \[REDACTED\]/);

  const metadataBox = JSON.parse(parsed.searchParams.get("metadata") ?? "{}") as Record<
    string,
    unknown
  >;
  assert.equal(metadataBox.activeView, "ir-review");
  assert.equal(metadataBox.theme, "dark");
  assert.equal(metadataBox.viewport, "1920x1080 @1x");
  assert.equal(metadataBox.scheduler, "sm20");
  assert.equal(metadataBox.enabledCommunityPlugins, 4);
  assert.deepEqual(metadataBox.trackedElements, { topics: 3, extracts: 12, items: 25 });
  assert.equal(metadataBox.dueCount, 7);
  assert.deepEqual(metadataBox.settingsOverrides, { reviewsPerReading: 5 });
});

test("buildBugReportIssueUrl forwards optional draft fields and enforces maxUrlChars keeping newest logs", () => {
  const ring = new DiagnosticRing();
  for (let i = 0; i < 120; i++) {
    ring.error("review", `stack trace line ${i} ` + "frame ".repeat(12));
  }

  const res = buildBugReportIssueUrl(meta, ring.snapshot(), {
    title: "Crash on Alt+X",
    whatHappened: "Selected two paragraphs and pressed Alt+X.",
    extra: "Reproducible in sandbox vault.",
    maxUrlChars: 2400,
  });

  assert.ok(res.url.length <= 2400, `URL length ${res.url.length} exceeded 2400`);
  assert.equal(res.truncatedLog, true);
  assert.ok(res.includedLogCount > 0 && res.includedLogCount < 120);

  const parsed = new URL(res.url);
  assert.equal(parsed.searchParams.get("title"), "Crash on Alt+X");
  assert.equal(
    parsed.searchParams.get("what-happened"),
    "Selected two paragraphs and pressed Alt+X.",
  );
  assert.equal(parsed.searchParams.get("extra"), "Reproducible in sandbox vault.");

  const consoleBox = parsed.searchParams.get("console") ?? "";
  assert.match(consoleBox, /# Showing newest \d+ of 120 log entries/);
  assert.match(consoleBox, /stack trace line 119/);
  assert.doesNotMatch(consoleBox, /stack trace line 0 /);
});

test("buildBugReportMetadata scrubs query secrets from settingsJson fallback", () => {
  const text = buildBugReportMetadata({
    ...meta,
    settingsJson: '{"ankiDeckName":"https://example.test/hook?api_key=mysecretvalue"}',
  });
  assert.ok(!text.includes("mysecretvalue"));
  assert.match(text, /api_key=\[REDACTED\]/);
});

test("truncateMessage leaves short strings alone and redacts credential tokens", () => {
  assert.equal(truncateMessage("short"), "short");
  const leaked = truncateMessage(
    "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret ghp_1234567890abcdef https://x.test/cb?api_key=supersecret&ok=1",
  );
  assert.ok(!leaked.includes("eyJhbGciOiJIUzI1NiJ9"));
  assert.ok(!leaked.includes("ghp_1234567890abcdef"));
  assert.ok(!leaked.includes("supersecret"));
  assert.ok(leaked.includes("Bearer [REDACTED]"));
  assert.ok(leaked.includes("api_key=[REDACTED]&ok=1"));
});
