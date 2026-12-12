/**
 * SuperMemo-style multi-selection: hold Ctrl (Cmd on macOS) while selecting
 * and every span you release is *held*; the next Extract joins all held
 * spans plus the live selection into one extract.
 *
 * The set itself is pure (this module's `PendingSelections`) so the
 * accumulate / dedupe / clear rules are unit-tested. The DOM glue that
 * listens for Ctrl+mouseup and paints held spans with the CSS Custom
 * Highlight API lives in `src/ir/multi-select-dom.ts`.
 */

import {
  isValidNormalizedRect,
  type NormalizedRect,
  type PdfSegment,
  type PdfSelector,
} from "./model";

/** A held span captured from a PDF text layer. */
export interface PdfHeldSelection {
  kind: "pdf";
  /** Vault path of the PDF. */
  pdfPath: string;
  text: string;
  segments: PdfSegment[];
}

/**
 * A held span captured from a rendered markdown body (reading view or the
 * review card). Offsets are into the note body (frontmatter stripped),
 * resolved at capture time because the DOM may be re-rendered before the
 * extract runs.
 */
export interface BodyHeldSelection {
  kind: "body";
  /** Vault path of the note whose body the offsets index. */
  sourcePath: string;
  text: string;
  start: number;
  end: number;
}

/**
 * A whole image embed captured from a rendered markdown body. `markup` is
 * the exact `![[...]]` / `![](...)` slice so the bundle can re-embed it
 * without rasterizing or copying the file.
 */
export interface NoteImageHeldSelection {
  kind: "note-image";
  /** Note path, or `slot:<id>` for a review card. */
  sourcePath: string;
  markup: string;
  /** Resolved vault image path, used for dedupe and validation. */
  imagePath: string;
}

/**
 * A rasterized rectangle (PDF page region or a cropped note image). Bytes
 * stay in memory until the bundle is committed, so clearing the cart never
 * leaves orphan attachments.
 */
export interface RegionHeldSelection {
  kind: "region";
  /** Note/PDF path, or `slot:<id>` for a review card. */
  sourcePath: string;
  png: ArrayBuffer;
  nameHint: string;
  page?: number;
  rect?: NormalizedRect;
  /** Note regions anchor on the source image embed. */
  anchorImagePath?: string;
  anchorMarkup?: string;
}

export type HeldSelection =
  | PdfHeldSelection
  | BodyHeldSelection
  | NoteImageHeldSelection
  | RegionHeldSelection;

/** Commit metadata captured on the first add, before the cursor can move. */
export interface CartTarget {
  key: string;
  kind: "note" | "pdf" | "slot";
  notePath?: string;
  provenancePath?: string;
  placementPath?: string;
  pdfPath?: string;
  slotId?: string;
}

export type HoldAttemptResult =
  | { ok: true }
  | {
      ok: false;
      reason: "empty" | "duplicate" | "source-mismatch" | "full" | "busy";
      heldSourcePath?: string;
    };

/**
 * Failsafes, not workflow limits: a bundle can hold a very large number of
 * items and a very large total of rasterized regions before it refuses more.
 */
export const CART_MAX_ITEMS = 500;
export const CART_MAX_BYTES = 1024 * 1024 * 1024;

/** Total rasterized bytes held in memory by a set of items. */
export function bundleBytes(items: ReadonlyArray<HeldSelection>): number {
  return items.reduce(
    (n, s) => n + (s.kind === "region" ? s.png.byteLength : 0),
    0,
  );
}

export function selectionSourcePath(sel: HeldSelection): string {
  return sel.kind === "pdf" ? sel.pdfPath : sel.sourcePath;
}

/** A held PDF page region ready to paint as a held overlay. */
export interface HeldPdfRegion {
  sourcePath: string;
  page: number;
  rect: NormalizedRect;
}

/**
 * PDF page regions in a held set, in capture order. Note-image regions have
 * no PDF page and are excluded; the PDF painter only understands page rects.
 */
