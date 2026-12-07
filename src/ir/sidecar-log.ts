/**
 * Append-only per-device sidecar event log (`.ir/sidecar-log/<device>.jsonl`).
 *
 * Keeps bookmarks, concept groups, active drill/neural queues, session
 * snapshots, daily auto-postpone markers, and imported SM-20 baselines out of
 * shared whole-file `.json` overwrites so multi-device sync merges per-key in
 * deterministic `(lamport, id)` code-unit order without polluting the element
 * event stream (`IrLedger.loadEvents()`).
 *
 * Pure module: no Obsidian or filesystem imports.
 */

import { newEventId, type DeviceId, type ElementId } from "./ids";
import { diagnostics } from "./diagnostics";
import {
  compareCodeUnit,
  compareEventOrder,
  FORBIDDEN_LEDGER_IDS,
  isSafeEventId,
  isSafeLedgerId,
  SAFE_ELEMENT_ID_RE,
  SAFE_FUTURE_KIND_RE,
} from "./model";
import type { Bookmark, BookmarkMap } from "./bookmark";
import {
  createEmptyConceptRegistry,
  normalizeConceptRegistry,
  upsertConceptGroup,
  type ConceptGroup,
  type ConceptRegistryState,
} from "./concepts-references";
import { parseDrillState, type DrillState } from "./drill";
import { parseNeuralQueueState, type NeuralQueueState } from "./neural";
import { parseSessionSnapshot, type SessionSnapshot } from "./session-snapshot";
import type { Sm20MatrixSnapshot } from "./sm20-matrix";

export type SidecarEventKind =
  | "bookmark-set"
  | "bookmark-cleared"
  | "concept-upserted"
  | "concept-deleted"
  | "drill-set"
  | "neural-set"
  | "session-set"
  | "auto-postpone-set"
  | "sm20-baseline-set";

export interface SidecarEvent {
  id: string;
  ts: number;
  lamport: number;
  device: DeviceId;
  kind: SidecarEventKind;
  key: string;
  payload: Record<string, unknown>;
}

export interface Sm20BaselineRecord {
  baseline: Sm20MatrixSnapshot;
  cursorEventId: string | null;
}

export interface FoldedSidecars {
  bookmarks: BookmarkMap;
  concepts: ConceptRegistryState;
  drill: DrillState | null;
  hasDrillEvent: boolean;
  neural: NeuralQueueState | null;
  hasNeuralEvent: boolean;
  session: SessionSnapshot | null;
  hasSessionEvent: boolean;
  autoPostpone: { dayKey: string; batchId: string } | null;
  hasAutoPostponeEvent: boolean;
  sm20Baseline: Sm20BaselineRecord | null;
  maxLamport: number;
}

const SIDECAR_KINDS = new Set<SidecarEventKind>([
  "bookmark-set",
  "bookmark-cleared",
  "concept-upserted",
  "concept-deleted",
  "drill-set",
  "neural-set",
  "session-set",
  "auto-postpone-set",
  "sm20-baseline-set",
]);

export function isKnownSidecarEventKind(kind: unknown): kind is SidecarEventKind {
  return typeof kind === "string" && SIDECAR_KINDS.has(kind as SidecarEventKind);
}

const warnedSidecarKinds = new Set<string>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isSafeSidecarKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 2048 &&
    !FORBIDDEN_LEDGER_IDS.has(value) &&
    !/[\0\r\n]/.test(value)
  );
}

export function isValidBookmark(value: unknown): value is Bookmark {
  if (!isRecord(value)) return false;
  if (
    typeof value.elementId !== "string" ||
    !SAFE_ELEMENT_ID_RE.test(value.elementId) ||
    FORBIDDEN_LEDGER_IDS.has(value.elementId)
  ) {
    return false;
  }
  if (
    !isFiniteNumber(value.line) ||
    !isFiniteNumber(value.ch) ||
    !isFiniteNumber(value.scrollTop) ||
    !isFiniteNumber(value.updatedAt)
  ) {
    return false;
  }
  if (value.progress !== undefined && !isFiniteNumber(value.progress)) return false;
  if (value.page !== undefined && (!Number.isInteger(value.page) || (value.page as number) < 1)) {
    return false;
  }
  return true;
}

