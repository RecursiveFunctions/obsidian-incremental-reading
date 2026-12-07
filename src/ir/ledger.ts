/**
 * The ledger module.
 *
 * This module implements the append-only event log ledger with persistence
 * through the injected VaultFs interface. It provides methods for initializing
 * the ledger, managing device IDs, appending events, and loading the current
 * state of the log.
 *
 * No Obsidian API, no node fs/path, all IO via the injected VaultFs.
 */

import {
  foldFrom,
  foldIntermediate,
  finalizeFold,
  emptyFoldIntermediate,
  serializeFoldIntermediate,
  deserializeFoldIntermediate,
  findLastUndoableGrade,
  compact,
  type LogState,
  type FoldIntermediate,
  type SerializedFoldIntermediate,
} from "./log";
import {
  applyPriorityPlacementsBatch,
  applyPriorityPlacementsWithMeta,
  collectionSortOrder,
} from "./relative-priority";
import { newDeviceId, newEventId, type DeviceId, type ElementId } from "./ids";
import { diagnostics } from "./diagnostics";
import {
  compareCodeUnit,
  compareEventOrder,
  FORBIDDEN_LEDGER_IDS,
  isKnownIrEventKind,
  isReviewEvent,
  isSafeElementId,
  isSafeLedgerId,
  validateIrEvent,
  validateIrEventForRead,
  type IrElement,
  type IrEvent,
} from "./model";
import {
  compactSidecarShard,
  diffBookmarkEvents,
  diffConceptEvents,
  foldSidecarEvents,
  parseSidecarJsonl,
  type FoldedSidecars,
  type SidecarEvent,
  type Sm20BaselineRecord,
} from "./sidecar-log";
import type { BookmarkMap } from "./bookmark";
import { parseSessionSnapshot, type SessionSnapshot } from "./session-snapshot";
import { parseDailyPriorityAnalytics, type DailyPriorityAnalytics } from "./priority-analytics";
import {
  emptyDrillState,
  normalizeDrillState,
  parseDrillState,
  type DrillState,
} from "./drill";
import {
  createNeuralQueueState,
  normalizeNeuralQueueState,
  parseNeuralQueueState,
  type NeuralQueueState,
} from "./neural";
import type { Sm20MatrixSnapshot } from "./sm20-matrix";
import {
  createEmptyConceptRegistry,
  normalizeConceptRegistry,
  type ConceptRegistryState,
} from "./concepts-references";

// Fixed paths (constants in the module)
export const META = ".ir/meta.json";
export const DEVICE = ".ir/device.json";
export const LOGDIR = ".ir/log";
export const SNAPSHOT = ".ir/snapshot.jsonl";
export const RHISTDIR = ".ir/review-history";
export const COMPACTIONDIR = ".ir/compaction";
export const SIDECARLOGDIR = ".ir/sidecar-log";
export const STATEDIR = ".ir/state";
export const TOMBSTONES = ".ir/tombstones.json";
export const BOOKMARKS = ".ir/bookmarks.json";
export const SESSION = ".ir/session.json";
export const AUTO_POSTPONE = ".ir/auto-postpone.json";
export const ANALYTICS_DIR = ".ir/analytics";
export const MIGRATION_LOG = `${LOGDIR}/dev_mig_ir_store.jsonl`;

/** `unmigrated`: `.ir/meta.json` exists but `migration: "complete"` was never committed. */
export type LedgerStatus = "absent" | "unmigrated" | "migrated" | "reset";

interface LedgerMetaV1 {
  schemaVersion: 1;
  migration?: "complete";
  reset?: "inert";
  generation?: string;
}

export interface Sm20MatrixFileV1 {
  schemaVersion: 2 | 3 | 4;
  matrix: Sm20MatrixSnapshot;
  baseline?: Sm20MatrixSnapshot;
  baselineCursorEventId?: string | null;
  headEventId: string | null;
  eventCount: number;
  fastSignature?: string;
}

interface LedgerPaths {
  base: string;
  logDir: string;
  sidecarLogDir: string;
  migrationLog: string;
  snapshot: string;
  reviewHistoryDir: string;
  compactionDir: string;
  checkpointDir: string;
  bookmarks: string;
  drill: string;
  neural: string;
  sm20Matrix: string;
  concepts: string;
  session: string;
  autoPostpone: string;
}

/**
 * The hot read path's result. `state` is what `load()` returns; the other
 * fields exist so callers do not have to re-read the full event history to
 * answer "what is the next lamport", "where did each due last move", or
 * "what arrived recently".
 */
export interface LedgerView {
  state: LogState;
  /** Highest lamport the ledger knows; new events must exceed it. */
  maxLamport: number;
  /** Last due-changing event per element (status bar's `postponed` count). */
  lastDueChange: Map<ElementId, IrEvent["kind"]>;
  /** Timestamps of all `element-created` events across checkpoint + live shards. */
  createdTimestamps: number[];
  /** Events the checkpoint does not cover — the live shards. */
  recentEvents: IrEvent[];
  /**
   * Event ids covered by the fold checkpoint, mapped to their digests, when a
   * checkpoint exists. Lets callers detect id collisions with archived
   * history that `recentEvents` no longer carries (#133).
   */
  coveredEventDigests?: ReadonlyMap<string, string>;
  /**
   * Every ElementId ever seen across checkpoint + live shards (retained even
   * after `element-deleted`), preventing recreated notes from reusing archived IDs.
   */
  coveredElementIds: ReadonlySet<ElementId>;
}

const CHECKPOINT_SCHEMA = 3;
/** A fold checkpoint is only worth its file once the history is non-trivial. */
const CHECKPOINT_MIN_EVENTS = 250;
const MAX_SIDECAR_JSON_CHARS = 8 * 1024 * 1024;
const MAX_SHARD_JSONL_CHARS = 64 * 1024 * 1024;
const MAX_CHECKPOINT_CHARS = 32 * 1024 * 1024;
const SIDECAR_COMPACT_MIN_EVENTS = 250;

interface CheckpointView {
  seq: number;
  watermark: number;
  covered: ReadonlyMap<string, string>;
  intermediate: FoldIntermediate;
  baseOrder?: readonly ElementId[];
  basePlacementCount?: number;
  usedLengthFallback?: boolean;
  baseElementIds?: ReadonlySet<ElementId>;
}

interface CachedCheckpointEntry {
  generation: string | null;
  seq: number;
  payload: CheckpointPayloadV1;
  covered: Map<string, string>;
  baseIntermediate: FoldIntermediate;
  baseOrder: ElementId[];
  usedLengthFallback: boolean;
  baseElementIds: Set<ElementId>;
}

interface CheckpointPayloadV1 {
  watermark: number;
  covered: Array<[string, string]>;
  state: SerializedFoldIntermediate;
  createdAt: number;
}

interface CheckpointFileV1 {
  schemaVersion: number;
  generation: string | null;
  deviceId: string;
  seq: number;
  digest: string;
  payload: CheckpointPayloadV1;
}

/** Two independent FNV-1a passes: 64 bits is enough to detect corruption. */
function digest64(value: string): string {
  let a = 2166136261;
  let b = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    a ^= code;
    a = Math.imul(a, 16777619);
    b ^= code;
    b = Math.imul(b, 16777619);
    b ^= b >>> 13;
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

const eventDigestMemo = new WeakMap<IrEvent, string>();

function eventDigest(event: IrEvent): string {
  const hit = eventDigestMemo.get(event);
  if (hit !== undefined) return hit;
  const computed = digest64(deterministicJsonStringify(event));
  eventDigestMemo.set(event, computed);
  return computed;
}

function cloneFoldIntermediateFast(src: FoldIntermediate): FoldIntermediate {
  const elements = new Map<ElementId, IrElement>();
  for (const [id, el] of src.elements) {
    elements.set(id, { ...el });
  }
  const tombstones = new Map(src.tombstones);
  const dueChange = new Map(src.dueChange);
  return {
    elements,
    tombstones,
    placements: src.placements.slice(),
    undone: new Set(src.undone),
    dueChange,
    createdTimestamps: src.createdTimestamps.slice(),
    seenElementIds: new Set(src.seenElementIds),
  };
}

function buildCachedCheckpointEntry(
  generation: string | null,
  seq: number,
  payload: CheckpointPayloadV1,
): CachedCheckpointEntry {
  const covered = new Map<string, string>();
  for (const entry of payload.covered) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new Error("IrLedger: invalid checkpoint coverage entry");
    }
    covered.set(String(entry[0]), String(entry[1]));
  }
  const baseIntermediate = deserializeFoldIntermediate(payload.state);
  const { order: baseOrder, usedLengthFallback } = applyPriorityPlacementsWithMeta(
    collectionSortOrder(baseIntermediate.elements.values()),
    baseIntermediate.placements,
    (id) => baseIntermediate.elements.has(id),
  );
  const baseElementIds = new Set<ElementId>(baseIntermediate.elements.keys());
  return {
    generation,
    seq,
    payload,
    covered,
    baseIntermediate,
    baseOrder,
    usedLengthFallback,
    baseElementIds,
  };
}

function checkpointViewFromCache(entry: CachedCheckpointEntry): CheckpointView {
  return {
    seq: entry.seq,
    watermark: entry.payload.watermark,
    covered: entry.covered,
    intermediate: cloneFoldIntermediateFast(entry.baseIntermediate),
    baseOrder: entry.baseOrder,
    basePlacementCount: entry.baseIntermediate.placements.length,
    usedLengthFallback: entry.usedLengthFallback,
    baseElementIds: entry.baseElementIds,
  };
}

function emptyLedgerView(): LedgerView {
  return {
    state: finalizeFold(emptyFoldIntermediate()),
    maxLamport: 0,
    lastDueChange: new Map(),
    createdTimestamps: [],
    recentEvents: [],
    coveredElementIds: new Set(),
  };
}

function viewFromIntermediate(
  intermediate: FoldIntermediate,
  watermark: number,
  recentEvents: IrEvent[],
  coveredEventDigests?: ReadonlyMap<string, string>,
  precomputedOrder?: readonly ElementId[],
): LedgerView {
  const lastDueChange = new Map<ElementId, IrEvent["kind"]>();
  for (const [id, record] of intermediate.dueChange) lastDueChange.set(id, record.kind);
  let maxLamport = watermark;
  for (const event of recentEvents) if (event.lamport > maxLamport) maxLamport = event.lamport;
  return {
    state: finalizeFold(intermediate, precomputedOrder),
    maxLamport,
    lastDueChange,
    createdTimestamps: intermediate.createdTimestamps,
    recentEvents,
    coveredEventDigests,
    coveredElementIds: intermediate.seenElementIds,
  };
}

export interface VaultFs {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  append(path: string, data: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  /** Whole-file delete; required when calling {@link IrLedger.reconcile}. */
  remove?(path: string): Promise<void>;
  /** Optional bulk writer that deduplicates ancestor directory checks across many new files. */
  writeBatch?(
    entries: ReadonlyArray<{ path: string; data: string }>,
  ): Promise<Array<{ path: string; error: unknown }>>;
}

export interface BookmarkLoadResult {
  ok: boolean;
  bookmarks: BookmarkMap;
}

/** Recursively sort object keys so JSON.stringify is stable across key insertion order. */
function sortKeysDeep(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  const o = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(o).sort()) {
    sorted[k] = sortKeysDeep(o[k]);
  }
  return sorted;
}

