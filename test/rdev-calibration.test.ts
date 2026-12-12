import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ARENA_SCHEDULER_IDS,
  blendedPrediction,
  calibrationVerdictFor,
  collectRdevObservations,
  computeRdevCalibration,
  decileForPriority,
  rdevDrillDown,
  summarizeRdevObservations,
  type ArenaSchedulerId,
  type RdevObservation,
} from "../src/ir/rdev-calibration";
import { newDeviceId, newElementId, newEventId, type ElementId } from "../src/ir/ids";
import { newElement, type IrEvent, type StoredCard } from "../src/ir/model";
import { scheduleSm20Item } from "../src/ir/sm20-scheduler";

const NOW = 1_760_000_000_000;
const DAY_MS = 86_400_000;
const DEV = newDeviceId();

type ObsOverride = Omit<Partial<RdevObservation>, "predictions"> & {
  predictions?: Partial<Record<ArenaSchedulerId, number>>;
};

function obs(overrides: ObsOverride = {}): RdevObservation {
  const { predictions, ...rest } = overrides;
  return {
    elementId: "el_1" as ElementId,
    eventId: "ev_1",
    reviewTs: NOW,
    lastReviewTs: NOW - 10 * DAY_MS,
    grade: 3,
    smGrade: 4,
    gradeLabel: "Good",
    observedGoodEasy: true,
    priority: 50,
    elapsedDays: 10,
    prevStability: 10,
    prevScheduledDays: 10,
    extrapolated: false,
    ...rest,
    predictions: {
      sm2: 0.8,
      sm15: 0.85,
      sm19: 0.9,
      sm20: 0.9,
      fsrs: 0.88,
      ...predictions,
    },
  };
}

function bulk(count: number, make: (i: number) => ObsOverride): RdevObservation[] {
  return Array.from({ length: count }, (_, i) =>
    obs({ elementId: `el_${i}` as ElementId, eventId: `ev_${i}`, ...make(i) }),
  );
}

test("summarizeRdevObservations: per-scheduler observed, predicted, R-dev for all 5 Arena models", () => {
  // 50 reviews: alternating predicted R gives variance; 45/50 Good/Easy = 0.9.
  const observations = bulk(50, (i) => ({
    observedGoodEasy: i < 45,
    predictions: {
      sm2: i % 2 === 0 ? 0.7 : 0.9, // mean 0.8
      sm15: i % 2 === 0 ? 0.8 : 1.0, // mean 0.9
      sm19: i % 2 === 0 ? 0.75 : 0.95, // mean 0.85
      sm20: i % 2 === 0 ? 0.8 : 1.0, // mean 0.9
      fsrs: i % 2 === 0 ? 0.6 : 0.8, // mean 0.7
    },
  }));
  const { byScheduler } = summarizeRdevObservations(observations);
  assert.deepEqual(
    byScheduler.map((s) => s.scheduler),
    [...ARENA_SCHEDULER_IDS],
  );
  const byId = new Map(byScheduler.map((s) => [s.scheduler, s]));
  assert.equal(byId.get("sm2")!.observedRetention, 0.9);
  assert.equal(byId.get("sm2")!.predictedRetention, 0.8);
  assert.equal(byId.get("sm2")!.rDev, 0.1); // easier than SM-2 predicted
  assert.equal(byId.get("sm15")!.rDev, 0);
  assert.equal(byId.get("sm19")!.rDev, 0.05);
  assert.equal(byId.get("fsrs")!.rDev, 0.2);
  for (const s of byScheduler) assert.equal(s.count, 50);
});

test("calibrationVerdictFor: thin data under 50 reviews masks other signals", () => {
  assert.equal(
    calibrationVerdictFor({ count: 49, rDev: 0, predictedVariance: 0.01, extrapolatingShare: 0 }),
    "thin data",
  );
  const { byScheduler } = summarizeRdevObservations(
    bulk(10, () => ({ predictions: { sm20: 0.9 } })),
  );
  assert.ok(byScheduler.every((s) => s.verdict === "thin data"));
});

test("calibrationVerdictFor: unidentified when predicted R barely varies", () => {
  assert.equal(
    calibrationVerdictFor({ count: 100, rDev: 0.01, predictedVariance: 0, extrapolatingShare: 0 }),
    "unidentified",
  );
  assert.equal(
    calibrationVerdictFor({ count: 100, rDev: 0.01, predictedVariance: 0.00005, extrapolatingShare: 0 }),
    "unidentified",
  );
});

