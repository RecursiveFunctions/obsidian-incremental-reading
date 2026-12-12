/**
 * Decoration-only extract highlights (DESIGN §Q3).
 *
 * The source note is never mutated by extract creation. Highlights for
 * existing anchors are painted into the editor's render tree only, via a
 * CodeMirror 6 StateField. Anchors live in the ledger; this module resolves
 * them against the current note body and pushes the resulting decoration
 * set into every open MarkdownView whose file matches.
 *
 * Reading view and the review pane are NOT covered by this module's CM6
 * path — see DESIGN §Q3. Reading view uses the post-processor below.
 * Cloze coverage uses the same pipeline with `mark.ir-cloze-source`.
 * Legacy notes that still carry persisted
 * `<mark class="ir-extract-source">` chrome continue to render in those
 * surfaces because the CSS class is unchanged.
 */

import type { App, TFile } from "obsidian";
import { MarkdownView } from "obsidian";
import {
  Decoration,
  type DecorationSet,
  EditorView,
} from "@codemirror/view";
import {
  StateEffect,
  StateField,
  type Extension,
  type Range as CmRange,
} from "@codemirror/state";
import type { IrLedger } from "./ledger";
import type { LogState } from "./log";
import type { Anchor, IrElement, IrEvent } from "./model";
import { newEventId, type ElementId } from "./ids";
import { mediaAnchorRepair, resolveAnchor } from "./anchor";
import {
  occurrenceIndexInSource,
  paintIrSourceMarksInElement,
  sourceMarkContext,
} from "./extract-reading-marks";
import {
  clozeRangesInBody,
  itemSourcePath,
  type SourceMarkKind,
} from "./cloze-marks";
import { FRONTMATTER_RE, stripExtractMarks } from "./frontmatter-body";

export { paintIrSourceMarksInElement } from "./extract-reading-marks";

const detachedMarkdownViews = new Set<MarkdownView>();

/**
 * Register a detached MarkdownView (such as the Review pane's embedded Live
 * Preview / Source editor) that `app.workspace.iterateAllLeaves` does not
 * visit, so decoration cache refreshes read its live buffer and push updated
 * `<mark>` decorations into its CodeMirror instance.
 */
export function registerDetachedIrMarkdownView(view: MarkdownView): void {
  detachedMarkdownViews.add(view);
}

export function unregisterDetachedIrMarkdownView(view: MarkdownView): void {
  detachedMarkdownViews.delete(view);
}

/** CSS class shared with pre-§Q3 inline marks so styles.css needs no change. */
const EXTRACT_CLASS = "ir-extract-source";

function liveEditorTextForPath(app: App, path: string): string | null {
  for (const v of detachedMarkdownViews) {
    if (v.file?.path === path && v.editor) {
      return v.editor.getValue();
    }
  }
  let found: string | null = null;
  if (typeof app.workspace?.iterateAllLeaves === "function") {
    app.workspace.iterateAllLeaves((leaf) => {
      if (found !== null) return;
      const v = leaf.view;
      if (v instanceof MarkdownView && v.file?.path === path && v.editor) {
        found = v.editor.getValue();
      }
    });
  }
  return found;
}
const CLOZE_CLASS = "ir-cloze-source";

/**
 * Resolved anchor entry held in the decoration cache. CM6 needs `start`/`end`
 * for the editor decoration; the reading-view post-processor needs `text`
 * (the extract's stored, markdown-stripped body) as the text-quote needle to
 * search the rendered DOM for. Storing both lets a single cache feed both
 * surfaces without re-resolving anchors per render.
 */
export interface CachedAnchor {
  start: number;
  end: number;
  /** The extract element's `text` field: chrome stripped, ready to match. */
  text: string;
  kind: SourceMarkKind;
}

/**
 * Workspace-singleton cache: vault path -> resolved anchor ranges in
 * body-relative offsets. Built by {@link refreshIrDecorationCache} after
 * every ledger reconcile. The CM6 extension reads from this through
 * {@link pushIrDecorations}; the reading-view post-processor through
 * {@link createIrExtractMarkdownPostProcessor}.
 */
export class IrDecorationCache {
  private byPath = new Map<string, CachedAnchor[]>();
  private gen = 0;

