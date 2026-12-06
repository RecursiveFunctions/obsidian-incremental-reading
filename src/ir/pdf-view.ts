/**
 * The only module that may touch Obsidian's private PDF viewer APIs.
 *
 * Core (since ~1.3) hosts pdf.js in a view of type `"pdf"`. Selection deep
 * links (`#page=N&selection=a,b,c,d`) are public. The objects that *produce*
 * those tuples (`view.viewer.child.getTextSelectionRangeStr`) are not.
 * PDF++ uses the same path and warns that Obsidian updates can break it.
 *
 * If the private method is missing, we fall back to `data-idx` on the
 * text layer (the same indices the core linker stores). Paint uses
 * `data-idx` either way, so capture and highlight stay aligned.
 */

import type { App, TFile, WorkspaceLeaf } from "obsidian";
import type { PdfSegment } from "./model";
import {
  formatPdfLinktext,
  parsePdfFragment,
  pdfSelectionIsRange,
  planPdfNavigation,
} from "./pdf-fragment";
import { mergeContiguousPdfSegments, selectLeafPdfTextSpans } from "./pdf-marks";

export const PDF_VIEW_TYPE = "pdf";

/** PDF leaves opened by this module for review; user-opened PDFs are never adopted. */
const reviewPdfLeaves = new WeakSet<WorkspaceLeaf>();

/** Pick a tracked review leaf that is still attached to the workspace. */
export function pickReusablePdfLeaf(
  leaves: readonly WorkspaceLeaf[],
  tracked: Pick<WeakSet<WorkspaceLeaf>, "has">,
): WorkspaceLeaf | null {
  return leaves.find((leaf) => tracked.has(leaf)) ?? null;
}

interface PdfViewerChild {
  file?: TFile;
  containerEl?: HTMLElement;
  pdfViewer?: {
    currentPageNumber?: number;
    eventBus?: {
      on?: (name: string, cb: (...args: unknown[]) => void) => void;
      off?: (name: string, cb: (...args: unknown[]) => void) => void;
    };
  };
  getTextSelectionRangeStr?: (pageEl: HTMLElement) => string | undefined;
}

interface PdfViewLike {
  file?: TFile;
  containerEl?: HTMLElement;
  contentEl?: HTMLElement;
  viewer?: { child?: PdfViewerChild };
  getViewType?: () => string;
}

export interface PdfTextSelection {
  file: TFile;
  text: string;
  page: number;
  selection: [number, number, number, number];
  segments?: PdfSegment[];
}

function asPdfView(view: unknown): PdfViewLike | null {
  if (!view || typeof view !== "object") return null;
  const v = view as PdfViewLike;
  if (typeof v.getViewType !== "function") return null;
  if (v.getViewType() !== PDF_VIEW_TYPE) return null;
  return v;
}

function pdfChild(view: unknown): PdfViewerChild | null {
  return asPdfView(view)?.viewer?.child ?? null;
}

export function isPdfView(view: unknown): boolean {
  const v = asPdfView(view);
  if (!v) return false;
  if (typeof v.getViewType === "function") return v.getViewType() === PDF_VIEW_TYPE;
  return false;
}

export function pdfFileFromView(view: unknown): TFile | null {
  const v = asPdfView(view);
  const file = v?.file ?? pdfChild(view)?.file;
  return file ?? null;
}

/** PDF in the active leaf, or null. `getActiveFile()` is often empty on PDF views. */
export function activePdfFile(app: App): TFile | null {
  const leaf = app.workspace.activeLeaf;
  if (!leaf) return null;
  return pdfFileFromView(leaf.view);
}

/** Markdown `getActiveFile()`, else the PDF in the active leaf. */
export function activeIrFile(app: App): TFile | null {
  const pdf = activePdfFile(app);
  if (pdf) return pdf;
  return app.workspace.getActiveFile();
}

