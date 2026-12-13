/**
 * Universal synchronous selection capture contracts and pure adapters.
 *
 * Captures immutable selected text, view/source identity, unsaved buffer
 * revision, cloned DOM Range evidence, DOM classification, and rendered
 * context BEFORE any `await`, focus change, side panel, or modal.
 *
 * Contract invariant: capture adapters NEVER perform source mapping.
 * They return either a non-empty `SelectionCapture` or a typed `NoSelectionResult`.
 */

import type { ElementId } from "./ids";
import { isValidNormalizedRect, type PdfSelector } from "./model";
import { cloneDomRange } from "./priority-extract-target";
import {
  classifyRenderedSelectionDom,
  type SelectionDomClassification,
} from "./selection-map";

export type SelectionSurface =
  | "markdown-source"
  | "markdown-live-preview"
  | "markdown-reading"
  | "review-body"
  | "review-source-context"
  | "pdf-text"
  | "pdf-region"
  | "rendered-external"
  | "mobile-touch"
  | "manual-recovery";

export type ProvenanceStrength =
  | "exact"
  | "contextual"
  | "source-identified"
  | "snapshot-only";

export type SelectionActionKind = "extract" | "cloze";

export type NoSelectionReason =
  | "empty-selection"
  | "collapsed-selection"
  | "cross-origin-unreadable"
  | "canvas-unreadable"
  | "image-only-no-ocr"
  | "no-active-surface"
  | "stale-view";

export interface RenderedSelectionContext {
  readonly left: string;
  readonly right: string;
  readonly blockText?: string;
  readonly nodePathHint?: string;
}

export interface SelectionCapture {
  readonly operationId: string;
  readonly action: SelectionActionKind;
  readonly surface: SelectionSurface;
  readonly capturedText: string;
  readonly capturedAt: number;
  readonly sourcePath?: string;
  readonly sourceElementId?: ElementId;
  readonly parentElementId?: ElementId | null;
  readonly slotId?: ElementId;
  readonly renderGeneration?: number;
  readonly editorRevision?: string;
  readonly rawSnapshot?: string;
  readonly editorOffsets?: { readonly from: number; readonly to: number };
  readonly clonedRange?: Range;
  readonly domRoot?: HTMLElement;
  readonly domClassification?: SelectionDomClassification;
  readonly pdf?: PdfSelector;
  readonly pdfPageHint?: number;
  readonly renderedContext?: RenderedSelectionContext;
  readonly transclusionSourcePath?: string;
  readonly writableSource?: boolean;
}

export interface NoSelectionResult {
  readonly ok: false;
  readonly kind: "no-selection";
  readonly operationId: string;
  readonly action: SelectionActionKind;
  readonly surface?: SelectionSurface;
  readonly reason: NoSelectionReason;
  readonly capturedAt: number;
  readonly sourcePath?: string;
}

export type SelectionCaptureResult =
  | { readonly ok: true; readonly kind: "captured"; readonly capture: SelectionCapture }
  | NoSelectionResult;

export const MAX_RENDERED_CONTEXT_CHARS = 180;
export const DEFAULT_SNAPSHOT_TTL_MS = 60_000;

let opSeq = 0;

/** Generate a unique operation ID for synchronous selection capture idempotency. */
export function newOperationId(): string {
  opSeq += 1;
  return `op_${Date.now().toString(36)}_${opSeq.toString(36)}`;
}

/**
 * Deterministic, fast, non-cryptographic buffer revision fingerprint (FNV-1a 64-bit
 * split into two 32-bit lanes + length) for verifying that an unsaved editor or
 * source buffer did not mutate between capture and commit.
 */