export function validateSidecarEvent(raw: unknown): string | null {
  if (!isRecord(raw)) return "sidecar event must be an object";
  if (!isSafeEventId(raw.id)) return "id must be a safe event id";
  if (!isFiniteNumber(raw.ts)) return "ts must be finite";
  if (!Number.isInteger(raw.lamport) || (raw.lamport as number) < 0) {
    return "lamport must be a non-negative integer";
  }
  if (!isSafeLedgerId(raw.device)) return "device must be a safe device id";
  if (!SIDECAR_KINDS.has(raw.kind as SidecarEventKind)) return "unsupported sidecar event kind";
  if (!isSafeSidecarKey(raw.key)) return "key must be a safe sidecar key";
  if (!isRecord(raw.payload)) return "payload must be an object";

  switch (raw.kind as SidecarEventKind) {
    case "bookmark-set":
      return isValidBookmark(raw.payload.bookmark) && raw.payload.bookmark.elementId === raw.key
        ? null
        : "invalid bookmark-set payload";
    case "bookmark-cleared":
      return null;
    case "concept-upserted": {
      if (!isRecord(raw.payload.concept)) return "invalid concept-upserted payload";
      const normalized = normalizeConceptRegistry({ version: 1, concepts: [raw.payload.concept] });
      return normalized.concepts.length === 1 && normalized.concepts[0]!.id === raw.key
        ? null
        : "concept failed normalization";
    }
    case "concept-deleted":
      return null;
    case "drill-set":
      return raw.key === "drill" && parseDrillState(raw.payload.state) !== null
        ? null
        : "invalid drill-set payload";
    case "neural-set":
      return raw.key === "neural" && parseNeuralQueueState(raw.payload.state) !== null
        ? null
        : "invalid neural-set payload";
    case "session-set":
      return raw.key === "session" &&
        (raw.payload.snapshot === null || parseSessionSnapshot(raw.payload.snapshot) !== null)
        ? null
        : "invalid session-set payload";
    case "auto-postpone-set": {
      const m = raw.payload.marker;
      return raw.key === "auto-postpone" &&
        isRecord(m) &&
        typeof m.dayKey === "string" &&
        m.dayKey.length > 0 &&
        m.dayKey.length <= 64 &&
        typeof m.batchId === "string" &&
        m.batchId.length > 0 &&
        m.batchId.length <= 256
        ? null
        : "invalid auto-postpone-set payload";
    }
    case "sm20-baseline-set":
      return raw.key === "sm20-baseline" &&
        isRecord(raw.payload.baseline) &&
        (raw.payload.cursorEventId === null ||
          raw.payload.cursorEventId === undefined ||
          typeof raw.payload.cursorEventId === "string")
        ? null
        : "invalid sm20-baseline-set payload";
  }
}

export function validateSidecarEventForRead(raw: unknown): {
  issue: string | null;
  unknownKind?: string;
} {
  if (!isRecord(raw)) return { issue: "sidecar event must be an object" };
  if (isKnownSidecarEventKind(raw.kind)) {
    return { issue: validateSidecarEvent(raw) };
  }
  if (!isSafeEventId(raw.id)) return { issue: "id must be a safe event id" };
  if (!isFiniteNumber(raw.ts)) return { issue: "ts must be finite" };
  if (!Number.isInteger(raw.lamport) || (raw.lamport as number) < 0) {
    return { issue: "lamport must be a non-negative integer" };
  }
  if (!isSafeLedgerId(raw.device)) return { issue: "device must be a safe device id" };
  if (
    typeof raw.kind !== "string" ||
    !SAFE_FUTURE_KIND_RE.test(raw.kind) ||
    FORBIDDEN_LEDGER_IDS.has(raw.kind)
  ) {
    return { issue: "unsupported sidecar event kind" };
  }
  if (!isSafeSidecarKey(raw.key)) return { issue: "key must be a safe sidecar key" };
  if (!isRecord(raw.payload)) return { issue: "payload must be an object" };
  return { issue: null, unknownKind: raw.kind };
}

export function parseSidecarJsonl(path: string, content: string): SidecarEvent[] {
  const out: SidecarEvent[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    const isFinalUnterminated = i === lines.length - 1 && !content.endsWith("\n");
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const { issue, unknownKind } = validateSidecarEventForRead(parsed);
      if (issue) {
        throw new Error(issue);
      }
      if (unknownKind) {
        const warnKey = `${path}:${unknownKind}`;
        if (!warnedSidecarKinds.has(warnKey)) {
          warnedSidecarKinds.add(warnKey);
          diagnostics.warn(
            "sidecar-log",
            `Skipping unknown future sidecar event kind "${unknownKind}" in ${path}; update Incremental Reading to apply it.`,
          );
        }
      }
      out.push(parsed as SidecarEvent);
    } catch (err) {
      if (isFinalUnterminated && err instanceof SyntaxError) {
        // Recover validated prefix when a crash interrupted the final append.
        break;
      }
      throw new Error(
        `IrLedger: invalid sidecar JSONL in ${path} at line ${i + 1}: ${(err as Error).message}`,
      );
    }
  }
  return out;
}

