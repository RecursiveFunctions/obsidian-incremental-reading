/**
 * Pure grouping of ledger extracts that live in a PDF. The painter in
 * `pdf-decorations.ts` consumes this; tests do not need a pdf.js runtime.
 */

import {
  isValidNormalizedRect,
  type IrElement,
  type NormalizedRect,
  type PdfSegment,
  type PdfSelector,
} from "./model";
import { pdfSelectionIsRange } from "./pdf-fragment";

export interface PdfExtractMark {
  elementId: string;
  page: number;
  selection: [number, number, number, number];
  /** Present on region marks: normalized to the page content box. */
  rect?: NormalizedRect;
}

export interface PdfSpanLike {
  classList: { contains(cls: string): boolean };
  dataset: { idx?: string };
  children: ArrayLike<{ tagName?: string }>;
}

/**
 * Filter `.textLayer span` descendants down to leaf text spans, unwrapping
 * PDF.js v4 `.markedContent` (`display: contents`) structural wrappers (#119).
 */
export function selectLeafPdfTextSpans<T extends PdfSpanLike>(
  spans: ArrayLike<T> | Iterable<T>,
): T[] {
  const arr = Array.from(spans);
  const withIdx = arr.filter(
    (el) => el.dataset.idx !== undefined && el.dataset.idx !== "",
  );
  if (withIdx.length > 0) return withIdx;
  return arr.filter((el) => {
    if (el.classList.contains("markedContent")) return false;
    if (el.classList.contains("endOfContent")) return false;
    for (let i = 0; i < el.children.length; i += 1) {
      if (el.children[i]?.tagName?.toUpperCase() === "SPAN") return false;
    }
    return true;
  });
}

/**
 * Coalesce intersected PDF text-layer item indices into sorted contiguous
 * `PdfSegment` runs on `page`. Handles non-monotonic `data-idx` ordering
 * (e.g. bullet glyphs emitted after body lines in the PDF stream, #119).
 */
export function mergeContiguousPdfSegments(
  page: number,
  hits: ReadonlyArray<{ idx: number; startOffset: number; endOffset: number }>,
): PdfSegment[] {
  if (hits.length === 0) return [];
  const byIdx = new Map<number, { startOffset: number; endOffset: number }>();
  for (const h of hits) {
    if (!Number.isInteger(h.idx) || h.idx < 0) continue;
    const s = Math.max(0, Math.trunc(h.startOffset));
    const e = Math.max(s, Math.trunc(h.endOffset));
    const prev = byIdx.get(h.idx);
    if (!prev) {
      byIdx.set(h.idx, { startOffset: s, endOffset: e });
    } else {
      byIdx.set(h.idx, {
        startOffset: Math.min(prev.startOffset, s),
        endOffset: Math.max(prev.endOffset, e),
      });
    }
  }
  const sorted = Array.from(byIdx.entries()).sort((a, b) => a[0] - b[0]);
  if (sorted.length === 0) return [];

  const out: PdfSegment[] = [];
  let curStartIdx = sorted[0]![0];
  let curStartOff = sorted[0]![1].startOffset;
  let curEndIdx = sorted[0]![0];
  let curEndOff = sorted[0]![1].endOffset;

  const pushCurrent = () => {
    // Guard against [0, 0, 0, 0] (the page-only placeholder) when a single span at idx=0 is selected.
    const safeEndOff =
      curStartIdx === 0 && curStartOff === 0 && curEndIdx === 0 && curEndOff === 0
        ? 1
        : curEndOff;
    out.push({
      page,
      selection: [curStartIdx, curStartOff, curEndIdx, safeEndOff],
    });
  };

  for (let i = 1; i < sorted.length; i += 1) {
    const [idx, offs] = sorted[i]!;
    if (idx === curEndIdx + 1) {
      curEndIdx = idx;
      curEndOff = offs.endOffset;
    } else {
      pushCurrent();
      curStartIdx = idx;
      curStartOff = offs.startOffset;
      curEndIdx = idx;
      curEndOff = offs.endOffset;
    }
  }
  pushCurrent();
  return out;
}

/**
 * Vault path → extract highlights to paint. Promoted (standalone-note)
 * extracts keep their anchors so the source can still show what was pulled
 * out — the markdown decoration cache has applied the same rule since
 * `extract-decorations.ts` gained it, so the PDF painter now agrees.
 * Page-only placeholders (`0,0,0,0`) are not *text* paint targets, but when
 * they carry a `rect` they are region paint targets. A `detached`
 * anchor paints nothing either: its source was deleted, and pdf.js positions
 * marks by text-layer index rather than by a resolved quote, so a stale
 * tuple would repaint on whatever file later occupies that path. The other
 * anchor consumers already apply the same rule (`extract-decorations.ts`,
 * bulk-extract idempotence, the SM-20 audit).
 */