  rangesFor(path: string): CachedAnchor[] {
    return this.byPath.get(path) ?? [];
  }

  generation(): number {
    return this.gen;
  }

  set(next: Map<string, CachedAnchor[]>): void {
    this.byPath = next;
    this.gen += 1;
  }
}

/**
 * Re-resolve every extract anchor in the ledger against its source's current
 * body and rebuild the cache. Anchors that can't resolve right now (their
 * source moved, the text was edited away) are simply absent from the cache:
 * they still exist in the ledger and surface as "needs re-anchor" elsewhere.
 *
 * Idempotent; safe to call after every reconcile.
 */
interface PerPathMemoEntry {
  body: string;
  sig: string;
  ranges: CachedAnchor[];
}

const perCachePathMemo = new WeakMap<object, Map<string, PerPathMemoEntry>>();

function anchorMemoSig(
  extracts: ReadonlyArray<{ id: ElementId; anchorState: IrElement["anchorState"]; anchor: Anchor }>,
  items: readonly IrElement[],
): string {
  const parts: string[] = [];
  for (let i = 0; i < extracts.length; i += 1) {
    const ex = extracts[i]!;
    const pos = ex.anchor.position ? `${ex.anchor.position.start}:${ex.anchor.position.end}` : "";
    const spansLen = ex.anchor.spans?.length ?? 0;
    parts.push(`E:${ex.id}:${ex.anchorState}:${pos}:${spansLen}:${ex.anchor.quote.exact}`);
  }
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!;
    const pos = it.anchor?.position ? `${it.anchor.position.start}:${it.anchor.position.end}` : "";
    parts.push(`I:${it.id}:${pos}:${it.text}`);
  }
  return parts.join("\u0001");
}

