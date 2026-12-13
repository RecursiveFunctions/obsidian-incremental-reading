/**
 * Universal selection provenance resolver.
 *
 * Single component allowed to map a synchronous `SelectionCapture` to source
 * coordinates. Implements the full fallback ladder:
 *
 *   1. PDF selector (validated text-layer or region geometry)
 *   2. Editor offsets against the same immutable buffer revision
 *   3. Non-host DOM classification guard (transclusion / generated / backlinks /
 *      math / cross-file / external NEVER fall through to host-note fuzzy search)
 *   4. Exact unique raw-body quote check
 *   5. Rendered-index mapping from cloned DOM Range (`mapRenderedSelectionToRaw`)
 *   6. Context-weighted quote mapping (`fuzzyLocateWithContext`)
 *   7. Per-block / per-line reconstruction (`locateTextInBody`)
 *   8. Transclusion-aware resolution against proven embedded source path
 *   9. Source-identified snapshot fallback (`source-snapshot`)
 *  10. Detached snapshot fallback (`detached`)
 *
 * Invariants:
 * - No non-empty capture ever returns `empty` or null.
 * - `anchored` is emitted ONLY when verified against the current backing body
 *   and normalized text matches the captured selection (modulo link/heading expansion).
 * - Stale source revisions and ambiguous duplicates downgrade to snapshot provenance.
 * - Snapshot text from rendered/third-party DOM is sanitized (no active HTML or remote images).
 */

import type { ElementId } from "./ids";
import {
  isValidNormalizedRect,
  type Anchor,
  type PdfSelector,
} from "./model";
import {
  bodyOffsetsFromFullOffsets,
  stripExtractMarks,
  stripFrontmatter,
} from "./frontmatter-body";
import {
  fuzzyLocateWithContext,
  normalizedOccurrencesBefore,
  normalizeNeedle,
} from "./fuzzy-text";
import { normalizeForMatch, resolveAnchor } from "./anchor";
import {
  canMapSelectionToHostNote,
  classifyRenderedSelectionDom,
  expandSelectionAroundHeadingPrefix,
  expandSelectionAroundLinks,
  locateTextInBody,
  mapRenderedSelectionToRaw,
  type SelectionDomClassification,
} from "./selection-map";
import {
  computeBufferRevision,
  type ProvenanceStrength,
  type SelectionCapture,
} from "./selection-capture";
import { stripRemoteMarkdownImages } from "./html-to-markdown";
import { isSafeVaultRelativePath } from "./source-paths";

export type DetachedProvenanceReason =
  | "ambiguous-source"
  | "generated-content"
  | "transclusion-unresolved"
  | "selection-collapsed"
  | "pdf-ocr"
  | "external-view"
  | "mapping-exhausted";

export type ProvenanceResolverStage =
  | "editor-offsets"
  | "exact-body-quote"
  | "rendered-index"
  | "context-quote"
  | "block-line-reconstruction"
  | "transclusion"
  | "pdf-selector"
  | "source-snapshot"
  | "detached-snapshot"
  | "empty";

export interface DetachedSourceHint {
  readonly sourcePath?: string;
  readonly sourceElementId?: ElementId;
  readonly transclusionSourcePath?: string;
  readonly pdfPageHint?: number;
  readonly leftContext?: string;
  readonly rightContext?: string;
  readonly blockText?: string;
  readonly domKind?: SelectionDomClassification["kind"];
  readonly containerHint?: string;
  readonly crossFileSources?: readonly string[];
}

