import type { ElementId } from "./ids";
import { clampPriority, compareCodeUnit, type IrElement } from "./model";

export interface PriorityPlacement {
  requestedPriority: number;
  beforeId?: ElementId;
  afterId?: ElementId;
}

export interface PriorityPlacementIntent extends PriorityPlacement {
  targetId: ElementId;
}

export interface PriorityPlacementPreview {
  intent: PriorityPlacementIntent;
  finalPosition: number;
  total: number;
  beforeId?: ElementId;
  afterId?: ElementId;
  projectedPriority: number;
}

export interface PriorityBatchPlan {
  initialOrder: ElementId[];
  finalOrder: ElementId[];
  intents: PriorityPlacementIntent[];
  selectedIds: ElementId[];
}

/**
 * Baseline collection order before replaying `priority-set` placements in
 * `fold()`: lower `priority` first; ties → newer `created` first; then id.
 */
export function collectionSortOrder(elements: Iterable<IrElement>): ElementId[] {
  return [...elements]
    .sort((a, b) =>
      a.priority - b.priority ||
      b.created - a.created ||
      compareCodeUnit(a.id, b.id),
    )
    .map((element) => element.id);
}

export function insertionIndexForPriority(priority: number, finalSize: number): number {
  if (finalSize <= 1) return 0;
  return Math.floor(clampPriority(priority) / 100 * (finalSize - 1));
}

export function positionForPriority(priority: number, total: number): number {
  return insertionIndexForPriority(priority, Math.max(1, total)) + 1;
}

export function priorityForPosition(position: number, total: number): number {
  if (total <= 1) return 0;
  const index = Math.min(total - 1, Math.max(0, Math.round(position) - 1));
  return index * 100 / (total - 1);
}

export function buildPositionPlacement(
  elements: Iterable<IrElement>,
  targetId: ElementId,
  position: number,
): PriorityPlacement {
  const total = [...elements].length;
  return buildPriorityPlacement(elements, targetId, priorityForPosition(position, total));
}

export function previewPriorityPlacement(
  elements: Iterable<IrElement>,
  targetId: ElementId,
  requestedPriority: number,
): PriorityPlacementPreview {
  const all = [...elements];
  const placement = buildPriorityPlacement(all, targetId, requestedPriority);
  const initialOrder = collectionSortOrder(all);
  const finalOrder = applyPriorityPlacement(initialOrder, targetId, placement);
  const index = finalOrder.indexOf(targetId);
  const total = finalOrder.length;
  return {
    intent: { targetId, ...placement },
    finalPosition: index + 1,
    total,
    beforeId: index + 1 < total ? finalOrder[index + 1] : undefined,
    afterId: index > 0 ? finalOrder[index - 1] : undefined,
    projectedPriority: priorityForPosition(index + 1, total),
  };
}

export function buildPriorityPlacement(
  elements: Iterable<IrElement>,
  targetId: ElementId,
  requestedPriority: number,
): PriorityPlacement {
  const order = collectionSortOrder(elements).filter((id) => id !== targetId);
  const index = insertionIndexForPriority(requestedPriority, order.length + 1);
  return {
    requestedPriority: clampPriority(requestedPriority),
    beforeId: order[index],
    afterId: index > 0 ? order[index - 1] : undefined,
  };
}

const CHUNK_TARGET_SIZE = 256;
const CHUNK_SPLIT_SIZE = 512;

/**
 * Two-level chunked sequence with an `ElementId -> chunk` map so `indexOf`,
 * `remove`, `at`, and `insertAt` run in `O(N / B + B)` (`~200` array steps at
 * `N = 50,000`) instead of `O(N)` full-array copies per placement.
 */
export class ChunkedOrder {
  private readonly chunks: ElementId[][] = [];
  private readonly loc = new Map<ElementId, ElementId[]>();
  private count = 0;

  constructor(initial: Iterable<ElementId>) {
    let bucket: ElementId[] = [];
    for (const id of initial) {
      if (this.loc.has(id)) continue;
      bucket.push(id);
      this.loc.set(id, bucket);
      this.count += 1;
      if (bucket.length >= CHUNK_TARGET_SIZE) {
        this.chunks.push(bucket);
        bucket = [];
      }
    }
    if (bucket.length > 0 || this.chunks.length === 0) {
      this.chunks.push(bucket);
    }
  }

