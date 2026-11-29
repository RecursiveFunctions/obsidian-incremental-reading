/**
 * Viewport-space geometry shared by the PDF overlay painters.
 *
 * A pdf.js `.page` carries a transparent border and `box-sizing:
 * content-box`, so its border box is physically larger than the box the
 * canvas, the text layer, and every overlay the plugin inserts into it
 * actually fill. Percentages must be fractioned against the box they are
 * drawn into, or every highlight sits about one border-width right and down
 * of the text it covers. See test/pdf-box.test.ts.
 */

/** A viewport-space rectangle. */
export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A viewport-space box. */
export interface BoxLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The fraction of `box` occupied by `rect` (unclamped, so it can be negative). */
export function fractionInBox(
  rect: RectLike,
  box: BoxLike,
): { left: number; top: number; width: number; height: number } {
  return {
    left: (rect.left - box.x) / box.width,
    top: (rect.top - box.y) / box.height,
    width: rect.width / box.width,
    height: rect.height / box.height,
  };
}

/** Viewport box of an element, so callers share one accessor. */
export function boxOf(el: Element): BoxLike {
  const b = el.getBoundingClientRect();
  return { x: b.left, y: b.top, width: b.width, height: b.height };
}

/** The box an overlay layer fills: the page's content box, via its canvas. */
export function pageContentBox(page: HTMLElement): BoxLike {
  const canvas = page.querySelector("canvas");
  if (canvas instanceof HTMLCanvasElement) {
    const b = canvas.getBoundingClientRect();
    if (b.width > 0 && b.height > 0) {
      return { x: b.left, y: b.top, width: b.width, height: b.height };
    }
  }
  const textLayer = page.querySelector(":scope > .textLayer");
  if (textLayer) return boxOf(textLayer);
  return boxOf(page);
}