/**
 * Crop a region out of a rendered pdf.js page. Reads only the public DOM
 * (`.page[data-page-number] canvas`); the private viewer API stays fenced
 * in `pdf-view.ts`.
 */

import type { NormalizedRect } from "./model";
import { pageContentBox } from "./pdf-box";

export function pdfPageNumber(page: HTMLElement): number {
  const n = Number(page.getAttribute("data-page-number"));
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/**
 * Crop `rect` (normalized to the page box) out of the page's rendered
 * canvas as a PNG. Null when pdf.js has not painted the page yet (the user
 * scrolled it out of view) so the caller can ask them to scroll back.
 */
export async function cropPdfPage(
  page: HTMLElement,
  rect: NormalizedRect,
): Promise<ArrayBuffer | null> {
  const canvas = page.querySelector("canvas");
  if (!(canvas instanceof HTMLCanvasElement)) return null;
  if (canvas.width === 0 || canvas.height === 0) return null;
  const sx = Math.floor(rect.x * canvas.width);
  const sy = Math.floor(rect.y * canvas.height);
  const sw = Math.max(1, Math.round(rect.w * canvas.width));
  const sh = Math.max(1, Math.round(rect.h * canvas.height));
  const out = document.createElement("canvas");
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  const blob = await new Promise<Blob | null>((resolve) =>
    out.toBlob((b) => resolve(b), "image/png"),
  );
  if (!blob) return null;
  return blob.arrayBuffer();
}

/**
 * Normalized rect of a pointer drag inside `page`'s box.
 *
 * The reference is the page's content box (its canvas / text layer), which
 * is what the pointer actually moves over. pdf.js gives `.page` a transparent
 * border with `box-sizing: content-box`, so the border box is wider on every
 * side: fractioning against it offsets the crop from what the user dragged.
 * `cropPdfPage` samples the canvas backing store with these fractions, and
 * the canvas layout box and its backing store cover the same rectangle.
 */
export function pointerRectInPage(
  page: HTMLElement,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { ax: number; ay: number; bx: number; by: number } {
  const box = pageContentBox(page);
  const w = Math.max(1, box.width);
  const h = Math.max(1, box.height);
  return {
    ax: (x1 - box.x) / w,
    ay: (y1 - box.y) / h,
    bx: (x2 - box.x) / w,
    by: (y2 - box.y) / h,
  };
}

/** Stem for an attachment cropped out of a PDF page: `Paper p3`. */
export function pdfCropStem(pdfPath: string, page: number): string {
  const base = pdfPath.split("/").pop() ?? pdfPath;
  const stem = base.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|#^[\]]/g, "");
  return `${stem || "pdf"} p${page}`;
}

/**
 * Join the texts of several selections into one extract body. Each span
 * becomes its own paragraph, in the order the user made them, so a
 * Ctrl-built extract reads as "passage / passage / passage" the way a
 * SuperMemo multi-fragment extract does.
 *
 * `separator` (default "\n\n") goes between text spans only; see
 * `src/ir/separator.ts`. Callers that mix text with image or region embeds
 * must keep a block break around those — `buildBundleBody` does.
 */
export function joinSelectionTexts(
  texts: ReadonlyArray<string>,
  separator = "\n\n",
): string {
  return texts
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .join(separator);
}

/** Human label for a set of pages: `p. 3` or `pp. 3, 5`. */
export function pageLabel(pages: ReadonlyArray<number>): string {
  const uniq = Array.from(new Set(pages)).sort((a, b) => a - b);
  if (uniq.length === 0) return "";
  if (uniq.length === 1) return `p. ${uniq[0]}`;
  return `pp. ${uniq.join(", ")}`;
}
