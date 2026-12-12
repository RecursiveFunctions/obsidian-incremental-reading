/**
 * DOM side of Ctrl-multi-select: keeps the held spans painted with the CSS
 * Custom Highlight API (`::highlight(ir-held-selection)`) so the user sees
 * what the next Extract will join. Falls back silently on engines without
 * the API; the held set still works, it just isn't painted.
 */

import type { App } from "obsidian";
import {
  PendingSelections,
  heldPdfRegions,
  type CartTarget,
  type HeldSelection,
  type HoldAttemptResult,
} from "./multi-select";
import { fractionInBox } from "./pdf-box";
import { PDF_VIEW_TYPE, pdfContainerEl, pdfFileFromView } from "./pdf-view";

export const HELD_HIGHLIGHT_NAME = "ir-held-selection";
const HELD_LAYER_CLASS = "ir-pdf-held-layer";

/**
 * Held spans inside a pdf.js page get a real overlay (the text layer is
 * nearly transparent, so `::highlight` is invisible there). Non-PDF
 * surfaces keep the CSS Custom Highlight.
 */
function paintHeldPdfOverlays(ranges: ReadonlyArray<Range>): void {
  document.querySelectorAll(`.${HELD_LAYER_CLASS}`).forEach((el) => el.remove());
  for (const r of ranges) {
    if (r.collapsed) continue;
    const anc = r.commonAncestorContainer;
    const el = anc instanceof HTMLElement ? anc : anc.parentElement;
    const page = el?.closest<HTMLElement>(".page[data-page-number]");
    if (!page) continue;
    // The layer fills the page's content box (pdf.js gives `.page` a 4px
    // border with content-box sizing), so percentages must be fractioned
    // against the layer itself, not the page's border box, or every band
    // sits about one border-width right and below the text it covers.
    let layer = page.querySelector<HTMLElement>(`:scope > .${HELD_LAYER_CLASS}`);
    const doc = page.ownerDocument ?? document;
    if (!layer) {
      layer = doc.createElement("div");
      layer.className = HELD_LAYER_CLASS;
      layer.setAttribute?.("aria-hidden", "true");
      const textLayer = page.querySelector(":scope > .textLayer");
      if (textLayer) page.insertBefore(layer, textLayer);
      else page.appendChild(layer);
    }
    const pageBox = layer.getBoundingClientRect();
    if (pageBox.width === 0 || pageBox.height === 0) continue;
    for (const b of Array.from(r.getClientRects())) {
      if (b.width === 0 || b.height === 0) continue;
      const f = fractionInBox(b, pageBox);
      const d = doc.createElement("div");
      d.className = "ir-pdf-held-rect";
      d.style.left = `${f.left * 100}%`;
      d.style.top = `${f.top * 100}%`;
      d.style.width = `${f.width * 100}%`;
      d.style.height = `${f.height * 100}%`;
      layer.appendChild(d);
    }
  }
}

/**
 * Paint held PDF page regions orange while they sit in the cart, before
 * extraction. Region captures carry no DOM Range (their slot in `ranges`
 * is null), so they need fraction-based divs keyed by source file + page.
 * Re-running first removes the previous region divs, so text-held layers
 * created by `paintHeldPdfOverlays` are preserved.
 */
function clearHeldRegionsInRoot(root: ParentNode): void {
  root.querySelectorAll(".ir-pdf-held-region").forEach((el) => el.remove());
  root
    .querySelectorAll<HTMLElement>(`.${HELD_LAYER_CLASS}`)
    .forEach((layer) => {
      if (layer.childElementCount === 0) layer.remove();
    });
}

export function paintHeldPdfRegionOverlays(
  app: App,
  items: ReadonlyArray<HeldSelection>,
): void {
  clearHeldRegionsInRoot(document);
  const leaves =
    typeof app?.workspace?.getLeavesOfType === "function"
      ? app.workspace.getLeavesOfType(PDF_VIEW_TYPE)
      : [];
  for (const leaf of leaves) {
    const container = pdfContainerEl(leaf.view);
    if (container && container.ownerDocument !== document) {
      clearHeldRegionsInRoot(container);
    }
  }
  const regions = heldPdfRegions(items);
  if (regions.length === 0 || leaves.length === 0) return;
  const bySource = new Map<string, typeof regions>();
  for (const r of regions) {
    const bucket = bySource.get(r.sourcePath) ?? [];
    bucket.push(r);
    bySource.set(r.sourcePath, bucket);
  }
  for (const leaf of leaves) {
    const file = pdfFileFromView(leaf.view);
    if (!file) continue;
    const regs = bySource.get(file.path);
    if (!regs?.length) continue;
    const container = pdfContainerEl(leaf.view);
    if (!container) continue;
    container.querySelectorAll<HTMLElement>(".page[data-page-number]").forEach((page) => {
      const pageN = Number(page.getAttribute("data-page-number"));
      const pageRegs = regs.filter((r) => r.page === pageN);
      if (pageRegs.length === 0) return;
      const doc = page.ownerDocument ?? document;
      let layer = page.querySelector<HTMLElement>(`:scope > .${HELD_LAYER_CLASS}`);
      if (!layer) {
        layer = doc.createElement("div");
        layer.className = HELD_LAYER_CLASS;
        layer.setAttribute?.("aria-hidden", "true");
        const textLayer = page.querySelector(":scope > .textLayer");
        if (textLayer) page.insertBefore(layer, textLayer);
        else page.appendChild(layer);
      }
      for (const r of pageRegs) {
        const d = doc.createElement("div");
        d.className = "ir-pdf-held-rect ir-pdf-held-region";
        d.style.left = `${r.rect.x * 100}%`;
        d.style.top = `${r.rect.y * 100}%`;
        d.style.width = `${r.rect.w * 100}%`;
        d.style.height = `${r.rect.h * 100}%`;
        layer.appendChild(d);
      }
    });
  }
}