  get length(): number {
    return this.count;
  }

  has(id: ElementId): boolean {
    return this.loc.has(id);
  }

  indexOf(id: ElementId): number {
    const targetChunk = this.loc.get(id);
    if (!targetChunk) return -1;
    let offset = 0;
    for (let i = 0; i < this.chunks.length; i += 1) {
      const c = this.chunks[i]!;
      if (c === targetChunk) {
        const local = c.indexOf(id);
        return local >= 0 ? offset + local : -1;
      }
      offset += c.length;
    }
    return -1;
  }

  at(index: number): ElementId | undefined {
    if (index < 0 || index >= this.count) return undefined;
    let rem = index;
    for (let i = 0; i < this.chunks.length; i += 1) {
      const c = this.chunks[i]!;
      if (rem < c.length) return c[rem];
      rem -= c.length;
    }
    return undefined;
  }

  remove(id: ElementId): boolean {
    const chunk = this.loc.get(id);
    if (!chunk) return false;
    const local = chunk.indexOf(id);
    if (local >= 0) chunk.splice(local, 1);
    this.loc.delete(id);
    this.count -= 1;
    if (chunk.length === 0 && this.chunks.length > 1) {
      const cIdx = this.chunks.indexOf(chunk);
      if (cIdx >= 0) this.chunks.splice(cIdx, 1);
    }
    return true;
  }

  insertAt(index: number, id: ElementId): void {
    if (this.loc.has(id)) this.remove(id);
    const clamped = Math.max(0, Math.min(this.count, index));
    if (this.chunks.length === 0) {
      const single = [id];
      this.chunks.push(single);
      this.loc.set(id, single);
      this.count = 1;
      return;
    }
    let rem = clamped;
    let cIdx = this.chunks.length - 1;
    for (let i = 0; i < this.chunks.length; i += 1) {
      const c = this.chunks[i]!;
      if (rem <= c.length) {
        cIdx = i;
        break;
      }
      rem -= c.length;
    }
    const chunk = this.chunks[cIdx]!;
    chunk.splice(rem, 0, id);
    this.loc.set(id, chunk);
    this.count += 1;
    if (chunk.length >= CHUNK_SPLIT_SIZE) {
      const right = chunk.splice(CHUNK_TARGET_SIZE);
      for (let i = 0; i < right.length; i += 1) {
        this.loc.set(right[i]!, right);
      }
      this.chunks.splice(cIdx + 1, 0, right);
    }
  }

  /**
   * Exact ChunkedOrder equivalent of `applyPriorityPlacement`. Returns `true`
   * when placement fell back to `insertionIndexForPriority` because neither
   * `beforeId` nor `afterId` was present.
   */
  applyPlacement(targetId: ElementId, placement: PriorityPlacement): boolean {
    this.remove(targetId);
    const beforeIndex = placement.beforeId === undefined ? -1 : this.indexOf(placement.beforeId);
    const afterIndex = placement.afterId === undefined ? -1 : this.indexOf(placement.afterId);
    let index: number;
    let usedFallback = false;
    if (beforeIndex >= 0 && afterIndex >= 0 && afterIndex < beforeIndex) {
      index = afterIndex + 1;
    } else if (beforeIndex >= 0) {
      index = beforeIndex;
    } else if (afterIndex >= 0) {
      index = afterIndex + 1;
    } else {
      index = insertionIndexForPriority(placement.requestedPriority, this.count + 1);
      usedFallback = true;
    }
    this.insertAt(index, targetId);
    return usedFallback;
  }

  toArray(): ElementId[] {
    const out = new Array<ElementId>(this.count);
    let k = 0;
    for (let i = 0; i < this.chunks.length; i += 1) {
      const c = this.chunks[i]!;
      for (let j = 0; j < c.length; j += 1) {
        out[k++] = c[j]!;
      }
    }
    return out;
  }
}