export function computeBufferRevision(raw: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `rev_${raw.length.toString(36)}_${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function createOperationId(prefix = "sel", now = Date.now(), seq = 0): string {
  const rand = Math.floor(Math.random() * 0x100000000)
    .toString(36)
    .padStart(6, "0");
  return `${prefix}_${now.toString(36)}_${seq.toString(36)}_${rand}`;
}

export interface EditorCaptureInput {
  operationId: string;
  action: SelectionActionKind;
  surface: "markdown-source" | "markdown-live-preview";
  sourcePath?: string;
  sourceElementId?: ElementId;
  parentElementId?: ElementId | null;
  rawBuffer: string;
  fromOffset: number;
  toOffset: number;
  writableSource?: boolean;
  now?: number;
}

export function captureFromEditor(input: EditorCaptureInput): SelectionCaptureResult {
  const capturedAt = input.now ?? Date.now();
  const len = input.rawBuffer.length;
  const rawFrom = Number.isFinite(input.fromOffset) ? Math.floor(input.fromOffset) : 0;
  const rawTo = Number.isFinite(input.toOffset) ? Math.floor(input.toOffset) : 0;
  const from = Math.max(0, Math.min(len, Math.min(rawFrom, rawTo)));
  const to = Math.max(0, Math.min(len, Math.max(rawFrom, rawTo)));

  if (from === to) {
    return {
      ok: false,
      kind: "no-selection",
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      reason: "collapsed-selection",
      capturedAt,
      sourcePath: input.sourcePath,
    };
  }

  const slice = input.rawBuffer.slice(from, to);
  if (!slice.trim()) {
    return {
      ok: false,
      kind: "no-selection",
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      reason: "empty-selection",
      capturedAt,
      sourcePath: input.sourcePath,
    };
  }

  return {
    ok: true,
    kind: "captured",
    capture: {
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      capturedText: slice,
      capturedAt,
      sourcePath: input.sourcePath,
      sourceElementId: input.sourceElementId,
      parentElementId: input.parentElementId,
      rawSnapshot: input.rawBuffer,
      editorRevision: computeBufferRevision(input.rawBuffer),
      editorOffsets: { from, to },
      writableSource: input.writableSource ?? true,
    },
  };
}

function extractBlockContextFromRange(
  range: Range,
  selectedText: string,
): RenderedSelectionContext | undefined {
  let node: Node | null = range.startContainer;
  let blockText = "";
  while (node) {
    const tag = ((node as Element).tagName ?? "").toUpperCase();
    if (
      tag === "P" ||
      tag === "LI" ||
      tag === "BLOCKQUOTE" ||
      tag === "TD" ||
      tag === "TH" ||
      tag === "PRE" ||
      tag === "DIV" ||
      /^H[1-6]$/.test(tag)
    ) {
      blockText = node.textContent ?? "";
      if (blockText.length >= selectedText.length) break;
    }
    node = node.parentNode;
  }
  if (!blockText) return undefined;
  const idx = blockText.indexOf(selectedText);
  if (idx < 0) {
    return {
      left: "",
      right: "",
      blockText: blockText.slice(0, MAX_RENDERED_CONTEXT_CHARS * 4),
    };
  }
  const left = blockText.slice(Math.max(0, idx - MAX_RENDERED_CONTEXT_CHARS), idx);
  const right = blockText.slice(
    idx + selectedText.length,
    idx + selectedText.length + MAX_RENDERED_CONTEXT_CHARS,
  );
  return {
    left,
    right,
    blockText: blockText.slice(0, MAX_RENDERED_CONTEXT_CHARS * 4),
  };
}

export interface RenderedDomCaptureInput {
  operationId: string;
  action: SelectionActionKind;
  surface: "markdown-reading" | "review-body" | "review-source-context" | "rendered-external";
  sourcePath?: string;
  sourceElementId?: ElementId;
  parentElementId?: ElementId | null;
  slotId?: ElementId;
  renderGeneration?: number;
  root: HTMLElement | null;
  range: Range | null;
  rawSelectionText?: string;
  rawSnapshot?: string;
  now?: number;
}

export function captureFromRenderedDom(
  input: RenderedDomCaptureInput,
): SelectionCaptureResult {
  const capturedAt = input.now ?? Date.now();
  if (!input.range) {
    return {
      ok: false,
      kind: "no-selection",
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      reason: "empty-selection",
      capturedAt,
      sourcePath: input.sourcePath,
    };
  }

  const cloned = cloneDomRange(input.range);
  const rawText =
    typeof input.rawSelectionText === "string"
      ? input.rawSelectionText
      : typeof cloned?.toString === "function"
        ? cloned.toString()
        : typeof input.range.toString === "function"
          ? input.range.toString()
          : "";
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      kind: "no-selection",
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      reason: "empty-selection",
      capturedAt,
      sourcePath: input.sourcePath,
    };
  }

  const domClassification =
    input.root && cloned
      ? classifyRenderedSelectionDom(input.root, cloned)
      : ({ kind: "external" } as const);

  const transclusionSourcePath =
    domClassification.kind === "transclusion"
      ? domClassification.embedSource
      : undefined;

  const renderedContext = cloned
    ? extractBlockContextFromRange(cloned, rawText)
    : undefined;

  return {
    ok: true,
    kind: "captured",
    capture: {
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      capturedText: trimmed,
      capturedAt,
      sourcePath: input.sourcePath,
      sourceElementId: input.sourceElementId,
      parentElementId: input.parentElementId,
      slotId: input.slotId,
      renderGeneration: input.renderGeneration,
      rawSnapshot: input.rawSnapshot,
      editorRevision:
        typeof input.rawSnapshot === "string"
          ? computeBufferRevision(input.rawSnapshot)
          : undefined,
      clonedRange: cloned ?? undefined,
      domRoot: input.root ?? undefined,
      domClassification,
      renderedContext,
      transclusionSourcePath,
      writableSource: false,
    },
  };
}

export interface ReviewCaptureInput {
  operationId: string;
  action: SelectionActionKind;
  surface: "review-body" | "review-source-context";
  slotId: ElementId;
  renderGeneration: number;
  sourceElementId?: ElementId;
  parentElementId?: ElementId | null;
  sourcePath?: string;
  selectedText: string;
  rawSnapshot?: string;
  offsets?: { from: number; to: number } | null;
  clonedRange?: Range | null;
  domRoot?: HTMLElement | null;
  domClassification?: SelectionDomClassification;
  renderedContext?: RenderedSelectionContext;
  writableSource?: boolean;
  now?: number;
}

export function captureFromReview(input: ReviewCaptureInput): SelectionCaptureResult {
  const capturedAt = input.now ?? Date.now();
  const trimmed = (input.selectedText ?? "").trim();
  if (!trimmed) {
    return {
      ok: false,
      kind: "no-selection",
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      reason: "empty-selection",
      capturedAt,
      sourcePath: input.sourcePath,
    };
  }

  const validOffsets =
    input.offsets &&
    Number.isFinite(input.offsets.from) &&
    Number.isFinite(input.offsets.to) &&
    input.offsets.to > input.offsets.from
      ? { from: Math.floor(input.offsets.from), to: Math.floor(input.offsets.to) }
      : undefined;

  return {
    ok: true,
    kind: "captured",
    capture: {
      operationId: input.operationId,
      action: input.action,
      surface: input.surface,
      capturedText: trimmed,
      capturedAt,
      sourcePath: input.sourcePath,
      sourceElementId: input.sourceElementId ?? input.slotId,
      parentElementId: input.parentElementId,
      slotId: input.slotId,
      renderGeneration: input.renderGeneration,
      rawSnapshot: input.rawSnapshot,
      editorRevision:
        typeof input.rawSnapshot === "string"
          ? computeBufferRevision(input.rawSnapshot)
          : undefined,
      editorOffsets: validOffsets,
      clonedRange: cloneDomRange(input.clonedRange) ?? undefined,
      domRoot: input.domRoot ?? undefined,
      domClassification: input.domClassification,
      renderedContext: input.renderedContext,
      transclusionSourcePath:
        input.domClassification?.kind === "transclusion"
          ? input.domClassification.embedSource
          : undefined,
      writableSource: input.writableSource ?? false,
    },
  };
}

export interface PdfCaptureInput {
  operationId: string;
  action: SelectionActionKind;
  surface: "pdf-text" | "pdf-region";
  sourcePath: string;
  sourceElementId?: ElementId;
  parentElementId?: ElementId | null;
  selectedText: string;
  selector?: PdfSelector | null;
  pageHint?: number;
  now?: number;
}

function sanitizePdfSelector(selector: PdfSelector | null | undefined): PdfSelector | undefined {
  if (!selector) return undefined;
  if (!Number.isInteger(selector.page) || selector.page < 1) return undefined;
  if (selector.rect !== undefined && !isValidNormalizedRect(selector.rect)) {
    return undefined;
  }
  const sel = selector.selection;
  if (
    !Array.isArray(sel) ||
    sel.length !== 4 ||
    !sel.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0)
  ) {
    return undefined;
  }
  return {
    page: selector.page,
    selection: [sel[0]!, sel[1]!, sel[2]!, sel[3]!],
    ...(selector.rect ? { rect: { ...selector.rect } } : {}),
    ...(selector.segments
      ? { segments: selector.segments.map((s) => ({ page: s.page, selection: [...s.selection] as [number, number, number, number] })) }
      : {}),
    ...(selector.rects
      ? { rects: selector.rects.map((r) => ({ page: r.page, rect: { ...r.rect } })) }
      : {}),
  };
}

export function captureFromPdf(input: PdfCaptureInput): SelectionCaptureResult {
  const capturedAt = input.now ?? Date.now();
  const trimmed = (input.selectedText ?? "").trim();
  const validSelector = sanitizePdfSelector(input.selector);
  const validPageHint =
    typeof input.pageHint === "number" &&
    Number.isInteger(input.pageHint) &&
    input.pageHint >= 1
      ? input.pageHint
      : validSelector?.page;

  if (input.surface === "pdf-region") {
    if (!validSelector || !validSelector.rect) {
      return {
        ok: false,
        kind: "no-selection",
        operationId: input.operationId,
        action: input.action,
        surface: input.surface,
        reason: "image-only-no-ocr",
        capturedAt,
        sourcePath: input.sourcePath,
      };
    }
    return {
      ok: true,
      kind: "captured",
      capture: {
        operationId: input.operationId,
        action: input.action,
        surface: "pdf-region",
        capturedText: trimmed || `[PDF region p.${validSelector.page}]`,
        capturedAt,
        sourcePath: input.sourcePath,
        sourceElementId: input.sourceElementId,
        parentElementId: input.parentElementId,
        pdf: validSelector,
        pdfPageHint: validSelector.page,
        writableSource: false,
      },
    };
  }

  if (!trimmed) {
    return {
      ok: false,
      kind: "no-selection",
      operationId: input.operationId,
      action: input.action,
      surface: "pdf-text",
      reason: validPageHint ? "image-only-no-ocr" : "empty-selection",
      capturedAt,
      sourcePath: input.sourcePath,
    };
  }

  return {
    ok: true,
    kind: "captured",
    capture: {
      operationId: input.operationId,
      action: input.action,
      surface: "pdf-text",
      capturedText: trimmed,
      capturedAt,
      sourcePath: input.sourcePath,
      sourceElementId: input.sourceElementId,
      parentElementId: input.parentElementId,
      pdf: validSelector,
      pdfPageHint: validPageHint,
      writableSource: false,
    },
  };
}

export interface ExternalViewCaptureInput {
  operationId: string;
  action: SelectionActionKind;
  selectedText: string;
  sourcePath?: string;
  unreadableKind?: "cross-origin-iframe" | "canvas" | "image-only-no-ocr";
  now?: number;
}

export function captureFromExternalView(
  input: ExternalViewCaptureInput,
): SelectionCaptureResult {
  const capturedAt = input.now ?? Date.now();
  const trimmed = (input.selectedText ?? "").trim();
  if (!trimmed) {
    const reason: NoSelectionReason =
      input.unreadableKind === "cross-origin-iframe"
        ? "cross-origin-unreadable"
        : input.unreadableKind === "canvas"
          ? "canvas-unreadable"
          : input.unreadableKind === "image-only-no-ocr"
            ? "image-only-no-ocr"
            : "empty-selection";
    return {
      ok: false,
      kind: "no-selection",
      operationId: input.operationId,
      action: input.action,
      surface: "rendered-external",
      reason,
      capturedAt,
      sourcePath: input.sourcePath,
    };
  }

  return {
    ok: true,
    kind: "captured",
    capture: {
      operationId: input.operationId,
      action: input.action,
      surface: "rendered-external",
      capturedText: trimmed,
      capturedAt,
      sourcePath: input.sourcePath,
      domClassification: { kind: "external" },
      writableSource: false,
    },
  };
}

/**
 * Bounded synchronous snapshot store that preserves immutable captures across
 * focus loss, command palette opens, radial menus, and priority panels.
 */
export class SelectionSnapshotStore {
  private readonly byScope = new Map<string, SelectionCapture>();
  private readonly byOpId = new Map<string, SelectionCapture>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = DEFAULT_SNAPSHOT_TTL_MS, maxEntries = 32) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  put(scopeKey: string, capture: SelectionCapture): void {
    this.byScope.set(scopeKey, capture);
    this.byOpId.set(capture.operationId, capture);
    this.pruneOverflow();
  }

  get(scopeKey: string, now = Date.now()): SelectionCapture | null {
    const cap = this.byScope.get(scopeKey);
    if (!cap) return null;
    if (now - cap.capturedAt > this.ttlMs) {
      this.byScope.delete(scopeKey);
      this.byOpId.delete(cap.operationId);
      return null;
    }
    return cap;
  }

  getByOperationId(operationId: string, now = Date.now()): SelectionCapture | null {
    const cap = this.byOpId.get(operationId);
    if (!cap) return null;
    if (now - cap.capturedAt > this.ttlMs) {
      this.byOpId.delete(operationId);
      return null;
    }
    return cap;
  }

  deleteScope(scopeKey: string): void {
    const cap = this.byScope.get(scopeKey);
    this.byScope.delete(scopeKey);
    if (cap) this.byOpId.delete(cap.operationId);
  }

  clear(): void {
    this.byScope.clear();
    this.byOpId.clear();
  }

  private pruneOverflow(): void {
    while (this.byOpId.size > this.maxEntries) {
      const oldestKey = this.byOpId.keys().next().value;
      if (oldestKey === undefined) break;
      this.byOpId.delete(oldestKey);
    }
    while (this.byScope.size > this.maxEntries) {
      const oldestKey = this.byScope.keys().next().value;
      if (oldestKey === undefined) break;
      this.byScope.delete(oldestKey);
    }
  }
}