export async function refreshIrDecorationCache(
  app: App,
  ledger: IrLedger,
  cache: IrDecorationCache,
  loadedState?: LogState,
): Promise<void> {
  const state = loadedState ?? await ledger.load();
  const byPath = new Map<
    string,
    Array<{ id: ElementId; anchorState: IrElement["anchorState"]; anchor: Anchor }>
  >();
  const itemsByPath = new Map<string, IrElement[]>();
  const paths = new Set<string>();
  // Media extracts anchor by timestamp, not by source text, so they never
  // enter the text-resolution buckets below. Ones already flagged
  // needs-reanchor (by an earlier refresh that still text-checked them)
  // are collected here and repaired in one transition pass.
  const mediaRepairs: Array<{ id: ElementId; anchor: Anchor }> = [];

  for (const [, el] of state.elements) {
    if (el.type === "extract") {
      // Promoted (standalone-note) extracts keep their anchors so the source
      // topic can still show what was pulled out. Skip only when there is no
      // markdown anchor left to paint.
      if (!el.anchor || el.anchor.pdf || el.anchorState === "detached") continue;
      if (el.anchor.media) {
        const repair = mediaAnchorRepair(el.anchor, el.anchorState);
        if (repair) mediaRepairs.push({ id: el.id, anchor: repair });
        continue;
      }
      const bucket = byPath.get(el.anchor.sourcePath) ?? [];
      bucket.push({ id: el.id, anchorState: el.anchorState, anchor: el.anchor });
      byPath.set(el.anchor.sourcePath, bucket);
      paths.add(el.anchor.sourcePath);
    } else if (el.type === "item") {
      const srcPath = itemSourcePath(el, state.elements);
      if (srcPath) {
        const bucket = itemsByPath.get(srcPath) ?? [];
        bucket.push(el);
        itemsByPath.set(srcPath, bucket);
        paths.add(srcPath);
      }
    }
  }

  let pathMemo = perCachePathMemo.get(cache);
  if (!pathMemo) {
    pathMemo = new Map<string, PerPathMemoEntry>();
    perCachePathMemo.set(cache, pathMemo);
  }
  for (const staleKey of pathMemo.keys()) {
    if (!paths.has(staleKey)) pathMemo.delete(staleKey);
  }

  const next = new Map<string, CachedAnchor[]>();
  const pendingStateTransitions: Array<
    | { id: ElementId; kind: "anchor-needs-reanchor" }
    | { id: ElementId; kind: "anchor-repaired"; anchor: Anchor }
  > = [];
  for (const repair of mediaRepairs) {
    pendingStateTransitions.push({
      id: repair.id,
      kind: "anchor-repaired",
      anchor: repair.anchor,
    });
  }
  for (const path of paths) {
    const file = app.vault.getAbstractFileByPath(path);
    if (!file || !("extension" in file) || file.extension !== "md") continue;
    const full =
      liveEditorTextForPath(app, path) ??
      (await app.vault.cachedRead(file as TFile));
    const body = stripFrontmatterPlain(full);
    const pathExtracts = byPath.get(path) ?? [];
    const pathItems = itemsByPath.get(path) ?? [];
    const sig = anchorMemoSig(pathExtracts, pathItems);
    const prevMemo = pathMemo.get(path);
    if (prevMemo && prevMemo.body === body && prevMemo.sig === sig) {
      if (prevMemo.ranges.length > 0) next.set(path, prevMemo.ranges);
      continue;
    }

    const ranges: CachedAnchor[] = [];
    for (const { id, anchorState, anchor } of pathExtracts) {
      const parts =
        anchor.spans && anchor.spans.length > 1
          ? anchor.spans.map((sp) => ({
              sourcePath: anchor.sourcePath,
              quote: sp.quote,
              ...(sp.position ? { position: sp.position } : {}),
            }))
          : [anchor];
      let anyFailed = false;
      let primaryResolved: { start: number; end: number } | null = null;
      for (let pIdx = 0; pIdx < parts.length; pIdx += 1) {
        const part = parts[pIdx]!;
        const r = resolveAnchor(part, body);
        if (r.status !== "ok") {
          anyFailed = true;
          continue;
        }
        if (pIdx === 0) {
          primaryResolved = { start: r.start, end: r.end };
        }
        ranges.push({
          start: r.start,
          end: r.end,
          // Always match against the source quote (stripped of legacy <mark>
          // chrome) rather than `el.text` so editing an extract's text in
          // Review never breaks Reading-mode source highlights.
          text: stripExtractMarks(part.quote.exact),
          kind: "extract",
        });
      }
      if (anyFailed && anchorState === "ok") {
        pendingStateTransitions.push({ id, kind: "anchor-needs-reanchor" });
      } else if (!anyFailed && anchorState === "needs-reanchor" && primaryResolved) {
        pendingStateTransitions.push({
          id,
          kind: "anchor-repaired",
          anchor: {
            ...anchor,
            position: primaryResolved,
          },
        });
      }
    }
    if (pathItems.length > 0) {
      ranges.push(...clozeRangesInBody(pathItems, body, path, state.elements));
    }
    pathMemo.set(path, { body, sig, ranges });
    if (ranges.length > 0) next.set(path, ranges);
  }
  cache.set(next);

  if (pendingStateTransitions.length > 0) {
    try {
      const now = Date.now();
      let lamport = await ledger.nextLamport();
      const device = await ledger.getDeviceId();
      const events: IrEvent[] = pendingStateTransitions.map((tr) => ({
        id: newEventId(),
        ts: now,
        lamport: lamport++,
        device,
        kind: tr.kind,
        target: tr.id,
        payload: tr.kind === "anchor-repaired" ? { anchor: tr.anchor } : {},
      }));
      await ledger.appendEvents(events);
    } catch {
      // Decoration cache refresh is non-fatal if ledger is mid-init or read-only.
    }
  }
}

/** Inline copy of frontmatter-body.stripFrontmatter, kept here for isolation. */
function stripFrontmatterPlain(full: string): string {
  const lf = full.includes("\r\n") ? full.replace(/\r\n/g, "\n") : full;
  return lf.replace(FRONTMATTER_RE, "").trim();
}

/**
 * Editor-relative offset of the body's first character. Matches the math
 * `frontmatter-body.bodyOffsetsFromFullOffsets` uses in the inverse
 * direction so a round-trip is exact.
 */
function bodyStartInFull(full: string): number {
  const lf = full.includes("\r\n") ? full.replace(/\r\n/g, "\n") : full;
  const fm = lf.match(FRONTMATTER_RE);
  const fmLen = fm ? fm[0].length : 0;
  const afterFm = lf.slice(fmLen);
  const leadingWs = afterFm.length - afterFm.trimStart().length;
  return fmLen + leadingWs;
}