export function applyPriorityPlacement(
  currentOrder: readonly ElementId[],
  targetId: ElementId,
  placement: PriorityPlacement,
): ElementId[] {
  const order = currentOrder.filter((id) => id !== targetId);
  const beforeIndex = placement.beforeId === undefined
    ? -1
    : order.indexOf(placement.beforeId);
  const afterIndex = placement.afterId === undefined
    ? -1
    : order.indexOf(placement.afterId);
  let index: number;

  if (beforeIndex >= 0 && afterIndex >= 0 && afterIndex < beforeIndex) {
    index = afterIndex + 1;
  } else if (beforeIndex >= 0) {
    index = beforeIndex;
  } else if (afterIndex >= 0) {
    index = afterIndex + 1;
  } else {
    index = insertionIndexForPriority(placement.requestedPriority, order.length + 1);
  }

  order.splice(index, 0, targetId);
  return order;
}

export function applyPriorityPlacementsWithMeta(
  initialOrder: readonly ElementId[],
  placements: ReadonlyArray<{ target: ElementId; placement: PriorityPlacement }>,
  hasElement?: (id: ElementId) => boolean,
): { order: ElementId[]; usedLengthFallback: boolean } {
  if (placements.length === 0) {
    return { order: [...initialOrder], usedLengthFallback: false };
  }
  const chunked = new ChunkedOrder(initialOrder);
  let usedLengthFallback = false;
  for (let i = 0; i < placements.length; i += 1) {
    const { target, placement } = placements[i]!;
    if (hasElement && !hasElement(target)) continue;
    // Consecutive placements of the same target immediately remove the prior
    // insertion before inspecting neighbors, so only the last in a run has effect.
    let nextIdx = i + 1;
    while (
      nextIdx < placements.length &&
      hasElement &&
      !hasElement(placements[nextIdx]!.target)
    ) {
      nextIdx += 1;
    }
    if (nextIdx < placements.length && placements[nextIdx]!.target === target) {
      continue;
    }
    if (chunked.applyPlacement(target, placement)) {
      usedLengthFallback = true;
    }
  }
  return { order: chunked.toArray(), usedLengthFallback };
}

export function applyPriorityPlacementsBatch(
  initialOrder: readonly ElementId[],
  placements: ReadonlyArray<{ target: ElementId; placement: PriorityPlacement }>,
  hasElement?: (id: ElementId) => boolean,
): ElementId[] {
  return applyPriorityPlacementsWithMeta(initialOrder, placements, hasElement).order;
}

export function projectRelativePriorities(
  order: readonly ElementId[],
): Map<ElementId, number> {
  const priorities = new Map<ElementId, number>();
  const denominator = order.length - 1;
  for (let index = 0; index < order.length; index += 1) {
    priorities.set(order[index], denominator <= 0 ? 0 : index * 100 / denominator);
  }
  return priorities;
}

function stableSelection(
  order: readonly ElementId[],
  selected: Iterable<ElementId>,
): ElementId[] {
  const selectedSet = new Set(selected);
  return order.filter((value) => selectedSet.has(value));
}

function placementAtChunkedIndex(
  without: ChunkedOrder,
  targetId: ElementId,
  index: number,
): PriorityPlacementIntent {
  const clamped = Math.min(without.length, Math.max(0, index));
  const total = without.length + 1;
  return {
    targetId,
    requestedPriority: priorityForPosition(clamped + 1, total),
    beforeId: without.at(clamped),
    afterId: clamped > 0 ? without.at(clamped - 1) : undefined,
  };
}

function planFinalOrder(
  initialOrder: readonly ElementId[],
  selectedIds: readonly ElementId[],
  finalOrder: readonly ElementId[],
): PriorityBatchPlan {
  const working = new ChunkedOrder(initialOrder);
  const intents: PriorityPlacementIntent[] = [];
  const selectedSet = new Set(selectedIds);
  for (let desiredIndex = 0; desiredIndex < finalOrder.length; desiredIndex += 1) {
    const targetId = finalOrder[desiredIndex]!;
    if (!selectedSet.has(targetId)) continue;
    working.remove(targetId);
    const index =
      desiredIndex === 0 ? 0 : working.indexOf(finalOrder[desiredIndex - 1]!) + 1;
    const intent = placementAtChunkedIndex(working, targetId, index);
    intents.push(intent);
    working.applyPlacement(targetId, intent);
  }
  return {
    initialOrder: [...initialOrder],
    finalOrder: [...finalOrder],
    intents,
    selectedIds: [...selectedIds],
  };
}

