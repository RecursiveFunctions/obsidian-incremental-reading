# SuperMemo 20 parity specification (shipped in 0.17.0)

> [!NOTE]
> **Historical design record (`0.17.0`)**
> All six capability phases below shipped in `0.17.0`. For current live invariants see [`DESIGN.md`](DESIGN.md); for security mitigations see [`SECURITY-THREAT-MODEL.md`](SECURITY-THREAT-MODEL.md).

---

## System boundary

```mermaid
flowchart LR
    Learner([Learner])
    Vault([Obsidian vault<br/>Notes, PDFs, media, YAML])
    Sync([Multi-device sync])
    SM([SuperMemo 18/20 files<br/>Q&A .txt, .xml, binary])
    Plugin[[Incremental Reading plugin<br/>Offline .ir/ ledger & views]]

    Learner -->|Grades, extracts, quizzes, filters| Plugin
    Plugin -->|Queue, curves, 3-year simulator| Learner
    Vault <-->|Markdown, ir_concept / ir_ref, .ir/ JSONL| Plugin
    Sync <-->|Per-device JSONL shards| Vault
    SM <-->|Two-way collection exchange| Plugin
```

---

## Shipped capability phases

| Phase | Scope | Key guarantees |
| :--- | :--- | :--- |
| **1. Core SM-20 scheduler & 0-5 grading** | 5-model Algorithm Arena (`SM-2`, `SM-15`, `SM-19`, `SM-20`, `FSRS`) with adaptive recall-accuracy weights, schema v4 `sm20-matrix.json`, seeded interval dispersion with Undo re-roll, and optional `0-5` grading. | Rebuilds matrices from `.ir/` history on upgrade without moving existing card `due` dates; stays switchable with FSRS-6 at any time. |
| **2. Simulator & memory curves** | 3-year async workload/retention simulator in **Stats**, per-item forgetting curves in **Element Info** (`I`), model accuracy tables, and CSV exports. | Runs in non-blocking async slices and cancels cleanly when Stats closes. |
| **3. Collection filters, Spread & Repair** | Numeric/date range filters, subset search-and-replace, linear priority redistribution (**Spread Priorities**), and dry-run/one-click collection & history repair. | Search-and-replace updates note bodies via `saveBody` without corrupting YAML frontmatter. |
| **4. Concept Groups & References** | `ConceptGroup` (`targetFolder`, `defaultPriority`, `template`) and `ReferenceMetadata` (`title`, `author`, `date`, `source`, `link`) with two-way `ir_concept` / `ir_ref` YAML sync. | Child extracts and flashcards inherit their parent's concept group and source citation automatically. |
| **5. Interactive quizzes & polygons** | Typed spelling clozes (`{{c1:=answer::hint}}`), multiple-choice (`ir-mcq`), sequence ordering (`ir-order`), and multi-vertex polygon image masks. | Keyboard-complete inside the single review surface; suggested grades highlight on reveal without surprising auto-advance. |
| **6. Two-way SuperMemo exchange** | Q&A `.txt`, SuperMemo `.xml`, and SM18/SM20 binary folder import/export including schedules, histories, concepts, references, and audio/video timestamps. | Sanitizes imported markup locally and enforces vault-relative path guards on every file write. |

---

## Upgrade and sync assumptions

| Concern | Design response |
| :--- | :--- |
| **Upgrading older vaults** | Replays `.ir/` review events into schema v4 matrices in the background while leaving every existing `StoredCard.due` timestamp untouched until that card's next review. |
| **4-button vs. 6-button grading** | Defaults to `1-4` (`Again / Hard / Good / Easy`) and supports `0-5` in Settings (`2x3` Fail/Pass grid on compact screens), mapping cleanly between SM-20 and FSRS-6. |
| **Manual YAML edits & multi-device sync** | Reconciles `ir_concept` and `ir_ref` frontmatter edits with loop-suppression guards, and folds all `.ir/` shards deterministically in `(lamport, id)` order. |
| **Excluded SuperMemo subsystems** | Sleep/circadian logs and day-planner tasklists stay out of scope (see [`FUTURE-PLANS.md`](FUTURE-PLANS.md)). |