export type ResolvedSelection =
  | {
      readonly kind: "anchored";
      readonly strength: Extract<ProvenanceStrength, "exact" | "contextual">;
      readonly stage: ProvenanceResolverStage;
      readonly sourcePath: string;
      readonly bodyRange: { readonly start: number; readonly end: number };
      readonly anchor: Anchor;
      readonly text: string;
      readonly rawText: string;
      readonly domClassification?: SelectionDomClassification;
    }
  | {
      readonly kind: "pdf";
      readonly strength: Extract<ProvenanceStrength, "exact" | "contextual">;
      readonly stage: ProvenanceResolverStage;
      readonly sourcePath: string;
      readonly selector: PdfSelector;
      readonly text: string;
    }
  | {
      readonly kind: "source-snapshot";
      readonly strength: "source-identified";
      readonly stage: ProvenanceResolverStage;
      readonly sourcePath: string;
      readonly text: string;
      readonly reason: DetachedProvenanceReason;
      readonly sourceHint?: DetachedSourceHint;
    }
  | {
      readonly kind: "detached";
      readonly strength: "snapshot-only";
      readonly stage: ProvenanceResolverStage;
      readonly text: string;
      readonly reason: DetachedProvenanceReason;
      readonly sourceHint?: DetachedSourceHint;
    }
  | {
      readonly kind: "empty";
      readonly stage: "empty";
      readonly reason: string;
    };

export interface TransclusionBodyResolution {
  readonly sourcePath: string;
  readonly body: string;
}

export interface ResolveSelectionOptions {
  /** Full file text (with frontmatter) of the active backing note, if available. */
  readonly currentFullText?: string;
  /** Stripped body text of the active backing note, if available. */
  readonly currentBody?: string;
  /** Whether to expand heading prefixes on rendered Reading-view mappings. */
  readonly includeHeadingPrefix?: boolean;
  /** Context window length for generated TextQuoteSelector prefix/suffix. */
  readonly contextLen?: number;
  /** True when resolving a ledger-only review card (offsets are local, not vault note). */
  readonly isLedgerOnlyReview?: boolean;
  /** Optional resolver for transcluded embed targets (e.g. Obsidian metadataCache). */
  readonly resolveTransclusionBody?: (
    embedSource: string,
  ) => TransclusionBodyResolution | null;
  /**
   * Optional set of resolver stages to disable (used by sabotage tests to prove
   * that disabling any mapping stage falls forward cleanly rather than failing).
   */
  readonly disabledStages?: ReadonlySet<ProvenanceResolverStage>;
}

const DEFAULT_CONTEXT_LEN = 64;

/**
 * Sanitize snapshot text captured from rendered or third-party DOM.
 * Strips raw active HTML blocks/tags (`<script>`, `<style>`, `<iframe>`, `<object>`,
 * `<embed>`, inline event handlers), remote image embeds (`![...](https://...)` and
 * `<img src="http...">`), and unsafe control characters while preserving readable prose.
 */
export function sanitizeSnapshotText(raw: string): string {
  if (!raw) return "";
  let s = raw
    // Strip control chars except \t (0x09), \n (0x0a), \r (0x0d)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  // Strip HTML comments and active/media HTML blocks and their contents
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(
    /<(script|style|noscript|iframe|object|embed|applet|svg|form|video|audio|source)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    "",
  );
  // Remove self-closing or unclosed active/media tags and remote <img> tags
  s = s.replace(
    /<(?:script|style|noscript|iframe|object|embed|applet|svg|form|video|audio|source|base|meta|link)\b[^>]*\/?>/gi,
    "",
  );
  s = s.replace(
    /<img\b[^>]*\bsrc\s*=\s*(?:"(?:[a-z][a-z0-9+.-]*:|\/\/)[^"]*"|'(?:[a-z][a-z0-9+.-]*:|\/\/)[^']*'|(?:[a-z][a-z0-9+.-]*:|\/\/)[^\s>]*)[^>]*\/?>/gi,
    "",
  );
  // Strip remote/data markdown images (including angle-bracketed URLs) while preserving local ![[...]] embeds
  s = stripRemoteMarkdownImages(s);
  s = s.replace(
    /\[([^\]]+)\]\(\s*(?:javascript|vbscript|data):[^)]*\)/gi,
    "$1",
  );
  // Strip inline event handler attributes if any stray HTML tag remains
  s = s.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  return s.trim();
}

function safeContextPrefix(text: string, start: number, contextLen: number): string {
  let from = Math.max(0, start - contextLen);
  if (from > 0) {
    const code = text.charCodeAt(from);
    if (code >= 0xdc00 && code <= 0xdfff) from += 1;
  }
  return text.slice(from, start);
}