export function pdfContainerEl(view: unknown): HTMLElement | null {
  const v = asPdfView(view);
  // Prefer the view chrome: `viewer.child.containerEl` is replaced when
  // the file is re-opened, and a MutationObserver on that node goes deaf.
  return v?.contentEl ?? v?.containerEl ?? pdfChild(view)?.containerEl ?? null;
}

export function getPdfCurrentPage(view: unknown): number | null {
  const n = pdfChild(view)?.pdfViewer?.currentPageNumber;
  if (typeof n === "number" && Number.isInteger(n) && n >= 1) return n;
  return null;
}

/** Turn page in an already-mounted viewer. False if the private API is missing. */
function turnPdfPage(view: unknown, page: number): boolean {
  const viewer = pdfChild(view)?.pdfViewer;
  if (!viewer) return false;
  viewer.currentPageNumber = Math.max(1, Math.floor(page));
  return true;
}

function pageElForNode(node: Node | null): HTMLElement | null {
  const el =
    node instanceof HTMLElement ? node : node?.parentElement ?? null;
  return el?.closest(".page") ?? null;
}

function elWithIdx(node: Node | null): HTMLElement | null {
  const el =
    node instanceof HTMLElement ? node : node?.parentElement ?? null;
  return el?.closest("[data-idx]") ?? null;
}

function parseSelectionTuple(
  raw: string,
): [number, number, number, number] | null {
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    return null;
  }
  return [parts[0], parts[1], parts[2], parts[3]];
}

function selectionFromPrivateApi(
  view: unknown,
  pageEl: HTMLElement,
): [number, number, number, number] | null {
  const fn = pdfChild(view)?.getTextSelectionRangeStr;
  if (typeof fn !== "function") return null;
  try {
    const raw = fn.call(pdfChild(view), pageEl);
    if (typeof raw !== "string" || !raw.trim()) return null;
    return parseSelectionTuple(raw);
  } catch {
    return null;
  }
}