/* ------------------------------------------------------------------ */
/* CodeMirror 6 extension                                              */
/* ------------------------------------------------------------------ */

/**
 * `tagName: "mark"` is load-bearing: `styles.css` selectors are written as
 * `mark.ir-extract-source` so they match the pre-§Q3 inline-HTML highlight
 * format. Without it CM6 wraps the range in a `<span>` that the existing
 * CSS doesn't target, and the decoration is present but invisible.
 */
const irExtractMark = Decoration.mark({
  class: EXTRACT_CLASS,
  tagName: "mark",
});
const irClozeMark = Decoration.mark({
  class: CLOZE_CLASS,
  tagName: "mark",
});

/**
 * Effect that replaces the entire decoration set for an editor. We rebuild
 * wholesale rather than diffing because the cache changes far less often
 * than the buffer, and the resolved-range list per file is small.
 */
const setIrDecorations = StateEffect.define<DecorationSet>();

const irDecorationsField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(value, tr) {
    // Map existing decorations through user edits so they track the text
    // they highlight between cache rebuilds.
    let next = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setIrDecorations)) next = e.value;
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** CM6 extension to register via `Plugin.registerEditorExtension`. */
export function irExtractDecorationsExtension(): Extension {
  return [irDecorationsField];
}

/**
 * Resolve body-relative ranges into a DecorationSet attached to `view`. Body
 * offsets are mapped into full-file offsets and clipped to the doc length,
 * so a stale cache never throws.
 */
function decorationsForView(
  view: EditorView,
  ranges: ReadonlyArray<CachedAnchor>,
): DecorationSet {
  if (ranges.length === 0) return Decoration.none;
  const full = view.state.doc.toString();
  const offset = bodyStartInFull(full);
  const docLen = view.state.doc.length;
  const out: CmRange<Decoration>[] = [];
  for (const r of ranges) {
    const from = Math.max(0, Math.min(docLen, r.start + offset));
    const to = Math.max(from, Math.min(docLen, r.end + offset));
    if (to > from) {
      const mark = r.kind === "cloze" ? irClozeMark : irExtractMark;
      out.push(mark.range(from, to));
    }
  }
  out.sort((a, b) => a.from - b.from);
  return Decoration.set(out, true);
}

function pushIrDecorationsToMarkdownView(
  v: MarkdownView,
  cache: IrDecorationCache,
): void {
  const file = v.file;
  if (!file) return;
  // `editor.cm` is the underlying EditorView. Typed as untyped on
  // MarkdownView, so we narrow defensively.
  const cm = (v.editor as unknown as { cm?: EditorView })?.cm;
  if (!cm) return;
  const ranges = cache.rangesFor(file.path);
  cm.dispatch({
    effects: setIrDecorations.of(decorationsForView(cm, ranges)),
  });
}

/**
 * Push the current cache state into every open MarkdownView's editor
 * (including detached Review live-preview editors). The main plugin calls
 * this after every reconcile and on workspace layout changes.
 */
export function pushIrDecorations(
  app: App,
  cache: IrDecorationCache,
): void {
  const seen = new Set<MarkdownView>();
  if (typeof app.workspace?.iterateAllLeaves === "function") {
    app.workspace.iterateAllLeaves((leaf) => {
      const v = leaf.view;
      if (!(v instanceof MarkdownView)) return;
      seen.add(v);
      pushIrDecorationsToMarkdownView(v, cache);
    });
  }
  for (const v of detachedMarkdownViews) {
    if (seen.has(v)) continue;
    pushIrDecorationsToMarkdownView(v, cache);
  }
}

/* ------------------------------------------------------------------ */
/* Reading view post-processor                                          */
/* ------------------------------------------------------------------ */

/** Minimal post-processor context shape we depend on (avoids importing the type). */
interface PostProcessorContext {
  sourcePath?: string;
  /** Obsidian gives the source lines a rendered block came from. */
  getSectionInfo?: (el: HTMLElement) => {
    text: string;
    lineStart: number;
    lineEnd: number;
  } | null;
}