interface HighlightLike {
  add(range: AbstractRange): unknown;
  clear(): void;
}
interface HighlightRegistryLike {
  set(name: string, hl: HighlightLike): unknown;
  delete(name: string): unknown;
}

type GlobalWithHighlight = {
  CSS?: { highlights?: HighlightRegistryLike };
  Highlight?: new () => HighlightLike;
};

function highlightRegistry(): HighlightRegistryLike | null {
  const g = globalThis as unknown as GlobalWithHighlight;
  if (!g.CSS?.highlights || typeof g.Highlight !== "function") return null;
  return g.CSS.highlights;
}

function newHighlight(): HighlightLike | null {
  const g = globalThis as unknown as GlobalWithHighlight;
  return typeof g.Highlight === "function" ? new g.Highlight() : null;
}

export class MultiSelectController {
  readonly pending = new PendingSelections();
  /**
   * Paint state, index-aligned with `pending`'s items: images, regions,
   * and editor multi-selections hold no Range, so their slot is `null`.
   * A `null` slot must not shift the ranges, or undoing a rangeless item
   * steals an earlier text span's highlight.
   */
  private ranges: (Range | null)[] = [];
  /** True while the host commits the cart: new holds wait for the commit. */
  private commitBusy = false;

  constructor(
    private readonly onChange?: (count: number) => void,
    private readonly paintHeldRegions?: (
      items: ReadonlyArray<HeldSelection>,
    ) => void,
  ) {}

  /** Gate holds while a commit is in flight so nothing lands mid-commit. */
  setCommitBusy(busy: boolean): void {
    this.commitBusy = busy;
  }

  /** Hold a span with structured rejection details; paints `range` on success. */
  holdWithResult(sel: HeldSelection, range: Range | null): HoldAttemptResult {
    if (this.commitBusy) return { ok: false, reason: "busy" };
    const res = this.pending.tryAdd(sel);
    if (!res.ok) return res;
    this.ranges.push(range ? range.cloneRange() : null);
    this.repaint();
    this.onChange?.(this.pending.size);
    return res;
  }

  /** Hold a span; paints `range` when given. False when duplicate or mismatched source. */
  hold(sel: HeldSelection, range: Range | null): boolean {
    return this.holdWithResult(sel, range).ok;
  }

  /** Hold and record the commit target when the cart was empty. */
  holdWithTarget(
    sel: HeldSelection,
    target: CartTarget,
    range: Range | null = null,
  ): HoldAttemptResult {
    if (this.commitBusy) return { ok: false, reason: "busy" };
    const res = this.pending.tryAddWithTarget(sel, target);
    if (!res.ok) return res;
    this.ranges.push(range ? range.cloneRange() : null);
    this.repaint();
    this.onChange?.(this.pending.size);
    return res;
  }

  /** Drop the most recent hold. */
  undo(): boolean {
    const dropped = this.pending.pop();
    if (!dropped) return false;
    this.ranges.pop();
    this.repaint();
    this.onChange?.(this.pending.size);
    return true;
  }

  clear(): void {
    if (this.pending.size === 0 && this.ranges.length === 0) return;
    this.pending.clear();
    this.ranges = [];
    this.repaint();
    this.onChange?.(0);
  }

  get size(): number {
    return this.pending.size;
  }

  private repaint(): void {
    // One paint list per paint surface; the aligned `ranges` slots that are
    // `null` (images, regions, editor multi-selections) hold no paint.
    const live = this.ranges.filter((r): r is Range => r !== null);
    paintHeldPdfOverlays(live);
    this.paintHeldRegions?.(this.pending.list());
    const reg = highlightRegistry();
    if (!reg) return;
    if (live.length === 0) {
      reg.delete(HELD_HIGHLIGHT_NAME);
      return;
    }
    const hl = newHighlight();
    if (!hl) return;
    for (const r of live) {
      // Collapsed ranges (the DOM they spanned was re-rendered) paint nothing.
      if (!r.collapsed) hl.add(r);
    }
    reg.set(HELD_HIGHLIGHT_NAME, hl);
  }

  dispose(): void {
    this.pending.clear();
    this.ranges = [];
    this.repaint();
  }
}