function selectionFromDom(
  sel: Selection,
  pageEl: HTMLElement,
): [number, number, number, number] | null {
  if (sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const startEl = elWithIdx(range.startContainer);
  const endEl = elWithIdx(range.endContainer);
  if (!startEl || !endEl) return null;
  if (!pageEl.contains(startEl) || !pageEl.contains(endEl)) return null;
  const beginIndex = Number(startEl.dataset.idx);
  const endIndex = Number(endEl.dataset.idx);
  if (!Number.isInteger(beginIndex) || !Number.isInteger(endIndex)) return null;
  const beginOffset = startEl.contains(
    range.startContainer instanceof HTMLElement
      ? range.startContainer
      : range.startContainer.parentElement ?? startEl,
  )
    ? range.startOffset
    : 0;
  const endOffset = endEl.contains(
    range.endContainer instanceof HTMLElement
      ? range.endContainer
      : range.endContainer.parentElement ?? endEl,
  )
    ? range.endOffset
    : (endEl.textContent?.length ?? 0);
  if (beginIndex < endIndex || (beginIndex === endIndex && beginOffset <= endOffset)) {
    return [beginIndex, beginOffset, endIndex, endOffset];
  }
  return [endIndex, endOffset, beginIndex, beginOffset];
}

function queryPageLeafItems(pageEl: HTMLElement): HTMLElement[] {
  const withIdx = Array.from(pageEl.querySelectorAll<HTMLElement>("[data-idx]"));
  if (withIdx.length > 0) return withIdx;
  const layer = pageEl.querySelector(".textLayer");
  return layer
    ? selectLeafPdfTextSpans(layer.querySelectorAll<HTMLElement>("span"))
    : [];
}

function rangeOverlapsItem(range: Range, el: HTMLElement): {
  startOffset: number;
  endOffset: number;
} | null {
  if (typeof range.intersectsNode !== "function" || !range.intersectsNode(el)) {
    return null;
  }
  const textLen = el.textContent?.length ?? 0;
  if (textLen === 0) return null;

  const startInside = el.contains(range.startContainer);
  const endInside = el.contains(range.endContainer);

  if (endInside && !startInside && range.endOffset === 0) {
    // Selection stopped at offset 0 of el's first node without selecting any char in el
    if (range.endContainer === el || range.endContainer === el.firstChild) {
      return null;
    }
  }
  if (startInside && !endInside) {
    const startLen = range.startContainer.textContent?.length ?? 0;
    if (
      range.startOffset >= startLen &&
      (range.startContainer === el || range.startContainer === el.lastChild)
    ) {
      return null;
    }
  }

  const startOffset = startInside ? Math.min(textLen, Math.max(0, range.startOffset)) : 0;
  const endOffset = endInside ? Math.min(textLen, Math.max(startOffset, range.endOffset)) : textLen;
  if (startInside && endInside && endOffset <= startOffset) return null;
  return { startOffset, endOffset: Math.max(1, endOffset) };
}

function segmentsFromDomRange(
  sel: Selection,
  container: HTMLElement | null,
  fallbackPageEl: HTMLElement,
): PdfSegment[] {
  if (sel.rangeCount === 0) return [];
  const range = sel.getRangeAt(0);
  const pages = container
    ? Array.from(container.querySelectorAll<HTMLElement>(".page"))
    : [fallbackPageEl];
  const targetPages = pages.length > 0 ? pages : [fallbackPageEl];
  const allSegments: PdfSegment[] = [];

  for (const pEl of targetPages) {
    if (typeof range.intersectsNode === "function" && !range.intersectsNode(pEl)) {
      continue;
    }
    const pNum = Number(pEl.getAttribute("data-page-number"));
    if (!Number.isInteger(pNum) || pNum < 1) continue;
    const items = queryPageLeafItems(pEl);
    const hits: Array<{ idx: number; startOffset: number; endOffset: number }> = [];
    items.forEach((el, i) => {
      const ov = rangeOverlapsItem(range, el);
      if (!ov) return;
      const rawIdx = el.dataset.idx;
      const parsed =
        rawIdx !== undefined && rawIdx !== "" ? Number(rawIdx) : Number.NaN;
      const idx = Number.isInteger(parsed) ? parsed : i;
      hits.push({ idx, startOffset: ov.startOffset, endOffset: ov.endOffset });
    });
    const merged = mergeContiguousPdfSegments(pNum, hits);
    for (const seg of merged) {
      if (pdfSelectionIsRange(seg.selection)) allSegments.push(seg);
    }
  }
  return allSegments;
}

export function getPdfTextSelection(view: unknown): PdfTextSelection | null {
  const file = pdfFileFromView(view);
  if (!file) return null;
  const container = pdfContainerEl(view);
  const doc = container?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc) return null;
  const sel = doc.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().trim();
  if (!text) return null;
  const range = sel.getRangeAt(0);
  const pageEl =
    pageElForNode(sel.anchorNode) ??
    pageElForNode(sel.focusNode) ??
    pageElForNode(range.commonAncestorContainer) ??
    container?.querySelector<HTMLElement>(".page") ??
    null;
  if (!pageEl) return null;
  const domSegments = segmentsFromDomRange(sel, container, pageEl);
  if (domSegments.length > 0) {
    const first = domSegments[0]!;
    return {
      file,
      text,
      page: first.page,
      selection: first.selection,
      ...(domSegments.length > 1 ? { segments: domSegments } : {}),
    };
  }
  const page = Number(pageEl.getAttribute("data-page-number"));
  if (!Number.isInteger(page) || page < 1) return null;
  const tuple =
    selectionFromPrivateApi(view, pageEl) ?? selectionFromDom(sel, pageEl);
  if (!tuple || !pdfSelectionIsRange(tuple)) return null;
  return { file, text, page, selection: tuple };
}

