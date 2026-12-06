# Roadmap

[![Current release](https://img.shields.io/github/v/release/RecursiveFunctions/obsidian-incremental-reading?label=shipped)](../CHANGELOG.md)

High-level status of **Incremental Reading for Obsidian**. For version-by-version release notes see [`CHANGELOG.md`](../CHANGELOG.md); for internal data-model rules see [`DESIGN.md`](DESIGN.md).

---

## Milestone overview

```mermaid
flowchart LR
    M1[Core reading loop<br/>Topics, extracts, clozes, PDFs] --> M2[Overload & analytics<br/>Mercy, simulator, leech triage]
    M2 --> M3[SuperMemo 20 & media<br/>5-model scheduler, quizzes, audio/video]
    M3 --> M4[Web clips & mobile<br/>IR Capture inbox, one-handed phone UI]
    M4 --> M5[Next up<br/>Community Plugins directory submission]
```

---

## Shipped (through `0.18.0`)

| Area | What works today | Status |
| :--- | :--- | :--- |
| **Reading sources** | Markdown notes, text-layer PDFs, EPUBs, HTML files, local/streamed audio and video (`mp4`, `webm`, `mp3`, `m4a`, `ogg`, `wav`), clipboard text, and two-way SuperMemo imports/exports (`.xml`, `.txt`, SM18/SM20). | Shipped |
| **Extracts & flashcards** | In-place highlighted extracts or standalone child notes, multi-span `Ctrl` extracts, fill-in-the-blank clozes with optional hints, typed spelling clozes, multiple-choice and step-ordering quizzes, and rectangle/polygon image masks (`hide-all`, `hide-one`, and single-card `click-reveal`). | Shipped |
| **Schedulers** | SuperMemo 20 multi-model scheduler (default for new vaults) and FSRS-6 (with a local parameter optimizer), `1-4` or `0-5` grading scales, same-day Final Drill for missed cards, and lossless switching between schedulers. | Shipped |
| **Queue & overload control** | `0-100` priority ranking, priority protection under a daily review cap, **Later today** and `1-30d` postpones, interactive **Mercy** overdue spreading, **Advance** / **Jump interval**, and full undo. | Shipped |
| **Linked & filtered passes** | **Go neural** (`Alt+N`) link/tag/extract graph walks, branch review, Collection subset/filter review, and Obsidian Search review. | Shipped |
| **Collection & Stats** | Priority list and Sources tree views, Concept Groups and inherited source citations, bulk priority spreading, subset search-and-replace, integrity repair, leech triage, recall heatmaps, and a 3-year workload simulator. | Shipped |
| **Mobile & tablet UI** | Single-row thumb docks, swipe grading with one-tap **Undo** pills, keyboard-free priority sliders, portrait-keyboard-aware bottom sheets, dark-mode readable highlights, and two-tap tree reparenting. | Shipped |
| **Web capture & diagnostics** | Local `.ir/inbox/` and `obsidian://ir-capture` receiver for the companion **IR Capture** browser extension, plus an in-memory error ring, opt-in debug logging, and clipboard bug-report builder with zero automatic network calls. | Shipped |

---

## Next up

> [!NOTE]
> **Obsidian Community Plugins submission**
> Preparing the official directory submission alongside a clean automatic upgrade path for existing BRAT vaults, plus ongoing real-device polish as feedback comes in.

---

## Intentionally out of scope

| Feature | Why it stays out |
| :--- | :--- |
| **Todo lists & day planners** | Obsidian already has dedicated Tasks, Calendar, and Daily Notes plugins. This plugin focuses strictly on your reading and recall queue. |
| **Sleep & circadian logs** | Queue overload is handled directly with daily caps, priority cutoffs, postpones, and Mercy rather than lifestyle tracking. |
| **Streaks & guilt badges** | Taking a weekend off should not break a streak counter. **Stats** shows honest 7-day workload forecasts and recall rates instead, and **Mercy** cleans up the backlog when you come back. |