export function pdfMarksBySourcePath(
  elements: Iterable<IrElement>,
): Map<string, PdfExtractMark[]> {
  const out = new Map<string, PdfExtractMark[]>();
  for (const el of elements) {
    if (el.type !== "extract") continue;
    if (el.anchorState === "detached") continue;
    const pdf = el.anchor?.pdf;
    if (!pdf || !el.anchor) continue;
    const path = el.anchor.sourcePath;
    const bucket = out.get(path) ?? [];
    // Multi-selection extracts paint every span; single ones paint the
    // top-level selector (which equals their only span).
    const spans =
      pdf.segments && pdf.segments.length > 0
        ? pdf.segments
        : [{ page: pdf.page, selection: pdf.selection }];
    for (const span of spans) {
      if (!Number.isInteger(span.page) || span.page < 1) continue;
      if (!pdfSelectionIsRange(span.selection)) continue;
      bucket.push({
        elementId: el.id,
        page: span.page,
        selection: span.selection,
      });
    }
    if (pdf.rects && pdf.rects.length > 0) {
      for (const seg of pdf.rects) {
        if (!Number.isInteger(seg.page) || seg.page < 1) continue;
        if (!isValidNormalizedRect(seg.rect)) continue;
        bucket.push({
          elementId: el.id,
          page: seg.page,
          selection: [0, 0, 0, 0],
          rect: seg.rect,
        });
      }
    } else if (
      pdf.rect &&
      Number.isInteger(pdf.page) &&
      pdf.page >= 1 &&
      isValidNormalizedRect(pdf.rect)
    ) {
      bucket.push({
        elementId: el.id,
        page: pdf.page,
        selection: [0, 0, 0, 0],
        rect: pdf.rect,
      });
    }
    if (bucket.length > 0) out.set(path, bucket);
  }
  return out;
}

/**
 * The characters of item `idx` that `marks` cover, or null when the item is
 * not covered at all.
 *
 * A pdf.js selection tuple is `[beginIndex, startOffset, endIndex, endOffset]`
 * and inclusive on both indices, so a span covering several items covers
 * *every character* of the middle ones and only a slice of the first and
 * last. Returning that slice is what lets the painter highlight the selected
 * text instead of the whole line: `paintOverlayRects` builds a DOM Range from
 * it. `end: Infinity` means "to the end of the item".
 *
 * Tuples whose indices are reversed (bullet glyphs emitted out of order,
 * #119) are normalized, and the offsets follow the same order as the indices.
 */
/** A character range inside one text item, plus whether its extract is focused. */
export interface CoveredItemRange {
  start: number;
  end: number;
  focus: boolean;
}

/**
 * Every character range of item `idx` that `marks` cover, one entry per
 * mark.
 *
 * A single selection tuple is `[beginIndex, startOffset, endIndex, endOffset]`
 * and inclusive on both indices, so a span covering several items covers
 * *every character* of the middle ones and only a slice of the first and
 * last. Returning that slice is what lets the painter highlight the selected
 * text instead of the whole line.
 *
 * Every mark matters, not just the first: a line can carry several extracts
 * with different ranges, and returning only one of them silently loses the
 * rest. `end: Infinity` means "to the end of the item".
 */
export function pdfItemCoveredRanges(
  idx: number,
  marks: readonly PdfExtractMark[],
  emphasizeId: string | null,
): CoveredItemRange[] {
  const out: CoveredItemRange[] = [];
  for (const m of marks) {
    if (m.rect || !pdfSelectionIsRange(m.selection)) continue;
    const [beginIndex, startOffset, endIndex, endOffset] = m.selection;
    if (!Number.isInteger(beginIndex)) continue;
    const lo = Math.min(beginIndex, endIndex);
    const hi = Math.max(beginIndex, endIndex);
    if (idx < lo || idx > hi) continue;
    const firstOffset = Math.max(0, Math.min(startOffset, endOffset));
    const lastOffset = Math.max(firstOffset, Math.max(startOffset, endOffset));
    const start = idx === lo ? firstOffset : 0;
    const end = idx === hi ? lastOffset : Infinity;
    out.push({ start, end, focus: m.elementId === emphasizeId });
  }
  return out;
}

/**
 * Which CSS classes a text-layer item (pdf.js `data-idx`) should get.
 * Selection tuples are inclusive on both indices.
 */
export function pdfTextItemPaint(
  idx: number,
  marks: readonly PdfExtractMark[],
  emphasizeId: string | null,
): { source: boolean; focus: boolean } {
  let source = false;
  let focus = false;
  for (const m of marks) {
    if (m.rect || !pdfSelectionIsRange(m.selection)) continue;
    const [beginIndex, , endIndex] = m.selection;
    const lo = Math.min(beginIndex, endIndex);
    const hi = Math.max(beginIndex, endIndex);
    if (idx < lo || idx > hi) continue;
    source = true;
    if (emphasizeId && m.elementId === emphasizeId) focus = true;
  }
  return { source, focus };
}

/** Pages referenced by a PDF selector across both text segments and region rects. */
export function pdfSelectorPages(pdf: PdfSelector): number[] {
  const pages: number[] = [];
  if (pdf.segments && pdf.segments.length > 0) {
    for (const seg of pdf.segments) pages.push(seg.page);
  } else if (pdfSelectionIsRange(pdf.selection)) {
    pages.push(pdf.page);
  }
  if (pdf.rects && pdf.rects.length > 0) {
    for (const seg of pdf.rects) pages.push(seg.page);
  } else if (pdf.rect) {
    pages.push(pdf.page);
  }
  return pages.length > 0 ? pages : [pdf.page];
}