function sortBookmarkKeys(map: BookmarkMap): BookmarkMap {
  const sorted: BookmarkMap = {};
  for (const key of Object.keys(map).sort(compareCodeUnit)) {
    if (FORBIDDEN_LEDGER_IDS.has(key)) continue;
    sorted[key] = map[key]!;
  }
  return sorted;
}

export function foldSidecarEvents(
  events: readonly SidecarEvent[],
  base?: Partial<FoldedSidecars>,
): FoldedSidecars {
  const byId = new Map<string, SidecarEvent>();
  for (const ev of events) {
    if (!byId.has(ev.id)) byId.set(ev.id, ev);
  }
  const sorted = [...byId.values()].sort(compareEventOrder);

  const bookmarks: BookmarkMap = { ...(base?.bookmarks ?? {}) };
  let concepts: ConceptRegistryState = base?.concepts
    ? normalizeConceptRegistry(base.concepts)
    : createEmptyConceptRegistry();
  let drill: DrillState | null = base?.drill ?? null;
  let hasDrillEvent = base?.hasDrillEvent ?? false;
  let neural: NeuralQueueState | null = base?.neural ?? null;
  let hasNeuralEvent = base?.hasNeuralEvent ?? false;
  let session: SessionSnapshot | null = base?.session ?? null;
  let hasSessionEvent = base?.hasSessionEvent ?? false;
  let autoPostpone: { dayKey: string; batchId: string } | null = base?.autoPostpone ?? null;
  let hasAutoPostponeEvent = base?.hasAutoPostponeEvent ?? false;
  let sm20Baseline: Sm20BaselineRecord | null = base?.sm20Baseline ?? null;
  let maxLamport = base?.maxLamport ?? 0;

  for (const ev of sorted) {
    if (ev.lamport > maxLamport) maxLamport = ev.lamport;
    if (!isKnownSidecarEventKind(ev.kind)) continue;
    switch (ev.kind) {
      case "bookmark-set": {
        const b = ev.payload.bookmark as Bookmark;
        bookmarks[ev.key] = {
          elementId: b.elementId as ElementId,
          line: b.line,
          ch: b.ch,
          scrollTop: b.scrollTop,
          updatedAt: b.updatedAt,
          ...(b.progress !== undefined ? { progress: b.progress } : {}),
          ...(b.page !== undefined ? { page: b.page } : {}),
        };
        break;
      }
      case "bookmark-cleared": {
        delete bookmarks[ev.key];
        break;
      }
      case "concept-upserted": {
        const group = ev.payload.concept as ConceptGroup;
        concepts = upsertConceptGroup(concepts, group);
        break;
      }
      case "concept-deleted": {
        concepts = {
          version: 1,
          concepts: concepts.concepts.filter((c) => c.id !== ev.key),
        };
        break;
      }
      case "drill-set": {
        const parsed = parseDrillState(ev.payload.state);
        if (parsed) {
          drill = parsed;
          hasDrillEvent = true;
        }
        break;
      }
      case "neural-set": {
        const parsed = parseNeuralQueueState(ev.payload.state);
        if (parsed) {
          neural = parsed;
          hasNeuralEvent = true;
        }
        break;
      }
      case "session-set": {
        session =
          ev.payload.snapshot === null
            ? null
            : parseSessionSnapshot(ev.payload.snapshot);
        hasSessionEvent = true;
        break;
      }
      case "auto-postpone-set": {
        const m = ev.payload.marker as { dayKey: string; batchId: string };
        autoPostpone = { dayKey: m.dayKey, batchId: m.batchId };
        hasAutoPostponeEvent = true;
        break;
      }
      case "sm20-baseline-set": {
        sm20Baseline = {
          baseline: ev.payload.baseline as Sm20MatrixSnapshot,
          cursorEventId:
            typeof ev.payload.cursorEventId === "string" ? ev.payload.cursorEventId : null,
        };
        break;
      }
    }
  }

  return {
    bookmarks: sortBookmarkKeys(bookmarks),
    concepts,
    drill,
    hasDrillEvent,
    neural,
    hasNeuralEvent,
    session,
    hasSessionEvent,
    autoPostpone,
    hasAutoPostponeEvent,
    sm20Baseline,
    maxLamport,
  };
}

