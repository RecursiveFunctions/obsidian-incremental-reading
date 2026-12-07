import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CONCEPTS,
  REVIEW_KEYS,
  TREE_KEYS,
} from "../src/ir/help-content";
import { GRADES, SM20_SIX_POINT_GRADES } from "../src/ir/review-keys";
import { treeKeyCommand } from "../src/ir/tree-nav";

/**
 * The Help view hardcodes the review-pane and Collection key rows because
 * those keys are not rebindable commands. These tests pin the mirror to the
 * implementations: grade rows against the pure grade tables, tree rows
 * behaviorally against treeKeyCommand(), and the review-pane-only bindings
 * against the keydown handler source (review-view imports Obsidian values
 * and cannot be imported directly under `node --test`).
 */

const reviewViewSource = readFileSync(
  new URL("../src/review-view.ts", import.meta.url),
  "utf8",
);

test("documented 4-point grade keys match the GRADES table", () => {
  const row = REVIEW_KEYS.find(([key]) => key === "1 / 2 / 3 / 4");
  assert.ok(row, "cheat sheet documents the 4-point grade row");
  assert.equal(GRADES.map((g) => g.key).join(" / "), "1 / 2 / 3 / 4");
});

test("documented SM-20 6-point grade keys match the table", () => {
  const row = REVIEW_KEYS.find(([key]) => key === "0 / 1 / 2 / 3 / 4 / 5");
  assert.ok(row, "cheat sheet documents the SM-20 6-point row");
  assert.equal(
    SM20_SIX_POINT_GRADES.map((g) => g.key).join(" / "),
    "0 / 1 / 2 / 3 / 4 / 5",
  );
});

test("review-pane bindings documented in Help exist in review-view.ts", () => {
  // [documented label fragment, code token that must exist in the handler]
  const bindings: Array<[string, string]> = [
    ["Space", 'evt.key === " "'],
    ["Enter", 'key === "Enter"'],
    ["Ctrl+Enter", "ctrlKey || evt.metaKey"],
    ["I", 'evt.key === "I"'],
    ["[", "BracketLeft"],
    ["L", 'evt.key === "L"'],
    ["D", 'evt.key === "D"'],
    ["Alt+X", 'evt.code === "KeyX"'],
    ["Alt+Z", 'evt.code === "KeyZ"'],
    ["Esc", '"Escape"'],
    ["1 \u2013 9", "Number(evt.key)"],
  ];
  const documented = REVIEW_KEYS.map(([key]) => key);
  for (const [label, token] of bindings) {
    assert.ok(
      documented.some((d) => d.includes(label)),
      `Help view documents the ${label} binding`,
    );
    assert.ok(
      reviewViewSource.includes(token),
      `review-view.ts still binds ${label} (looked for: ${token})`,
    );
  }
});

test("tree cheat-sheet keys all produce commands in tree-nav", () => {
  const keyCases: Array<[string, string]> = [
    ["J / K", "j"],
    ["J / K", "k"],
    ["arrows", "ArrowDown"],
    ["arrows", "ArrowUp"],
    ["arrows", "ArrowLeft"],
    ["arrows", "ArrowRight"],
    ["Space", " "],
    ["Enter", "Enter"],
    ["O", "o"],
    ["P", "p"],
    ["D", "d"],
    ["M", "m"],
    ["X", "x"],
    ["V", "v"],
    ["Esc", "Escape"],
  ];
  const documented = TREE_KEYS.map(([key]) => key);
  for (const [fragment, key] of keyCases) {
    assert.ok(
      documented.some((d) => d.includes(fragment)),
      `Help view documents the ${fragment} tree key`,
    );
    assert.notEqual(
      treeKeyCommand({ key, altKey: false, ctrlKey: false, metaKey: false }),
      null,
      `treeKeyCommand handles "${key}"`,
    );
  }
});

test("cheat-sheet tables are non-empty with unique labels", () => {
  const tables: Array<[string, Array<[string, string]>]> = [
    ["REVIEW_KEYS", REVIEW_KEYS],
    ["TREE_KEYS", TREE_KEYS],
    ["CONCEPTS", CONCEPTS],
  ];
  for (const [name, rows] of tables) {
    assert.ok(rows.length > 0, `${name} is not empty`);
    const labels = rows.map(([label]) => label);
    assert.equal(
      new Set(labels).size,
      labels.length,
      `${name} labels are unique`,
    );
  }
});
