/**
 * The ledger data model.
 *
 * Under Option 1 (see docs/DESIGN.md) IR element state does NOT live in note
 * frontmatter. It lives in a plugin-owned structured ledger. This module is the
 * single source of truth for the shapes that ledger holds: elements, anchors,
 * source tombstones, and the append-only event log. Pure data plus a few
 * total helpers; no Obsidian API, no I/O, so it is trivially unit tested.
 *
 * src/types.ts re-exports IrType, PRIORITY_MIN, and PRIORITY_MAX from here
 * so callers that import from `./types` keep working.
 */

import type { ElementId, EventId, DeviceId } from "./ids";
import type { PriorityPlacement } from "./relative-priority";

export type { PriorityPlacement } from "./relative-priority";

export type IrType = "topic" | "extract" | "item";

/** Priority is a 0-100 SuperMemo percentile; lower means more important. */
export const PRIORITY_MIN = 0;
export const PRIORITY_MAX = 100;

export function clampPriority(p: number): number {
  if (!Number.isFinite(p)) return (PRIORITY_MIN + PRIORITY_MAX) / 2;
  return Math.min(PRIORITY_MAX, Math.max(PRIORITY_MIN, p));
}

/** Topics and extracts are read (never graded); items are recall-tested. */
export function isReadType(t: IrType): boolean {
  return t === "topic" || t === "extract";
}

// --- Anchors (Q1: layered selector chain C) -------------------------------
//
// The match key is normalized at compare time by the anchor engine; the model
// stores raw text verbatim. `quote` is the robust path and is always present.
// `position` is a fast hint that may drift and be repaired. `blockId` is an
// optional, opt-in native Obsidian anchor, never the primary.

export interface TextQuoteSelector {
  /** The exact extracted text, verbatim. */
  exact: string;
  /** Up to a few hundred chars immediately before `exact`, for disambiguation. */
  prefix: string;
  /** Up to a few hundred chars immediately after `exact`. */
  suffix: string;
}

export interface PositionSelector {
  /** Char offset into the source note body. Advisory; may be repaired. */
  start: number;
  end: number;
}

export interface PdfSelector {
  /** 1-based page number, same as Obsidian `[[file.pdf#page=N]]`. */
  page: number;
  /**
   * Obsidian text-layer range: beginIndex, beginOffset, endIndex, endOffset.
   * Copied from the core "Copy link to selection" fragment. `[0,0,0,0]` is
   * the page-only placeholder (image-region extracts use it).
   */
  selection: [number, number, number, number];
  /**
   * Every span of a Ctrl multi-selection, in the order the user made
   * them. The top-level page/selection duplicate the first span so older
   * readers keep working; the painter highlights all of them.
   */
  segments?: PdfSegment[];
  /** Region cropped out of the page for an image extract, normalized 0..1. */
  rect?: NormalizedRect;
  /**
   * Every PDF region in a bundle, in capture order. When present this is
   * authoritative for painting; `rect` then duplicates the first region for
   * older readers, mirroring how `selection` duplicates `segments[0]`.
   */
  rects?: PdfRegionSegment[];
}

export interface PdfSegment {
  page: number;
  selection: [number, number, number, number];
}