function sameBookmark(a: Bookmark | undefined, b: Bookmark | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.elementId === b.elementId &&
    a.line === b.line &&
    a.ch === b.ch &&
    a.scrollTop === b.scrollTop &&
    a.updatedAt === b.updatedAt &&
    a.progress === b.progress &&
    a.page === b.page
  );
}

export function diffBookmarkEvents(
  prev: BookmarkMap,
  next: BookmarkMap,
  meta: { ts: number; startLamport: number; device: DeviceId },
): SidecarEvent[] {
  const out: SidecarEvent[] = [];
  let lamport = meta.startLamport;

  const allKeys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const sortedKeys = [...allKeys].sort(compareCodeUnit);
  for (const key of sortedKeys) {
    if (FORBIDDEN_LEDGER_IDS.has(key)) continue;
    const before = prev[key];
    const after = next[key];
    if (after && isValidBookmark(after)) {
      if (!sameBookmark(before, after)) {
        out.push({
          id: newEventId(),
          ts: meta.ts,
          lamport: lamport++,
          device: meta.device,
          kind: "bookmark-set",
          key,
          payload: { bookmark: after },
        });
      }
    } else if (before && !after) {
      out.push({
        id: newEventId(),
        ts: meta.ts,
        lamport: lamport++,
        device: meta.device,
        kind: "bookmark-cleared",
        key,
        payload: {},
      });
    }
  }
  return out;
}

function sameConcept(a: ConceptGroup | undefined, b: ConceptGroup | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.name === b.name &&
    (a.rootElementId ?? null) === (b.rootElementId ?? null) &&
    a.targetFolder === b.targetFolder &&
    a.defaultPriority === b.defaultPriority &&
    a.topicTemplate === b.topicTemplate &&
    a.itemTemplate === b.itemTemplate &&
    a.updatedAt === b.updatedAt
  );
}

export function diffConceptEvents(
  prev: ConceptRegistryState,
  next: ConceptRegistryState,
  meta: { ts: number; startLamport: number; device: DeviceId },
): SidecarEvent[] {
  const cleanPrev = normalizeConceptRegistry(prev);
  const cleanNext = normalizeConceptRegistry(next);
  const prevById = new Map(cleanPrev.concepts.map((c) => [c.id, c] as const));
  const nextById = new Map(cleanNext.concepts.map((c) => [c.id, c] as const));

  const out: SidecarEvent[] = [];
  let lamport = meta.startLamport;
  for (const after of cleanNext.concepts) {
    const before = prevById.get(after.id);
    if (!sameConcept(before, after)) {
      out.push({
        id: newEventId(),
        ts: meta.ts,
        lamport: lamport++,
        device: meta.device,
        kind: "concept-upserted",
        key: after.id,
        payload: { concept: after },
      });
    }
  }
  const deletedIds = [...prevById.keys()]
    .filter((id) => !nextById.has(id))
    .sort(compareCodeUnit);
  for (const id of deletedIds) {
    out.push({
      id: newEventId(),
      ts: meta.ts,
      lamport: lamport++,
      device: meta.device,
      kind: "concept-deleted",
      key: id,
      payload: {},
    });
  }
  return out;
}

function sidecarSlotKey(ev: SidecarEvent): string {
  switch (ev.kind) {
    case "bookmark-set":
    case "bookmark-cleared":
      return `bookmark:${ev.key}`;
    case "concept-upserted":
    case "concept-deleted":
      return `concept:${ev.key}`;
    default:
      return `${ev.kind}:${ev.key}`;
  }
}

/**
 * Compacts a single device's sidecar log shard by keeping only the latest
 * event per `(family, key)` in `(lamport, id)` order.
 */
export function compactSidecarShard(events: readonly SidecarEvent[]): SidecarEvent[] {
  const winners = new Map<string, SidecarEvent>();
  for (const ev of events) {
    const slot = sidecarSlotKey(ev);
    const prev = winners.get(slot);
    if (!prev || compareEventOrder(ev, prev) > 0) {
      winners.set(slot, ev);
    }
  }
  return [...winners.values()].sort(compareEventOrder);
}
