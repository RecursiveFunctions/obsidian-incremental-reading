/**
 * Separator written between text items of a multi-span extract or bundle.
 *
 * Two presets keep today's behavior and add an inline omission marker; a
 * custom mode takes a small escape language so a vault can reproduce any
 * separator (SMA's `\n[...] ` among them). It applies to text items only —
 * image and region embeds are always separated by a block break.
 */

export type SpanSeparatorMode = "paragraph" | "ellipsis" | "custom";

export const SPAN_SEPARATOR_PRESETS: Record<
  "paragraph" | "ellipsis",
  string
> = {
  /** A blank line: each span is its own paragraph (the plugin's behavior). */
  paragraph: "\n\n",
  /**
   * Inline omission marker, spaces on both sides. Braces rather than
   * brackets: `[...]` collides with Obsidian's `[text](target)` link syntax
   * when the next span starts with a parenthesis, `{...}` has no Markdown
   * meaning.
   */
  ellipsis: " {...} ",
};

export const DEFAULT_SPAN_SEPARATOR_MODE: SpanSeparatorMode = "paragraph";

/** Post-unescape length ceiling; longer values are refused. */
export const MAX_SPAN_SEPARATOR_LENGTH = 32;

const DEFAULT_SEPARATOR = SPAN_SEPARATOR_PRESETS[DEFAULT_SPAN_SEPARATOR_MODE];

/** Unescape `\n`, `\r`, `\t`, `\\`; strip stray control characters. */
export function unescapeSeparator(raw: string): string | null {
  // A hand-edited `data.json` can park `null` or a non-string here; refuse it
  // instead of throwing mid-extract (Alt+X has no try/catch around this).
  if (typeof raw !== "string") return null;
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "\\") {
      const next = raw[i + 1];
      if (next === undefined) break; // a trailing lone backslash is dropped
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else if (next === "\\") out += "\\";
      else out += next; // unknown escape keeps the character literally
      i += 1;
      continue;
    }
    // A control character typed directly is dropped: the escapes are the
    // only supported way to produce newlines and tabs.
    const code = ch.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f) continue;
    out += ch;
  }
  if (out.length === 0) return null;
  if (out.length > MAX_SPAN_SEPARATOR_LENGTH) return null;
  return out;
}

/** The effective separator for a mode plus its custom value. */
export function resolveSpanSeparator(
  mode: SpanSeparatorMode,
  custom = "",
): string {
  if (mode === "paragraph" || mode === "ellipsis") {
    return SPAN_SEPARATOR_PRESETS[mode];
  }
  // An unknown mode (a typo or a future preset this build does not know) is
  // not a license to read `custom`: fall back to the default separator.
  if (mode !== "custom") return DEFAULT_SEPARATOR;
  return unescapeSeparator(custom) ?? DEFAULT_SEPARATOR;
}