/** First PDF leaf with a live text selection, preferring the active leaf. */
export function findPdfTextSelection(app: App): PdfTextSelection | null {
  const leaves = app.workspace.getLeavesOfType(PDF_VIEW_TYPE);
  const activeLeaf = app.workspace.activeLeaf;
  const ordered =
    activeLeaf && leaves.includes(activeLeaf)
      ? [activeLeaf, ...leaves.filter((l) => l !== activeLeaf)]
      : leaves;
  for (const leaf of ordered) {
    const sel = getPdfTextSelection(leaf.view);
    if (sel) return sel;
  }
  return null;
}

export function getPdfPageForPath(app: App, path: string): number | null {
  for (const leaf of app.workspace.getLeavesOfType(PDF_VIEW_TYPE)) {
    const file = pdfFileFromView(leaf.view);
    if (file?.path !== path) continue;
    return getPdfCurrentPage(leaf.view);
  }
  return null;
}

/**
 * Open (or reuse) the core PDF viewer at a page. Reveals the leaf so the
 * viewer can take keyboard/selection focus. Reuses an existing leaf for
 * this file without `openFile` — reloading remounts pdf.js and drops IR
 * highlight classes. Otherwise splits so the review pane stays on screen.
 *
 * `selection` is kept for callers (extract deep-links) but is not applied
 * as a `#selection=` fragment when the viewer is already open.
 */
export interface ReviewPdfAutoOpenInput {
  isMobile: boolean;
  sourceLayout: "sheet" | "collapsible-rail" | "resizable-split";
  hasPdfSource: boolean;
  hasCardText: boolean;
}

export interface ReviewPdfAutoOpenPolicy {
  shouldOpenPdf: boolean;
  focusPdf: boolean;
  keepReviewFocus: boolean;
}

/**
 * Decide whether Review should auto-open/focus a source PDF when a card loads:
 * - PDF extracts (`hasCardText === true`) on mobile or single-column `"sheet"`
 *   layouts NEVER auto-open the PDF tab (which would switch full-screen away
 *   from the extract text on mobile).
 * - PDF extracts on desktop split layouts open/turn the PDF page in the
 *   background (`focusPdf: false`) while keeping focus on the extract text.
 * - Raw PDF topics (`hasCardText === false`) open and focus the PDF viewer.
 */
export function resolveReviewPdfAutoOpenPolicy(
  input: ReviewPdfAutoOpenInput,
): ReviewPdfAutoOpenPolicy {
  if (!input.hasPdfSource) {
    return { shouldOpenPdf: false, focusPdf: false, keepReviewFocus: true };
  }
  if (!input.hasCardText) {
    return { shouldOpenPdf: true, focusPdf: true, keepReviewFocus: false };
  }
  if (input.isMobile || input.sourceLayout === "sheet") {
    return { shouldOpenPdf: false, focusPdf: false, keepReviewFocus: true };
  }
  return { shouldOpenPdf: true, focusPdf: false, keepReviewFocus: true };
}

