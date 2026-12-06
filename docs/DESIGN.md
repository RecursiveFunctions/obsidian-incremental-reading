# Design decisions

[![Storage: .ir/ ledger + Markdown](https://img.shields.io/badge/storage-.ir%2F%20ledger%20%2B%20Markdown-2563eb)](#1-storage-model)
[![Schedulers: SM-20 & FSRS-6](https://img.shields.io/badge/schedulers-SM--20%20%26%20FSRS--6-7c3aed)](#4-schedulers-and-priority)
[![Source notes: never mutated](https://img.shields.io/badge/source%20notes-never%20rewritten-16a34a)](#q3-source-note-pristine-guarantee)

Architectural invariants for **Incremental Reading for Obsidian**. For interface rules see [`UI-COMMITMENTS.md`](UI-COMMITMENTS.md); for security boundaries see [`SECURITY-THREAT-MODEL.md`](SECURITY-THREAT-MODEL.md).

> [!IMPORTANT]
> **Core invariants**
> 1. Source notes and PDFs are never modified on disk to paint extract or cloze highlights.
> 2. Flashcard items and standalone topics live as normal vault Markdown notes, while `<vault>/.ir/` is the source of truth for schedules, anchors, review history, and sidecar queues.
> 3. New vaults default to **SuperMemo 20** (`sm20`); existing pre-`0.14` vaults stay on **FSRS-6** (`fsrs`) with a one-time switch prompt, and users can switch schedulers at any time without losing history.
> 4. Postpones and **Mercy** move queue dates without recording fake reviews or altering card stability.
> 5. Selection bundles (text spans, image embeds, PDF/note regions) commit as one extract in capture order.

---

## Architecture overview

```mermaid
flowchart TB
    subgraph Vault["User vault files (portable)"]
        Notes["Markdown notes<br/>Topics, promoted extracts, clozes, quizzes, image masks"]
        Media["Binary & rich sources<br/>PDFs, EPUBs, mp4/mp3/webm/m4a/ogg/wav"]
    end

    subgraph Ledger["<vault>/.ir/ structured ledger (authoritative state)"]
        Logs["Per-device JSONL shards<br/>.ir/log/<device>.jsonl + checkpoints"]
        State["Materialized state & sidecars<br/>state/, concepts.json, sm20-matrix.json, drill.json, neural.json"]
        Inbox["Browser capture inbox<br/>.ir/inbox/cap_*.json"]
    end

    subgraph Runtime["Plugin runtime"]
        Fold["Deterministic Lamport fold<br/>Idempotent multi-device merge"]
        Sched["Schedulers & queue<br/>SM-20 5-model arena, FSRS-6, reading A-Factors, Mercy"]
        Views["Single-surface UI<br/>Review, Collection, Stats, dynamic highlight decorations"]
    end

    Inbox --> Logs
    Logs --> Fold --> State
    Notes <-->|ir_concept / ir_ref YAML sync| State
    Media --> Views
    State --> Sched --> Views
    Views -->|Append events| Logs
```

---

## 1. Storage model

| Artifact | Where it lives | Why |
| :--- | :--- | :--- |
| **Topics, clozes, quizzes & image masks** | Standard Markdown files in your vault | Keeps cards readable outside the plugin, searchable in Obsidian, and compatible with standard `{{c1::answer::hint}}` syntax. |
| **PDF & audio/video topics** | Ledger-only entries pointing at the vault file path | Binary media files cannot hold YAML frontmatter, and neither PDFs nor media files are ever mutated. |
| **Anchored extracts** | Ledger-only by default (`Alt+X`), or standalone Markdown notes when promoted (`Alt+Shift+X` / `Alt+Shift+P`) | Rapid highlighting during reading should not flood your vault with dozens of tiny files unless you ask for them. |
| **Schedules, history & sidecars** | `<vault>/.ir/` (`log/`, `state/`, `concepts.json`, `sm20-matrix.json`, `drill.json`, `neural.json`) | Multi-model scheduling state and review logs belong in structured data rather than inline HTML comments. `ir-*` frontmatter is kept as a fallback copy, while `ir_concept` and `ir_ref` sync two ways with note YAML. |

---

## 2. Extracts, PDFs, and interactive cards

| Workflow | How it is represented | Key rules |
| :--- | :--- | :--- |
| **Text extracts (`Alt+X`)** | Byte-offset hint + exact quote + prefix/suffix context in `.ir/` | `Ctrl`-selecting multiple passages joins them under one extract (enforcing a single source per batch so held spans are never silently dropped). |
| **PDF topics & extracts** | `#page=N&selection=...` text-layer locators (`pdf.segments` for multi-span, `pdf.rect` for `Alt+Shift+I` canvas crops) | All private Obsidian PDF viewer hooks stay fenced inside `src/ir/pdf-view.ts` with a DOM fallback. Clozing a PDF passage follows a two-step "extract first, then cloze" rule. |
| **Media clips** | `{ resume, start, stop }` timestamps in `src/ir/media.ts` | Local audio/video plays offline; remote stream URLs require explicit per-card user approval before loading. |
| **Interactive items** | Typed clozes (`{{c1:=answer}}`), `ir-mcq` multiple choice, `ir-order` step ordering, and `ir-occlusion` JSON blocks (rectangles + polygons in `hide-all`, `hide-one`, or single-card `click-reveal` mode) | Rendered everywhere via Markdown processors. Pre-reveal digit keys (`1-9`) toggle options or click-reveal masks without auto-revealing the card; `Space` reveals and highlights the suggested grade. |

---

## 3. Graph view and hierarchy

Obsidian's force-directed Graph view is not a design constraint for this plugin. Standalone extracts and cloze notes are ordinary Markdown files, so they show up in Graph view naturally without special hiding logic.

| Structure | How it works |
| :--- | :--- |
| **Sources hierarchy (`Alt+I`)** | Dedicated parent -> extract -> flashcard tree in Collection with breadcrumbs and subtree reparenting. |
| **Go neural (`Alt+N`)** | Persisted spreading-activation queue (`neural.json`) that walks parent/child links, wikilinks, backlinks, shared tags, and title mentions from your current card, with an inline **Due today** filter and same-day **Final Drill** (`drill.json`) for missed items. |

---

## 4. Schedulers and priority

```mermaid
flowchart LR
    Grade["Item review grade<br/>1-4 or SM-20 0-5"] --> Arena["SM-20 5-model arena<br/>SM-2, SM-15, SM-19, SM-20, FSRS"]
    Grade --> Fsrs["FSRS-6 engine<br/>Default or locally fitted 21 weights"]
    Arena --> Card["Shared StoredCard state<br/>Switchable at any time"]
    Fsrs --> Card
```

| Subsystem | Behavior |
| :--- | :--- |
| **SuperMemo 20 item scheduler** | Runs five memory models in parallel (`SM-2`, `SM-15`, `SM-19`, `SM-20`, and `FSRS`), shifting weight toward whichever model predicts your recall most accurately over `100-200` reviews, backed by `.ir/sm20-matrix.json` (schema v4) and deterministic `SplitMix32` interval dispersion that matches button previews and re-rolls on Undo. |
| **FSRS-6 & local optimizer** | Runs `ts-fsrs` with an optional local Adam optimizer (`src/ir/optimizer/`) over your review log using a `20%` held-out validation split, an explicit exclusion report, and one-click revert. Candidates worse than defaults on held-out log-loss cannot be applied. |
| **Reading topics & extracts** | Scheduled without grades using SuperMemo 20's length-based A-Factors (shorter extracts repeat sooner; child extracts inherit part of their parent's A-Factor and gently decay the parent). |
| **Collection-wide priority (`0-100`)** | Every element holds a strict relative rank across the collection. Priority cutoffs protect top material under your daily cap, passing grades nudge item priority slightly downward, and placement-priority side panels stage single or bulk imports without modal popups. |
| **Import & export** | Two-way SuperMemo `.xml`, Q&A `.txt`, and SM18/SM20 binary collection exchange (preserving schedules, histories, concepts, and references), EPUB/HTML chapter import, duplicate URL/content detection, and one-way Anki TSV export. |

---

## 5. Scheduler comparison picker

When **Show scheduler divergence picker** is turned on in Settings (off by default), cards whose candidate intervals across `SM-20`, `FSRS`, `DSR`, and `SM-2` diverge past the configured ratio (`1.5x` default, minimum `7` days) show an inline logarithmic comparison bar after grading. Manual overrides mark `overridden: true` on the grade event so calibration and optimizer passes account for them cleanly.

---

## 6. Mercy, postpones, and leeches

> [!NOTE]
> **Postponing is never a fake review**
> **Later today**, manual **Postpone**, **Jump interval**, **Advance**, and **Mercy** only adjust queue due dates. They never emit grade events or corrupt FSRS stability / SM-20 matrices.

| Tool | Role |
| :--- | :--- |
| **5-dimension Mercy (`Alt+M`)** | Ranks overflow across *Importance*, *Lateness*, *Easiness*, *Investment*, and *Recency*, caps maximum delay by priority, previews the 14-day stacked load chart, and records `batchId` + `previousDue` for one-step undo. |
| **Jump interval & Advance** | **Jump interval** moves an item to a day offset or `YYYY-MM-DD` date; **Advance** pulls selected or soonest-due items into `[0..horizonDays]` in priority order without touching Mercy postpone counters. |
| **Leech triage (`src/ir/leech.ts`)** | Flags cards by bounded lapse intervals, high-difficulty short-interval stalls, chronic postpones, and post-reset fail rates, with semi-leech warnings and confirmation-guarded **Forget / Reset schedule** (`card-reset`). |

---

## Core storage contracts (Q1 - Q3)

### Q1. Extract anchor relocation & source deletion

| Rule | Guarantee |
| :--- | :--- |
| **Layered anchor lookup** | Resolves byte offset first, falls back to whitespace/Markdown-normalized exact quote + prefix/suffix context, and repairs drifted offsets conservatively. Ambiguous matches mark the extract **needs re-anchor** rather than guessing silently. |
| **Deleted & restored sources** | Deleting a source file never deletes its child extracts (the verbatim quote lives in `.ir/`). Live deletes and startup scans write a tombstone and prompt once to promote orphans to notes, keep them ledger-only, or undo; if the file returns at that path, a prompt offers to re-link them. |

### Q2. Multi-device sync ledger & compaction

| Rule | Guarantee |
| :--- | :--- |
| **Per-device append-only shards** | Each device appends only to `.ir/log/<device>.jsonl`, preventing whole-file sync tools (Obsidian Sync, Syncthing, iCloud, Git) from clobbering concurrent reviews. Shards fold deterministically in Lamport clock order over a pure `VaultFs` adapter (`ObsidianVaultFs`). |
| **Safe compaction & checkpoints** | Shards compact locally above `250` events (or `7` days) after writing a verified archive, preserving every grade in `review-history` for the optimizer and exports. Per-device fold checkpoints speed up startup above `250` events and rebuild automatically from archives if an older event arrives or a folded grade is undone. |

### Q3. Source-note pristine guarantee

Source Markdown files are never rewritten when you create extracts or clozes. Instead, `.ir/` stores raw text slices and offsets, and the plugin paints `<mark class="ir-extract-source">` and `<mark class="ir-cloze-source">` dynamically in Live Preview/Source mode (CodeMirror 6 decorations), Reading mode (formatting-tolerant DOM post-processor), and Review's source context pane. Legacy notes that still contain older inline `<mark>` tags continue to resolve without forced migration.
