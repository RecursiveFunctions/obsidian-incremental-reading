/**
 * Paint ledger-backed PDF extracts onto the core pdf.js text layer.
 *
 * Same contract as markdown decorations (DESIGN §Q3): never mutate the
 * source file. The overlay layer is the only highlight: text ranges are
 * measured from live text-layer rects, so they stay character-precise and
 * need no `!important` background on the spans themselves (an earlier
 * version classed the whole span, which tinted entire lines). Region
 * rects are stored normalized to the page box and paint directly from
 * those fractions.
 *
 * pdf.js builds text layers lazily per page, so this re-paints on
 * `textlayerrendered` / DOM mutation (see `subscribePdfTextLayer`).
 */

import type { App } from "obsidian";
import {
  pdfItemCoveredRanges,
  pdfTextItemPaint,
  selectLeafPdfTextSpans,
  type PdfExtractMark,
} from "./pdf-marks";
import {
  PDF_VIEW_TYPE,
  pdfContainerEl,
  pdfFileFromView,
  subscribePdfTextLayer,
} from "./pdf-view";
import { fractionInBox } from "./pdf-box";
import { locateInTextNodes } from "./pdf-text-nodes";
import { isValidNormalizedRect, type NormalizedRect } from "./model";
import { paintHeldPdfRegionOverlays } from "./multi-select-dom";
import type { HeldSelection } from "./multi-select";

export const PDF_MARK_LAYER_CLASS = "ir-pdf-mark-layer";

function clearPaint(container: HTMLElement): void {
  container
    .querySelectorAll(`.${PDF_MARK_LAYER_CLASS}`)
    .forEach((el) => el.remove());
}

/**
 * pdf.js keeps the text layer nearly transparent (its spans exist for
 * selection, not display), so a background on a text span is barely
 * visible. Paint the highlight as its own layer between the canvas and
 * the text layer, one rect per marked span, sized from the span's box.
 */
export type OverlayRectInput =
  | { rect: DOMRect; fraction?: undefined; focus: boolean; region?: false }
  | { rect?: undefined; fraction: NormalizedRect; focus: boolean; region: true };

export function paintOverlayRects(
  pageEl: HTMLElement,
  rects: ReadonlyArray<OverlayRectInput>,
): void {
  pageEl.querySelectorAll(`:scope > .${PDF_MARK_LAYER_CLASS}`).forEach((el) => el.remove());
  if (rects.length === 0) return;
  // The layer is inserted as `.page`'s child with `inset:0`, so it fills the
  // page's content box, not its border box (pdf.js gives `.page` a 4px
  // border with content-box sizing). The text layer occupies that same box
  // and is already in the DOM, so it is the reference the percentages
  // resolve against. Region fractions are already normalized to that box,
  // so they need no page measurement at all.
  const textLayer = pageEl.querySelector(":scope > .textLayer");
  const hasDomRects = rects.some((r) => r.rect);
  const rawBox = hasDomRects
    ? textLayer
      ? textLayer.getBoundingClientRect()
      : pageEl.getBoundingClientRect()
    : null;
  const pageBox =
    rawBox && rawBox.width > 0 && rawBox.height > 0 ? rawBox : null;
  const doc = pageEl.ownerDocument ?? document;
  const layer = doc.createElement("div");
  layer.className = PDF_MARK_LAYER_CLASS;
  layer.setAttribute?.("aria-hidden", "true");
  for (const r of rects) {
    let f: { left: number; top: number; width: number; height: number };
    if (r.fraction) {
      if (!isValidNormalizedRect(r.fraction)) continue;
      f = {
        left: r.fraction.x,
        top: r.fraction.y,
        width: r.fraction.w,
        height: r.fraction.h,
      };
    } else {
      const b = r.rect!;
      if (b.width === 0 || b.height === 0 || !pageBox) continue;
      f = fractionInBox(b, pageBox);
    }
    const d = doc.createElement("div");
    d.className = r.region
      ? r.focus
        ? "ir-pdf-mark ir-pdf-mark--region ir-pdf-mark--focus"
        : "ir-pdf-mark ir-pdf-mark--region"
      : r.focus
        ? "ir-pdf-mark ir-pdf-mark--focus"
        : "ir-pdf-mark";
    d.style.left = `${f.left * 100}%`;
    d.style.top = `${f.top * 100}%`;
    d.style.width = `${f.width * 100}%`;
    d.style.height = `${f.height * 100}%`;
    layer.appendChild(d);
  }
  if (layer.childElementCount === 0) return;
  if (textLayer) pageEl.insertBefore(layer, textLayer);
  else pageEl.appendChild(layer);
}