export function heldPdfRegions(
  items: ReadonlyArray<HeldSelection>,
): HeldPdfRegion[] {
  return items.flatMap((sel) => {
    if (sel.kind !== "region" || sel.page === undefined) return [];
    if (!Number.isInteger(sel.page) || sel.page < 1) return [];
    if (!isValidNormalizedRect(sel.rect)) return [];
    return [{ sourcePath: sel.sourcePath, page: sel.page, rect: sel.rect }];
  });
}

/**
 * Build the `PdfSelector` for a committed PDF bundle. Collects all PDF text
 * segments and all valid PDF page regions (requiring an explicit 1-based page
 * and a normalized `[0, 1]` rect, so embedded-image crops taken from a review
 * card never fabricate a page-1 PDF highlight).
 */
export function buildPdfBundleSelector(
  items: ReadonlyArray<HeldSelection>,
): PdfSelector {
  const pdfSegments = items.flatMap((i) =>
    i.kind === "pdf" ? i.segments : [],
  );
  const pdfFirst = pdfSegments[0];
  const pdfRegions = items.flatMap((i) => {
    if (i.kind !== "region" || i.page === undefined) return [];
    if (!Number.isInteger(i.page) || i.page < 1) return [];
    if (!isValidNormalizedRect(i.rect)) return [];
    return [{ page: i.page, rect: i.rect }];
  });
  if (pdfFirst) {
    return {
      page: pdfFirst.page,
      selection: pdfFirst.selection,
      ...(pdfSegments.length > 1 ? { segments: pdfSegments } : {}),
      ...(pdfRegions.length > 0 ? { rects: pdfRegions } : {}),
    };
  }
  return {
    page: pdfRegions[0]?.page ?? 1,
    selection: [0, 0, 0, 0],
    ...(pdfRegions[0] ? { rect: pdfRegions[0].rect } : {}),
    ...(pdfRegions.length > 1 ? { rects: pdfRegions } : {}),
  };
}

/** Text carried by a text selection; empty for image/region items. */
export function selectionText(sel: HeldSelection): string {
  return sel.kind === "pdf" || sel.kind === "body" ? sel.text : "";
}

export function formatHeldSelectionConflictNotice(heldSourcePath: string): string {
  const label = heldSourcePath.startsWith("slot:")
    ? "another review card"
    : `"${heldSourcePath}"`;
  return `Incremental Reading: held selections belong to ${label}. Extract there first or press Esc to clear.`;
}

/** Identity used for dedupe: same source + same span = same hold. */
export function heldSelectionKey(s: HeldSelection): string {
  if (s.kind === "pdf") {
    const segs = s.segments
      .map((g) => `${g.page}:${g.selection.join(",")}`)
      .join("|");
    return `pdf:${s.pdfPath}:${segs}:${s.text}`;
  }
  if (s.kind === "body") {
    return `body:${s.sourcePath}:${s.start}-${s.end}`;
  }
  if (s.kind === "note-image") {
    return `note-image:${s.sourcePath}:${s.imagePath}:${s.markup}`;
  }
  const r = s.rect;
  const rectKey = r ? `${r.x},${r.y},${r.w},${r.h}` : "";
  return `region:${s.sourcePath}:${s.page ?? 0}:${s.anchorImagePath ?? ""}:${rectKey}:${s.png.byteLength}`;
}

export class PendingSelections {
  private items: HeldSelection[] = [];
  private target: CartTarget | null = null;

  /** Commit metadata recorded on the first successful add. */
  getTarget(): CartTarget | null {
    return this.target;
  }

  /** Source key of the currently held set, or null when empty. */
  sourcePath(): string | null {
    return this.items.length > 0 ? selectionSourcePath(this.items[0]!) : null;
  }

  /**
   * Non-null when `targetSourcePath` conflicts with already-held spans from a
   * different note, PDF, or review card.
   */
  conflictSourcePath(targetSourcePath: string): string | null {
    const existing = this.sourcePath();
    if (!existing || existing === targetSourcePath) return null;
    return existing;
  }

