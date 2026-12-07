import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import type { DeviceId, ElementId, EventId } from "../src/ir/ids";
import { IrLedger, type VaultFs } from "../src/ir/ledger";
import { finalizeFold, fold, foldIntermediate, nextLamport } from "../src/ir/log";
import { newElement, type IrElement, type IrEvent } from "../src/ir/model";
import {
  applyPriorityPlacement,
  applyPriorityPlacementsBatch,
  collectionSortOrder,
  planAdjust,
  planBlockInsertion,
  planMultiplierChange,
  planSpread,
  type PriorityPlacement,
} from "../src/ir/relative-priority";

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return sortedAsc[idx]!;
}

function createMemVaultFs(): VaultFs & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async exists(path) {
      if (files.has(path)) return true;
      const pre = path.replace(/\/+$/, "") + "/";
      for (const k of files.keys()) if (k.startsWith(pre)) return true;
      return false;
    },
    async read(path) {
      const v = files.get(path);
      if (v === undefined) throw new Error(`ENOENT: ${path}`);
      return v;
    },
    async write(path, data) {
      files.set(path, data);
    },
    async append(path, data) {
      files.set(path, (files.get(path) ?? "") + data);
    },
    async list(dir) {
      const pre = dir.replace(/\/+$/, "") + "/";
      const out: string[] = [];
      for (const k of files.keys()) {
        if (k.startsWith(pre) && !k.slice(pre.length).includes("/")) out.push(k);
      }
      return out.sort();
    },
    async remove(path) {
      files.delete(path);
    },
  };
}

test("ChunkedOrder & batch priority plans match reference applyPriorityPlacement across 100 randomized streams", () => {
  const rng = createSeededRng(424242);
  for (let trial = 0; trial < 100; trial += 1) {
    const n = 25 + Math.floor(rng() * 60);
    const ids: ElementId[] = [];
    for (let i = 0; i < n; i += 1) {
      ids.push(`el_${trial}_${i}` as ElementId);
    }
    const activeSet = new Set<ElementId>(ids);
    for (const id of ids) {
      if (rng() < 0.1) activeSet.delete(id);
    }
    const initialOrder = ids.filter((id) => activeSet.has(id));
    const pCount = 40 + Math.floor(rng() * 80);
    const placements: Array<{ target: ElementId; placement: PriorityPlacement }> = [];
    for (let p = 0; p < pCount; p += 1) {
      // Include occasional consecutive duplicate targets and deleted anchors
      const target =
        p > 0 && rng() < 0.25
          ? placements[p - 1]!.target
          : ids[Math.floor(rng() * ids.length)]!;
      const beforeId = rng() < 0.6 ? ids[Math.floor(rng() * ids.length)] : undefined;
      const afterId = rng() < 0.6 ? ids[Math.floor(rng() * ids.length)] : undefined;
      placements.push({
        target,
        placement: {
          requestedPriority: Math.round(rng() * 10000) / 100,
          beforeId,
          afterId,
        },
      });
    }

    let refOrder = [...initialOrder];
    for (const { target, placement } of placements) {
      if (!activeSet.has(target)) continue;
      refOrder = applyPriorityPlacement(refOrder, target, placement);
    }
    const fastOrder = applyPriorityPlacementsBatch(
      initialOrder,
      placements,
      (id) => activeSet.has(id),
    );
    assert.deepEqual(fastOrder, refOrder, `trial ${trial} mismatch`);

    if (initialOrder.length >= 6) {
      const sel = initialOrder.filter(() => rng() < 0.35);
      for (const plan of [
        planSpread(initialOrder, sel, 5, 85),
        planAdjust(initialOrder, sel, 10, 70),
        planMultiplierChange(initialOrder, sel, 0.65),
        planBlockInsertion(initialOrder, sel, Math.floor(rng() * initialOrder.length) + 1),
      ]) {
        let replayed = [...initialOrder];
        for (const intent of plan.intents) {
          replayed = applyPriorityPlacement(replayed, intent.targetId, intent);
        }
        assert.deepEqual(replayed, plan.finalOrder);
      }
    }
  }
});

