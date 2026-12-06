# Local FSRS parameter optimizer scope (shipped in 0.8.0)

> [!NOTE]
> **Historical scope record (`0.8.0`)**
> Preserves why the FSRS-6 optimizer was built in pure TypeScript rather than WASM or native bindings. Implementation details live in [`PLAN-OPTIMIZER.md`](PLAN-OPTIMIZER.md).

---

## Product requirements

1. Show an explicit **exclusion report** before fitting so excluded reviews (undone grades, deleted items, pre-`0.7.15` unrated events, post-reset history, `< 2`-review cards) are never dropped silently.
2. Show a **before/after preview** (held-out log-loss and next-interval deltas) with explicit **Apply** and one-click **Revert**, running 100% locally with zero network calls.

---

## Engine choice

| Candidate | Desktop | Mobile (`app://` WebView) | Bundle & build impact | Decision |
| :--- | :--- | :--- | :--- | :--- |
| **`fsrs-browser` WASM** | Blocked | Blocked (`SharedArrayBuffer` requires cross-origin isolation) | ~300 KB binary blob | Rejected |
| **`@open-spaced-repetition/binding` (WASI)** | Node path only | Blocked in mobile WebViews | Extra WASI/worker glue | Rejected |
| **`fsrs-rs-nodejs` native addon** | Works in Node/Linux CI | Cannot run on iOS/Android | Native binary per OS | Used as **CI test oracle only** (`devDependency`) |
| **Pure TypeScript (`src/ir/optimizer/`)** | Works everywhere | Works everywhere (async UI-yielding steps) | Readable JS, keeps single runtime dep (`ts-fsrs`) | **Chosen** |