export function textLayerItems(pageEl: HTMLElement): HTMLElement[] {
  const withIdx = Array.from(
    pageEl.querySelectorAll<HTMLElement>("[data-idx]"),
  );
  if (withIdx.length > 0) return withIdx;
  const layer = pageEl.querySelector(".textLayer");
  return layer
    ? selectLeafPdfTextSpans(layer.querySelectorAll<HTMLElement>("span"))
    : [];
}

/**
 * The highlighted rects for one text-layer item: the selected characters
 * only, falling back to the whole item's box when the text node can't be
 * ranged (wrapped `.markedContent`, no text node, a zero-length selection
 * that still counts as "the whole line", per the `[0,0,0,0]` guard).
 */
function itemHighlightRects(
  el: HTMLElement,
  covered: { start: number; end: number },
): DOMRect[] {
  // A pdf.js span often splits its text across several text nodes (mid-line
  // styling), so a character offset can land on any of them. Walk them and
  // range the true boundaries; falling back to the whole item's box when
  // they can't be ranged. Clipping to the first node instead would paint a
  // too-short, mis-positioned rect that looks deliberate — worse than a
  // coarse box.
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const lengths: number[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    lengths.push(node.nodeValue?.length ?? 0);
  }
  const spot =
    lengths.length > 0 && covered.end > covered.start
      ? locateInTextNodes(lengths, covered.start, covered.end)
      : null;
  if (spot) {
    const nodes: Text[] = [];
    const w2 = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while ((node = w2.nextNode())) nodes.push(node as Text);
    const a = nodes[spot.startNode];
    const b = nodes[spot.endNode];
    if (a && b) {
      const range = document.createRange();
      range.setStart(a, Math.min(spot.startOffset, a.nodeValue?.length ?? 0));
      range.setEnd(b, Math.min(spot.endOffset, b.nodeValue?.length ?? 0));
      const rects = Array.from(range.getClientRects()).filter(
        (r) => r.width > 0 && r.height > 0,
      );
      if (rects.length > 0) return rects;
    }
  }
  const box = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0 ? [box] : [];
}

function paintPage(
  pageEl: HTMLElement,
  marks: PdfExtractMark[],
  emphasizeId: string | null,
): void {
  const textMarks = marks.filter((m) => !m.rect);
  const regionMarks = marks.filter((m) => m.rect);
  const items = textMarks.length > 0 ? textLayerItems(pageEl) : [];
  const rects: OverlayRectInput[] = [];
  items.forEach((el, i) => {
    const rawIdx = el.dataset.idx;
    const fromAttr =
      rawIdx !== undefined && rawIdx !== "" ? Number(rawIdx) : Number.NaN;
    const idx = Number.isInteger(fromAttr) ? fromAttr : i;
    const paint = pdfTextItemPaint(idx, textMarks, emphasizeId);
    if (paint.source) {
      // One set of rects per covering mark, so a line with several extracts
      // shows all of them rather than only the first.
      const covered = pdfItemCoveredRanges(idx, textMarks, emphasizeId);
      const boxes =
        covered.length > 0
          ? covered.flatMap((c) =>
              itemHighlightRects(el, c).map((rect) => ({
                rect,
                focus: c.focus,
              })),
            )
          : [el.getBoundingClientRect()]
              .filter((b) => b.width > 0 && b.height > 0)
              .map((rect) => ({ rect, focus: paint.focus }));
      // The highlighted range keeps its own emphasis rather than tinting the
      // whole item, so focus rides along with the rect it belongs to.
      // Re-deriving the rects and matching them by object identity never
      // matched: `itemHighlightRects` returns fresh rects per call, so the
      // emphasized span silently lost its focus.
      for (const b of boxes) {
        rects.push(b);
      }
    }
  });
  for (const m of regionMarks) {
    if (!m.rect) continue;
    rects.push({
      fraction: m.rect,
      focus: emphasizeId !== null && m.elementId === emphasizeId,
      region: true,
    });
  }
  paintOverlayRects(pageEl, rects);
}