export async function openPdfAt(
  app: App,
  path: string,
  page: number,
  _selection?: [number, number, number, number],
  opts?: { focus?: boolean },
): Promise<WorkspaceLeaf | null> {
  const file = app.vault.getAbstractFileByPath(path);
  if (!file || !("extension" in file)) return null;
  const shouldFocus = opts?.focus !== false;
  const priorActiveLeaf = app.workspace.activeLeaf;
  const leaves = app.workspace.getLeavesOfType(PDF_VIEW_TYPE);
  let leaf: WorkspaceLeaf | null = null;
  for (const l of leaves) {
    if (pdfFileFromView(l.view)?.path === path) {
      leaf = l;
      break;
    }
  }
  const plan = planPdfNavigation(
    leaf != null,
    leaf ? getPdfCurrentPage(leaf.view) : null,
    page,
  );
  if (plan.kind === "open") {
    const reusable = pickReusablePdfLeaf(leaves, reviewPdfLeaves);
    if (reusable) {
      // Reuse the leaf review opened: the previous PDF is replaced rather
      // than accumulating a split per card.
      await reusable.openFile(file as TFile, {
        eState: { subpath: plan.fragment },
      });
      leaf = reusable;
    } else {
      await app.workspace.openLinkText(`${path}${plan.fragment}`, "", "split");
      leaf =
        app.workspace.getLeavesOfType(PDF_VIEW_TYPE).find(
          (l) => pdfFileFromView(l.view)?.path === path,
        ) ?? app.workspace.activeLeaf;
      if (leaf) reviewPdfLeaves.add(leaf);
    }
  } else if (plan.kind === "turn-page" && leaf) {
    if (!turnPdfPage(leaf.view, plan.page)) {
      const subpath = formatPdfLinktext("", plan.page);
      await leaf.openFile(file as TFile, { eState: { subpath } });
    }
  }
  if (leaf) {
    if (shouldFocus) {
      // revealLeaf alone only scrolls a sidebar / switches a tab; the
      // viewer still needs to be the *active* leaf for keyboard and
      // selection focus, or "Focus PDF" visibly does nothing.
      app.workspace.revealLeaf(leaf);
      app.workspace.setActiveLeaf(leaf, { focus: true });
      const container = pdfContainerEl(leaf.view);
      container?.focus?.();
    } else if (priorActiveLeaf && app.workspace.activeLeaf !== priorActiveLeaf) {
      app.workspace.setActiveLeaf(priorActiveLeaf, { focus: true });
    }
  }
  return leaf;
}

export function subscribePdfTextLayer(
  view: unknown,
  onRendered: () => void,
): (() => void) | null {
  const cleanups: Array<() => void> = [];
  const bus = pdfChild(view)?.pdfViewer?.eventBus;
  if (bus?.on && bus?.off) {
    const handler = () => onRendered();
    try {
      bus.on("textlayerrendered", handler);
      bus.on("pagerendered", handler);
      cleanups.push(() => {
        try {
          bus.off?.("textlayerrendered", handler);
          bus.off?.("pagerendered", handler);
        } catch {
          /* viewer gone */
        }
      });
    } catch {
      /* fall through to MutationObserver */
    }
  }
  const container = pdfContainerEl(view);
  if (container && typeof MutationObserver !== "undefined") {
    let timer: number | null = null;
    const isOurs = (n: Node) =>
      n instanceof HTMLElement && /(^|\s)ir-pdf-/.test(n.className);
    const obs = new MutationObserver((records) => {
      // The IR painter inserts/removes its own overlay layers; reacting to
      // those would repaint forever.
      if (
        records.every(
          (r) =>
            Array.from(r.addedNodes).every(isOurs) &&
            Array.from(r.removedNodes).every(isOurs),
        )
      ) {
        return;
      }
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        onRendered();
      }, 50);
    });
    obs.observe(container, { childList: true, subtree: true });
    cleanups.push(() => {
      if (timer != null) window.clearTimeout(timer);
      obs.disconnect();
    });
  }
  // Overlay rects are measured from the live layout: a viewer that is
  // hidden (another tab active) measures 0×0, so repaint when it gets a
  // real size (tab shown, zoom, window resize).
  if (container && typeof ResizeObserver !== "undefined") {
    let last = "";
    const ro = new ResizeObserver((entries) => {
      const e = entries[0];
      const key = e ? `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}` : "";
      if (key === last) return;
      last = key;
      onRendered();
    });
    ro.observe(container);
    cleanups.push(() => ro.disconnect());
  }
  if (cleanups.length === 0) return null;
  return () => {
    for (const c of cleanups) {
      try {
        c();
      } catch {
        /* viewer gone */
      }
    }
  };
}

/** Re-export for callers that already have a fragment string. */
export function pdfSelectorFromFragment(hash: string) {
  return parsePdfFragment(hash);
}
