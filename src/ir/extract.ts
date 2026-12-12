import { newElement, clampPriority } from "./model";
import type { IrElement, IrEvent, PdfSelector, PriorityPlacement, ReadSchedule } from "./model";
import type { ElementId, EventId, DeviceId } from "./ids";
import { stripExtractMarks } from "./frontmatter-body";

export interface ExtractInput {
  sourcePath: string;
  /**
   * Note body the offsets are taken against. Decoration-only highlights
   * (DESIGN §Q3) mean the source body is no longer mutated on extract, so
   * `slice(selStart, selEnd)` against this text is exactly what the user
   * highlighted and exactly what the anchor's `quote.exact` records.
   */
  sourceText: string;
  selStart: number;
  selEnd: number;
  parentId: ElementId;
  priority: number;
  elementId: ElementId;
  eventId: EventId;
  device: DeviceId;
  lamport: number;
  now: number;
  contextLen?: number;
  /** When set, the extract enters the reading queue (same as a migrated extract note). */
  schedule?: ReadSchedule;
  /**
   * Stored text override. Multi-selection extracts (Ctrl + select) anchor
   * on their first span but carry every span joined in `text`; the anchor
   * still records only the first slice so relocation stays byte-exact.
   */
  textOverride?: string;
  /**
   * Every span of a multi-selection, `selStart`/`selEnd` included, in the
   * order the user made them. Each is recorded on the anchor so all of them
   * relocate and paint, not just the first.
   */
  spans?: ReadonlyArray<{ start: number; end: number }>;
  placement?: PriorityPlacement;
}

function safeContextPrefix(text: string, selStart: number, contextLen: number): string {
  let from = Math.max(0, selStart - contextLen);
  if (from > 0) {
    const code = text.charCodeAt(from);
    if (code >= 0xdc00 && code <= 0xdfff) from += 1;
  }
  return text.slice(from, selStart);
}

function safeContextSuffix(text: string, selEnd: number, contextLen: number): string {
  let to = Math.min(text.length, selEnd + contextLen);
  if (to < text.length && to > selEnd) {
    const prevCode = text.charCodeAt(to - 1);
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) to -= 1;
  }
  return text.slice(selEnd, to);
}

export function buildExtractEvent(input: ExtractInput): IrEvent {
  const contextLen = input.contextLen ?? 64;
  // Legacy notes can still hold `<mark class="ir-extract-source">` chrome
  // from before §Q3, so the stored `text` strips it; `quote.exact` keeps
  // the raw slice so the anchor resolver matches the on-disk body byte for
  // byte (resolver does exact string compare, not normalize).
  const rawSlice = input.sourceText.slice(input.selStart, input.selEnd);
  const text =
    input.textOverride !== undefined
      ? input.textOverride
      : stripExtractMarks(rawSlice);
  const prefix = safeContextPrefix(input.sourceText, input.selStart, contextLen);
  const suffix = safeContextSuffix(input.sourceText, input.selEnd, contextLen);

  const quoteAt = (start: number, end: number) => ({
    exact: input.sourceText.slice(start, end),
    prefix: safeContextPrefix(input.sourceText, start, contextLen),
    suffix: safeContextSuffix(input.sourceText, end, contextLen),
  });

  const extraSpans = (input.spans ?? []).filter((s) => s.end > s.start);
  const anchor = {
    sourcePath: input.sourcePath,
    quote: {
      exact: rawSlice,
      prefix,
      suffix,
    },
    position: { start: input.selStart, end: input.selEnd },
    ...(extraSpans.length > 1
      ? {
          spans: extraSpans.map((s) => ({
            quote: quoteAt(s.start, s.end),
            position: { start: s.start, end: s.end },
          })),
        }
      : {}),
  };

  const element: IrElement = {
    ...newElement({
      id: input.elementId,
      type: "extract",
      priority: clampPriority(input.priority),
      parentId: input.parentId,
      now: input.now,
    }),
    text,
    anchor,
    ...(input.schedule ? { schedule: input.schedule } : {}),
  };

  return {
    id: input.eventId,
    ts: input.now,
    lamport: input.lamport,
    device: input.device,
    kind: "element-created",
    target: input.elementId,
    payload: { element, ...(input.placement ? { placement: input.placement } : {}) },
  };
}

export interface PdfExtractInput {
  sourcePath: string;
  text: string;
  pdf: PdfSelector;
  parentId: ElementId;
  priority: number;
  elementId: ElementId;
  eventId: EventId;
  device: DeviceId;
  lamport: number;
  now: number;
  prefix?: string;
  suffix?: string;
  schedule?: ReadSchedule;
  placement?: PriorityPlacement;
}

/**
 * Anchored extract from a PDF text selection. No markdown body offsets —
 * the locator is `anchor.pdf` (page + Obsidian selection tuple). `quote.exact`
 * is the verbatim selected text so review still has a payload if the PDF
 * is later missing. Prefix/suffix are optional; v1 often leaves them empty
 * because the text layer does not give cheap page-wide context.
 */
export function buildPdfExtractEvent(input: PdfExtractInput): IrEvent {
  const text = input.text.trim();
  const anchor = {
    sourcePath: input.sourcePath,
    quote: {
      exact: text,
      prefix: input.prefix ?? "",
      suffix: input.suffix ?? "",
    },
    pdf: {
      page: input.pdf.page,
      selection: input.pdf.selection,
      ...(input.pdf.segments && input.pdf.segments.length > 0
        ? { segments: input.pdf.segments }
        : {}),
      ...(input.pdf.rect ? { rect: input.pdf.rect } : {}),
      ...(input.pdf.rects && input.pdf.rects.length > 0
        ? { rects: input.pdf.rects }
        : {}),
    },
  };

  const element: IrElement = {
    ...newElement({
      id: input.elementId,
      type: "extract",
      priority: clampPriority(input.priority),
      parentId: input.parentId,
      now: input.now,
    }),
    text,
    anchor,
    ...(input.schedule ? { schedule: input.schedule } : {}),
  };

  return {
    id: input.eventId,
    ts: input.now,
    lamport: input.lamport,
    device: input.device,
    kind: "element-created",
    target: input.elementId,
    payload: { element, ...(input.placement ? { placement: input.placement } : {}) },
  };
}

export function buildPromoteEvent(args: {
  elementId: ElementId;
  notePath: string;
  eventId: EventId;
  device: DeviceId;
  lamport: number;
  now: number;
}): IrEvent {
  return {
    id: args.eventId,
    ts: args.now,
    lamport: args.lamport,
    device: args.device,
    kind: "promoted",
    target: args.elementId,
    payload: { notePath: args.notePath },
  };
}

/**
 * Edit the stored text of an existing element. The anchor's `quote.exact`
 * and `position` are intentionally left untouched: those exist so the
 * source span can be re-located if the parent note moves, and rewriting
 * them would amount to silently re-pointing the anchor.
 */
export function buildTextEditedEvent(args: {
  elementId: ElementId;
  text: string;
  eventId: EventId;
  device: DeviceId;
  lamport: number;
  now: number;
}): IrEvent {
  return {
    id: args.eventId,
    ts: args.now,
    lamport: args.lamport,
    device: args.device,
    kind: "text-edited",
    target: args.elementId,
    payload: { text: args.text },
  };
}
