import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  compareVersions,
  latestWhatsNewAbove,
  WHATS_NEW,
} from "../src/ir/whats-new";

test("compareVersions is numeric per segment, not lexicographic", () => {
  assert.ok(compareVersions("0.9.0", "0.10.0") < 0);
  assert.ok(compareVersions("0.10.0", "0.9.0") > 0);
  assert.equal(compareVersions("0.18.1", "0.18.1"), 0);
  assert.ok(compareVersions("1.0", "0.99.99") > 0);
  assert.equal(compareVersions("0.18", "0.18.0"), 0);
});

test("WHATS_NEW entries carry release-version shapes and headlines", () => {
  assert.ok(WHATS_NEW.length > 0);
  for (const entry of WHATS_NEW) {
    assert.match(entry.version, /^\d+\.\d+\.\d+$/);
    assert.ok(entry.headline.length > 20, `${entry.version} headline too short`);
  }
});

test("the newest WHATS_NEW entry matches the shipped manifest version", () => {
  // Interlock: cutting a release without adding a WHATS_NEW entry fails here.
  const manifest = JSON.parse(
    readFileSync(new URL("../manifest.json", import.meta.url), "utf8"),
  ) as { version: string };
  const newest = WHATS_NEW[0]!;
  assert.equal(
    compareVersions(newest.version, manifest.version),
    0,
    `add a WHATS_NEW entry for ${manifest.version}`,
  );
});

test("latestWhatsNewAbove is silent on first run and on the current version", () => {
  assert.equal(latestWhatsNewAbove("", "0.18.1"), null);
  assert.equal(latestWhatsNewAbove("0.18.1", "0.18.1"), null);
});

test("latestWhatsNewAbove picks the newest entry above lastSeen", () => {
  assert.equal(latestWhatsNewAbove("0.18.0", "0.18.1")?.version, "0.18.1");
  assert.equal(latestWhatsNewAbove("0.16.0", "0.18.1")?.version, "0.18.1");
  assert.equal(latestWhatsNewAbove("0.17.0", "0.18.0")?.version, "0.18.0");
});

test("latestWhatsNewAbove ignores entries above the installed version", () => {
  // Downgrade below every documented entry: nothing in range, stamp silently.
  assert.equal(latestWhatsNewAbove("0.19.0", "0.17.0"), null);
});
