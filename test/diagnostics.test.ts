import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBugReport,
  DiagnosticRing,
  extractObsidianVersion,
  formatLogLines,
  installConsoleErrorTap,
  MAX_ENTRIES,
  MAX_MESSAGE_CHARS,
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