test("Scalability workload benchmark: 20,000 elements + 50,000 placements fold, 3,000-item bulk spread, and 150,000-event stack safety", () => {
  const rng = createSeededRng(20261206);
  const N = 20_000;
  const P = 50_000;
  const elements: IrElement[] = [];
  for (let i = 0; i < N; i += 1) {
    elements.push(
      newElement({
        id: `el_scale_${String(i).padStart(5, "0")}` as ElementId,
        type: i % 3 === 0 ? "topic" : "item",
        priority: (i / N) * 100,
        now: 1_000_000 + i,
      }),
    );
  }

  const base = foldIntermediate([]);
  for (const el of elements) base.elements.set(el.id, el);
  for (let p = 0; p < P; p += 1) {
    const tIdx = Math.floor(rng() * N);
    const aIdx = Math.floor(rng() * N);
    base.placements.push({
      target: elements[tIdx]!.id,
      placement: {
        requestedPriority: (aIdx / N) * 100,
        afterId: elements[aIdx]!.id,
      },
    });
  }

  const t0 = performance.now();
  const folded = finalizeFold(base);
  const foldMs = performance.now() - t0;
  assert.equal(folded.elements.size, N);
  assert.ok(foldMs < 1_500, `20k elements + 50k placements folded in ${foldMs.toFixed(1)} ms`);

  // Bulk spread of 3,000 imported items across a 20,000-element collection
  const initialOrder = collectionSortOrder(elements);
  const selected = initialOrder.slice(0, 3_000);
  const s0 = performance.now();
  const spreadPlan = planSpread(initialOrder, selected, 10, 90);
  const spreadMs = performance.now() - s0;
  assert.equal(spreadPlan.intents.length, 3_000);
  assert.ok(spreadMs < 1_000, `3k-in-20k planSpread took ${spreadMs.toFixed(1)} ms`);

  // Stack-safety check at 150,000 events (previously threw RangeError via Math.max(...arr))
  const hugeEvents: IrEvent[] = new Array<IrEvent>(150_000);
  for (let i = 0; i < 150_000; i += 1) {
    hugeEvents[i] = {
      id: `ev_${i}` as EventId,
      ts: 1_000 + i,
      lamport: i + 1,
      device: "dev_bulk" as DeviceId,
      kind: "anchor-needs-reanchor",
      target: elements[0]!.id,
      payload: {},
    };
  }
  assert.equal(nextLamport(hugeEvents), 150_001);
});

test("IrLedger hot-path grade latency & exact equivalence over a 5,000-element checkpoint", async () => {
  const fs = createMemVaultFs();
  const ledger = new IrLedger(fs);
  await ledger.init({ localDeviceId: "dev_bench" });

  const N = 5_000;
  const seedEvents: IrEvent[] = [];
  let lamport = 1;
  const ids: ElementId[] = [];
  for (let i = 0; i < N; i += 1) {
    const id = `el_ckpt_${String(i).padStart(5, "0")}` as ElementId;
    ids.push(id);
    const el: IrElement = {
      ...newElement({ id, type: "item", priority: (i / N) * 100, text: "Q {{c1::A}}", now: 1_000 + i }),
      card: {
        due: 100_000,
        stability: 5,
        difficulty: 5,
        elapsedDays: 5,
        scheduledDays: 5,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: 10_000,
      },
    };
    seedEvents.push({
      id: `ev_seed_${i}` as EventId,
      ts: 1_000 + i,
      lamport: lamport++,
      device: "dev_bench" as DeviceId,
      kind: "element-created",
      target: id,
      payload: {
        element: el,
        placement: {
          requestedPriority: (i / N) * 100,
          ...(i > 0 ? { afterId: ids[i - 1] } : {}),
        },
      },
    });
  }

  await ledger.appendEvents(seedEvents);
  const built = await ledger.ensureCheckpoint(2_000_000);
  assert.equal(built.built, true);
  // Compact old seed events so live shard reflects steady-state (<250 recent events)
  await ledger.compactLocalShard(20 * 86_400_000, { maxEvents: 50, maxAgeDays: 7 });

  const allEvents = [...seedEvents];
  const samplesMs: number[] = [];

  for (let g = 0; g < 20; g += 1) {
    const targetId = ids[(g * 197) % N]!;
    const neighborId = ids[(g * 311 + 50) % N]!;
    const gradeEv: IrEvent = {
      id: `ev_grade_${g}` as EventId,
      ts: 21 * 86_400_000 + g * 1_000,
      lamport: lamport++,
      device: "dev_bench" as DeviceId,
      kind: "graded",
      target: targetId,
      payload: {
        card: {
          due: 25 * 86_400_000,
          stability: 12,
          difficulty: 4.8,
          elapsedDays: 5,
          scheduledDays: 12,
          reps: 2,
          lapses: 0,
          state: 2,
          lastReview: 21 * 86_400_000 + g * 1_000,
        },
        grade: 3,
        smGrade: 4,
        placement: {
          requestedPriority: 45,
          afterId: neighborId,
        },
      },
    };
    allEvents.push(gradeEv);

    const start = performance.now();
    await ledger.appendEvent(gradeEv);
    await ledger.loadView();
    samplesMs.push(performance.now() - start);
  }

  const sortedSamples = [...samplesMs].sort((a, b) => a - b);
  const p50 = percentile(sortedSamples, 50);
  const p95 = percentile(sortedSamples, 95);
  assert.ok(p95 < 100, `expected p95 grade+loadView < 100 ms, got p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms`);

  // Exact fold equivalence against from-scratch fold of all 5,020 events
  const incrementalState = await ledger.load();
  const scratchState = fold(allEvents.map((e) => JSON.parse(JSON.stringify(e))));
  assert.deepEqual(incrementalState, scratchState);
});
