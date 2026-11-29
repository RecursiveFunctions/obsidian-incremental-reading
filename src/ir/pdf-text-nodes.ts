/**
 * Character offsets to text-node boundaries.
 *
 * A pdf.js text-layer span is a positioned element whose text is commonly
 * split across several text nodes (mid-line font or colour changes). A DOM
 * `Range` needs a node *and* an offset at each end, so mapping a selected
 * character range onto the span means walking those nodes.
 *
 * Kept pure — the character-count list is the only input — so the boundary
 * cases are unit-tested without a pdf.js runtime, and the DOM wrapper in
 * `pdf-decorations.ts` stays trivial.
 */

/** Where a character range lands inside a sequence of text nodes. */
export interface TextNodeSpan {
  startNode: number;
  startOffset: number;
  endNode: number;
  endOffset: number;
}

/**
 * Locate `[start, end)` of a character range across `lengths` (one entry per
 * text node, in document order). `end` may be `Infinity` for "to the end".
 *
 * Offsets are clamped to the real total length. Zero-length nodes never win a
 * boundary, so an empty node between two real ones cannot absorb a position.
 * Returns null when nothing is selectable (no characters, or an empty range).
 */
export function locateInTextNodes(
  lengths: ReadonlyArray<number>,
  start: number,
  end: number,
): TextNodeSpan | null {
  let total = 0;
  for (const n of lengths) total += Math.max(0, n);

  const from = Math.max(0, start);
  const to = Number.isFinite(end) ? Math.max(from, Math.min(end, total)) : total;
  if (from >= to) return null;

  let acc = 0;
  let startNode = -1;
  let startOffset = 0;
  for (let i = 0; i < lengths.length; i += 1) {
    const len = Math.max(0, lengths[i]!);
    const next = acc + len;
    if (startNode === -1 && from < next) {
      startNode = i;
      startOffset = from - acc;
      if (startOffset < 0) startOffset = 0;
    }
    // The end attaches to the first node whose boundary reaches `to`, so a
    // range that ends exactly at a node boundary stops on the earlier node.
    if (startNode !== -1 && to <= next) {
      return { startNode, startOffset, endNode: i, endOffset: to - acc };
    }
    acc = next;
  }
  return null;
}