export interface PdfRegionSegment {
  page: number;
  rect: NormalizedRect;
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Timestamp-anchored video or audio selector (Phase 3, #69).
 * Stored purely in `.ir/` without mutating vault media files.
 */
export interface MediaSelector {
  /** Vault path (e.g. "Lectures/DSP.mp4") or user-provided stream URI. */
  mediaPathOrUrl: string;
  /** Clip start timestamp in seconds (>= 0). */
  startSec: number;
  /** Optional clip end timestamp in seconds (> startSec). */
  stopSec?: number;
  /** Last playback position in seconds, restored on next review. */
  resumeSec: number;
}

/** One span of a markdown multi-selection, relocatable on its own. */
export interface AnchorSpan {
  quote: TextQuoteSelector;
  position?: PositionSelector;
}

export interface Anchor {
  /** Vault path of the note or PDF whose body the source text lives in. */
  sourcePath: string;
  quote: TextQuoteSelector;
  position?: PositionSelector;
  blockId?: string;
  /**
   * Every span of a Ctrl multi-selection over markdown, in the order the
   * user made them. The top-level `quote` / `position` duplicate the first
   * span so older readers keep working; decorations paint all of them.
   * The PDF equivalent is {@link PdfSelector.segments}.
   */
  spans?: AnchorSpan[];
  /** Present when the source is a PDF. Markdown anchors leave this unset. */
  pdf?: PdfSelector;
  /** Present when the source is timestamped video or audio (#69). */
  media?: MediaSelector;
}

/**
 * `ok`: anchor resolves. `needs-reanchor`: relocation failed or was
 * ambiguous, surfaced to the user, never silently re-pointed.
 * `detached`: the source was deleted; the element survives on its stored text.
 */
export type AnchorState = "ok" | "needs-reanchor" | "detached";

// --- Scheduler state ------------------------------------------------------

/**
 * FSRS card state, ledger-native. Dates are epoch ms (compact, directly
 * comparable) rather than the ISO strings the old frontmatter path used.
 * src/fsrs.ts owns conversion to and from the ts-fsrs `Card`.
 */
export interface StoredCard {
  due: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: number;
  /** FSRS-6 learning-step index. Absent in pre-0.7.14 data; treat as 0. */
  learningSteps?: number;
  lastReview?: number;
}

/** Read elements (topic/extract) use an A-Factor interval, not FSRS. */
export interface ReadSchedule {
  /** Next-due epoch ms. */
  due: number;
  /** Current interval in days. */
  interval: number;
  /** Multiplier applied to the interval on each "Next". */
  aFactor: number;
}

export interface ReferenceMetadata {
  title?: string;
  author?: string;
  date?: string;
  source?: string;
  link?: string;
  email?: string;
  comment?: string;
}

export type CaptureProvenanceSurface =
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

export type CaptureProvenanceStrength =
  | "exact"
  | "contextual"
  | "source-identified"
  | "snapshot-only";

export type CaptureProvenanceReason =
  | "ambiguous-source"
  | "generated-content"
  | "transclusion-unresolved"
  | "selection-collapsed"
  | "pdf-ocr"
  | "external-view"
  | "mapping-exhausted";

/**
 * Optional additive provenance metadata stored on elements captured via the
 * universal selection pipeline. Older plugin versions ignore this field and
 * continue reading `anchorState` ("ok" | "needs-reanchor" | "detached").
 */
export interface CaptureProvenance {
  surface: CaptureProvenanceSurface;
  strength: CaptureProvenanceStrength;
  reason?: CaptureProvenanceReason;
  sourcePath?: string;
  pdfPageHint?: number;
}

export interface IrElement {
  id: ElementId;
  type: IrType;
  priority: number;
  /** Parent in the element tree; null for a root. */
  parentId: ElementId | null;
  dismissed: boolean;
  /** Creation epoch ms. */
  created: number;
  /**
   * Verbatim captured text (Q1 principle 2: always stored). It is the
   * fingerprint, the offline review payload, and the survive-source-deletion
   * safety net. Empty for a topic whose content is the note itself.
   */
  text: string;
  /** Where the text came from. Absent for a root topic (the note is itself). */
  anchor?: Anchor;
  anchorState: AnchorState;
  /** Optional additive capture provenance for snapshot/universal selections. */
  captureProvenance?: CaptureProvenance;
  /** For a topic or promoted concept: the vault note path it represents. */
  notePath?: string;
  /** Read elements use this. */
  schedule?: ReadSchedule;
  /** Items use this. */
  card?: StoredCard;
  /** Multi-scheduler override (Section 5). Absent means the primary scheduler. */
  schedulerOverride?: string;
  /** Optional SuperMemo Concept Group identifier (`registry/concept.dat`). */
  conceptId?: string;
  /** Optional propagating SuperMemo Reference metadata (`#SuperMemo Reference:`). */
  reference?: ReferenceMetadata;
}

/** Recorded when a source note is deleted, so provenance and re-link survive. */
export interface SourceTombstone {
  path: string;
  title: string;
  deletedAt: number;
}

// --- Append-only event log (Q2 D) -----------------------------------------
//
// Each device only ever appends to its own shard, so Obsidian Sync
// last-write-wins has nothing to destroy. The fold (src/ir/log.ts) is the sole
// interpreter of `payload`; it owns conflict resolution and compaction.

import { isSafeVaultRelativePath } from "./source-paths";

export type IrEventKind =
  | "element-created"
  | "priority-set"
  | "dismiss-set"
  | "graded"
  | "grade-undone"
  | "card-reset"
  | "topic-advanced"
  | "mercy-postponed"
  | "mercy-undone"
  | "anchor-repaired"
  | "anchor-needs-reanchor"
  | "anchor-detached"
  | "promoted"
  | "demoted"
  | "reparented"
  | "source-tombstoned"
  | "source-restored"
  | "source-renamed"
  | "element-deleted"
  | "text-edited"
  | "media-resumed"
  | "metadata-set";

export interface IrEvent {
  id: EventId;
  /** Wall-clock epoch ms. Advisory; ordering uses `lamport` first. */
  ts: number;
  /** Monotonic per ledger, for deterministic cross-device ordering. */
  lamport: number;
  device: DeviceId;
  kind: IrEventKind;
  /** Element the event applies to (source path travels in `payload`). */
  target: ElementId;
  /** Interpreted only by the fold. */
  payload: Record<string, unknown>;
}

const IR_EVENT_KINDS = new Set<IrEventKind>([
  "element-created", "priority-set", "dismiss-set", "graded", "grade-undone", "card-reset",
  "topic-advanced", "mercy-postponed", "mercy-undone", "anchor-repaired", "anchor-needs-reanchor", "anchor-detached",
  "promoted", "demoted", "reparented", "source-tombstoned", "source-restored",
  "source-renamed", "element-deleted", "text-edited", "media-resumed", "metadata-set",
]);

export function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareEventOrder(
  a: { lamport: number; id: string },
  b: { lamport: number; id: string },
): number {
  if (a.lamport !== b.lamport) return a.lamport - b.lamport;
  return compareCodeUnit(a.id, b.id);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export const FORBIDDEN_LEDGER_IDS = new Set(["__proto__", "constructor", "prototype"]);
export const SAFE_LEDGER_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const SAFE_ELEMENT_ID_RE = /^[A-Za-z0-9_-]{1,2048}$/;
export const SAFE_EVENT_ID_RE = /^[A-Za-z0-9_:-]{1,2048}$/;
export const SAFE_FUTURE_KIND_RE = /^[a-z][a-z0-9-]{1,63}$/;

export function isKnownIrEventKind(kind: unknown): kind is IrEventKind {
  return typeof kind === "string" && IR_EVENT_KINDS.has(kind as IrEventKind);
}

export function isSafeLedgerId(value: unknown): value is string {
  return typeof value === "string" && SAFE_LEDGER_ID_RE.test(value) && !FORBIDDEN_LEDGER_IDS.has(value);
}

export function isSafeElementId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ELEMENT_ID_RE.test(value) && !FORBIDDEN_LEDGER_IDS.has(value);
}

export function isSafeEventId(value: unknown): value is string {
  return typeof value === "string" && SAFE_EVENT_ID_RE.test(value) && !FORBIDDEN_LEDGER_IDS.has(value);
}

function isSafeTombstoneTarget(value: unknown, prefix: "el_tomb:" | "el_restored:"): boolean {
  return typeof value === "string" &&
    value.startsWith(prefix) &&
    value.length > prefix.length &&
    value.length <= 2048 &&
    !/[\0\r\n]/.test(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function safeVaultPath(value: unknown): value is string {
  return typeof value === "string" && isSafeVaultRelativePath(value);
}

function nonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function validQuote(value: unknown): boolean {
  const quote = record(value);
  return !!quote && typeof quote.exact === "string" &&
    typeof quote.prefix === "string" && typeof quote.suffix === "string";
}

function validPosition(value: unknown): boolean {
  const position = record(value);
  return !!position && nonNegativeInteger(position.start) &&
    nonNegativeInteger(position.end) && position.end >= position.start;
}

function validSelection(value: unknown): boolean {
  return Array.isArray(value) && value.length === 4 && value.every(nonNegativeInteger);
}

export function isValidNormalizedRect(value: unknown): value is NormalizedRect {
  const rect = record(value);
  return !!rect && ["x", "y", "w", "h"].every((key) => finite(rect[key])) &&
    (rect.x as number) >= 0 && (rect.y as number) >= 0 &&
    (rect.w as number) > 0 && (rect.h as number) > 0 &&
    (rect.x as number) + (rect.w as number) <= 1 &&
    (rect.y as number) + (rect.h as number) <= 1;
}

function validPdfSegment(value: unknown): boolean {
  const segment = record(value);
  return !!segment && Number.isInteger(segment.page) && (segment.page as number) >= 1 &&
    validSelection(segment.selection);
}

function validPdfRegionSegment(value: unknown): boolean {
  const seg = record(value);
  return !!seg && Number.isInteger(seg.page) && (seg.page as number) >= 1 &&
    isValidNormalizedRect(seg.rect);
}

function validPdf(value: unknown): boolean {
  const pdf = record(value);
  return !!pdf && Number.isInteger(pdf.page) && (pdf.page as number) >= 1 &&
    validSelection(pdf.selection) &&
    (pdf.segments === undefined || (Array.isArray(pdf.segments) && pdf.segments.every(validPdfSegment))) &&
    (pdf.rect === undefined || isValidNormalizedRect(pdf.rect)) &&
    (pdf.rects === undefined || (Array.isArray(pdf.rects) && pdf.rects.every(validPdfRegionSegment)));
}

function validAnchorSpan(value: unknown): boolean {
  const span = record(value);
  return !!span && validQuote(span.quote) &&
    (span.position === undefined || validPosition(span.position));
}

function validMedia(value: unknown): boolean {
  const media = record(value);
  if (!media) return false;
  if (!nonEmptyString(media.mediaPathOrUrl)) return false;
  if (!finite(media.startSec) || (media.startSec as number) < 0) return false;
  if (!finite(media.resumeSec) || (media.resumeSec as number) < 0) return false;
  if (
    media.stopSec !== undefined &&
    (!finite(media.stopSec) || (media.stopSec as number) <= (media.startSec as number))
  ) {
    return false;
  }
  return true;
}

function validAnchor(value: unknown): boolean {
  const anchor = record(value);
  return !!anchor && safeVaultPath(anchor.sourcePath) && validQuote(anchor.quote) &&
    (anchor.position === undefined || validPosition(anchor.position)) &&
    (anchor.blockId === undefined || nonEmptyString(anchor.blockId)) &&
    (anchor.spans === undefined || (Array.isArray(anchor.spans) && anchor.spans.every(validAnchorSpan))) &&
    (anchor.pdf === undefined || validPdf(anchor.pdf)) &&
    (anchor.media === undefined || validMedia(anchor.media));
}

const MAX_DATE_EPOCH_MS = 8.64e15;

export function validCard(value: unknown): boolean {
  const card = record(value);
  return !!card && ["due", "stability", "difficulty", "elapsedDays", "scheduledDays", "reps", "lapses", "state"]
    .every((key) => finite(card[key])) &&
    Math.abs(card.due as number) <= MAX_DATE_EPOCH_MS &&
    (card.stability as number) >= 0 &&
    ["elapsedDays", "scheduledDays", "reps", "lapses", "state"].every((key) => nonNegativeInteger(card[key])) &&
    (card.state as number) <= 3 &&
    (card.learningSteps === undefined || nonNegativeInteger(card.learningSteps)) &&
    (card.lastReview === undefined || (finite(card.lastReview) && Math.abs(card.lastReview as number) <= MAX_DATE_EPOCH_MS));
}

function validSchedule(value: unknown): boolean {
  const schedule = record(value);
  return !!schedule && finite(schedule.due) && finite(schedule.interval) && finite(schedule.aFactor);
}

const MAX_REFERENCE_FIELD_CHARS = 2_048;

function validReference(value: unknown): value is ReferenceMetadata {
  const ref = record(value);
  if (!ref) return false;
  const keys = ["title", "author", "date", "source", "link", "email", "comment"];
  return keys.every(
    (k) =>
      ref[k] === undefined ||
      (typeof ref[k] === "string" && (ref[k] as string).length <= MAX_REFERENCE_FIELD_CHARS),
  );
}

const CAPTURE_PROVENANCE_SURFACES = new Set<CaptureProvenanceSurface>([
  "markdown-source",
  "markdown-live-preview",
  "markdown-reading",
  "review-body",
  "review-source-context",
  "pdf-text",
  "pdf-region",
  "rendered-external",
  "mobile-touch",
  "manual-recovery",
]);

const CAPTURE_PROVENANCE_STRENGTHS = new Set<CaptureProvenanceStrength>([
  "exact",
  "contextual",
  "source-identified",
  "snapshot-only",
]);

const CAPTURE_PROVENANCE_REASONS = new Set<CaptureProvenanceReason>([
  "ambiguous-source",
  "generated-content",
  "transclusion-unresolved",
  "selection-collapsed",
  "pdf-ocr",
  "external-view",
  "mapping-exhausted",
]);

function validCaptureProvenance(value: unknown): value is CaptureProvenance {
  const cp = record(value);
  if (!cp) return false;
  if (
    typeof cp.surface !== "string" ||
    !CAPTURE_PROVENANCE_SURFACES.has(cp.surface as CaptureProvenanceSurface)
  ) {
    return false;
  }
  if (
    typeof cp.strength !== "string" ||
    !CAPTURE_PROVENANCE_STRENGTHS.has(cp.strength as CaptureProvenanceStrength)
  ) {
    return false;
  }
  if (
    cp.reason !== undefined &&
    (typeof cp.reason !== "string" ||
      !CAPTURE_PROVENANCE_REASONS.has(cp.reason as CaptureProvenanceReason))
  ) {
    return false;
  }
  if (cp.sourcePath !== undefined && !safeVaultPath(cp.sourcePath)) {
    return false;
  }
  if (
    cp.pdfPageHint !== undefined &&
    (!Number.isInteger(cp.pdfPageHint) || (cp.pdfPageHint as number) < 1)
  ) {
    return false;
  }
  return true;
}

export function validElement(value: unknown): value is IrElement {
  const element = record(value);
  return !!element && isSafeElementId(element.id) &&
    (element.type === "topic" || element.type === "extract" || element.type === "item") &&
    finite(element.priority) && (element.priority as number) >= PRIORITY_MIN &&
    (element.priority as number) <= PRIORITY_MAX &&
    (element.parentId === null || isSafeElementId(element.parentId)) &&
    typeof element.dismissed === "boolean" && finite(element.created) &&
    typeof element.text === "string" &&
    (element.anchorState === "ok" || element.anchorState === "needs-reanchor" || element.anchorState === "detached") &&
    (element.anchor === undefined || validAnchor(element.anchor)) &&
    (element.captureProvenance === undefined || validCaptureProvenance(element.captureProvenance)) &&
    (element.notePath === undefined || safeVaultPath(element.notePath)) &&
    (element.card === undefined || validCard(element.card)) &&
    (element.schedule === undefined || validSchedule(element.schedule)) &&
    (element.schedulerOverride === undefined || nonEmptyString(element.schedulerOverride)) &&
    (element.conceptId === undefined || nonEmptyString(element.conceptId)) &&
    (element.reference === undefined || validReference(element.reference));
}

function validPriorityPlacement(value: unknown): value is PriorityPlacement {
  const placement = record(value);
  return !!placement && finite(placement.requestedPriority) &&
    placement.requestedPriority >= PRIORITY_MIN && placement.requestedPriority <= PRIORITY_MAX &&
    (placement.beforeId === undefined || nonEmptyString(placement.beforeId)) &&
    (placement.afterId === undefined || nonEmptyString(placement.afterId));
}

export function validateIrEvent(value: unknown): string | null {
  const event = record(value);
  if (!event) return "event must be an object";
  if (typeof event.id !== "string" || !event.id) return "id must be a non-empty string";
  if (!isSafeEventId(event.id)) return "id must be a safe ledger identifier";
  if (!finite(event.ts)) return "ts must be finite";
  if (!Number.isInteger(event.lamport) || (event.lamport as number) < 0) return "lamport must be a non-negative integer";
  if (typeof event.device !== "string" || !event.device) return "device must be a non-empty string";
  if (!isSafeLedgerId(event.device)) return "device must be a safe ledger identifier";
  if (!IR_EVENT_KINDS.has(event.kind as IrEventKind)) return "kind is unsupported";
  if (typeof event.target !== "string" || !event.target) return "target must be a non-empty string";
  const targetValid =
    isSafeElementId(event.target) ||
    (event.kind === "source-tombstoned" && isSafeTombstoneTarget(event.target, "el_tomb:")) ||
    (event.kind === "source-restored" && isSafeTombstoneTarget(event.target, "el_restored:"));
  if (!targetValid) return "target must be a safe ledger identifier";
  const payload = record(event.payload);
  if (!payload) return "payload must be an object";

  switch (event.kind as IrEventKind) {
    case "element-created":
      return validElement(payload.element) && payload.element.id === event.target &&
        (payload.placement === undefined || validPriorityPlacement(payload.placement))
        ? null : "element-created payload is invalid";
    case "priority-set":
      return finite(payload.priority) &&
        (payload.placement === undefined || validPriorityPlacement(payload.placement))
        ? null : "priority payload is invalid";
    case "dismiss-set": return typeof payload.dismissed === "boolean" ? null : "dismissed must be boolean";
    case "graded":
      if (!validCard(payload.card)) return "card is invalid";
      if (
        payload.smGrade !== undefined &&
        (!Number.isInteger(payload.smGrade) || (payload.smGrade as number) < 0 || (payload.smGrade as number) > 5)
      ) {
        return "smGrade must be an integer in 0..5";
      }
      return payload.placement === undefined || validPriorityPlacement(payload.placement)
        ? null : "placement is invalid";
    case "grade-undone": return typeof payload.eventId === "string" && payload.eventId ? null : "eventId is required";
    case "card-reset":
      return (payload.card === undefined || validCard(payload.card)) &&
        (payload.schedule === undefined || validSchedule(payload.schedule))
        ? null : "card-reset payload is invalid";
    case "topic-advanced": return validSchedule(payload.schedule) ? null : "schedule is invalid";
    case "mercy-postponed": return finite(payload.newDue) &&
      (payload.card === undefined || validCard(payload.card)) &&
      (payload.schedule === undefined || validSchedule(payload.schedule))
      ? null : "newDue or schedule replacement is invalid";
    case "mercy-undone":
      return nonEmptyString(payload.batchId) &&
        (payload.operation === "complete" || finite(payload.newDue))
        ? null
        : "batchId and newDue are required";
    case "reparented": return payload.parentId === null || isSafeElementId(payload.parentId) ? null : "parentId is invalid";
    case "promoted": return safeVaultPath(payload.notePath) ? null : "notePath must be a safe vault-relative path";
    case "source-tombstoned": {
      const tombstone = record(payload.tombstone);
      return tombstone && safeVaultPath(tombstone.path) && typeof tombstone.title === "string" && finite(tombstone.deletedAt)
        ? null : "tombstone is invalid";
    }
    case "source-restored": return safeVaultPath(payload.path) ? null : "path must be a safe vault-relative path";
    case "source-renamed":
      return safeVaultPath(payload.oldPath) && safeVaultPath(payload.newPath)
        ? null : "rename paths must be safe vault-relative paths";
    case "text-edited": return typeof payload.text === "string" ? null : "text is required";
    case "anchor-repaired": return validAnchor(payload.anchor) ? null : "anchor is required";
    case "anchor-needs-reanchor": return null;
    case "media-resumed": return finite(payload.resumeSec) && (payload.resumeSec as number) >= 0 ? null : "resumeSec must be >= 0";
    case "metadata-set":
      return (payload.conceptId === undefined || payload.conceptId === null || nonEmptyString(payload.conceptId)) &&
        (payload.reference === undefined || payload.reference === null || validReference(payload.reference))
        ? null
        : "metadata-set payload is invalid";
    default: return null;
  }
}

/**
 * Forward-compatible shard/archive validator for cross-version sync:
 * known event kinds undergo full strict payload validation, while unknown
 * future event kinds from a newer plugin version pass if their envelope
 * (`id`, `ts`, `lamport`, `device`, `kind`, `target`, `payload`) is well-formed.
 */
export function validateIrEventForRead(value: unknown): {
  issue: string | null;
  unknownKind?: string;
} {
  const event = record(value);
  if (!event) return { issue: "event must be an object" };
  if (isKnownIrEventKind(event.kind)) {
    return { issue: validateIrEvent(value) };
  }
  if (typeof event.id !== "string" || !event.id || !isSafeEventId(event.id)) {
    return { issue: "id must be a safe ledger identifier" };
  }
  if (!finite(event.ts)) return { issue: "ts must be finite" };
  if (!Number.isInteger(event.lamport) || (event.lamport as number) < 0) {
    return { issue: "lamport must be a non-negative integer" };
  }
  if (typeof event.device !== "string" || !event.device || !isSafeLedgerId(event.device)) {
    return { issue: "device must be a safe ledger identifier" };
  }
  if (
    typeof event.kind !== "string" ||
    !SAFE_FUTURE_KIND_RE.test(event.kind) ||
    FORBIDDEN_LEDGER_IDS.has(event.kind)
  ) {
    return { issue: "kind is unsupported" };
  }
  const targetValid =
    isSafeElementId(event.target) ||
    isSafeTombstoneTarget(event.target, "el_tomb:") ||
    isSafeTombstoneTarget(event.target, "el_restored:");
  if (!targetValid) return { issue: "target must be a safe ledger identifier" };
  if (!record(event.payload)) return { issue: "payload must be an object" };
  return { issue: null, unknownKind: event.kind };
}

/** True for the events the fold must never discard on compaction. */
export function isReviewEvent(kind: IrEventKind): boolean {
  // grade-undone references a graded event by id. If we drop the graded
  // event during compaction, the undone reference is harmless (the fold
  // just doesn't find it). If we keep the graded but drop the undone, we'd
  // resurrect a graded the user explicitly retracted — so keep both.
  return (
    kind === "graded" ||
    kind === "grade-undone" ||
    kind === "card-reset" ||
    kind === "topic-advanced"
  );
}

// --- Construction ---------------------------------------------------------

export interface NewElementInput {
  id: ElementId;
  type: IrType;
  priority: number;
  parentId?: ElementId | null;
  text?: string;
  anchor?: Anchor;
  notePath?: string;
  now?: number;
}

/** A new element with safe defaults. Schedule/card are attached by callers. */
export function newElement(input: NewElementInput): IrElement {
  return {
    id: input.id,
    type: input.type,
    priority: clampPriority(input.priority),
    parentId: input.parentId ?? null,
    dismissed: false,
    created: input.now ?? Date.now(),
    text: input.text ?? "",
    anchor: input.anchor,
    anchorState: input.anchor ? "ok" : "ok",
    notePath: input.notePath,
  };
}