export function paintPdfView(
  view: unknown,
  marks: PdfExtractMark[],
  emphasizeId: string | null,
): void {
  const container = pdfContainerEl(view);
  if (!container) return;
  clearPaint(container);
  if (marks.length === 0) return;
  const byPage = new Map<number, PdfExtractMark[]>();
  for (const m of marks) {
    const bucket = byPage.get(m.page) ?? [];
    bucket.push(m);
    byPage.set(m.page, bucket);
  }
  container.querySelectorAll<HTMLElement>(".page").forEach((pageEl) => {
    const page = Number(pageEl.getAttribute("data-page-number"));
    if (!Number.isInteger(page)) return;
    const pageMarks = byPage.get(page);
    if (!pageMarks) return;
    paintPage(pageEl, pageMarks, emphasizeId);
  });
}

export class PdfHighlightPainter {
  private unsubs: Array<() => void> = [];
  private heldRegionProvider: (() => ReadonlyArray<HeldSelection>) | null =
    null;

  constructor(private readonly app: App) {}

  /** Live held regions to repaint orange on every paint, or null to stop. */
  setHeldRegionProvider(
    provider: (() => ReadonlyArray<HeldSelection>) | null,
  ): void {
    this.heldRegionProvider = provider;
  }

  refresh(
    marksByPath: Map<string, PdfExtractMark[]>,
    emphasizeId: string | null,
  ): void {
    this.detach();
    for (const leaf of this.app.workspace.getLeavesOfType(PDF_VIEW_TYPE)) {
      const view = leaf.view;
      const paint = () => {
        const file = pdfFileFromView(view);
        const marks = file ? (marksByPath.get(file.path) ?? []) : [];
        paintPdfView(view, marks, emphasizeId);
        if (this.heldRegionProvider) {
          try {
            paintHeldPdfRegionOverlays(this.app, this.heldRegionProvider());
          } catch {
            // Held paint is cosmetic; committed paint above already succeeded.
          }
        }
      };
      paint();
      const unsub = subscribePdfTextLayer(view, paint);
      if (unsub) this.unsubs.push(unsub);
      // pdf.js often has no text layer on the first layout-change.
      let n = 0;
      const tick = () => {
        n += 1;
        paint();
        if (n < 15) {
          const id = window.setTimeout(tick, 120);
          this.unsubs.push(() => window.clearTimeout(id));
        }
      };
      const id = window.setTimeout(tick, 120);
      this.unsubs.push(() => window.clearTimeout(id));
    }
  }

  detach(): void {
    for (const u of this.unsubs) {
      try {
        u();
      } catch {
        /* viewer already gone */
      }
    }
    this.unsubs = [];
  }

  /** Detach all listeners/timers and remove painted committed overlays on unload. */
  dispose(): void {
    this.detach();
    this.heldRegionProvider = null;
    if (typeof this.app?.workspace?.getLeavesOfType !== "function") return;
    for (const leaf of this.app.workspace.getLeavesOfType(PDF_VIEW_TYPE)) {
      const container = pdfContainerEl(leaf.view);
      if (container) clearPaint(container);
    }
  }
}
