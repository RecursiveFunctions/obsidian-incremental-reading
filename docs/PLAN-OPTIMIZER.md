# Local FSRS optimizer implementation record (shipped in 0.8.0)

> [!NOTE]
> **Historical implementation record (`0.8.0`)**
> Companion to [`SCOPE-OPTIMIZER.md`](SCOPE-OPTIMIZER.md). Documents the pure-TypeScript optimizer under `src/ir/optimizer/` and its CI test oracle.

---

## Optimizer pipeline

```mermaid
flowchart LR
    Log[".ir/ graded events<br/>loadEvents()"] --> Revlog["1. revlog.ts<br/>Filter & count exclusions"]
    Revlog --> Forward["2. forward.ts<br/>ts-fsrs forward replay"]
    Forward --> Fit["3. fit.ts<br/>Seeded Adam over 21 weights + 20% held-out check"]
    Fit --> Metrics["4. metrics.ts<br/>Log-loss, calibration & interval delta preview"]
```

---

## Module layout (`src/ir/optimizer/`)

| Stage / File | Responsibility | Key invariants |
| :--- | :--- | :--- |
| **1. `revlog.ts`** | Turns `.ir/` events into per-card rating sequences (`1..4`, local day deltas including `0` for same-day reviews) and builds the `ExclusionReport`. | Counts every dropped review or card explicitly: pre-`0.7.15` unrated grades, undone grades (`undoneEventIds`), deleted elements, post-`card-reset` history cutoffs, duplicate `(target, lamport, id)` sync events, and cards with `< 2` rated reviews. |
| **2. `forward.ts`** | Replays each card's rating sequence through `ts-fsrs` itself under candidate weights `w`. | Training evaluates the exact scheduler code shipped at runtime so training and live scheduling cannot drift apart. |
| **3. `fit.ts`** | Runs seeded, deterministic mini-batch Adam over binary cross-entropy (`rating != 1`) using central-difference gradients and `clipParameters` bounds. | Async generator yields progress per step so the UI stays responsive and cancellable. Data tiers match `fsrs-rs`: `< 8` cards returns defaults, `< 64` fits `w0..w3` only, `>= 64` fits all `21` weights (`lowData: true` warning under `400` reviews). Refuses to apply any candidate that fails to beat active/default parameters on the `20%` held-out split. |
| **4. `metrics.ts`** | Computes held-out log-loss, 10-bin recall calibration, and median/p10/p90 next-interval deltas. | Applying new weights never moves existing due dates; changes take effect on each card's next review. |

---

## Settings storage and Stats UI (stage 3)

Fitted weights live in plugin settings (`fsrsParams`, `fsrsPreviousParams` for one-click revert, and `desiredRetention`), wired through `configureEngine` in `src/fsrs.ts`. Malformed or non-finite hand-edited weight arrays fall back to FSRS-6 defaults with a Notice instead of breaking review.

Inside **Stats** (`Alt+S`), the optimizer panel displays the current parameter source, runs the async fit with a Cancel button, previews the exclusion table and held-out log-loss comparison before changing anything, and offers **Apply** / **Revert**.

---

## CI oracle

`test/optimizer-oracle.test.ts` compares `src/ir/optimizer/fit.ts` against `fsrs-rs-nodejs` (`devDependency` only, never bundled into `main.js`) on a seeded synthetic learner (`~300` cards / `~2,000` reviews), asserting held-out log-loss stays within `0.03` of the Rust reference and beats unoptimized defaults. `test/optimizer-fit.test.ts` covers seed determinism, weight clamping, data tiers, and every exclusion rule without requiring native bindings.
