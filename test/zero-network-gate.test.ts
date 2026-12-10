import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = "scripts/check-zero-network.mjs";

function runGate(content: string): { code: number; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "ir-gate-"));
  const file = join(dir, "bundle.js");
  writeFileSync(file, content);
  try {
    const out = execFileSync("node", [SCRIPT, file], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stderr?: string };
    return { code: err.status ?? 1, out: err.stderr ?? "" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("gate passes a clean bundle", () => {
  const r = runGate("const x = 1; function schedule(){ return x; }");
  assert.equal(r.code, 0);
  assert.match(r.out, /clean/);
});

test("gate fails on every banned network token", () => {
  const dirty = [
    'fetch("x")',
    "new XMLHttpRequest()",
    'new WebSocket("y")',
    "requestUrl({})",
    "navigator.sendBeacon(u)",
    "new EventSource(u)",
    "new Image(3)",
    "importScripts(u)",
    "new RTCPeerConnection()",
    "RTCDataChannel",
    '"https://example.com"',
    '"http://example.com"',
  ];
  for (const snippet of dirty) {
    const r = runGate(`const a = 1; ${snippet};`);
    assert.equal(r.code, 1, `should fail on: ${snippet}`);
    assert.match(r.out, /zero-network gate FAILED/);
  }
});

test("gate reports the token and a context excerpt", () => {
  const r = runGate('const leak = fetch("https://evil.example/x");');
  assert.match(r.out, /fetch\(/);
  assert.match(r.out, /evil\.example/);
});

test("gate allows the pinned report-a-bug issues URL only", () => {
  const allowed = runGate(
    'const u = "https://github.com/RecursiveFunctions/obsidian-incremental-reading/issues/new?template=bug_report.yml";',
  );
  assert.equal(allowed.code, 0);
  const other = runGate('const u = "https://github.com/RecursiveFunctions/other-repo";');
  assert.equal(other.code, 1);
});

test("gate allows only the pinned youtube embed/watch literals for approved media topics", () => {
  const embed = runGate(
    'const u = `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1`;',
  );
  assert.equal(embed.code, 0);
  const watch = runGate('const u = "https://www.youtube.com/watch?v=" + id;');
  assert.equal(watch.code, 0);
  const otherPath = runGate('const u = "https://www.youtube.com/evil";');
  assert.equal(otherPath.code, 1);
  const apiScript = runGate('const u = "https://www.youtube.com/iframe_api";');
  assert.equal(apiScript.code, 1);
});

test("release readiness gate: CHANGELOG.md [Unreleased] and latest version section stay within the 2000-char Discord limit", () => {
  const md = readFileSync("CHANGELOG.md", "utf8");
  const sections = md.split(/^## \[/m).slice(1);
  assert.ok(sections.length >= 2, "CHANGELOG.md should contain [Unreleased] and at least one version section");
  for (const sec of sections.slice(0, 2)) {
    const nl = sec.indexOf("\n");
    const heading = sec.slice(0, nl).trim();
    const body = sec.slice(nl + 1).trim();
    assert.ok(
      body.length <= 2000,
      `CHANGELOG section [${heading} is ${body.length} chars (must be <= 2000 chars for Discord release webhook)`,
    );
  }
});
