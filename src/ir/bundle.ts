/**
 * Pure helpers for the selection bundle ("shopping cart"): text spans and
 * image/region items in capture order. The Obsidian-facing commit path lives
 * in `main.ts` / `review-view.ts`; this module stays dependency-free.
 */

import type { IrElement } from "./model";
import type {
  BodyHeldSelection,
  HeldSelection,
  RegionHeldSelection,
} from "./multi-select";
import { resolveAnchor } from "./anchor";
import { fuzzyLocateInBody } from "./fuzzy-text";
import { findImageEmbedRange } from "./image-embed";
import { joinSelectionTexts } from "./pdf-canvas";
import { locateTextInBody } from "./selection-map";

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

export type BundleBodyAnchorResolution =
  | {
      kind: "anchored";
      start: number;
      end: number;
      text: string;
      spans: Array<{ start: number; end: number }>;
      relocated: boolean;
    }
  | {
      kind: "downgraded";
      reason: "empty" | "stale-source-mismatch" | "missing-image-anchor";
    };

/**
 * Verify every held body span against `sourceBody` before emitting an exact
 * anchor. Unambiguously shifted spans relocate; deleted, rewritten, or newly
 * ambiguous spans downgrade rather than retaining stale offsets.
 */
export function resolveBundleBodyAnchor(
  sourceBody: string,
  items: ReadonlyArray<HeldSelection>,
): BundleBodyAnchorResolution {
  const first = items[0];
  if (!first) return { kind: "downgraded", reason: "empty" };

  let relocated = false;
  const verifiedSpans: Array<{ start: number; end: number; text: string }> = [];
  for (const item of items) {
    if (item.kind !== "body") continue;
    if (
      item.start >= 0 &&
      item.end <= sourceBody.length &&
      item.end > item.start &&
      sourceBody.slice(item.start, item.end) === item.text
    ) {
      verifiedSpans.push({ start: item.start, end: item.end, text: item.text });
      continue;
    }
    const hit =
      locateTextInBody(sourceBody, item.text) ??
      fuzzyLocateInBody(sourceBody, item.text);
    if (!hit || hit.end <= hit.start) {
      return { kind: "downgraded", reason: "stale-source-mismatch" };
    }
    relocated = true;
    verifiedSpans.push({ start: hit.start, end: hit.end, text: hit.text });
  }

  if (first.kind === "body") {
    const primary = verifiedSpans[0];
    if (!primary) return { kind: "downgraded", reason: "stale-source-mismatch" };
    return {
      kind: "anchored",
      start: primary.start,
      end: primary.end,
      text: primary.text,
      spans: verifiedSpans.map((s) => ({ start: s.start, end: s.end })),
      relocated,
    };
  }

  const path =
    first.kind === "note-image"
      ? first.imagePath
      : first.kind === "region"
        ? first.anchorImagePath
        : undefined;
  if (!path) return { kind: "downgraded", reason: "missing-image-anchor" };
  const range = findImageEmbedRange(sourceBody, path);
  if (!range) return { kind: "downgraded", reason: "missing-image-anchor" };
  return {
    kind: "anchored",
    start: range.start,
    end: range.end,
    text: range.markup,
    spans: verifiedSpans.map((s) => ({ start: s.start, end: s.end })),
    relocated,
  };
}

export interface BundleRange {
  start: number;
  end: number;
}

/**
 * Existing extracts that can cover a Review-card-local selection.
 * Ledger-only cards render their own text, so only direct children use those
 * offsets; a backed note renders the file body and can use every source anchor.
 */
export function reviewBundleCoverageElements(
  elements: Iterable<IrElement>,
  slotId: IrElement["id"],
  hasBackingFile: boolean,
): IrElement[] {
  const all = [...elements];
  return hasBackingFile
    ? all
    : all.filter((element) => element.parentId === slotId);
}

/** Resolve every live Markdown span already represented by an extract. */
export function resolvedExtractRangesForSource(
  elements: Iterable<IrElement>,
  sourcePath: string,
  sourceBody: string,
): BundleRange[] {
  const ranges: BundleRange[] = [];
  for (const element of elements) {
    if (element.type !== "extract" || element.anchorState === "detached") continue;
    const anchor = element.anchor;
    if (!anchor || anchor.pdf || anchor.sourcePath !== sourcePath) continue;
    const parts =
      anchor.spans && anchor.spans.length > 1
        ? anchor.spans.map((span) => ({
            sourcePath: anchor.sourcePath,
            quote: span.quote,
            ...(span.position ? { position: span.position } : {}),
          }))
        : [anchor];
    for (const part of parts) {
      const resolved = resolveAnchor(part, sourceBody);
      if (resolved.status === "ok") {
        ranges.push({ start: resolved.start, end: resolved.end });
      }
    }
  }
  return ranges;
}

/**
 * Remove body selections already fully represented by an existing extract.
 * Partial overlap stays intact: trimming an explicit selection would invent
 * boundaries the user did not choose and can split Markdown syntax.
 */
export function filterBundleItemsByExtractedRanges(
  items: ReadonlyArray<HeldSelection>,
  existingRanges: ReadonlyArray<BundleRange>,
): { items: HeldSelection[]; skippedBodyCount: number } {
  const retained: HeldSelection[] = [];
  let skippedBodyCount = 0;
  for (const item of items) {
    if (
      item.kind === "body" &&
      existingRanges.some(
        (existing) =>
          existing.start <= item.start && existing.end >= item.end,
      )
    ) {
      skippedBodyCount += 1;
      continue;
    }
    retained.push(item);
  }
  return { items: retained, skippedBodyCount };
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
