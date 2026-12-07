import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SPAN_SEPARATOR_MODE,
  MAX_SPAN_SEPARATOR_LENGTH,
  SPAN_SEPARATOR_PRESETS,
  resolveSpanSeparator,
  unescapeSeparator,
  type SpanSeparatorMode,
} from "../src/ir/separator";

test("presets are paragraph and ellipsis, with paragraph as the default", () => {
  assert.equal(SPAN_SEPARATOR_PRESETS.paragraph, "\n\n");
  assert.equal(SPAN_SEPARATOR_PRESETS.ellipsis, " {...} ");
  assert.equal(DEFAULT_SPAN_SEPARATOR_MODE, "paragraph");
  assert.equal(resolveSpanSeparator("paragraph"), "\n\n");
  assert.equal(resolveSpanSeparator("ellipsis"), " {...} ");
});

test("custom values pass through literally", () => {
  assert.equal(resolveSpanSeparator("custom", " [...] "), " [...] ");
  assert.equal(resolveSpanSeparator("custom", " "), " ");
  assert.equal(resolveSpanSeparator("custom", "—"), "—");
});

test("custom values accept newline, tab, carriage return, and a literal backslash", () => {
  assert.equal(resolveSpanSeparator("custom", "\\n[...] "), "\n[...] ");
  assert.equal(resolveSpanSeparator("custom", "\\t"), "\t");
  assert.equal(resolveSpanSeparator("custom", "\\r\\n"), "\r\n");
  assert.equal(resolveSpanSeparator("custom", "\\\\"), "\\");
  assert.equal(resolveSpanSeparator("custom", "a\\"), "a");
  assert.equal(resolveSpanSeparator("custom", "\\x"), "x");
});

test("invalid custom values fall back to the default separator", () => {
  assert.equal(resolveSpanSeparator("custom", ""), "\n\n");
  assert.equal(
    resolveSpanSeparator("custom", "x".repeat(MAX_SPAN_SEPARATOR_LENGTH + 1)),
    "\n\n",
  );
  // A whitespace-only separator is a valid choice, not a fallback.
  assert.equal(resolveSpanSeparator("custom", "   "), "   ");
  assert.equal(unescapeSeparator(""), null);
  assert.equal(unescapeSeparator("x".repeat(MAX_SPAN_SEPARATOR_LENGTH + 1)), null);
});

test("control characters typed directly are stripped", () => {
  assert.equal(resolveSpanSeparator("custom", "a\u0001b\u0007c"), "abc");
  assert.equal(unescapeSeparator("a\u0001b"), "ab");
});

test("a valid custom value is bounded by the length cap", () => {
  assert.equal(unescapeSeparator("x".repeat(MAX_SPAN_SEPARATOR_LENGTH)), "x".repeat(MAX_SPAN_SEPARATOR_LENGTH));
  assert.equal(MAX_SPAN_SEPARATOR_LENGTH, 32);
});

test("a hand-edited data.json cannot smuggle a non-string custom separator through", () => {
  assert.equal(unescapeSeparator(null as unknown as string), null);
  assert.equal(unescapeSeparator([1] as unknown as string), null);
  assert.equal(unescapeSeparator(5 as unknown as string), null);
  assert.equal(resolveSpanSeparator("custom", null as unknown as string), "\n\n");
  assert.equal(resolveSpanSeparator("custom", [1] as unknown as string), "\n\n");
  assert.equal(resolveSpanSeparator("custom", 5 as unknown as string), "\n\n");
});

test("an unknown separator mode falls back to the paragraph preset, not the custom branch", () => {
  assert.equal(resolveSpanSeparator("paragrpah" as SpanSeparatorMode, " [...] "), "\n\n");
  assert.equal(resolveSpanSeparator(null as unknown as SpanSeparatorMode, " [...] "), "\n\n");
  // The custom branch still wins for the real mode with a valid value.
  assert.equal(resolveSpanSeparator("custom", " [...] "), " [...] ");
});