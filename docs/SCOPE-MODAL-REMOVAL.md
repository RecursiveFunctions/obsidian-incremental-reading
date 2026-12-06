# Modal removal record (UI commitments #2 and #6)

> [!NOTE]
> **Historical migration record (`0.0.5`)**
> Documents the early refactor that replaced blocking `Modal` subclasses with workspace views and inline prompts. For current interface rules see [`UI-COMMITMENTS.md`](UI-COMMITMENTS.md).

---

## Migration summary

```mermaid
flowchart LR
    M1["StatsModal<br/>(blocking popup)"] -->|Phase A| V1["IrStatsView<br/>(sidebar ItemView, Alt+S)"]
    M2["PriorityModal<br/>(blocking popup)"] -->|Phase B1 / B2| V2["Inline tree & panel priority inputs<br/>(Alt+P)"]
    M3["ReviewModal<br/>(blocking popup)"] -->|Phase C1 - C4| V3["IrReviewView<br/>(single review tab + source split, Alt+R)"]
```

| Phase | Former modal | Replacement | Preserved invariants |
| :--- | :--- | :--- | :--- |
| **Phase A** | `StatsModal` | `IrStatsView` (`src/stats-view.ts`) | Opens or reveals a single sidebar leaf on `Alt+S` and detaches cleanly on plugin unload. |
| **Phase B (B1 & B2)** | `PriorityModal` | Inline priority editor in Collection (`src/tree-view.ts`), non-modal prompt bar/panels (`src/priority-prompt.ts`), and mobile priority slider sheet | `Enter` commits, `Esc` cancels, and `Alt+P` never blocks the active note with a modal dialog. |
| **Phase C (C1 - C4)** | `ReviewModal` | `IrReviewView` (`src/review-view.ts`) with pure queue helpers | Reuses one review tab with an optional side-by-side source pane, scopes single-key shortcuts (`Space`, `1-4`, `[`, `L`, `D`) to `contentEl` so Vim mode outside Review stays untouched, and keeps `processFrontMatter` separate from `saveBody`. |