function safeContextSuffix(text: string, end: number, contextLen: number): string {
  let to = Math.min(text.length, end + contextLen);
  if (to < text.length && to > end) {
    const prevCode = text.charCodeAt(to - 1);
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) to -= 1;
  }
  return text.slice(end, to);
}

function buildVerifiedAnchor(
  sourcePath: string,
  body: string,
  start: number,
  end: number,
  contextLen: number,
): Anchor {
  const exact = body.slice(start, end);
  return {
    sourcePath,
    quote: {
      exact,
      prefix: safeContextPrefix(body, start, contextLen),
      suffix: safeContextSuffix(body, end, contextLen),
    },
    position: { start, end },
  };
}

function isVerifiedAnchorMatch(
  body: string,
  start: number,
  end: number,
  capturedText: string,
): boolean {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
  if (start < 0 || end <= start || end > body.length) return false;
  const rawSlice = body.slice(start, end);
  if (!rawSlice.trim()) return false;

  const normRaw = normalizeNeedle(stripExtractMarks(rawSlice));
  const normCap = normalizeNeedle(stripExtractMarks(capturedText));
  if (normCap.length > 0 && normRaw.length > 0) {
    if (normRaw === normCap || normRaw.includes(normCap)) return true;
  }
  const matchRaw = normalizeForMatch(stripExtractMarks(rawSlice));
  const matchCap = normalizeForMatch(stripExtractMarks(capturedText));
  if (matchCap.length > 0 && matchRaw.length > 0) {
    if (matchRaw === matchCap || matchRaw.includes(matchCap)) return true;
  }
  // Format-only or punctuation-only selections that match literally
  if (rawSlice.trim() === capturedText.trim()) return true;
  return false;
}

function countLiteralOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while (idx <= haystack.length - needle.length) {
    const hit = haystack.indexOf(needle, idx);
    if (hit === -1) break;
    count += 1;
    if (count >= 2) return count;
    idx = hit + 1;
  }
  return count;
}

function isValidPdfSelector(selector: PdfSelector | undefined): selector is PdfSelector {
  if (!selector) return false;
  if (!Number.isInteger(selector.page) || selector.page < 1) return false;
  if (selector.rect !== undefined && !isValidNormalizedRect(selector.rect)) return false;
  const sel = selector.selection;
  if (
    !Array.isArray(sel) ||
    sel.length !== 4 ||
    !sel.every((n) => Number.isInteger(n) && n >= 0)
  ) {
    return false;
  }
  return true;
}

function buildSourceHint(
  capture: SelectionCapture,
  domClassification?: SelectionDomClassification,
): DetachedSourceHint {
  return {
    ...(capture.sourcePath ? { sourcePath: capture.sourcePath } : {}),
    ...(capture.sourceElementId ? { sourceElementId: capture.sourceElementId } : {}),
    ...(capture.transclusionSourcePath
      ? { transclusionSourcePath: capture.transclusionSourcePath }
      : {}),
    ...(capture.pdfPageHint !== undefined ? { pdfPageHint: capture.pdfPageHint } : {}),
    ...(capture.renderedContext?.left ? { leftContext: capture.renderedContext.left } : {}),
    ...(capture.renderedContext?.right ? { rightContext: capture.renderedContext.right } : {}),
    ...(capture.renderedContext?.blockText
      ? { blockText: capture.renderedContext.blockText }
      : {}),
    ...(domClassification ? { domKind: domClassification.kind } : {}),
    ...(domClassification?.kind === "generated" && domClassification.containerHint
      ? { containerHint: domClassification.containerHint }
      : {}),
    ...(domClassification?.kind === "cross-file" && domClassification.sources
      ? { crossFileSources: domClassification.sources }
      : {}),
  };
}