test("calibrationVerdictFor: extrapolating takes precedence over calibrated", () => {
  assert.equal(
    calibrationVerdictFor({ count: 100, rDev: 0, predictedVariance: 0.01, extrapolatingShare: 0.25 }),
    "extrapolating",
  );
  const observations = bulk(50, (i) => ({
    observedGoodEasy: i < 45,
    extrapolated: i < 13, // 26% arrived after 2x stability
    predictions: { sm20: i % 2 === 0 ? 0.8 : 1.0 },
  }));
  const sm20 = summarizeRdevObservations(observations).byScheduler.find((s) => s.scheduler === "sm20")!;
  assert.equal(sm20.rDev, 0);
  assert.equal(sm20.verdict, "extrapolating");
});

test("calibrationVerdictFor: calibrated within +/-5%, miscalibrated beyond", () => {
  assert.equal(
    calibrationVerdictFor({ count: 100, rDev: 0.05, predictedVariance: 0.01, extrapolatingShare: 0 }),
    "calibrated",
  );
  assert.equal(
    calibrationVerdictFor({ count: 100, rDev: -0.05, predictedVariance: 0.01, extrapolatingShare: 0 }),
    "calibrated",
  );
  assert.equal(
    calibrationVerdictFor({ count: 100, rDev: -0.051, predictedVariance: 0.01, extrapolatingShare: 0 }),
    "miscalibrated",
  );
  assert.equal(
    calibrationVerdictFor({ count: 100, rDev: 0.2, predictedVariance: 0.01, extrapolatingShare: 0 }),
    "miscalibrated",
  );
});

test("decileForPriority and decile summaries cover 0-100, exclude unknown priority", () => {
  assert.equal(decileForPriority(0), 0);
  assert.equal(decileForPriority(9.9), 0);
  assert.equal(decileForPriority(10), 1);
  assert.equal(decileForPriority(100), 9);
  assert.equal(decileForPriority(null), null);
  assert.equal(decileForPriority(Number.NaN), null);

  const observations = [
    obs({ elementId: "a" as ElementId, priority: 5, observedGoodEasy: true, predictions: { sm20: 1 } }),
    obs({ elementId: "b" as ElementId, priority: 15, observedGoodEasy: false, predictions: { sm20: 1 } }),
    obs({ elementId: "c" as ElementId, priority: 100, observedGoodEasy: true, predictions: { sm20: 1 } }),
    obs({ elementId: "d" as ElementId, priority: null, observedGoodEasy: true }),
  ];
  const { byDecile, byScheduler } = summarizeRdevObservations(observations, {
    arenaWeights: { sm2: 0, sm15: 0, sm19: 0, sm20: 100, fsrs: 0 },
  });
  assert.equal(byDecile.length, 10);
  assert.equal(byDecile[0]!.label, "P0-9");
  assert.equal(byDecile[0]!.count, 1);
  assert.equal(byDecile[0]!.observedRetention, 1);
  assert.equal(byDecile[0]!.predictedRetention, 1);
  assert.equal(byDecile[0]!.rDev, 0);
  assert.equal(byDecile[1]!.observedRetention, 0);
  assert.equal(byDecile[9]!.label, "P90-100");
  assert.equal(byDecile[9]!.count, 1);
  assert.equal(byDecile[5]!.count, 0);
  assert.equal(byDecile[5]!.rDev, null);
  // Null-priority review still counts in the per-scheduler grid.
  assert.equal(byScheduler[0]!.count, 4);
  assert.equal(
    byDecile.reduce((s, d) => s + d.count, 0),
    3,
  );
});

test("blendedPrediction follows the supplied Arena weights", () => {
  const o = obs({ predictions: { sm2: 0.2, sm15: 0.4, sm19: 0.6, sm20: 0.8, fsrs: 1.0 } });
  assert.equal(
    blendedPrediction(o, { sm2: 0, sm15: 0, sm19: 0, sm20: 100, fsrs: 0 }),
    0.8,
  );
  assert.equal(
    blendedPrediction(o, { sm2: 50, sm15: 0, sm19: 0, sm20: 0, fsrs: 50 }),
    0.6,
  );
});

test("rdevDrillDown by scheduler returns raw rows, most recent first, with that scheduler predicted R", () => {
  const observations = [
    obs({ elementId: "el_old" as ElementId, reviewTs: NOW - 5 * DAY_MS, gradeLabel: "Good", predictions: { sm15: 0.71 } }),
    obs({ elementId: "el_new" as ElementId, reviewTs: NOW, gradeLabel: "Again", grade: 1, smGrade: 1, observedGoodEasy: false, predictions: { sm15: 0.93 } }),
  ];
  const rows = rdevDrillDown(observations, { kind: "scheduler", scheduler: "sm15" });
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.elementId, "el_new");
  assert.equal(rows[0]!.reviewTs, NOW);
  assert.equal(rows[0]!.gradeLabel, "Again");
  assert.equal(rows[0]!.predictedR, 0.93);
  assert.equal(rows[1]!.predictedR, 0.71);
});

