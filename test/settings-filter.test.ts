import { test } from "node:test";
import assert from "node:assert/strict";
import { filterSettingsRows } from "../src/ir/settings-filter";

const rows = [
  { kind: "setting" as const, text: "Restore defaults" },
  { kind: "heading" as const, text: "Review" },
  { kind: "setting" as const, text: "Primary scheduler: SuperMemo 20 or FSRS" },
  { kind: "setting" as const, text: "Grading scale: 4-point or SM-20 6-point" },
  { kind: "heading" as const, text: "Extracts" },
  { kind: "setting" as const, text: "Extract folder" },
  { kind: "setting" as const, text: "Standalone extract notes" },
];

test("empty or blank query shows everything", () => {
  assert.deepEqual(filterSettingsRows(rows, ""), rows.map(() => true));
  assert.deepEqual(filterSettingsRows(rows, "   "), rows.map(() => true));
});

test("settings match case-insensitively on name and description text", () => {
  const visible = filterSettingsRows(rows, "extract");
  assert.equal(visible[0], false); // Restore defaults
  assert.equal(visible[1], false); // Review heading: no matching child
  assert.equal(visible[2], false);
  assert.equal(visible[3], false);
  assert.equal(visible[4], true); // Extracts heading kept by its children
  assert.equal(visible[5], true);
  assert.equal(visible[6], true);
});

test("a heading stays visible when it matches even with no matching children", () => {
  const visible = filterSettingsRows(rows, "review");
  assert.equal(visible[1], true); // "Review" heading matches itself
  assert.equal(visible[2], false);
  assert.equal(visible[3], false);
  assert.equal(visible[4], false); // Extracts: no match in title or children
});

test("a heading stays visible when one child matches even if the title does not", () => {
  const visible = filterSettingsRows(rows, "folder");
  assert.equal(visible[4], true); // "Extracts" kept by "Extract folder"
  assert.equal(visible[5], true);
  assert.equal(visible[6], false);
});

test("heading hides when neither it nor its children match", () => {
  const only = [
    { kind: "heading" as const, text: "Overload" },
    { kind: "setting" as const, text: "Auto-postpone" },
  ];
  assert.deepEqual(filterSettingsRows(only, "leech"), [false, false]);
});

test("settings before the first heading filter independently", () => {
  const visible = filterSettingsRows(rows, "restore");
  assert.equal(visible[0], true);
  assert.equal(visible[1], false);
});