  /**
   * Add a span while enforcing the single-source invariant: all held spans in
   * one `PendingSelections` batch must originate from the same note, PDF, or
   * review slot so extracting elsewhere never silently drops them (#123).
   */
  tryAdd(sel: HeldSelection): HoldAttemptResult {
    const empty =
      sel.kind === "note-image"
        ? !sel.markup.trim() || !sel.imagePath.trim()
        : sel.kind === "region"
          ? sel.png.byteLength === 0
          : !sel.text.trim();
    if (empty) return { ok: false, reason: "empty" };
    // Source first: a foreign item should report the conflict, not the cap.
    const conflict = this.conflictSourcePath(selectionSourcePath(sel));
    if (conflict) {
      return { ok: false, reason: "source-mismatch", heldSourcePath: conflict };
    }
    if (this.items.length >= CART_MAX_ITEMS) {
      return { ok: false, reason: "full" };
    }
    if (sel.kind === "region") {
      const total = bundleBytes(this.items) + sel.png.byteLength;
      if (total > CART_MAX_BYTES) return { ok: false, reason: "full" };
    }
    const key = heldSelectionKey(sel);
    if (this.items.some((s) => heldSelectionKey(s) === key)) {
      return { ok: false, reason: "duplicate" };
    }
    this.items.push(sel);
    return { ok: true };
  }

  /** Add a span; returns false if empty, duplicate, or from a different source. */
  add(sel: HeldSelection): boolean {
    return this.tryAdd(sel).ok;
  }

  /**
   * Add and, when the cart was empty, record the commit target. The target is
   * never recorded for a rejected add, so a failed hold cannot pin a source
   * that later blocks every other surface.
   */
  tryAddWithTarget(
    sel: HeldSelection,
    target: CartTarget,
  ): HoldAttemptResult {
    if (selectionSourcePath(sel) !== target.key) {
      return {
        ok: false,
        reason: "source-mismatch",
        heldSourcePath:
          this.conflictSourcePath(selectionSourcePath(sel)) ?? target.key,
      };
    }
    const res = this.tryAdd(sel);
    if (res.ok && this.items.length === 1) this.target = target;
    return res;
  }

  /** Remove the most recently held span (Ctrl+Z-style undo of a hold). */
  pop(): HeldSelection | undefined {
    const dropped = this.items.pop();
    if (this.items.length === 0) this.target = null;
    return dropped;
  }

  clear(): void {
    this.items = [];
    this.target = null;
  }

  get size(): number {
    return this.items.length;
  }

  /**
   * A snapshot of the held items, in hold order.
   *
   * A commit reads this and then awaits I/O per region and per ledger
   * write; a hold landing mid-commit must not mutate the list the commit
   * is building from (a missing region attachment once rolled the commit
   * back, and a span pushed after the body was built was dropped by the
   * post-commit clear).
   */
  list(): ReadonlyArray<HeldSelection> {
    return [...this.items];
  }

  /** Held PDF spans for one PDF, in hold order. */
  pdf(pdfPath: string): PdfHeldSelection[] {
    return this.items.filter(
      (s): s is PdfHeldSelection => s.kind === "pdf" && s.pdfPath === pdfPath,
    );
  }

  /** Held body spans for one note, in hold order. */
  body(sourcePath: string): BodyHeldSelection[] {
    return this.items.filter(
      (s): s is BodyHeldSelection =>
        s.kind === "body" && s.sourcePath === sourcePath,
    );
  }

  /** Drop every held span that belongs to `pdfPath` / `sourcePath`. */
  drop(pathKey: string): void {
    this.items = this.items.filter((s) => selectionSourcePath(s) !== pathKey);
    if (this.items.length === 0) this.target = null;
  }
}

/**
 * Merge held spans with the live selection for an extract. The live span
 * is appended last unless it duplicates a held one. Returns the ordered
 * list to extract from, or an empty array when there is nothing.
 */
export function mergeWithLive<T extends HeldSelection>(
  held: ReadonlyArray<T>,
  live: T | null,
): T[] {
  const out = [...held];
  if (live && selectionText(live).trim()) {
    const key = heldSelectionKey(live);
    if (!out.some((s) => heldSelectionKey(s) === key)) out.push(live);
  }
  return out;
}

/** True when the pointer event carries the multi-select modifier. */
export function isMultiSelectModifier(evt: {
  ctrlKey: boolean;
  metaKey: boolean;
}): boolean {
  return evt.ctrlKey || evt.metaKey;
}