test("rdevDrillDown by decile returns only that decile with blend predicted R", () => {
  const observations = [
    obs({ elementId: "el_a" as ElementId, priority: 25, predictions: { sm20: 0.66 } }),
    obs({ elementId: "el_b" as ElementId, priority: 85, predictions: { sm20: 0.44 } }),
    obs({ elementId: "el_c" as ElementId, priority: null }),
  ];
  const rows = rdevDrillDown(observations, { kind: "decile", decile: 2 }, {
    arenaWeights: { sm2: 0, sm15: 0, sm19: 0, sm20: 100, fsrs: 0 },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.elementId, "el_a");
  assert.equal(rows[0]!.predictedR, 0.66);
  assert.equal(rows[0]!.priority, 25);
});

test("empty log yields a full 5-scheduler / 10-decile grid of thin-data nulls", () => {
  const grid = computeRdevCalibration([]);
  assert.equal(grid.sampleCount, 0);
  assert.equal(grid.byScheduler.length, 5);
  assert.ok(grid.byScheduler.every((s) => s.verdict === "thin data" && s.rDev === null));
  assert.equal(grid.byDecile.length, 10);
  assert.ok(grid.byDecile.every((d) => d.count === 0 && d.observedRetention === null));
});

// --- Event replay -----------------------------------------------------------

function baseCard(): StoredCard {
  return {
    due: NOW - 5 * DAY_MS,
    stability: 5,
    difficulty: 5,
    elapsedDays: 0,
    scheduledDays: 5,
    reps: 1,
    lapses: 0,
    state: 2,
    lastReview: NOW - 10 * DAY_MS,
  };
}

function createdEvent(elId: ElementId, card: StoredCard, priority: number, lamport: number): IrEvent {
  return {
    id: newEventId(),
    ts: NOW - 10 * DAY_MS,
    lamport,
    device: DEV,
    kind: "element-created",
    target: elId,
    payload: {
      element: {
        ...newElement({ id: elId, type: "item", priority, now: NOW - 10 * DAY_MS }),
        card,
      },
    },
  };
}

function gradedEvent(
  elId: ElementId,
  card: StoredCard,
  payload: Record<string, unknown>,
  lamport: number,
  ts: number,
): IrEvent {
  return {
    id: newEventId(),
    ts,
    lamport,
    device: DEV,
    kind: "graded",
    target: elId,
    payload: { card, ...payload },
  };
}

test("collectRdevObservations scores a follow-up Good review against all 5 Arena predictions", () => {
  const elId = newElementId();
  const c0 = baseCard();
  const c1 = scheduleSm20Item(c0, 4, NOW - 5 * DAY_MS, 0.9);
  const events: IrEvent[] = [
    createdEvent(elId, c0, 25, 1),
    gradedEvent(elId, c1, { grade: 3, smGrade: 4 }, 2, NOW - 5 * DAY_MS),
  ];
  const observations = collectRdevObservations(events);
  assert.equal(observations.length, 1);
  const o = observations[0]!;
  assert.equal(o.elementId, elId);
  assert.equal(o.reviewTs, NOW - 5 * DAY_MS);
  assert.equal(o.lastReviewTs, NOW - 10 * DAY_MS);
  assert.equal(o.grade, 3);
  assert.equal(o.smGrade, 4);
  assert.equal(o.gradeLabel, "Good");
  assert.equal(o.observedGoodEasy, true);
  assert.equal(o.priority, 25);
  assert.equal(decileForPriority(o.priority), 2);
  for (const id of ARENA_SCHEDULER_IDS) {
    assert.ok(Number.isFinite(o.predictions[id]), id);
    assert.ok(o.predictions[id] > 0 && o.predictions[id] <= 1, id);
  }

  const grid = computeRdevCalibration(events);
  assert.equal(grid.sampleCount, 1);
  assert.equal(grid.byDecile[2]!.count, 1);
  assert.equal(grid.byDecile[2]!.observedRetention, 1);
});

test("collectRdevObservations excludes the initial learning rep, undone and overridden grades", () => {
  const elId = newElementId();
  const fresh: StoredCard = { ...baseCard(), reps: 0, stability: 0 };
  const afterFirst = scheduleSm20Item(undefined, 4, NOW - 10 * DAY_MS, 0.9);
  const afterSecond = scheduleSm20Item(afterFirst, 4, NOW - 5 * DAY_MS, 0.9);
  const afterThird = scheduleSm20Item(afterSecond, 3, NOW, 0.9);
  const initial = gradedEvent(elId, afterFirst, { grade: 3, smGrade: 4 }, 2, NOW - 10 * DAY_MS);
  const scored = gradedEvent(elId, afterSecond, { grade: 3, smGrade: 4 }, 3, NOW - 5 * DAY_MS);
  const overridden = gradedEvent(elId, afterThird, { grade: 3, smGrade: 4, overridden: true }, 4, NOW);
  const events: IrEvent[] = [
    createdEvent(elId, fresh, 40, 1),
    initial,
    scored,
    overridden,
  ];
  assert.equal(collectRdevObservations(events).length, 1);

  const undo: IrEvent = {
    id: newEventId(),
    ts: NOW - 4 * DAY_MS,
    lamport: 5,
    device: DEV,
    kind: "grade-undone",
    target: elId,
    payload: { eventId: scored.id },
  };
  assert.equal(collectRdevObservations([...events, undo]).length, 0);
});

test("observed counts Good/Easy only: Hard (4-point) and Pass (SM) do not count", () => {
  const cases: Array<{ el: string; payload: Record<string, unknown>; sm: number; expected: boolean; label: string }> = [
    { el: "hard", payload: { grade: 2 }, sm: 3, expected: false, label: "Hard" },
    { el: "good", payload: { grade: 3 }, sm: 4, expected: true, label: "Good" },
    { el: "pass", payload: { smGrade: 3 }, sm: 3, expected: false, label: "Pass" },
    { el: "bright", payload: { smGrade: 5 }, sm: 5, expected: true, label: "Bright" },
  ];
  const events: IrEvent[] = [];
  let lamport = 1;
  for (const c of cases) {
    const elId = c.el as ElementId;
    const c0 = baseCard();
    const next = scheduleSm20Item(c0, c.sm as 0 | 1 | 2 | 3 | 4 | 5, NOW - 5 * DAY_MS, 0.9);
    events.push(createdEvent(elId, c0, 50, lamport++));
    events.push(gradedEvent(elId, next, c.payload, lamport++, NOW - 5 * DAY_MS));
  }
  const observations = collectRdevObservations(events);
  assert.equal(observations.length, 4);
  for (const c of cases) {
    const o = observations.find((x) => x.elementId === c.el)!;
    assert.equal(o.observedGoodEasy, c.expected, c.el);
    assert.equal(o.gradeLabel, c.label, c.el);
  }
});

test("collectRdevObservations prefers prioritySnapshot over tracked priority", () => {
  const elId = newElementId();
  const c0 = baseCard();
  const c1 = scheduleSm20Item(c0, 4, NOW - 5 * DAY_MS, 0.9);
  const events: IrEvent[] = [
    createdEvent(elId, c0, 80, 1),
    gradedEvent(elId, c1, { grade: 4, smGrade: 5, prioritySnapshot: 5 }, 2, NOW - 5 * DAY_MS),
  ];
  const observations = collectRdevObservations(events);
  assert.equal(observations.length, 1);
  assert.equal(observations[0]!.priority, 5);
  assert.equal(decileForPriority(observations[0]!.priority), 0);
});

test("collectRdevObservations falls back to caller priorities when the log has none", () => {
  const elId = newElementId();
  const c0 = baseCard();
  const c1 = scheduleSm20Item(c0, 4, NOW - 5 * DAY_MS, 0.9);
  const created: IrEvent = {
    id: newEventId(),
    ts: NOW - 10 * DAY_MS,
    lamport: 1,
    device: DEV,
    kind: "element-created",
    target: elId,
    payload: {
      element: {
        ...newElement({ id: elId, type: "item", priority: 33, now: NOW - 10 * DAY_MS }),
        priority: undefined,
        card: c0,
      },
    },
  };
  const events: IrEvent[] = [
    created,
    gradedEvent(elId, c1, { grade: 3, smGrade: 4 }, 2, NOW - 5 * DAY_MS),
  ];
  const observations = collectRdevObservations(events, {
    priorityByElement: new Map([[elId, 33]]),
  });
  assert.equal(observations.length, 1);
  assert.equal(observations[0]!.priority, 33);
  assert.equal(decileForPriority(observations[0]!.priority), 3);
});

test("collectRdevObservations flags reviews arriving after 2x previous stability", () => {
  const elId = newElementId();
  const c0: StoredCard = {
    ...baseCard(),
    stability: 2,
    lastReview: NOW - 30 * DAY_MS,
    due: NOW - 25 * DAY_MS,
  };
  const c1 = scheduleSm20Item(c0, 4, NOW, 0.9);
  const events: IrEvent[] = [
    createdEvent(elId, c0, 50, 1),
    gradedEvent(elId, c1, { grade: 3, smGrade: 4 }, 2, NOW),
  ];
  const observations = collectRdevObservations(events);
  assert.equal(observations.length, 1);
  assert.equal(observations[0]!.elapsedDays, 30);
  assert.equal(observations[0]!.extrapolated, true);
});