/** Body-relative char range of the source lines a rendered block came from. */
function blockBodyRange(
  info: { text: string; lineStart: number; lineEnd: number } | null,
): { start: number; end: number; body: string } | null {
  if (!info) return null;
  const lfText = info.text.includes("\r\n")
    ? info.text.replace(/\r\n/g, "\n")
    : info.text;
  const lines = lfText.split("\n");
  if (info.lineStart < 0 || info.lineEnd >= lines.length) return null;
  let start = 0;
  for (let i = 0; i < info.lineStart; i += 1) start += lines[i]!.length + 1;
  let end = start;
  for (let i = info.lineStart; i <= info.lineEnd; i += 1) {
    end += lines[i]!.length + 1;
  }
  const offset = bodyStartInFull(lfText);
  const body = stripFrontmatterPlain(lfText);
  return {
    start: Math.max(0, start - offset),
    end: Math.min(end - offset, body.length),
    body,
  };
}

/**
 * Build the `MarkdownPostProcessor` registered against Obsidian's reading
 * view. For each section block rendered from a known IR source path, walks
 * the rendered text nodes and wraps each extract's text in
 * `<mark class="ir-extract-source">` (Nth occurrence when quotes repeat).
 *
 * Limitations (best-effort, §Q3 reading-view path):
 * - Only matches within a single text node. An extract that spans inline
 *   formatting boundaries (e.g. text crossing a `<strong>`) won't be found.
 * - Identical quotes at different offsets each get a mark (Nth occurrence
 *   of that needle). Spans that already sit inside an IR mark are not
 *   wrapped again.
 * - Needles shorter than 4 characters are skipped to avoid noisy matches.
 */
export function createIrExtractMarkdownPostProcessor(
  cache: IrDecorationCache,
): (el: HTMLElement, ctx: PostProcessorContext) => void {
  return (el, ctx) => {
    const path = ctx?.sourcePath;
    if (!path) return;
    // The IR review card renders through MarkdownRenderer, so this
    // post-processor also fires on it. The card paints its own marks with
    // note-wide occurrence knowledge; a second, block-blind pass here would
    // add a mark on the wrong twin of a repeated quote.
    if (el.closest(".ir-review-main-body, .ir-review-context-markdown")) return;
    const all = cache.rangesFor(path);
    if (all.length === 0) return;
    // The post-processor runs per rendered block, so "the Nth occurrence"
    // has to be counted inside this block. Without the section info we
    // cannot tell which block this is: fall back to arrival order, which
    // can paint the wrong twin when a quote repeats across blocks.
    const block = blockBodyRange(ctx.getSectionInfo?.(el) ?? null);
    const ranges = block
      ? all
          .filter((r) => r.end > block.start && r.start < block.end)
          .map((r) => {
            const blockSlice = block.body.slice(block.start, block.end);
            const clampedStart = Math.max(r.start, block.start);
            const clampedEnd = Math.min(r.end, block.end);
            const relStart = clampedStart - block.start;
            const relEnd = Math.min(blockSlice.length, clampedEnd - block.start);
            const sliceText =
              r.start < block.start || r.end > block.end
                ? stripExtractMarks(blockSlice.slice(relStart, relEnd))
                : r.text;
            return {
              ...r,
              text: sliceText,
              occurrence: occurrenceIndexInSource(
                blockSlice,
                relStart,
                sliceText,
              ),
              ...sourceMarkContext(blockSlice, relStart, relEnd),
            };
          })
      : all.map((r) => ({ ...r, occurrence: undefined }));
    const paint = (kind: SourceMarkKind, cls: string) =>
      paintIrSourceMarksInElement(
        el,
        ranges
          .filter((r) => (kind === "cloze" ? r.kind === "cloze" : r.kind !== "cloze"))
          .map((r) => ({
            text: r.text,
            cls,
            ...(r.occurrence === undefined ? {} : { occurrence: r.occurrence }),
            ...("leftContext" in r && typeof r.leftContext === "string"
              ? { leftContext: r.leftContext }
              : {}),
            ...("rightContext" in r && typeof r.rightContext === "string"
              ? { rightContext: r.rightContext }
              : {}),
          })),
      );
    paint("extract", EXTRACT_CLASS);
    paint("cloze", CLOZE_CLASS);
  };
}