/** Strip undefined via JSON, sort keys recursively, then stringify (deterministic bytes). */
function deterministicJsonStringify(value: unknown): string {
  const normalized = JSON.parse(JSON.stringify(value)) as unknown;
  return JSON.stringify(sortKeysDeep(normalized));
}

function assertSameEvents(context: string, expected: readonly IrEvent[], actual: readonly IrEvent[]): void {
  const expectedById = new Map<string, string>();
  for (const event of expected) {
    const bytes = deterministicJsonStringify(event);
    const prior = expectedById.get(event.id);
    if (prior !== undefined && prior !== bytes) {
      throw new Error(`${context}: conflicting expected event id ${event.id}`);
    }
    expectedById.set(event.id, bytes);
  }
  const actualById = new Map<string, string>();
  for (const event of actual) {
    const bytes = deterministicJsonStringify(event);
    const prior = actualById.get(event.id);
    if (prior !== undefined) {
      throw new Error(`${context}: duplicate persisted event id ${event.id}`);
    }
    actualById.set(event.id, bytes);
  }
  if (expectedById.size !== actualById.size) {
    throw new Error(`${context}: persisted event count mismatch`);
  }
  for (const [id, bytes] of expectedById) {
    if (actualById.get(id) !== bytes) {
      throw new Error(`${context}: persisted event mismatch for ${id}`);
    }
  }
}

function assertSameEventSequence(
  context: string,
  expected: readonly IrEvent[],
  actual: readonly IrEvent[],
): void {
  if (expected.length !== actual.length) {
    throw new Error(`${context}: persisted event count mismatch`);
  }
  for (let index = 0; index < expected.length; index++) {
    if (deterministicJsonStringify(expected[index]) !== deterministicJsonStringify(actual[index])) {
      throw new Error(`${context}: persisted event mismatch at index ${index}`);
    }
  }
}

function assertNoConflictingEvents(
  context: string,
  existing: readonly IrEvent[],
  candidates: readonly IrEvent[],
): void {
  const byId = new Map<string, string>();
  for (const event of existing) {
    const bytes = deterministicJsonStringify(event);
    const prior = byId.get(event.id);
    if (prior !== undefined && prior !== bytes) {
      throw new Error(`${context}: conflicting duplicate event id ${event.id}`);
    }
    byId.set(event.id, bytes);
  }
  for (const event of candidates) {
    const bytes = deterministicJsonStringify(event);
    const prior = byId.get(event.id);
    if (prior !== undefined && prior !== bytes) {
      throw new Error(`${context}: conflicting duplicate event id ${event.id}`);
    }
    byId.set(event.id, bytes);
  }
}