function makeSnapshotFallback(
  capture: SelectionCapture,
  reason: DetachedProvenanceReason,
  domClassification?: SelectionDomClassification,
  overrideSourcePath?: string,
): ResolvedSelection {
  const sanitized = sanitizeSnapshotText(capture.capturedText);
  if (!sanitized) {
    return { kind: "empty", stage: "empty", reason: "sanitized-empty" };
  }
  const sourcePath = overrideSourcePath ?? capture.sourcePath;
  const hint = buildSourceHint(capture, domClassification);

  if (sourcePath && isSafeVaultRelativePath(sourcePath)) {
    return {
      kind: "source-snapshot",
      strength: "source-identified",
      stage: "source-snapshot",
      sourcePath,
      text: sanitized,
      reason,
      sourceHint: hint,
    };
  }
  return {
    kind: "detached",
    strength: "snapshot-only",
    stage: "detached-snapshot",
    text: sanitized,
    reason,
    sourceHint: hint,
  };
}

function resolveAnchoredInBody(
  body: string,
  sourcePath: string,
  capture: SelectionCapture,
  opts: ResolveSelectionOptions,
  stageOverride?: "transclusion",
): ResolvedSelection | null {
  const disabled = opts.disabledStages;
  const contextLen = opts.contextLen ?? DEFAULT_CONTEXT_LEN;
  const includeHeadingPrefix = opts.includeHeadingPrefix ?? false;
  const captured = capture.capturedText;

  const emitAnchored = (
    start: number,
    end: number,
    strength: "exact" | "contextual",
    stage: ProvenanceResolverStage,
  ): ResolvedSelection | null => {
    const snappedLinks = expandSelectionAroundLinks(body, start, end);
    const snapped = includeHeadingPrefix
      ? expandSelectionAroundHeadingPrefix(body, snappedLinks.start, snappedLinks.end)
      : snappedLinks;
    if (!isVerifiedAnchorMatch(body, snapped.start, snapped.end, captured)) {
      return null;
    }
    const rawText = body.slice(snapped.start, snapped.end);
    return {
      kind: "anchored",
      strength,
      stage: stageOverride ?? stage,
      sourcePath,
      bodyRange: { start: snapped.start, end: snapped.end },
      anchor: buildVerifiedAnchor(sourcePath, body, snapped.start, snapped.end, contextLen),
      text: stripExtractMarks(rawText),
      rawText,
      ...(capture.domClassification ? { domClassification: capture.domClassification } : {}),
    };
  };

  // Stage 2: Exact unique raw-body quote check
  if (!disabled?.has("exact-body-quote")) {
    const exactIdx = body.indexOf(captured);
    const exactIsUnique = exactIdx !== -1 && body.indexOf(captured, exactIdx + 1) === -1;
    if (
      exactIsUnique &&
      normalizedOccurrencesBefore(body, body.length, captured) <= 1
    ) {
      const res = emitAnchored(exactIdx, exactIdx + captured.length, "exact", "exact-body-quote");
      if (res) return res;
    }
  }

  // Stage 3: Rendered-index mapping from cloned DOM Range (only for host-body, not transclusion body)
  if (
    !stageOverride &&
    !disabled?.has("rendered-index") &&
    capture.domRoot &&
    capture.clonedRange
  ) {
    const mapped = mapRenderedSelectionToRaw(body, capture.domRoot, capture.clonedRange, {
      includeHeadingPrefix,
    });
    if (mapped) {
      const res = emitAnchored(mapped.start, mapped.end, "contextual", "rendered-index");
      if (res) return res;
    }
  }

  // Stage 4: Context-weighted quote mapping
  if (!disabled?.has("context-quote")) {
    const left = capture.renderedContext?.left ?? "";
    const right = capture.renderedContext?.right ?? "";
    if (left.trim().length > 0 || right.trim().length > 0) {
      const hit = fuzzyLocateWithContext(body, captured, left, right);
      if (hit) {
        const res = emitAnchored(hit.start, hit.end, "contextual", "context-quote");
        if (res) return res;
      }
    }
  }

  // Stage 5: Per-block and per-line reconstruction (only when unambiguous)
  if (!disabled?.has("block-line-reconstruction")) {
    const hit = locateTextInBody(body, captured);
    if (hit) {
      const normCount = normalizedOccurrencesBefore(body, body.length, captured);
      if (normCount <= 1) {
        const res = emitAnchored(
          hit.start,
          hit.end,
          "contextual",
          "block-line-reconstruction",
        );
        if (res) return res;
      }
    }
  }

  return null;
}

