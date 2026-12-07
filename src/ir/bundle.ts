/**
 * Pure helpers for the selection bundle ("shopping cart"): text spans and
 * image/region items in capture order. The Obsidian-facing commit path lives
 * in `main.ts` / `review-view.ts`; this module stays dependency-free.
 */

import type {
  BodyHeldSelection,
  HeldSelection,
  RegionHeldSelection,
} from "./multi-select";
import { joinSelectionTexts } from "./pdf-canvas";

/** Embed markup for one region; the caller writes the attachment first. */
export type RegionEmbedResolver = (region: RegionHeldSelection) => string;

/**
 * The bundle body: text and embeds, in capture order.
 *
 * `separator` goes between two text items only. An image or region embed is
 * always separated by a block break, whatever the separator — a vault's own
 * image CSS decides how embeds lay out, and an ellipsis before an image
 * reads wrong.
 */
export function buildBundleBody(
  items: ReadonlyArray<HeldSelection>,
  regionEmbed: RegionEmbedResolver,
  separator = "\n\n",
): string {
  const BLOCK = "\n\n";
  const parts: { block: boolean; text: string }[] = [];
  for (const item of items) {
    const isText = item.kind === "body" || item.kind === "pdf";
    const text = isText
      ? item.text
      : item.kind === "note-image"
        ? item.markup
        : regionEmbed(item);
    const trimmed = text.trim();
    if (trimmed.length === 0) continue;
    parts.push({ block: !isText, text: trimmed });
  }
  let out = "";
  parts.forEach((part, i) => {
    if (i === 0) {
      out = part.text;
      return;
    }
    const prev = parts[i - 1]!;
    out += prev.block || part.block ? BLOCK : separator;
    out += part.text;
  });
  return out;
}

/**
 * Body text spans in capture order, for the extract's anchor bookkeeping.
 * The returned spans index the `body`-kind prefix only; callers must not use
 * them to index the original `items` array.
 */
export function bundleTextSpans(
  items: ReadonlyArray<HeldSelection>,
): Array<{ start: number; end: number }> {
  return items
    .filter((item): item is BodyHeldSelection => item.kind === "body")
    .map((item) => ({ start: item.start, end: item.end }));
}

/**
 * Text carried by the bundle, for extract priority and scheduling.
 *
 * The list is the same one the body was built from — `commitCartInner` merges
 * the live selection into `items` before `buildBundleBody`, so counting only
 * the held spans would schedule a live-inclusive extract as if the live span
 * were not there.
 */
export function bundleTextLength(items: ReadonlyArray<HeldSelection>): number {
  return items.reduce(
    (n, item) =>
      n + (item.kind === "body" || item.kind === "pdf" ? item.text.length : 0),
    0,
  );
}