const FORBIDDEN_RECORD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeRecord<T>(raw: unknown): Record<string, T> {
  const out: Record<string, T> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, T>)) {
    if (FORBIDDEN_RECORD_KEYS.has(k)) continue;
    Object.defineProperty(out, k, {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function elementStatePath(id: string): string {
  if (!isSafeElementId(id)) {
    throw new Error(`IrLedger: unsafe element id "${id}"`);
  }
  return `${STATEDIR}/${id}.json`;
}

/** If `fullPath` is `${STATEDIR}/<id>.json`, return `<id>`; otherwise null. */
function parseElementStateId(fullPath: string): ElementId | null {
  const prefix = STATEDIR.endsWith("/") ? STATEDIR : `${STATEDIR}/`;
  if (!fullPath.startsWith(prefix)) {
    return null;
  }
  const base = fullPath.slice(prefix.length);
  if (base.includes("/")) {
    return null;
  }
  if (!base.endsWith(".json")) {
    return null;
  }
  return base.slice(0, -".json".length) as ElementId;
}

export interface StoreOptions {
  conflict?: "conservative" | "clock-order";
  /** Vault-local device id loaded synchronously from Obsidian localStorage. */
  deviceId?: string | null;
}

export interface LedgerInitOptions {
  hostname?: string;
  localDeviceId?: string | null;
  onPersistLocalDeviceId?: (id: DeviceId) => void;
}

export interface BookmarkLoadResult {
  ok: boolean;
  bookmarks: BookmarkMap;
}

export class IrLedger {
  private fs: VaultFs;
  private opts: StoreOptions;
  private deviceId?: DeviceId;
  private generation?: string;
  private readyBarrier?: () => Promise<void>;
  private lastBookmarkSnapshot?: BookmarkMap;
  private lastConceptSnapshot?: ConceptRegistryState;
  private pendingShardRepairs = new Map<
    string,
    { archivePath: string; body: string; events: IrEvent[] }
  >();
  private shardAccessTail: Promise<void> = Promise.resolve();
  /**
   * Element ids whose state file we've already tried (and failed) to write
   * this session. Reconcile retries every pass otherwise, which spams the
   * console with the same ENAMETOOLONG warning on every extract / grade /
   * status-bar refresh. Dedupe lets the first failure surface clearly and
   * keeps subsequent passes quiet.
   */
  private writeFailureLogged = new Set<string>();
  /** One bootstrap attempt per session, so a failed write cannot loop. */
  private checkpointAttempted = false;
  /** Parsed checkpoint payload, keyed by generation+seq (see readCheckpoint). */
  private checkpointCache?: CachedCheckpointEntry;
  /** Per-shard append-incremental JSONL parse cache (bounded to <= 64 paths). */
  private shardParseCache = new Map<string, { raw: string; events: IrEvent[] }>();

  constructor(fs: VaultFs, opts?: StoreOptions) {
    this.fs = fs;
    this.opts = opts || {};
    if (opts?.deviceId && isSafeLedgerId(opts.deviceId)) {
      this.deviceId = opts.deviceId as DeviceId;
    }
  }

  /**
   * Delay externally initiated writes until the plugin's asynchronous ledger
   * initialization has selected and committed its generation. Migration code
   * itself does not append through this gate, so the barrier cannot deadlock
   * the generation commit it is waiting for.
   */
  setReadyBarrier(barrier: () => Promise<void>): void {
    this.readyBarrier = barrier;
  }

  private warnedUnknownEventKinds = new Set<string>();

  private async awaitReady(): Promise<void> {
    if (this.readyBarrier) await this.readyBarrier();
  }

  private async withShardAccess<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.shardAccessTail;
    let release!: () => void;
    this.shardAccessTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  /**
   * Initialize the ledger. Optional `hostname` opts in to the per-host device
   * registry (DESIGN §Q2 fix): `.ir/device.json` becomes a `{devices:{host:id}}`
   * map so each physical Obsidian install gets its own id and its own log
   * shard, even though the file itself rides Obsidian Sync. Without a
   * hostname the caller uses the single-`deviceId` device file shape (tests
   * and non-Obsidian harnesses).
   */
  async init(opts?: LedgerInitOptions): Promise<void> {
    if (!(await this.fs.exists(META))) {
      await this.fs.write(META, JSON.stringify({ schemaVersion: 1 }));
    }
    await this.initDevice(opts);
  }

  async status(): Promise<LedgerStatus> {
    if (!(await this.fs.exists(META))) return "absent";
    const raw = await this.fs.read(META);
    if (raw.length > MAX_SIDECAR_JSON_CHARS) throw new Error("IrLedger: meta.json exceeds size cap");
    const meta = this.parseMeta(raw);
    this.generation = meta.generation;
    if (meta.reset === "inert") return "reset";
    if (meta.migration === "complete") return "migrated";
    return "unmigrated";
  }

  async initDevice(opts?: LedgerInitOptions): Promise<void> {
    if (opts?.localDeviceId && isSafeLedgerId(opts.localDeviceId)) {
      const id = opts.localDeviceId as DeviceId;
      this.deviceId = id;
      if (!(await this.fs.exists(DEVICE))) {
        await this.fs.write(DEVICE, JSON.stringify({ devices: { [id]: id } }));
      }
      return;
    }
    if (opts?.hostname) {
      if (opts.hostname === "unknown") {
        // Mobile / Capacitor hosts have no OS hostname: mint a dedicated UUID
        // per physical device rather than colliding on devices["unknown"].
        const id = newDeviceId();
        this.deviceId = id;
        opts.onPersistLocalDeviceId?.(id);
        await this.registerNamedDeviceEntry(id, id);
        return;
      }
      const id = await this.resolvePerHostDeviceId(opts.hostname);
      this.deviceId = id;
      opts.onPersistLocalDeviceId?.(id);
      return;
    }
    if (!(await this.fs.exists(DEVICE))) {
      const id = this.deviceId ?? newDeviceId();
      await this.fs.write(DEVICE, JSON.stringify({ deviceId: id }));
      this.deviceId = id;
      opts?.onPersistLocalDeviceId?.(id);
    } else if (!this.deviceId) {
      const raw = await this.fs.read(DEVICE);
      if (raw.length <= MAX_SIDECAR_JSON_CHARS) {
        try {
          const parsed = JSON.parse(raw) as { deviceId?: string; devices?: Record<string, string> };
          if (isSafeLedgerId(parsed.deviceId)) {
            this.deviceId = parsed.deviceId as DeviceId;
          }
        } catch {
          // Handled by getDeviceId fallback if needed.
        }
      }
    }
  }

  async commitMigration(events: readonly IrEvent[]): Promise<void> {
    const generation = newDeviceId();
    const migrationLog = this.pathsFor(generation).migrationLog;
    const body = events.map((event) => JSON.stringify(event) + "\n").join("");
    await this.fs.write(migrationLog, body);
    const persisted = this.parseJsonl(migrationLog, await this.fs.read(migrationLog));
    assertSameEvents("IrLedger.commitMigration", events, persisted);
    await this.fs.write(
      META,
      JSON.stringify({ schemaVersion: 1, migration: "complete", generation } satisfies LedgerMetaV1),
    );
    this.generation = generation;
  }

  async markReset(): Promise<void> {
    const generation = newDeviceId();
    await this.fs.write(
      META,
      JSON.stringify({ schemaVersion: 1, reset: "inert", generation } satisfies LedgerMetaV1),
    );
    this.generation = generation;
  }

  private parseMeta(content: string): LedgerMetaV1 {
    const value = JSON.parse(content) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("IrLedger: invalid meta.json");
    }
    const meta = value as Record<string, unknown>;
    if (meta.schemaVersion !== 1) {
      throw new Error(`IrLedger: unsupported schema version ${String(meta.schemaVersion)}`);
    }
    if (meta.migration !== undefined && meta.migration !== "complete") {
      throw new Error("IrLedger: invalid migration status");
    }
    if (meta.reset !== undefined && meta.reset !== "inert") {
      throw new Error("IrLedger: invalid reset status");
    }
    if (meta.generation !== undefined && !isSafeLedgerId(meta.generation)) {
      throw new Error("IrLedger: invalid generation");
    }
    return meta as unknown as LedgerMetaV1;
  }

  private pathsFor(generation = this.generation): LedgerPaths {
    const base = generation ? `.ir/generations/${generation}` : ".ir";
    const logDir = `${base}/log`;
    return {
      base,
      logDir,
      sidecarLogDir: `${base}/sidecar-log`,
      migrationLog: `${logDir}/dev_mig_ir_store.jsonl`,
      snapshot: `${base}/snapshot.jsonl`,
      reviewHistoryDir: `${base}/review-history`,
      compactionDir: `${base}/compaction`,
      checkpointDir: `${base}/checkpoint`,
      bookmarks: `${base}/bookmarks.json`,
      drill: `${base}/drill.json`,
      neural: `${base}/neural.json`,
      sm20Matrix: `${base}/sm20-matrix.json`,
      concepts: `${base}/concepts.json`,
      session: generation ? `${base}/session.json` : SESSION,
      autoPostpone: generation ? `${base}/auto-postpone.json` : AUTO_POSTPONE,
    };
  }

  private async paths(): Promise<LedgerPaths> {
    if (this.generation === undefined && await this.fs.exists(META)) {
      this.generation = this.parseMeta(await this.fs.read(META)).generation;
    }
    return this.pathsFor();
  }

  /**
   * Read `.ir/device.json` as the per-host map (or upgrade a single-
   * `{deviceId}` file in place by treating that id as belonging to
   * *this* host — which is correct for the device that originally wrote
   * it, the most likely first-upgrade scenario). Add or read this host's
   * entry, write the file back, and return the id.
   *
   * The file format is intentionally additive: a sync from another device
   * that clobbers our entry just means we'll re-add ourselves on the next
   * load (and our cached `this.deviceId` keeps the in-memory invariant
   * stable for the session). No sync-war data loss.
   */
  private async readDeviceMapSafe(): Promise<{
    devices: Record<string, string>;
    singleId?: DeviceId;
  }> {
    const devices: Record<string, string> = {};
    if (!(await this.fs.exists(DEVICE))) return { devices };
    try {
      const raw = await this.fs.read(DEVICE);
      if (raw.length > MAX_SIDECAR_JSON_CHARS) return { devices };
      const parsed = JSON.parse(raw) as {
        devices?: Record<string, string>;
        deviceId?: string;
      };
      if (parsed.devices && typeof parsed.devices === "object" && !Array.isArray(parsed.devices)) {
        const clean = sanitizeRecord<string>(parsed.devices);
        for (const [host, devId] of Object.entries(clean)) {
          if (isSafeLedgerId(devId)) {
            devices[host] = devId;
          }
        }
        return { devices };
      }
      if (isSafeLedgerId(parsed.deviceId)) {
        return { devices, singleId: parsed.deviceId as DeviceId };
      }
    } catch {
      // Ignore corrupt device registry and rebuild entry safely.
    }
    return { devices };
  }

  private async registerNamedDeviceEntry(key: string, id: DeviceId): Promise<void> {
    if (FORBIDDEN_RECORD_KEYS.has(key)) return;
    const { devices, singleId } = await this.readDeviceMapSafe();
    if (singleId && Object.keys(devices).length === 0) {
      devices[singleId] = singleId;
    }
    if (devices[key] === id) return;
    devices[key] = id;
    await this.fs.write(DEVICE, JSON.stringify({ devices }));
  }

  private async resolvePerHostDeviceId(hostname: string): Promise<DeviceId> {
    const { devices, singleId } = await this.readDeviceMapSafe();
    if (singleId && Object.keys(devices).length === 0 && !FORBIDDEN_RECORD_KEYS.has(hostname)) {
      devices[hostname] = singleId;
    }
    let id = !FORBIDDEN_RECORD_KEYS.has(hostname) ? devices[hostname] : undefined;
    const existed = isSafeLedgerId(id);
    if (!existed) {
      id = newDeviceId();
      if (!FORBIDDEN_RECORD_KEYS.has(hostname)) {
        devices[hostname] = id;
      }
    }
    if (!existed || singleId !== undefined) {
      await this.fs.write(DEVICE, JSON.stringify({ devices }));
    }
    return id as DeviceId;
  }

  async getDeviceId(): Promise<DeviceId> {
    await this.awaitReady();
    if (this.deviceId) {
      return this.deviceId;
    }

    // Fallback for callers that skipped init() (tests, ad-hoc tools). Reads
    // either schema and picks the first safe id it finds.
    const { devices, singleId } = await this.readDeviceMapSafe();
    if (singleId) {
      this.deviceId = singleId;
    } else {
      const first = Object.values(devices).find((v) => isSafeLedgerId(v));
      if (first) this.deviceId = first as DeviceId;
    }
    if (!this.deviceId) {
      throw new Error(
        "IrLedger.getDeviceId: device.json has no readable id; init() never ran.",
      );
    }
    return this.deviceId;
  }

  async schemaVersion(): Promise<number> {
    return this.parseMeta(await this.fs.read(META)).schemaVersion;
  }

  async appendEvent(ev: IrEvent): Promise<void> {
    await this.appendEvents([ev]);
  }

  async appendEvents(events: readonly IrEvent[]): Promise<{
    landedIds: string[];
    alreadyPresentIds: string[];
  }> {
    await this.awaitReady();
    for (const event of events) {
      const issue = validateIrEvent(event);
      if (issue) throw new Error(`IrLedger.appendEvents: ${issue}`);
    }
    assertNoConflictingEvents("IrLedger.appendEvents batch", [], events);
    const result = await this.withShardAccess(async () => {
      const existingById = await this.loadEventIndexWithoutShardLock(events);
      const pending = events.filter((event) => !existingById.has(event.id));
      const alreadyPresentIds = events
        .filter((event) => existingById.has(event.id))
        .map((event) => event.id);
      if (pending.length === 0) {
        return { landedIds: [], alreadyPresentIds };
      }
      const deviceId = await this.getDeviceId();
      const { logDir } = await this.paths();
      const shardPath = `${logDir}/${deviceId}.jsonl`;
      const pendingRepair = this.pendingShardRepairs.get(shardPath);
      if (pendingRepair) {
        await this.persistShardRepair(shardPath, pendingRepair);
      }
      await this.fs.append(
        shardPath,
        pending.map((event) => JSON.stringify(event) + "\n").join(""),
      );
      if (diagnostics.enabled) {
        for (const event of pending) {
          diagnostics.debug(
            "ledger",
            `append ${event.kind} target=${event.target}`,
          );
        }
      }
      return { landedIds: pending.map((event) => event.id), alreadyPresentIds };
    });

    // DESIGN Q2.3: compaction runs at plugin load and after a sync-fold,
    // never mid-review, so appends never trigger it here.
    return result;
  }

  private async persistShardRepair(
    path: string,
    repair: { archivePath: string; body: string; events: IrEvent[] },
  ): Promise<void> {
    // Preserve the complete validated prefix in a verified transaction archive
    // before touching the live shard. If the replacement itself tears, the
    // archive still carries post-compaction events that older archives lack.
    if (await this.fs.exists(repair.archivePath)) {
      const archived = this.parseJsonl(
        repair.archivePath,
        await this.fs.read(repair.archivePath),
      );
      assertSameEventSequence("IrLedger torn-shard repair archive", repair.events, archived);
    } else {
      await this.fs.write(repair.archivePath, repair.body);
      const archived = this.parseJsonl(
        repair.archivePath,
        await this.fs.read(repair.archivePath),
      );
      assertSameEventSequence("IrLedger torn-shard repair archive", repair.events, archived);
    }

    await this.fs.write(path, repair.body);
    const persisted = this.parseJsonl(path, await this.fs.read(path));
    assertSameEventSequence("IrLedger torn-shard repair", repair.events, persisted);
    this.pendingShardRepairs.delete(path);
  }

  private parseJsonlLines(path: string, content: string, lineOffset = 0): IrEvent[] {
    const out: IrEvent[] = [];
    const lines = content.split("\n");

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]!;
      const trimmedLine = line.trim();
      if (trimmedLine) {
        try {
          const event = JSON.parse(trimmedLine) as unknown;
          const { issue, unknownKind } = validateIrEventForRead(event);
          if (issue) throw new Error(issue);
          if (unknownKind) {
            const warnKey = `${path}:${unknownKind}`;
            if (!this.warnedUnknownEventKinds.has(warnKey)) {
              this.warnedUnknownEventKinds.add(warnKey);
              diagnostics.warn(
                "ledger",
                `Skipping unknown future event kind "${unknownKind}" in ${path}; update Incremental Reading to apply it.`,
              );
            }
          }
          out.push(event as IrEvent);
        } catch (error) {
          throw new Error(`IrLedger: invalid JSONL in ${path} at line ${lineOffset + index + 1}: ${(error as Error).message}`);
        }
      }
    }
    return out;
  }

  private parseJsonl(path: string, content: string): IrEvent[] {
    const isCacheableShard = path.includes("/log/") || path.startsWith(".ir/log/");
    if (isCacheableShard) {
      const cached = this.shardParseCache.get(path);
      if (cached) {
        if (cached.raw === content) {
          return cached.events.slice();
        }
        if (
          cached.raw.length > 0 &&
          cached.raw.endsWith("\n") &&
          content.length > cached.raw.length &&
          content.startsWith(cached.raw)
        ) {
          let priorNewlines = 0;
          for (let i = 0; i < cached.raw.length; i += 1) {
            if (cached.raw.charCodeAt(i) === 10) priorNewlines += 1;
          }
          const suffixEvents = this.parseJsonlLines(
            path,
            content.slice(cached.raw.length),
            priorNewlines,
          );
          const combined = [...cached.events, ...suffixEvents];
          this.shardParseCache.set(path, { raw: content, events: combined });
          return combined.slice();
        }
      }
    }

    const parsed = this.parseJsonlLines(path, content, 0);
    if (isCacheableShard) {
      if (this.shardParseCache.size >= 64 && !this.shardParseCache.has(path)) {
        const oldestKey = this.shardParseCache.keys().next().value;
        if (oldestKey !== undefined) this.shardParseCache.delete(oldestKey);
      }
      this.shardParseCache.set(path, { raw: content, events: parsed });
      return parsed.slice();
    }
    return parsed;
  }

  /**
   * Return the strictly validated prefix of a live shard only when its final
   * record is an interrupted JSON object write. Compaction archives are
   * complete transaction records, so they can cover the lost suffix; they do
   * not authorize accepting any other malformed shard content.
   */
  private parseRecoverableTornJsonlTail(path: string, content: string): IrEvent[] | null {
    if (content.endsWith("\n")) return null;

    const tailStart = content.lastIndexOf("\n") + 1;
    const tail = content.slice(tailStart);
    if (!tail.trimStart().startsWith("{")) return null;

    // Parse every preceding line normally so malformed middle records and
    // schema-invalid records remain fail-closed with their original location.
    const prefix = this.parseJsonl(path, content.slice(0, tailStart));
    try {
      JSON.parse(tail);
      return null; // A complete JSON value must still pass normal validation.
    } catch (error) {
      if (!(error instanceof SyntaxError)) return null;
      const position = /position (\d+)/.exec(error.message);
      // V8 gives some incomplete lexical tokens (for example `1e`, `-`, and
      // `\\u00`) a specific error rather than “unexpected end”. They are torn
      // only when its parser reached the end of this final physical record.
      // A reported position before EOF is malformed content, even if V8 calls
      // the token “unterminated”.
      const errorPosition = position === null ? null : Number(position[1]);
      const endsAtTailEnd = errorPosition === tail.length;
      const endsWithoutPosition = errorPosition === null && /unexpected end/i.test(error.message);
      return endsAtTailEnd || endsWithoutPosition ? prefix : null;
    }
  }

  /**
   * Read all events from the snapshot + every device shard. Same scan
   * `load()` performs; exposed so callers that need the raw stream (stats,
   * deletion args, history exports) don't have to reach into private state.
   */
  async loadEvents(): Promise<IrEvent[]> {
    return this.withShardAccess(() => this.loadEventsWithoutShardLock());
  }

  private async readMetaForLoad(): Promise<{ reset: boolean }> {
    if (await this.fs.exists(META)) {
      const meta = this.parseMeta(await this.fs.read(META));
      this.generation = meta.generation;
      if (meta.reset === "inert") return { reset: true };
    }
    return { reset: false };
  }

  /**
   * Read every event in the active generation.
   *
   * `includeArchives: false` is the hot path: a fold checkpoint stands in for
   * the compacted-away archives, and re-reading them on every load is exactly
   * the cost compaction exists to remove. The full stream (archives included)
   * stays available for history consumers (`loadEvents`, stats, optimizer).
   */
  private async collectEventsWithoutShardLock(
    includeArchives: boolean,
    opts?: { skipMigrationLog?: boolean },
  ): Promise<IrEvent[]> {
    if ((await this.readMetaForLoad()).reset) return [];
    const paths = this.pathsFor();
    const events: IrEvent[] = [];

    if (await this.fs.exists(paths.snapshot)) {
      const snapContent = await this.fs.read(paths.snapshot);
      events.push(...this.parseJsonl(paths.snapshot, snapContent));
    }

    const archiveEntries: Array<{ path: string; events: IrEvent[] }> = [];
    if (includeArchives) {
      for (const archive of await this.fs.list(paths.compactionDir)) {
        const raw = await this.fs.read(archive);
        if (raw.length > MAX_SHARD_JSONL_CHARS) {
          throw new Error(`IrLedger: archive ${archive} exceeds size cap`);
        }
        const archiveEvents = this.parseJsonl(archive, raw);
        archiveEntries.push({ path: archive, events: archiveEvents });
        events.push(...archiveEvents);
      }
      for (const rhist of await this.fs.list(paths.reviewHistoryDir)) {
        const raw = await this.fs.read(rhist);
        if (raw.length > MAX_SHARD_JSONL_CHARS) {
          throw new Error(`IrLedger: review-history ${rhist} exceeds size cap`);
        }
        events.push(...this.parseJsonl(rhist, raw));
      }
    }

    const shards = await this.fs.list(paths.logDir);
    for (const shard of shards) {
      // The migration log is written once per generation and the first
      // checkpoint always folds it; skipping it is exact, not a guess.
      if (opts?.skipMigrationLog && shard === paths.migrationLog) continue;
      const content = await this.fs.read(shard);
      try {
        events.push(...this.parseJsonl(shard, content));
      } catch (error) {
        // Torn-shard recovery needs the transaction archive as proof, so the
        // fast path defers to the archive-reading rebuild instead of guessing.
        if (!includeArchives) throw error;
        const shardName = shard.slice(shard.lastIndexOf("/") + 1).replace(/\.jsonl$/, "");
        const hasRecoveryArchive = archiveEntries.some(({ path: archive, events: archiveEvents }) => {
          const archiveName = archive.slice(archive.lastIndexOf("/") + 1);
          const transactionId = archiveEvents.map((event) => event.id).sort().join("_");
          const expectedArchiveName = `${shardName}-${hashString(transactionId)}.jsonl`;
          return archiveName === expectedArchiveName;
        });
        if (!hasRecoveryArchive) throw error;

        const recoveredPrefix = this.parseRecoverableTornJsonlTail(shard, content);
        if (recoveredPrefix === null) throw error;
        // Validate against snapshots, archives, and earlier shards before any
        // repair write. Otherwise a forged/conflicting prefix could overwrite
        // the archive that proves the conflict and appear valid on next load.
        assertNoConflictingEvents("IrLedger torn-shard recovery", events, recoveredPrefix);
        if (shardName === this.deviceId) {
          const transactionId = recoveredPrefix.map((event) => event.id).sort().join("_");
          const repair = {
            archivePath:
              `${paths.compactionDir}/${shardName}-${hashString(transactionId)}.jsonl`,
            body: recoveredPrefix.map((event) => JSON.stringify(event) + "\n").join(""),
            events: recoveredPrefix,
          };
          this.pendingShardRepairs.set(shard, repair);
          try {
            await this.persistShardRepair(shard, repair);
          } catch (repairError) {
            console.warn(
              `Incremental Reading: could not persist torn-shard repair for ${shard}; ` +
                "the next append will retry before writing",
              repairError,
            );
          }
        }
        events.push(...recoveredPrefix);
        console.warn(
          `Incremental Reading: recovered validated prefix of ${shard}; discarded a torn final JSONL line`,
        );
      }
    }

    const byId = new Map<string, IrEvent>();
    for (const event of events) {
      const prior = byId.get(event.id);
      if (prior && deterministicJsonStringify(prior) !== deterministicJsonStringify(event)) {
        throw new Error(`IrLedger: conflicting duplicate event id ${event.id}`);
      }
      byId.set(event.id, event);
    }
    return [...byId.values()];
  }

  private loadEventsWithoutShardLock(): Promise<IrEvent[]> {
    return this.collectEventsWithoutShardLock(true);
  }

  private async listCheckpointFiles(
    paths: LedgerPaths,
    deviceId: DeviceId,
  ): Promise<Array<{ path: string; seq: number }>> {
    let files: string[];
    try {
      files = await this.fs.list(paths.checkpointDir);
    } catch {
      return [];
    }
    const prefix = `${deviceId}-`;
    const out: Array<{ path: string; seq: number }> = [];
    for (const path of files) {
      const name = path.slice(path.lastIndexOf("/") + 1);
      if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
      const seq = Number(name.slice(prefix.length, -".json".length));
      if (Number.isInteger(seq) && seq > 0) out.push({ path, seq });
    }
    return out.sort((a, b) => b.seq - a.seq);
  }

  /**
   * Read this device's newest valid checkpoint. Two slots are kept so a torn
   * write falls back to the previous fold instead of forcing a full rebuild.
   */
  /**
   * Device id for checkpoint paths, without the init barrier: `load()` runs
   * during migration, before that barrier resolves.
   */
  /**
   * Read the permanent repetition/review history stream (`graded`,
   * `grade-undone`, `card-reset`, `topic-advanced`), analogous to SuperMemo 20's
   * `info/RepetitionHistory.dat`. Reads `.ir/review-history/*.jsonl` plus
   * uncompacted review events in live `.ir/log/*.jsonl` shards (and falls back
   * to legacy `.ir/snapshot.jsonl` or unarchived `.ir/compaction/*.jsonl` for
   * devices without a `review-history` file yet).
   */
  async loadReviewHistory(): Promise<IrEvent[]> {
    return this.withShardAccess(() => this.loadReviewHistoryWithoutShardLock());
  }

  private async loadReviewHistoryWithoutShardLock(): Promise<IrEvent[]> {
    if ((await this.readMetaForLoad()).reset) return [];
    const paths = this.pathsFor();
    const byId = new Map<string, IrEvent>();
    const addReviewEvents = (list: readonly IrEvent[]) => {
      for (const ev of list) {
        if (!isReviewEvent(ev.kind)) continue;
        if (!byId.has(ev.id)) byId.set(ev.id, ev);
      }
    };

    if (await this.fs.exists(paths.snapshot)) {
      const raw = await this.fs.read(paths.snapshot);
      if (raw.length <= MAX_SHARD_JSONL_CHARS) {
        addReviewEvents(this.parseJsonl(paths.snapshot, raw));
      }
    }

    const rhistDevices = new Set<string>();
    for (const rhist of await this.fs.list(paths.reviewHistoryDir)) {
      const name = rhist.slice(rhist.lastIndexOf("/") + 1);
      if (name.endsWith(".jsonl")) {
        rhistDevices.add(name.slice(0, -".jsonl".length));
      }
      const raw = await this.fs.read(rhist);
      if (raw.length > MAX_SHARD_JSONL_CHARS) continue;
      addReviewEvents(this.parseJsonl(rhist, raw));
    }

    // Legacy fallback: if any compaction archive belongs to a device before
    // review-history existed (or had 0 review events written yet), scan it.
    for (const archive of await this.fs.list(paths.compactionDir)) {
      const name = archive.slice(archive.lastIndexOf("/") + 1);
      const dashIdx = name.lastIndexOf("-");
      const devPrefix = dashIdx > 0 ? name.slice(0, dashIdx) : "";
      if (devPrefix && rhistDevices.has(devPrefix)) continue;
      const raw = await this.fs.read(archive);
      if (raw.length > MAX_SHARD_JSONL_CHARS) continue;
      addReviewEvents(this.parseJsonl(archive, raw));
    }

    for (const shard of await this.fs.list(paths.logDir)) {
      const raw = await this.fs.read(shard);
      if (raw.length > MAX_SHARD_JSONL_CHARS) continue;
      try {
        addReviewEvents(this.parseJsonl(shard, raw));
      } catch {
        const recovered = this.parseRecoverableTornJsonlTail(shard, raw);
        if (recovered) addReviewEvents(recovered);
      }
    }

    return [...byId.values()].sort(compareEventOrder);
  }

  /**
   * Fast O(live shards) signature of the event log head without reading
   * compacted archives or migration logs when a valid checkpoint exists.
   * Lets `ensureSm20Matrix()` skip full archive scans on cold start.
   */
  async peekFastHeadSignature(): Promise<string | null> {
    await this.awaitReady();
    return this.withShardAccess(async () => {
      if ((await this.readMetaForLoad()).reset) return "reset";
      const checkpoint = await this.readCheckpointWithoutLock();
      if (!checkpoint) return null;
      const paths = this.pathsFor();
      const parts: string[] = [
        `cp:${checkpoint.seq}:${checkpoint.watermark}:${checkpoint.covered.size}`,
      ];
      const shards = (await this.fs.list(paths.logDir)).sort(compareCodeUnit);
      for (const shard of shards) {
        if (shard === paths.migrationLog) continue;
        const raw = await this.fs.read(shard);
        parts.push(`${shard}:${raw.length}:${digest64(raw)}`);
      }
      return digest64(parts.join("|"));
    });
  }

  private async checkpointDeviceId(): Promise<DeviceId | null> {
    if (this.deviceId) return this.deviceId;
    const { singleId } = await this.readDeviceMapSafe();
    if (singleId) {
      this.deviceId = singleId;
      return singleId;
    }
    return null;
  }

  /**
   * Read this device's newest checkpoint.
   *
   * Only the newest slot is consulted. Falling back to an older slot is NOT
   * safe: the shard may already have been pruned against the newer one, so an
   * older checkpoint plus the live shard could silently miss compacted
   * events. A torn newest slot therefore means "rebuild from the archives".
   */
  private async readCheckpointEntryWithoutLock(): Promise<CachedCheckpointEntry | null> {
    const deviceId = await this.checkpointDeviceId();
    if (!deviceId) return null;
    const paths = this.pathsFor();
    const candidate = (await this.listCheckpointFiles(paths, deviceId))[0];
    if (!candidate) return null;
    const cached = this.checkpointCache;
    if (
      cached &&
      cached.seq === candidate.seq &&
      cached.generation === (this.generation ?? null)
    ) {
      return cached;
    }
    try {
      const rawText = await this.fs.read(candidate.path);
      if (rawText.length > MAX_CHECKPOINT_CHARS) return null;
      const raw = JSON.parse(rawText) as Partial<CheckpointFileV1>;
      if (raw.schemaVersion !== CHECKPOINT_SCHEMA) return null;
      if (raw.deviceId !== deviceId) return null;
      if ((raw.generation ?? null) !== (this.generation ?? null)) return null;
      if (raw.seq !== candidate.seq || !raw.payload || typeof raw.digest !== "string") return null;
      if (raw.digest !== digest64(deterministicJsonStringify(raw.payload))) {
        return null;
      }
      const entry = buildCachedCheckpointEntry(
        this.generation ?? null,
        candidate.seq,
        raw.payload,
      );
      this.checkpointCache = entry;
      return entry;
    } catch {
      return null;
    }
  }

  private async readCheckpointWithoutLock(): Promise<CheckpointView | null> {
    const entry = await this.readCheckpointEntryWithoutLock();
    return entry ? checkpointViewFromCache(entry) : null;
  }

  private async writeCheckpointWithoutLock(
    intermediate: FoldIntermediate,
    covered: Map<string, string>,
    watermark: number,
    createdAt: number,
  ): Promise<void> {
    const paths = this.pathsFor();
    const deviceId = await this.checkpointDeviceId();
    if (!deviceId) throw new Error("IrLedger: cannot write a checkpoint without a device id");
    const existing = await this.listCheckpointFiles(paths, deviceId);
    const seq = (existing[0]?.seq ?? 0) + 1;
    const payload: CheckpointPayloadV1 = {
      watermark,
      covered: [...covered.entries()].sort((a, b) => compareCodeUnit(a[0], b[0])),
      state: serializeFoldIntermediate(intermediate),
      createdAt,
    };
    const file: CheckpointFileV1 = {
      schemaVersion: CHECKPOINT_SCHEMA,
      generation: this.generation ?? null,
      deviceId,
      seq,
      digest: digest64(deterministicJsonStringify(payload)),
      payload,
    };
    const path = `${paths.checkpointDir}/${deviceId}-${seq}.json`;
    await this.fs.write(path, deterministicJsonStringify(file));

    const readBack = JSON.parse(await this.fs.read(path)) as CheckpointFileV1;
    if (readBack.digest !== digest64(deterministicJsonStringify(readBack.payload))) {
      throw new Error("IrLedger: checkpoint write did not verify");
    }

    // Keep one previous slot as the crash fallback; drop anything older.
    if (this.fs.remove) {
      for (const stale of existing.slice(1)) await this.fs.remove(stale.path);
    }
    this.checkpointCache = buildCachedCheckpointEntry(
      this.generation ?? null,
      seq,
      payload,
    );
  }

  /**
   * Id → content digest check for incoming events against the checkpoint's
   * read-only coverage map plus the live shards, avoiding cloning the entire
   * checkpoint coverage map (`100k+` entries) on every single grade append.
   */
  private async loadEventIndexWithoutShardLock(
    incoming: readonly IrEvent[],
  ): Promise<ReadonlySet<string>> {
    if ((await this.readMetaForLoad()).reset) return new Set();
    const checkpointEntry = await this.readCheckpointEntryWithoutLock();
    const covered = checkpointEntry?.covered;
    const liveById = new Map<string, string>();
    let events: IrEvent[];
    try {
      events = await this.collectEventsWithoutShardLock(false, {
        skipMigrationLog: checkpointEntry !== null,
      });
    } catch {
      events = await this.loadEventsWithoutShardLock();
    }
    for (const event of events) {
      const digest = eventDigest(event);
      const prior = liveById.get(event.id) ?? covered?.get(event.id);
      if (prior !== undefined && prior !== digest) {
        throw new Error(`IrLedger: conflicting duplicate event id ${event.id}`);
      }
      liveById.set(event.id, digest);
    }
    const existingIds = new Set<string>();
    for (const event of incoming) {
      const prior = liveById.get(event.id) ?? covered?.get(event.id);
      if (prior !== undefined) {
        if (prior !== eventDigest(event)) {
          throw new Error(`IrLedger.appendEvents: conflicting duplicate event id ${event.id}`);
        }
        existingIds.add(event.id);
      }
      liveById.set(event.id, eventDigest(event));
    }
    return existingIds;
  }

  async load(): Promise<LogState> {
    return (await this.loadView()).state;
  }

  /**
   * The hot read path: fold the checkpoint plus the events it does not cover
   * (the live shards), without re-reading compacted archives.
   *
   * `maxLamport` is the watermark new events must exceed; `lastDueChange`
   * feeds the status bar without scanning the full log; `recentEvents` is the
   * uncovered stream (the only events a caller may treat as "new").
   */
  async loadView(): Promise<LedgerView> {
    return this.withShardAccess(() => this.loadViewWithoutShardLock());
  }

  private async loadViewWithoutShardLock(): Promise<LedgerView> {
    if ((await this.readMetaForLoad()).reset) return emptyLedgerView();
    const checkpoint = await this.readCheckpointWithoutLock();
    if (!checkpoint) {
      // Rewrite when a checkpoint exists but failed validation (torn, foreign
      // generation); a first-ever load stays read-only, because compaction is
      // what creates the first checkpoint.
      const deviceId = await this.checkpointDeviceId();
      const hasFiles = deviceId
        ? (await this.listCheckpointFiles(this.pathsFor(), deviceId)).length > 0
        : false;
      return this.rebuildViewWithoutShardLock(hasFiles);
    }
    let events: IrEvent[];
    try {
      events = await this.collectEventsWithoutShardLock(false, { skipMigrationLog: true });
    } catch {
      // A torn shard needs the transaction archive to prove its recovered
      // prefix; rebuild from the full stream instead of guessing here.
      return this.rebuildViewWithoutShardLock(true);
    }

    const uncovered: IrEvent[] = [];
    for (const event of events) {
      const digest = checkpoint.covered.get(event.id);
      if (digest === undefined) {
        uncovered.push(event);
        continue;
      }
      if (digest !== eventDigest(event)) return this.rebuildViewWithoutShardLock(true);
    }

    // A checkpoint covers a lamport prefix. An uncovered event below the
    // watermark would have to be replayed *before* already-folded events, so
    // the only correct response is a full rebuild (unknown future kinds stay
    // uncovered without triggering rebuilds until a newer version knows them).
    for (const event of uncovered) {
      if (isKnownIrEventKind(event.kind) && event.lamport <= checkpoint.watermark) {
        return this.rebuildViewWithoutShardLock(true);
      }
    }

    // An undo of a grade already folded into the checkpoint cannot be applied
    // incrementally (the pre-grade card is gone); rebuild from the archives.
    const uncoveredIds = new Set<string>(uncovered.map((event) => event.id));
    for (const event of uncovered) {
      if (event.kind !== "grade-undone") continue;
      const target = event.payload.eventId as string | undefined;
      if (target && checkpoint.covered.has(target) && !uncoveredIds.has(target)) {
        return this.rebuildViewWithoutShardLock(true);
      }
    }

    foldFrom(checkpoint.intermediate, uncovered, { conflict: this.opts.conflict });

    let precomputedOrder: ElementId[] | undefined;
    if (
      checkpoint.baseOrder &&
      checkpoint.basePlacementCount !== undefined &&
      !checkpoint.usedLengthFallback &&
      checkpoint.baseElementIds
    ) {
      let canExtendBaseOrder = true;
      for (const ev of uncovered) {
        if (!isKnownIrEventKind(ev.kind)) continue;
        if (ev.kind === "element-deleted") {
          canExtendBaseOrder = false;
          break;
        }
        if (ev.kind === "element-created") {
          if (checkpoint.baseElementIds.has(ev.target) || ev.payload.placement === undefined) {
            canExtendBaseOrder = false;
            break;
          }
        }
        if (ev.kind === "priority-set" && ev.payload.placement === undefined) {
          canExtendBaseOrder = false;
          break;
        }
      }
      if (canExtendBaseOrder) {
        const uncoveredPlacements = checkpoint.intermediate.placements.slice(
          checkpoint.basePlacementCount,
        );
        precomputedOrder = applyPriorityPlacementsBatch(
          checkpoint.baseOrder,
          uncoveredPlacements,
          (id) => checkpoint.intermediate.elements.has(id),
        );
      }
    }

    return viewFromIntermediate(
      checkpoint.intermediate,
      checkpoint.watermark,
      uncovered,
      checkpoint.covered,
      precomputedOrder,
    );
  }

  /**
   * Fold the complete stream (archives included) and, when `write` is set,
   * persist a fresh checkpoint covering it. This is the one-time migration
   * cost and the safety valve for reordered or re-synced events.
   */
  private async rebuildViewWithoutShardLock(write: boolean): Promise<LedgerView> {
    const events = await this.loadEventsWithoutShardLock();
    const intermediate = foldIntermediate(events, { conflict: this.opts.conflict });
    let watermark = 0;
    for (const event of events) watermark = Math.max(watermark, event.lamport);
    if (write) {
      const covered = new Map(
        events
          .filter((event) => isKnownIrEventKind(event.kind))
          .map((event) => [event.id, eventDigest(event)] as const),
      );
      await this.writeCheckpointWithoutLock(intermediate, covered, watermark, Date.now());
    }
    return viewFromIntermediate(intermediate, watermark, events);
  }

  async loadSnapshot(): Promise<{
    events: IrEvent[];
    state: LogState;
    coveredEventDigests?: ReadonlyMap<string, string>;
    coveredElementIds: ReadonlySet<ElementId>;
  }> {
    const view = await this.loadView();
    return {
      events: view.recentEvents,
      state: view.state,
      coveredEventDigests: view.coveredEventDigests,
      coveredElementIds: view.coveredElementIds,
    };
  }

  /** Highest lamport in the checkpoint + live shards, plus one. */
  async nextLamport(): Promise<number> {
    await this.awaitReady();
    return this.withShardAccess(async () => {
      if ((await this.readMetaForLoad()).reset) return 1;
      const checkpoint = await this.readCheckpointWithoutLock();
      let max = checkpoint?.watermark ?? 0;
      try {
        const events = await this.collectEventsWithoutShardLock(false, {
          skipMigrationLog: checkpoint !== null,
        });
        for (const event of events) if (event.lamport > max) max = event.lamport;
      } catch {
        const events = await this.loadEventsWithoutShardLock();
        for (const event of events) if (event.lamport > max) max = event.lamport;
      }
      return max + 1;
    });
  }

  /**
   * Build a fold checkpoint once, when the ledger has enough history to make
   * the read worth pruning.
   *
   * Compaction is shard-only by design, so it never sees a migrated
   * collection's history (that lives in the migration log). This is the path
   * that gives those vaults a checkpoint at all. One attempt per session: a
   * failed write must not loop on every load.
   */
  async ensureCheckpoint(now: number): Promise<{ built: boolean; events: number }> {
    await this.awaitReady();
    return this.withShardAccess(async () => {
      if (this.checkpointAttempted) return { built: false, events: 0 };
      this.checkpointAttempted = true;
      if ((await this.readMetaForLoad()).reset) return { built: false, events: 0 };
      if (await this.readCheckpointWithoutLock()) return { built: false, events: 0 };
      const events = await this.loadEventsWithoutShardLock();
      if (events.length < CHECKPOINT_MIN_EVENTS) {
        return { built: false, events: events.length };
      }
      const intermediate = foldIntermediate(events, { conflict: this.opts.conflict });
      const covered = new Map(
        events
          .filter((event) => isKnownIrEventKind(event.kind))
          .map((event) => [event.id, eventDigest(event)] as const),
      );
      let watermark = 0;
      for (const event of events) watermark = Math.max(watermark, event.lamport);
      await this.writeCheckpointWithoutLock(intermediate, covered, watermark, now);
      return { built: true, events: events.length };
    });
  }

  async compactLocalShard(
    now: number,
    policy?: { maxEvents?: number; maxAgeDays?: number },
  ): Promise<{ compacted: boolean; archived: number; dropped: number }> {
    await this.awaitReady();
    return this.withShardAccess(() => this.compactLocalShardWithoutShardLock(now, policy));
  }

  private async compactLocalShardWithoutShardLock(
    now: number,
    policy?: { maxEvents?: number; maxAgeDays?: number },
  ): Promise<{ compacted: boolean; archived: number; dropped: number }> {
    const maxEvents = policy?.maxEvents ?? 250;
    const maxAgeDays = policy?.maxAgeDays ?? 7;
    const dayMs = 86400000;

    const deviceId = await this.getDeviceId();
    const paths = await this.paths();
    const shardPath = `${paths.logDir}/${deviceId}.jsonl`;

    let localEvents: IrEvent[] = [];
    if (await this.fs.exists(shardPath)) {
      const content = await this.fs.read(shardPath);
      localEvents = this.parseJsonl(shardPath, content);
    }

    const ageCutoff = now - maxAgeDays * dayMs;
    let oldestTs = Number.POSITIVE_INFINITY;
    for (let i = 0; i < localEvents.length; i += 1) {
      const ts = localEvents[i]!.ts;
      if (ts < oldestTs) oldestTs = ts;
    }

    if (localEvents.length <= maxEvents && oldestTs >= ageCutoff) {
      return { compacted: false, archived: 0, dropped: 0 };
    }

    const undoable = findLastUndoableGrade(localEvents);
    const unknownFutureEvents = localEvents.filter((e) => !isKnownIrEventKind(e.kind));
    const result = compact(localEvents, now, {
      maxEvents,
      maxAgeDays,
      mustKeep: [...(undoable ? [undoable] : []), ...unknownFutureEvents],
    });

    const compactedAway = [...result.archived, ...result.dropped];
    if (compactedAway.length === 0) {
      await this.compactLocalSidecarShardWithoutLock(deviceId, paths);
      return { compacted: false, archived: 0, dropped: 0 };
    }

    const priorDeviceArchives = (await this.fs.list(paths.compactionDir)).filter((p) => {
      const name = p.slice(p.lastIndexOf("/") + 1);
      return name.startsWith(`${deviceId}-`) && name.endsWith(".jsonl");
    });

    const transactionId = localEvents.map((event) => event.id).sort(compareCodeUnit).join("_");
    const archivePath = `${paths.compactionDir}/${deviceId}-${hashString(transactionId)}.jsonl`;
    const archiveBody = localEvents.map((e) => JSON.stringify(e) + "\n").join("");
    await this.fs.write(archivePath, archiveBody);
    const verifiedArchive = this.parseJsonl(archivePath, await this.fs.read(archivePath));
    assertSameEvents("IrLedger.compactLocalShard archive", localEvents, verifiedArchive);

    const rhistPath = `${paths.reviewHistoryDir}/${deviceId}.jsonl`;
    let verifiedRhistIds = new Set<string>();
    if (result.archived.length > 0) {
      const existing = await this.fs.exists(rhistPath)
        ? this.parseJsonl(rhistPath, await this.fs.read(rhistPath))
        : [];
      const existingIds = new Set(existing.map((event) => event.id));
      const mergedHistory = [
        ...existing,
        ...result.archived.filter((event) => !existingIds.has(event.id)),
      ];
      const historyBody = mergedHistory.map((event) => JSON.stringify(event) + "\n").join("");
      await this.fs.write(rhistPath, historyBody);
      const verifiedRhist = this.parseJsonl(rhistPath, await this.fs.read(rhistPath));
      assertSameEvents("IrLedger.compactLocalShard review-history", mergedHistory, verifiedRhist);
      verifiedRhistIds = new Set(verifiedRhist.map((e) => e.id));
    } else if (await this.fs.exists(rhistPath)) {
      const existingRhist = this.parseJsonl(rhistPath, await this.fs.read(rhistPath));
      verifiedRhistIds = new Set(existingRhist.map((e) => e.id));
    }

    // Coalesce superseded prior transaction archives for this device into a
    // single `${deviceId}-base.jsonl` (stripping review events already verified
    // in `review-history`), while keeping `archivePath` intact for torn-shard
    // crash recovery of the rewrite below.
    if (this.fs.remove && priorDeviceArchives.length > 0) {
      const basePath = `${paths.compactionDir}/${deviceId}-base.jsonl`;
      const toMerge = priorDeviceArchives.filter((p) => p !== archivePath);
      if (toMerge.length > 0) {
        const mergedById = new Map<string, IrEvent>();
        for (const p of toMerge) {
          const evs = this.parseJsonl(p, await this.fs.read(p));
          for (const ev of evs) {
            if (isReviewEvent(ev.kind) && verifiedRhistIds.has(ev.id)) continue;
            if (!mergedById.has(ev.id)) mergedById.set(ev.id, ev);
          }
        }
        const baseEvents = [...mergedById.values()].sort(compareEventOrder);
        const baseBody = baseEvents.map((e) => JSON.stringify(e) + "\n").join("");
        await this.fs.write(basePath, baseBody);
        const verifiedBase = this.parseJsonl(basePath, await this.fs.read(basePath));
        assertSameEvents("IrLedger.compactLocalShard base archive", baseEvents, verifiedBase);
        for (const p of toMerge) {
          if (p !== basePath && p !== archivePath) {
            await this.fs.remove(p);
          }
        }
      }
    }

    // Fold the compacted-away events into this device's checkpoint, so the
    // next load does not have to re-read the transaction archive.
    const checkpoint = await this.readCheckpointWithoutLock();
    if (!checkpoint) {
      const all = await this.loadEventsWithoutShardLock();
      const intermediate = foldIntermediate(all, { conflict: this.opts.conflict });
      const covered = new Map(
        all
          .filter((event) => isKnownIrEventKind(event.kind))
          .map((event) => [event.id, eventDigest(event)] as const),
      );
      let watermark = 0;
      for (const event of all) watermark = Math.max(watermark, event.lamport);
      await this.writeCheckpointWithoutLock(intermediate, covered, watermark, now);
    } else {
      const newly = compactedAway.filter(
        (event) => isKnownIrEventKind(event.kind) && !checkpoint.covered.has(event.id),
      );
      if (newly.length > 0) {
        let minLamport = Number.POSITIVE_INFINITY;
        let watermark = checkpoint.watermark;
        for (const event of newly) {
          minLamport = Math.min(minLamport, event.lamport);
          watermark = Math.max(watermark, event.lamport);
        }
        // Only extend a lamport prefix. Otherwise leave the checkpoint alone
        // and let the next load rebuild from the full stream.
        if (minLamport > checkpoint.watermark) {
          foldFrom(checkpoint.intermediate, newly, { conflict: this.opts.conflict });
          const covered = new Map(checkpoint.covered);
          for (const event of newly) covered.set(event.id, eventDigest(event));
          await this.writeCheckpointWithoutLock(checkpoint.intermediate, covered, watermark, now);
        }
      }
    }

    const shardBody = result.keep.map((e) => JSON.stringify(e) + "\n").join("");
    await this.fs.write(shardPath, shardBody);

    await this.compactLocalSidecarShardWithoutLock(deviceId, paths);

    return {
      compacted: true,
      archived: result.archived.length,
      dropped: result.dropped.length,
    };
  }

  private async compactLocalSidecarShardWithoutLock(
    deviceId: DeviceId,
    paths: LedgerPaths,
  ): Promise<void> {
    const sidecarShard = `${paths.sidecarLogDir}/${deviceId}.jsonl`;
    if (!(await this.fs.exists(sidecarShard))) return;
    const raw = await this.fs.read(sidecarShard);
    if (raw.length > MAX_SHARD_JSONL_CHARS) return;
    const parsed = parseSidecarJsonl(sidecarShard, raw);
    if (parsed.length <= SIDECAR_COMPACT_MIN_EVENTS) return;
    const compacted = compactSidecarShard(parsed);
    if (compacted.length >= parsed.length) return;
    const body = compacted.map((ev) => JSON.stringify(ev) + "\n").join("");
    await this.fs.write(sidecarShard, body);
  }

  private async readSidecarEventsWithoutLock(paths: LedgerPaths): Promise<SidecarEvent[]> {
    const events: SidecarEvent[] = [];
    let shards: string[] = [];
    try {
      shards = await this.fs.list(paths.sidecarLogDir);
    } catch {
      return events;
    }
    for (const shard of shards.sort(compareCodeUnit)) {
      if (!shard.endsWith(".jsonl")) continue;
      const raw = await this.fs.read(shard);
      if (raw.length > MAX_SHARD_JSONL_CHARS) {
        throw new Error(`IrLedger: sidecar shard ${shard} exceeds size cap`);
      }
      events.push(...parseSidecarJsonl(shard, raw));
    }
    return events;
  }

  private async appendSidecarEvents(events: readonly SidecarEvent[]): Promise<void> {
    if (events.length === 0) return;
    await this.awaitReady();
    await this.withShardAccess(async () => {
      const deviceId = await this.getDeviceId();
      const paths = await this.paths();
      const shardPath = `${paths.sidecarLogDir}/${deviceId}.jsonl`;
      const body = events.map((ev) => JSON.stringify(ev) + "\n").join("");
      await this.fs.append(shardPath, body);
    });
  }

  private async nextSidecarLamportWithoutLock(paths: LedgerPaths): Promise<number> {
    const events = await this.readSidecarEventsWithoutLock(paths);
    let max = 0;
    for (const ev of events) {
      if (ev.lamport > max) max = ev.lamport;
    }
    return max + 1;
  }

  async loadBookmarksResult(): Promise<BookmarkLoadResult> {
    const paths = await this.paths();
    let legacyBookmarks: BookmarkMap = {};
    let exists: boolean;
    try {
      exists = await this.fs.exists(paths.bookmarks);
    } catch {
      return { ok: false, bookmarks: {} };
    }
    if (exists) {
      try {
        const raw = await this.fs.read(paths.bookmarks);
        if (raw.length > MAX_SIDECAR_JSON_CHARS) {
          return { ok: false, bookmarks: {} };
        }
        const parsed: unknown = JSON.parse(raw);
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: false, bookmarks: {} };
        }
        legacyBookmarks = sanitizeRecord(parsed) as BookmarkMap;
      } catch {
        return { ok: false, bookmarks: {} };
      }
    }
    try {
      const events = await this.withShardAccess(() => this.readSidecarEventsWithoutLock(paths));
      const folded = foldSidecarEvents(events, { bookmarks: legacyBookmarks });
      this.lastBookmarkSnapshot = { ...folded.bookmarks };
      return { ok: true, bookmarks: folded.bookmarks };
    } catch {
      return { ok: false, bookmarks: {} };
    }
  }

  async loadBookmarks(): Promise<BookmarkMap> {
    return (await this.loadBookmarksResult()).bookmarks;
  }

  async saveBookmarks(bm: BookmarkMap): Promise<void> {
    await this.awaitReady();
    await this.withShardAccess(async () => {
      const device = await this.getDeviceId();
      const paths = await this.paths();
      let legacyBookmarks: BookmarkMap = {};
      if (await this.fs.exists(paths.bookmarks)) {
        try {
          const raw = await this.fs.read(paths.bookmarks);
          if (raw.length <= MAX_SIDECAR_JSON_CHARS) {
            const parsed = JSON.parse(raw) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              legacyBookmarks = sanitizeRecord(parsed) as BookmarkMap;
            }
          }
        } catch {
          legacyBookmarks = {};
        }
      }
      const existingEvents = await this.readSidecarEventsWithoutLock(paths);
      const allFolded = foldSidecarEvents(existingEvents, { bookmarks: legacyBookmarks });
      const ownFolded = foldSidecarEvents(
        existingEvents.filter((ev) => ev.device === device),
        { bookmarks: legacyBookmarks },
      );
      const baseline = this.lastBookmarkSnapshot ?? ownFolded.bookmarks;
      const cleanNext = sanitizeRecord(bm) as BookmarkMap;
      const delta = diffBookmarkEvents(baseline, cleanNext, {
        ts: Date.now(),
        startLamport: allFolded.maxLamport + 1,
        device,
      });
      this.lastBookmarkSnapshot = { ...cleanNext };
      if (delta.length === 0) return;
      const shardPath = `${paths.sidecarLogDir}/${device}.jsonl`;
      await this.fs.append(
        shardPath,
        delta.map((ev) => JSON.stringify(ev) + "\n").join(""),
      );
    });
  }

  async readDrill(
    currentDayKey: string,
    elements?: ReadonlyMap<ElementId, IrElement>,
  ): Promise<DrillState> {
    const paths = await this.paths();
    try {
      const events = await this.withShardAccess(() => this.readSidecarEventsWithoutLock(paths));
      const folded = foldSidecarEvents(events);
      if (folded.hasDrillEvent) {
        return normalizeDrillState(folded.drill, currentDayKey, elements);
      }
    } catch {
      // Fall back to legacy file if sidecar shard cannot be read.
    }
    if (!(await this.fs.exists(paths.drill))) return emptyDrillState(currentDayKey);
    try {
      const raw = await this.fs.read(paths.drill);
      if (raw.length > MAX_SIDECAR_JSON_CHARS) return emptyDrillState(currentDayKey);
      const parsed = parseDrillState(JSON.parse(raw));
      return normalizeDrillState(parsed, currentDayKey, elements);
    } catch {
      return emptyDrillState(currentDayKey);
    }
  }

  async writeDrill(state: DrillState): Promise<void> {
    await this.awaitReady();
    const validated = parseDrillState(state);
    if (!validated) throw new Error("IrLedger.writeDrill: invalid drill state");
    await this.withShardAccess(async () => {
      const device = await this.getDeviceId();
      const paths = await this.paths();
      const events = await this.readSidecarEventsWithoutLock(paths);
      const folded = foldSidecarEvents(events);
      if (
        folded.hasDrillEvent &&
        deterministicJsonStringify(folded.drill) === deterministicJsonStringify(validated)
      ) {
        return;
      }
      const ev: SidecarEvent = {
        id: newEventId(),
        ts: Date.now(),
        lamport: folded.maxLamport + 1,
        device,
        kind: "drill-set",
        key: "drill",
        payload: { state: validated },
      };
      await this.fs.append(`${paths.sidecarLogDir}/${device}.jsonl`, JSON.stringify(ev) + "\n");
    });
  }

  async readNeural(
    elements?: ReadonlyMap<ElementId, IrElement>,
  ): Promise<NeuralQueueState> {
    const paths = await this.paths();
    try {
      const events = await this.withShardAccess(() => this.readSidecarEventsWithoutLock(paths));
      const folded = foldSidecarEvents(events);
      if (folded.hasNeuralEvent) {
        return normalizeNeuralQueueState(folded.neural, elements);
      }
    } catch {
      // Fall back to legacy file if sidecar shard cannot be read.
    }
    if (!(await this.fs.exists(paths.neural))) return createNeuralQueueState();
    try {
      const raw = await this.fs.read(paths.neural);
      if (raw.length > MAX_SIDECAR_JSON_CHARS) return createNeuralQueueState();
      const parsed = parseNeuralQueueState(JSON.parse(raw));
      return normalizeNeuralQueueState(parsed, elements);
    } catch {
      return createNeuralQueueState();
    }
  }

  async writeNeural(state: NeuralQueueState): Promise<void> {
    await this.awaitReady();
    const validated = parseNeuralQueueState(state);
    if (!validated) throw new Error("IrLedger.writeNeural: invalid neural state");
    await this.withShardAccess(async () => {
      const device = await this.getDeviceId();
      const paths = await this.paths();
      const events = await this.readSidecarEventsWithoutLock(paths);
      const folded = foldSidecarEvents(events);
      if (
        folded.hasNeuralEvent &&
        deterministicJsonStringify(folded.neural) === deterministicJsonStringify(validated)
      ) {
        return;
      }
      const ev: SidecarEvent = {
        id: newEventId(),
        ts: Date.now(),
        lamport: folded.maxLamport + 1,
        device,
        kind: "neural-set",
        key: "neural",
        payload: { state: validated },
      };
      await this.fs.append(`${paths.sidecarLogDir}/${device}.jsonl`, JSON.stringify(ev) + "\n");
    });
  }

  async readSm20Baseline(): Promise<Sm20BaselineRecord | null> {
    const paths = await this.paths();
    try {
      const events = await this.withShardAccess(() => this.readSidecarEventsWithoutLock(paths));
      const folded = foldSidecarEvents(events);
      if (folded.sm20Baseline) return folded.sm20Baseline;
    } catch {
      // Ignore and check legacy matrix file.
    }
    if (await this.fs.exists(paths.sm20Matrix)) {
      try {
        const raw = await this.fs.read(paths.sm20Matrix);
        if (raw.length <= 16 * 1024 * 1024) {
          const parsed = JSON.parse(raw) as Partial<Sm20MatrixFileV1>;
          if (parsed.baseline) {
            return {
              baseline: parsed.baseline,
              cursorEventId: parsed.baselineCursorEventId ?? null,
            };
          }
        }
      } catch {
        // Ignore corrupt legacy cache.
      }
    }
    return null;
  }

  async readSm20Matrix(): Promise<Sm20MatrixFileV1 | null> {
    const paths = await this.paths();
    const devId = this.deviceId ?? (await this.checkpointDeviceId());
    const candidates = devId
      ? [`${paths.base}/sm20-matrix-${devId}.json`, paths.sm20Matrix]
      : [paths.sm20Matrix];
    const baselineRec = await this.readSm20Baseline();

    for (const candidate of candidates) {
      if (!(await this.fs.exists(candidate))) continue;
      try {
        const raw = await this.fs.read(candidate);
        if (raw.length > 16 * 1024 * 1024) continue;
        const parsed = JSON.parse(raw) as Partial<Sm20MatrixFileV1>;
        if (
          (parsed.schemaVersion !== 2 &&
            parsed.schemaVersion !== 3 &&
            parsed.schemaVersion !== 4) ||
          !parsed.matrix
        ) {
          continue;
        }
        const file = parsed as Sm20MatrixFileV1;
        if (!file.baseline && baselineRec) {
          return {
            ...file,
            baseline: baselineRec.baseline,
            baselineCursorEventId: baselineRec.cursorEventId,
          };
        }
        return file;
      } catch {
        continue;
      }
    }
    return null;
  }

  async writeSm20Matrix(file: Sm20MatrixFileV1): Promise<void> {
    await this.awaitReady();
    await this.withShardAccess(async () => {
      const device = await this.getDeviceId();
      const paths = await this.paths();
      if (file.baseline) {
        const events = await this.readSidecarEventsWithoutLock(paths);
        const folded = foldSidecarEvents(events);
        const nextRec: Sm20BaselineRecord = {
          baseline: file.baseline,
          cursorEventId: file.baselineCursorEventId ?? null,
        };
        if (
          !folded.sm20Baseline ||
          deterministicJsonStringify(folded.sm20Baseline) !== deterministicJsonStringify(nextRec)
        ) {
          const ev: SidecarEvent = {
            id: newEventId(),
            ts: Date.now(),
            lamport: folded.maxLamport + 1,
            device,
            kind: "sm20-baseline-set",
            key: "sm20-baseline",
            payload: {
              baseline: nextRec.baseline,
              cursorEventId: nextRec.cursorEventId,
            },
          };
          await this.fs.append(`${paths.sidecarLogDir}/${device}.jsonl`, JSON.stringify(ev) + "\n");
        }
      }
      const perDeviceMatrixPath = `${paths.base}/sm20-matrix-${device}.json`;
      await this.fs.write(perDeviceMatrixPath, JSON.stringify(file));
    });
  }

  async readConcepts(): Promise<ConceptRegistryState> {
    const paths = await this.paths();
    let legacy = createEmptyConceptRegistry();
    if (await this.fs.exists(paths.concepts)) {
      try {
        const raw = await this.fs.read(paths.concepts);
        if (raw.length <= MAX_SIDECAR_JSON_CHARS) {
          legacy = normalizeConceptRegistry(JSON.parse(raw));
        }
      } catch {
        legacy = createEmptyConceptRegistry();
      }
    }
    try {
      const events = await this.withShardAccess(() => this.readSidecarEventsWithoutLock(paths));
      const concepts = foldSidecarEvents(events, { concepts: legacy }).concepts;
      this.lastConceptSnapshot = concepts;
      return concepts;
    } catch {
      return legacy;
    }
  }

  async writeConcepts(state: ConceptRegistryState): Promise<void> {
    await this.awaitReady();
    await this.withShardAccess(async () => {
      const device = await this.getDeviceId();
      const paths = await this.paths();
      let legacy = createEmptyConceptRegistry();
      if (await this.fs.exists(paths.concepts)) {
        try {
          const raw = await this.fs.read(paths.concepts);
          if (raw.length <= MAX_SIDECAR_JSON_CHARS) {
            legacy = normalizeConceptRegistry(JSON.parse(raw));
          }
        } catch {
          legacy = createEmptyConceptRegistry();
        }
      }
      const existingEvents = await this.readSidecarEventsWithoutLock(paths);
      const allFolded = foldSidecarEvents(existingEvents, { concepts: legacy });
      const ownFolded = foldSidecarEvents(
        existingEvents.filter((ev) => ev.device === device),
        { concepts: legacy },
      );
      const baseline = this.lastConceptSnapshot ?? ownFolded.concepts;
      const delta = diffConceptEvents(baseline, state, {
        ts: Date.now(),
        startLamport: allFolded.maxLamport + 1,
        device,
      });
      this.lastConceptSnapshot = normalizeConceptRegistry(state);
      if (delta.length === 0) return;
      await this.fs.append(
        `${paths.sidecarLogDir}/${device}.jsonl`,
        delta.map((ev) => JSON.stringify(ev) + "\n").join(""),
      );
    });
  }

  async loadSessionSnapshot(): Promise<SessionSnapshot | null> {
    const paths = await this.paths();
    let legacy: SessionSnapshot | null = null;
    if (await this.fs.exists(paths.session)) {
      try {
        const raw = await this.fs.read(paths.session);
        if (raw.length > MAX_SIDECAR_JSON_CHARS) return null;
        legacy = parseSessionSnapshot(JSON.parse(raw));
        if (!legacy) return null;
      } catch {
        return null;
      }
    }
    try {
      const events = await this.withShardAccess(() => this.readSidecarEventsWithoutLock(paths));
      const folded = foldSidecarEvents(events);
      if (folded.hasSessionEvent) return folded.session;
    } catch {
      return null;
    }
    return legacy;
  }

  async saveSessionSnapshot(snapshot: SessionSnapshot): Promise<void> {
    await this.awaitReady();
    const validated = parseSessionSnapshot(snapshot);
    if (!validated) throw new Error("IrLedger.saveSessionSnapshot: invalid snapshot");
    await this.withShardAccess(async () => {
      const device = await this.getDeviceId();
      const paths = await this.paths();
      const events = await this.readSidecarEventsWithoutLock(paths);
      const folded = foldSidecarEvents(events);
      if (
        folded.hasSessionEvent &&
        deterministicJsonStringify(folded.session) === deterministicJsonStringify(validated)
      ) {
        return;
      }
      const ev: SidecarEvent = {
        id: newEventId(),
        ts: Date.now(),
        lamport: await this.nextSidecarLamportWithoutLock(paths),
        device,
        kind: "session-set",
        key: "session",
        payload: { snapshot: validated },
      };
      await this.fs.append(`${paths.sidecarLogDir}/${device}.jsonl`, JSON.stringify(ev) + "\n");
    });
  }

  async clearSessionSnapshot(): Promise<void> {
    await this.awaitReady();
    await this.withShardAccess(async () => {
      const paths = await this.paths();
      if (this.fs.remove && await this.fs.exists(paths.session)) {
        await this.fs.remove(paths.session);
      }
      const events = await this.readSidecarEventsWithoutLock(paths);
      const folded = foldSidecarEvents(events);
      if (!folded.hasSessionEvent || folded.session === null) return;
      const device = await this.getDeviceId();
      const ev: SidecarEvent = {
        id: newEventId(),
        ts: Date.now(),
        lamport: folded.maxLamport + 1,
        device,
        kind: "session-set",
        key: "session",
        payload: { snapshot: null },
      };
      await this.fs.append(`${paths.sidecarLogDir}/${device}.jsonl`, JSON.stringify(ev) + "\n");
    });
  }

  async loadAutoPostponeMarker(): Promise<{ dayKey: string; batchId: string } | null> {
    const paths = await this.paths();
    try {
      const events = await this.withShardAccess(() => this.readSidecarEventsWithoutLock(paths));
      const folded = foldSidecarEvents(events);
      if (folded.hasAutoPostponeEvent) return folded.autoPostpone;
    } catch {
      // Fall back to legacy file.
    }
    if (!(await this.fs.exists(paths.autoPostpone))) return null;
    try {
      const raw = await this.fs.read(paths.autoPostpone);
      if (raw.length > MAX_SIDECAR_JSON_CHARS) return null;
      const value = JSON.parse(raw) as Record<string, unknown>;
      return typeof value.dayKey === "string" && typeof value.batchId === "string"
        ? { dayKey: value.dayKey, batchId: value.batchId } : null;
    } catch {
      return null;
    }
  }

  async saveAutoPostponeMarker(marker: { dayKey: string; batchId: string }): Promise<void> {
    await this.awaitReady();
    await this.withShardAccess(async () => {
      const device = await this.getDeviceId();
      const paths = await this.paths();
      const events = await this.readSidecarEventsWithoutLock(paths);
      const folded = foldSidecarEvents(events);
      if (
        folded.hasAutoPostponeEvent &&
        folded.autoPostpone?.dayKey === marker.dayKey &&
        folded.autoPostpone?.batchId === marker.batchId
      ) {
        return;
      }
      const ev: SidecarEvent = {
        id: newEventId(),
        ts: Date.now(),
        lamport: folded.maxLamport + 1,
        device,
        kind: "auto-postpone-set",
        key: "auto-postpone",
        payload: { marker: { dayKey: marker.dayKey, batchId: marker.batchId } },
      };
      await this.fs.append(`${paths.sidecarLogDir}/${device}.jsonl`, JSON.stringify(ev) + "\n");
    });
  }

  async loadDailyAnalytics(deviceId: DeviceId, dayKey: string): Promise<DailyPriorityAnalytics | null> {
    if (!isSafeLedgerId(deviceId)) return null;
    const path = `${ANALYTICS_DIR}/${deviceId}/${dayKey}.json`;
    if (!(await this.fs.exists(path))) return null;
    try {
      const raw = await this.fs.read(path);
      if (raw.length > MAX_SIDECAR_JSON_CHARS) return null;
      return parseDailyPriorityAnalytics(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async saveDailyAnalytics(day: DailyPriorityAnalytics): Promise<void> {
    await this.awaitReady();
    const parsed = parseDailyPriorityAnalytics(day);
    if (!parsed) throw new Error("IrLedger.saveDailyAnalytics: invalid analytics");
    await this.fs.write(`${ANALYTICS_DIR}/${day.deviceId}/${day.dayKey}.json`,
      deterministicJsonStringify(parsed));
  }

  async reconcile(): Promise<LogState> {
    if (!this.fs.remove) {
      throw new Error("IrLedger.reconcile requires VaultFs.remove");
    }

    const state = await this.load();

    // Per-element write failures are isolated. The most common cause in
    // practice is `elementIdForPath` producing a hex-encoded filename that
    // blows past the filesystem's 255-byte limit for deeply nested notes —
    // crashing the loop would take every subsequent extract command down
    // with it. State files are a derived cache, not the source of truth;
    // the event log is. A missing state file is invisible to the running
    // plugin (the fold reads events, not state), so logging + continuing
    // is safe.
    for (const [, element] of state.elements) {
      const path = elementStatePath(element.id);
      const data = deterministicJsonStringify(element);
      try {
        if (await this.fs.exists(path)) {
          const cur = await this.fs.read(path);
          if (cur === data) {
            continue;
          }
        }
        await this.fs.write(path, data);
      } catch (e) {
        if (!this.writeFailureLogged.has(element.id)) {
          this.writeFailureLogged.add(element.id);
          console.warn(
            `Incremental Reading: skipping state file write for ${element.id}: ${(e as Error)?.message ?? e}`,
          );
        }
      }
    }

    if (state.tombstones.size > 0) {
      const tombObj: Record<string, unknown> = {};
      for (const path of [...state.tombstones.keys()].sort(compareCodeUnit)) {
        if (FORBIDDEN_RECORD_KEYS.has(path)) continue;
        const t = state.tombstones.get(path);
        if (t !== undefined) {
          Object.defineProperty(tombObj, path, {
            value: t,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
      }
      const tombBytes = deterministicJsonStringify(tombObj);
      if (await this.fs.exists(TOMBSTONES)) {
        const cur = await this.fs.read(TOMBSTONES);
        if (cur !== tombBytes) {
          await this.fs.write(TOMBSTONES, tombBytes);
        }
      } else {
        await this.fs.write(TOMBSTONES, tombBytes);
      }
    } else if (await this.fs.exists(TOMBSTONES)) {
      await this.fs.remove(TOMBSTONES);
    }

    const listed = await this.fs.list(STATEDIR);
    for (const fullPath of listed) {
      const id = parseElementStateId(fullPath);
      if (id === null) {
        continue;
      }
      if (!state.elements.has(id) && (await this.fs.exists(fullPath))) {
        await this.fs.remove(fullPath);
      }
    }

    return state;
  }

  /**
   * Fast-path state materialization for newly imported elements (`#85`).
   * Folds once via `load()`, writes `.ir/state/<id>.json` directly for `newIds`
   * without per-file `exists()`/`read()` checks or `list(STATEDIR)` scans, and
   * deduplicates ancestor directory checks when `VaultFs.writeBatch` is available.
   */
  async reconcileNew(newIds: ReadonlySet<ElementId>): Promise<LogState> {
    const state = await this.load();
    if (newIds.size === 0) return state;

    const batch: Array<{ id: ElementId; path: string; data: string }> = [];
    for (const id of newIds) {
      const element = state.elements.get(id);
      if (!element) continue;
      batch.push({
        id,
        path: elementStatePath(id),
        data: deterministicJsonStringify(element),
      });
    }
    if (batch.length === 0) return state;

    if (this.fs.writeBatch) {
      const idByPath = new Map(batch.map((b) => [b.path, b.id] as const));
      try {
        const failures = await this.fs.writeBatch(batch);
        for (const { path, error } of failures) {
          const failedId = idByPath.get(path) ?? path;
          if (!this.writeFailureLogged.has(failedId)) {
            this.writeFailureLogged.add(failedId);
            console.warn(
              `Incremental Reading: skipping state file write for ${failedId}: ${(error as Error)?.message ?? error}`,
            );
          }
        }
      } catch (e) {
        console.warn(
          `Incremental Reading: skipping batch state cache write: ${(e as Error)?.message ?? e}`,
        );
      }
      return state;
    }

    for (const entry of batch) {
      try {
        await this.fs.write(entry.path, entry.data);
      } catch (e) {
        if (!this.writeFailureLogged.has(entry.id)) {
          this.writeFailureLogged.add(entry.id);
          console.warn(
            `Incremental Reading: skipping state file write for ${entry.id}: ${(e as Error)?.message ?? e}`,
          );
        }
      }
    }
    return state;
  }

  /**
   * Incremental state cache sync for a specific set of dirty/removed element IDs.
   * Avoids full `.ir/state/` directory listings and unchanged-file reads on hot
   * review paths while keeping derived state files up to date for touched IDs.
   */
  async reconcileIds(ids: ReadonlySet<ElementId>): Promise<LogState> {
    const state = await this.load();
    if (ids.size === 0) return state;

    const batch: Array<{ id: ElementId; path: string; data: string }> = [];
    const removedPaths: string[] = [];
    for (const id of ids) {
      const element = state.elements.get(id);
      const path = elementStatePath(id);
      if (element) {
        batch.push({
          id,
          path,
          data: deterministicJsonStringify(element),
        });
      } else {
        removedPaths.push(path);
      }
    }

    if (batch.length > 0) {
      if (this.fs.writeBatch) {
        const idByPath = new Map(batch.map((b) => [b.path, b.id] as const));
        try {
          const failures = await this.fs.writeBatch(batch);
          for (const { path, error } of failures) {
            const failedId = idByPath.get(path) ?? path;
            if (!this.writeFailureLogged.has(failedId)) {
              this.writeFailureLogged.add(failedId);
              console.warn(
                `Incremental Reading: skipping state file write for ${failedId}: ${(error as Error)?.message ?? error}`,
              );
            }
          }
        } catch (e) {
          console.warn(
            `Incremental Reading: skipping batch state cache write: ${(e as Error)?.message ?? e}`,
          );
        }
      } else {
        for (const entry of batch) {
          try {
            await this.fs.write(entry.path, entry.data);
          } catch (e) {
            if (!this.writeFailureLogged.has(entry.id)) {
              this.writeFailureLogged.add(entry.id);
              console.warn(
                `Incremental Reading: skipping state file write for ${entry.id}: ${(e as Error)?.message ?? e}`,
              );
            }
          }
        }
      }
    }

    if (this.fs.remove && removedPaths.length > 0) {
      for (const path of removedPaths) {
        try {
          if (await this.fs.exists(path)) {
            await this.fs.remove(path);
          }
        } catch (e) {
          console.warn(
            `Incremental Reading: skipping stale state file removal for ${path}: ${(e as Error)?.message ?? e}`,
          );
        }
      }
    }

    return state;
  }
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