export function planBlockInsertion(
  initialOrder: readonly ElementId[],
  selected: Iterable<ElementId>,
  position: number,
): PriorityBatchPlan {
  const selectedIds = stableSelection(initialOrder, selected);
  const selectedSet = new Set(selectedIds);
  const remaining = initialOrder.filter((id) => !selectedSet.has(id));
  const index = Math.min(remaining.length, Math.max(0, Math.round(position) - 1));
  const finalOrder = [...remaining.slice(0, index), ...selectedIds, ...remaining.slice(index)];
  return planFinalOrder(initialOrder, selectedIds, finalOrder);
}

export function planAdjacentBlockMove(
  initialOrder: readonly ElementId[],
  selected: Iterable<ElementId>,
  direction: -1 | 1,
): PriorityBatchPlan {
  const selectedIds = stableSelection(initialOrder, selected);
  if (selectedIds.length === 0) return planFinalOrder(initialOrder, [], initialOrder);
  const selectedSet = new Set(selectedIds);
  const first = initialOrder.indexOf(selectedIds[0]);
  const before = initialOrder.slice(0, first).filter((id) => !selectedSet.has(id)).length;
  return planBlockInsertion(initialOrder, selectedIds, before + 1 + direction);
}

export function planMultiplierChange(
  initialOrder: readonly ElementId[],
  selected: Iterable<ElementId>,
  multiplier: number,
): PriorityBatchPlan {
  const selectedIds = stableSelection(initialOrder, selected);
  const working = new ChunkedOrder(initialOrder);
  const total = initialOrder.length;
  for (const targetId of selectedIds) {
    const current = working.indexOf(targetId);
    const currentPriority = priorityForPosition(current + 1, total);
    working.remove(targetId);
    const targetIndex = insertionIndexForPriority(currentPriority * multiplier, total);
    working.insertAt(targetIndex, targetId);
  }
  return planFinalOrder(initialOrder, selectedIds, working.toArray());
}

export function planSpread(
  initialOrder: readonly ElementId[],
  selected: Iterable<ElementId>,
  startPriority: number,
  endPriority: number,
): PriorityBatchPlan {
  return planPriorityTargets(initialOrder, selected, (index, count) =>
    count <= 1
      ? clampPriority(startPriority)
      : clampPriority(startPriority) + index *
        (clampPriority(endPriority) - clampPriority(startPriority)) / (count - 1));
}

export function planAdjust(
  initialOrder: readonly ElementId[],
  selected: Iterable<ElementId>,
  startPriority: number,
  endPriority: number,
): PriorityBatchPlan {
  const selectedIds = stableSelection(initialOrder, selected);
  const initialIndexById = new Map<ElementId, number>();
  for (let i = 0; i < initialOrder.length; i += 1) {
    initialIndexById.set(initialOrder[i]!, i);
  }
  const original = selectedIds.map((id) =>
    priorityForPosition((initialIndexById.get(id) ?? 0) + 1, initialOrder.length));
  const min = original[0] ?? 0;
  const max = original[original.length - 1] ?? min;
  return planPriorityTargets(initialOrder, selectedIds, (index) => {
    const ratio = max === min ? (selectedIds.length <= 1 ? 0 : index / (selectedIds.length - 1))
      : (original[index] - min) / (max - min);
    return clampPriority(startPriority) + ratio *
      (clampPriority(endPriority) - clampPriority(startPriority));
  });
}

function planPriorityTargets(
  initialOrder: readonly ElementId[],
  selected: Iterable<ElementId>,
  target: (index: number, count: number) => number,
): PriorityBatchPlan {
  const selectedIds = stableSelection(initialOrder, selected);
  const working = new ChunkedOrder(initialOrder);
  const total = initialOrder.length;
  for (let index = 0; index < selectedIds.length; index += 1) {
    const targetId = selectedIds[index]!;
    working.remove(targetId);
    working.insertAt(insertionIndexForPriority(target(index, selectedIds.length), total), targetId);
  }
  return planFinalOrder(initialOrder, selectedIds, working.toArray());
}

export function formatPriority(priority: number): string {
  return clampPriority(priority).toFixed(4).replace(/\.?0+$/, "");
}
