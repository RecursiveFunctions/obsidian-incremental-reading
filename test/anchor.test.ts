/**
 * Golden contract for src/ir/anchor.ts (Q1: layered selector chain C).
 *
 * Claude-authored, fenced out of the delegated scope. opencode implements
 * src/ir/anchor.ts from the TASK.md prose and is judged solely by this suite
 * plus `tsc -noEmit`.
 *
 * The cardinal rule under test: a failed or ambiguous relocation must return
 * { status: "needs-reanchor" }, never a confident wrong span.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaAnchorRepair, resolveAnchor, normalizeForMatch } from "../src/ir/anchor";
import type { Anchor } from "../src/ir/model";

function anchor(p: {
  exact: string;
  prefix?: string;
  suffix?: string;
  position?: { start: number; end: number };
}): Anchor {
  return {
    sourcePath: "Note.md",
    quote: { exact: p.exact, prefix: p.prefix ?? "", suffix: p.suffix ?? "" },
    position: p.position,
  };
}

test("position fast path: correct hint resolves with repaired=false", () => {
  const src = "alpha beta gamma";
  const r = resolveAnchor(anchor({ exact: "beta", position: { start: 6, end: 10 } }), src);
  assert.deepEqual(r, { status: "ok", start: 6, end: 10, repaired: false });
});

test("stale position, unique exact elsewhere: relocates and marks repaired", () => {
  const src = "xx beta yy"; // beta is at 3..7, not the stale 6..10
  const r = resolveAnchor(anchor({ exact: "beta", position: { start: 6, end: 10 } }), src);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(src.slice(r.start, r.end), "beta");
  assert.equal(r.repaired, true);
});

test("no position, unique exact: resolves repaired=true", () => {
  const src = "the quick brown fox";
  const r = resolveAnchor(anchor({ exact: "brown" }), src);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(src.slice(r.start, r.end), "brown");
  assert.equal(r.repaired, true);
});

test("duplicate exact disambiguated by prefix/suffix context", () => {
  const src = "a cat sat. a cat ran.";
  // Two "cat"; the suffix " ran" picks the second one.
  const r = resolveAnchor(anchor({ exact: "cat", prefix: "a ", suffix: " ran" }), src);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.start, 13);
  assert.equal(src.slice(r.start, r.end), "cat");
  assert.equal(src.slice(r.end, r.end + 4), " ran");
});

test("duplicate exact, ambiguous context, position present: nearest wins", () => {
  const src = "cat ... cat"; // occurrences at 0 and 8
  const r = resolveAnchor(
    anchor({ exact: "cat", position: { start: 7, end: 10 } }),
    src,
  );
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.start, 8); // nearest to position.start = 7
});

test("duplicate exact, no disambiguator at all: needs-reanchor, never a guess", () => {
  const src = "cat and cat";
  const r = resolveAnchor(anchor({ exact: "cat" }), src);
  assert.deepEqual(r, { status: "needs-reanchor" });
});

test("whitespace-reflowed source still resolves (normalized match)", () => {
  // Quote was captured as one line; the source has since been re-wrapped.
  const src = "intro\nthe quick\nbrown   fox\nend";
  const r = resolveAnchor(anchor({ exact: "the quick brown fox" }), src);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  // Contract: the resolved raw span, normalized, equals the normalized quote.
  assert.equal(
    normalizeForMatch(src.slice(r.start, r.end)),
    normalizeForMatch("the quick brown fox"),
  );
  assert.equal(r.repaired, true);
});

test("text genuinely gone: needs-reanchor", () => {
  const src = "completely different content here";
  const r = resolveAnchor(anchor({ exact: "the quick brown fox" }), src);
  assert.deepEqual(r, { status: "needs-reanchor" });
});

test("empty source: needs-reanchor", () => {
  assert.deepEqual(
    resolveAnchor(anchor({ exact: "anything" }), ""),
    { status: "needs-reanchor" },
  );
});

test("normalizeForMatch collapses whitespace and trims", () => {
  assert.equal(normalizeForMatch("  a\t b\n\n c  "), "a b c");
});

test("normalizeForMatch strips emphasis, code, and heading syntax", () => {
  assert.equal(normalizeForMatch("**bold** and `code`"), "bold and code");
  assert.equal(normalizeForMatch("# Heading ~~x~~"), "Heading x");
  assert.equal(normalizeForMatch("__a__ _b_"), "a b");
});

test("normalizeForMatch is idempotent", () => {
  const once = normalizeForMatch("##  *Hello*   World  ");
  assert.equal(normalizeForMatch(once), once);
});

test("normalized match resolves exact slice when source starts with heading or stripped syntax (#37)", () => {
  const src = "# Heading Title\n\nThe **quick** brown\nfox jumps.";
  const r = resolveAnchor(anchor({ exact: "The quick brown fox" }), src);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(src.slice(r.start, r.end), "The **quick** brown\nfox");
  assert.equal(r.repaired, true);
});

test("empty exact returns needs-reanchor instead of hanging", () => {
  assert.deepEqual(
    resolveAnchor(anchor({ exact: "" }), "alpha beta"),
    { status: "needs-reanchor" },
  );
});

test("format-only exact whose literal was edited away returns needs-reanchor", () => {
  const src = "Intro line\nX\nThe quick brown fox.\nTail.";
  const r = resolveAnchor(anchor({ exact: "**", position: { start: 11, end: 13 } }), src);
  assert.deepEqual(r, { status: "needs-reanchor" });
});

test("zero-width position still resolves when exact is empty", () => {
  const r = resolveAnchor(anchor({ exact: "", position: { start: 5, end: 5 } }), "abcdef");
  assert.deepEqual(r, { status: "ok", start: 5, end: 5, repaired: false });
});

test("format-only exact still resolves while the literal remains", () => {
  const src = "Intro line\n**\nTail.";
  const r = resolveAnchor(anchor({ exact: "**", position: { start: 11, end: 13 } }), src);
  assert.deepEqual(r, { status: "ok", start: 11, end: 13, repaired: false });
});

test("self-overlapping exact is treated as ambiguous without a disambiguator", () => {
  const r = resolveAnchor(
    anchor({ exact: "ana" }),
    "banana",
  );
  assert.deepEqual(r, { status: "needs-reanchor" });
});

test("self-overlapping exact resolves to the occurrence nearest a stale position", () => {
  const r = resolveAnchor(
    anchor({ exact: "ana", position: { start: 4, end: 7 } }),
    "banana",
  );
  assert.deepEqual(r, { status: "ok", start: 3, end: 6, repaired: true });
});

test("self-overlapping exact still resolves with the position fast path", () => {
  assert.deepEqual(
    resolveAnchor(anchor({ exact: "ana", position: { start: 3, end: 6 } }), "banana"),
    { status: "ok", start: 3, end: 6, repaired: false },
  );
});

test("mediaAnchorRepair: drifted media anchor repairs unchanged with a fallback position", () => {
  const media = {
    mediaPathOrUrl: "https://www.youtube.com/watch?v=ZXsQAXx_ao0",
    startSec: 4,
    stopSec: 7,
    resumeSec: 4,
  };
  const a: Anchor = {
    sourcePath: "Videos/Talk.md",
    quote: { exact: "0:04–0:07", prefix: "", suffix: "" },
    media,
  };
  assert.deepEqual(mediaAnchorRepair(a, "needs-reanchor"), {
    ...a,
    position: { start: 0, end: 0 },
  });
  // Existing position is preserved.
  const positioned = { ...a, position: { start: 2, end: 9 } };
  assert.deepEqual(mediaAnchorRepair(positioned, "needs-reanchor"), positioned);
});

test("mediaAnchorRepair: null for ok/detached states and for text anchors", () => {
  const media: Anchor = {
    sourcePath: "Videos/Talk.md",
    quote: { exact: "0:04–0:07", prefix: "", suffix: "" },
    media: { mediaPathOrUrl: "Media/clip.webm", startSec: 0, resumeSec: 0 },
  };
  assert.equal(mediaAnchorRepair(media, "ok"), null);
  assert.equal(mediaAnchorRepair(media, "detached"), null);
  assert.equal(mediaAnchorRepair(media, undefined), null);
  assert.equal(mediaAnchorRepair(anchor({ exact: "alpha" }), "needs-reanchor"), null);
  assert.equal(mediaAnchorRepair(undefined, "needs-reanchor"), null);
});