/**
 * Resolve a synchronous `SelectionCapture` through the provenance ladder.
 * Never returns null; any non-empty capture yields `anchored`, `pdf`,
 * `source-snapshot`, or `detached`.
 */
export function resolveSelectionProvenance(
  capture: SelectionCapture,
  opts: ResolveSelectionOptions = {},
): ResolvedSelection {
  if (!capture.capturedText || !capture.capturedText.trim()) {
    return { kind: "empty", stage: "empty", reason: "empty-selection" };
  }

  const disabled = opts.disabledStages;
  const contextLen = opts.contextLen ?? DEFAULT_CONTEXT_LEN;

  // --- PDF surface ---
  if (capture.surface === "pdf-text" || capture.surface === "pdf-region") {
    if (
      !disabled?.has("pdf-selector") &&
      capture.sourcePath &&
      isSafeVaultRelativePath(capture.sourcePath) &&
      isValidPdfSelector(capture.pdf)
    ) {
      return {
        kind: "pdf",
        strength: "exact",
        stage: "pdf-selector",
        sourcePath: capture.sourcePath,
        selector: capture.pdf,
        text: capture.capturedText.trim(),
      };
    }
    return makeSnapshotFallback(capture, "pdf-ocr");
  }

  // --- External surface ---
  if (capture.surface === "rendered-external") {
    return makeSnapshotFallback(capture, "external-view", { kind: "external" });
  }

  // Resolve current backing body string
  const currentBody =
    opts.currentBody !== undefined
      ? opts.currentBody
      : opts.currentFullText !== undefined
        ? stripFrontmatter(opts.currentFullText)
        : undefined;

  // --- Stage 1: Editor offsets against same immutable buffer revision ---
  if (
    !opts.isLedgerOnlyReview &&
    capture.editorOffsets &&
    capture.sourcePath &&
    isSafeVaultRelativePath(capture.sourcePath)
  ) {
    const { from, to } = capture.editorOffsets;
    const matchingFullText =
      opts.currentFullText !== undefined
        ? opts.currentFullText
        : opts.currentBody !== undefined &&
            capture.editorRevision !== undefined &&
            computeBufferRevision(opts.currentBody) === capture.editorRevision
          ? opts.currentBody
          : undefined;
    const revisionMatches =
      matchingFullText !== undefined &&
      capture.editorRevision !== undefined &&
      computeBufferRevision(matchingFullText) === capture.editorRevision;

    if (!disabled?.has("editor-offsets") && revisionMatches && matchingFullText !== undefined) {
      const mapped = bodyOffsetsFromFullOffsets(matchingFullText, from, to);
      const body = currentBody ?? stripFrontmatter(matchingFullText);
      if (mapped && isVerifiedAnchorMatch(body, mapped.start, mapped.end, capture.capturedText)) {
        const rawText = body.slice(mapped.start, mapped.end);
        return {
          kind: "anchored",
          strength: "exact",
          stage: "editor-offsets",
          sourcePath: capture.sourcePath,
          bodyRange: mapped,
          anchor: buildVerifiedAnchor(
            capture.sourcePath,
            body,
            mapped.start,
            mapped.end,
            contextLen,
          ),
          text: stripExtractMarks(rawText),
          rawText,
        };
      }
    }

    // Revision mismatch or offsets disabled: try contextual relocation from rawSnapshot
    // WITHOUT trusting stale offsets!
    if (
      !disabled?.has("context-quote") &&
      capture.rawSnapshot !== undefined &&
      currentBody !== undefined
    ) {
      const oldMapped = bodyOffsetsFromFullOffsets(capture.rawSnapshot, from, to);
      if (oldMapped) {
        const oldBody = stripFrontmatter(capture.rawSnapshot);
        const oldQuote = {
          exact: oldBody.slice(oldMapped.start, oldMapped.end),
          prefix: safeContextPrefix(oldBody, oldMapped.start, contextLen),
          suffix: safeContextSuffix(oldBody, oldMapped.end, contextLen),
        };
        // Intentionally omit `position` so stale offsets cannot bias tie-breaking!
        const relocated = resolveAnchor(
          { sourcePath: capture.sourcePath, quote: oldQuote },
          currentBody,
        );
        if (
          relocated.status === "ok" &&
          isVerifiedAnchorMatch(currentBody, relocated.start, relocated.end, capture.capturedText)
        ) {
          const rawText = currentBody.slice(relocated.start, relocated.end);
          return {
            kind: "anchored",
            strength: "contextual",
            stage: "context-quote",
            sourcePath: capture.sourcePath,
            bodyRange: { start: relocated.start, end: relocated.end },
            anchor: buildVerifiedAnchor(
              capture.sourcePath,
              currentBody,
              relocated.start,
              relocated.end,
              contextLen,
            ),
            text: stripExtractMarks(rawText),
            rawText,
          };
        }
      }
    }

    // Editor revision changed and could not relocate unambiguously -> downgrade!
    const reason: DetachedProvenanceReason =
      currentBody !== undefined && countLiteralOccurrences(currentBody, capture.capturedText) > 1
        ? "ambiguous-source"
        : "mapping-exhausted";
    return makeSnapshotFallback(capture, reason);
  }

  // --- Ledger-only review body (no backing vault note to anchor against) ---
  if (opts.isLedgerOnlyReview) {
    return makeSnapshotFallback(capture, "mapping-exhausted");
  }

  // --- Non-host DOM classification guard (BEFORE any host-note text/fuzzy search) ---
  const domClassification: SelectionDomClassification | undefined =
    capture.domClassification ??
    (capture.domRoot && capture.clonedRange
      ? classifyRenderedSelectionDom(capture.domRoot, capture.clonedRange)
      : undefined);

  if (domClassification && !canMapSelectionToHostNote(domClassification)) {
    if (domClassification.kind === "transclusion") {
      const embedTarget =
        domClassification.embedSource ?? capture.transclusionSourcePath;
      if (
        !disabled?.has("transclusion") &&
        embedTarget &&
        opts.resolveTransclusionBody
      ) {
        const resolvedEmbed = opts.resolveTransclusionBody(embedTarget);
        if (
          resolvedEmbed &&
          isSafeVaultRelativePath(resolvedEmbed.sourcePath)
        ) {
          const anchoredEmbed = resolveAnchoredInBody(
            resolvedEmbed.body,
            resolvedEmbed.sourcePath,
            capture,
            opts,
            "transclusion",
          );
          if (anchoredEmbed) return anchoredEmbed;
          return makeSnapshotFallback(
            capture,
            "transclusion-unresolved",
            domClassification,
            resolvedEmbed.sourcePath,
          );
        }
      }
      return makeSnapshotFallback(
        capture,
        "transclusion-unresolved",
        domClassification,
      );
    }

    if (
      domClassification.kind === "generated" ||
      domClassification.kind === "backlinks" ||
      domClassification.kind === "math"
    ) {
      return makeSnapshotFallback(capture, "generated-content", domClassification);
    }

    if (domClassification.kind === "cross-file") {
      return makeSnapshotFallback(capture, "ambiguous-source", domClassification);
    }

    return makeSnapshotFallback(capture, "external-view", domClassification);
  }

  // --- Host-body resolution ladder ---
  if (
    currentBody !== undefined &&
    capture.sourcePath &&
    isSafeVaultRelativePath(capture.sourcePath)
  ) {
    const anchored = resolveAnchoredInBody(
      currentBody,
      capture.sourcePath,
      capture,
      opts,
    );
    if (anchored) return anchored;

    const ambiguous =
      countLiteralOccurrences(currentBody, capture.capturedText) > 1 ||
      normalizedOccurrencesBefore(currentBody, currentBody.length, capture.capturedText) > 1;
    return makeSnapshotFallback(
      capture,
      ambiguous ? "ambiguous-source" : "mapping-exhausted",
      domClassification,
    );
  }

  // No backing body or no sourcePath -> snapshot fallback
  return makeSnapshotFallback(capture, "mapping-exhausted", domClassification);
}
