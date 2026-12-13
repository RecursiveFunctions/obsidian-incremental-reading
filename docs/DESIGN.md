# Design decisions

[![Storage: .ir/ ledger + Markdown](https://img.shields.io/badge/storage-.ir%2F%20ledger%20%2B%20Markdown-2563eb)](#1-storage-model)
[![Schedulers: SM-20 & FSRS-6](https://img.shields.io/badge/schedulers-SM--20%20%26%20FSRS--6-7c3aed)](#4-schedulers-and-priority)
[![Source notes: never mutated](https://img.shields.io/badge/source%20notes-never%20rewritten-16a34a)](#q3-source-note-pristine-guarantee)

Architectural invariants for **Incremental Reading for Obsidian**. For interface rules see [`UI-COMMITMENTS.md`](UI-COMMITMENTS.md); for security boundaries see [`SECURITY-THREAT-MODEL.md`](SECURITY-THREAT-MODEL.md).

> [!IMPORTANT]
> **Core invariants**
> 1. Source notes and PDFs are never modified on disk when you mark topics, advance reading passes, or create extracts and clozes.
> 2. Flashcard items and promoted extracts live as normal vault Markdown notes, while `<vault>/.ir/` is the source of truth for schedules, anchors, review history, and sidecar queues.
> 3. New vaults default to **SuperMemo 20** (`sm20`); existing pre-`0.14` vaults stay on **FSRS-6** (`fsrs`) with a one-time switch prompt, and users can switch schedulers at any time without losing review history or resetting mature cards.
> 4. Postpones, **Advance**, and **Mercy** move queue dates without recording fake reviews or altering card stability.
> 5. Selection bundles (text spans, whole image embeds, and cropped PDF or note regions) commit as one extract in capture order.

---

## Architecture overview

```mermaid
flowchart TB
    subgraph Vault["User vault files (portable)"]
        Notes["Markdown notes<br/>Untouched source topics + standalone flashcard notes"]
        Media["Binary & rich sources<br/>PDFs, EPUBs, mp4/mp3/webm/m4a/ogg/wav"]
    end

    subgraph Ledger["<vault>/.ir/ structured ledger (authoritative state)"]
        Logs["Per-device JSONL shards<br/>.ir/log/<device>.jsonl + .ir/sidecar-log/<device>.jsonl"]
        Hist["Permanent grade history & checkpoints<br/>review-history/<device>.jsonl + checkpoint/"]
        State["Materialized caches<br/>state/ & sm20-matrix-<device>.json"]
        Inbox["Browser capture inbox<br/>.ir/inbox/cap_*.json"]
    end

    subgraph Runtime["Plugin runtime"]
        Fold["Deterministic logical fold<br/>Code-unit tie-break across devices"]
        Sched["Schedulers & queue<br/>SM-20 5-model arena, FSRS-6, reading A-Factors, Mercy"]
        Views["Single-surface UI<br/>Review, Collection, Stats, dynamic highlight decorations"]
    end

    Inbox --> Logs
    Logs --> Fold --> State
    Logs --> Hist
    Notes <-->|Flashcard YAML fallback & read-only source quotes| State
    Media --> Views
    State --> Sched --> Views
    Views -->|Append events| Logs
```

---

## 1. Storage model

| Artifact | Where it lives | Why |
| :--- | :--- | :--- |
| **Source notes, PDFs & audio/video topics** | Ledger-only entries pointing at the vault file path | Existing notes, PDFs, and media files stay completely untouched on disk, avoiding YAML churn with Linter, Dataview, Git, or Obsidian Sync. |
| **Clozes, quizzes, image masks & promoted extracts** | Standard Markdown files in your vault | Keeps flashcards readable outside the plugin, searchable in Obsidian, and compatible with standard `{{c1::answer::hint}}` syntax (`ir-*` YAML is maintained as a fallback copy on standalone item notes). |
| **Anchored extracts** | Ledger-only by default (`Alt+X`), or standalone Markdown notes when promoted (`Alt+Shift+X` / `Alt+Shift+P`) | Rapid highlighting during reading does not flood your vault with dozens of tiny files unless you ask for them. |
| **Schedules, history & sidecars** | `<vault>/.ir/` (`log/`, `sidecar-log/`, `review-history/`, `checkpoint/`, `state/`) | Both element changes (`log/<device>.jsonl`) and sidecars (`sidecar-log/<device>.jsonl` for bookmarks, concept groups, drill and neural queues, sessions, auto-postpone markers, and imported SM-20 baselines) append per device so multi-device sync merges cleanly. |

---

## 2. Extracts, PDFs, and interactive cards

| Workflow | How it is represented | Key rules |
| :--- | :--- | :--- |
| **Text extracts & selection bundles (`Alt+X`)** | UTF-16 character offset hint + exact quote + surrogate-safe prefix/suffix context in `.ir/` | Hold `Ctrl`/`Cmd` while selecting text, `Ctrl`/`Cmd`+clicking images, or dragging PDF/note region crops to collect a bundle in capture order. Commit uses one live source snapshot and skips only parts already fully covered by resolved extracts; partial overlaps and boundary-touching selections remain intact. If every part was already extracted, the operation performs no writes. |
| **PDF topics & extracts** | `#page=N&selection=...` text-layer locators (`pdf.segments` for multi-span, normalized region rectangles for canvas crops) | Private Obsidian PDF viewer hooks stay isolated with a DOM fallback. Region rectangles are validated before storage and painted as source overlays without changing PDF bytes. Drag, held, committed, and focused states use distinct theme colors; popout and rerender cleanup prevents duplicate overlay layers. Clozing a PDF passage follows a two-step "extract first, then cloze" rule. |
| **Media clips** | Validated descriptors plus `{ resume, start, stop }` timestamps in `.ir/` | Local audio/video plays offline. External video embeds remain absent until explicit per-card approval; consent is session-scoped and cleared when Review closes or resets. YouTube links in descriptor notes are canonicalized to a validated ID and use the privacy-enhanced embed after approval; invalid descriptors are refused instead of falling back to text topics. |
| **Interactive items** | Typed clozes (`{{c1:=answer}}`), `ir-mcq` multiple choice, `ir-order` step ordering, and `ir-occlusion` JSON blocks (rectangles + polygons in `hide-all`, `hide-one`, or single-card `click-reveal` mode) | Rendered everywhere via Markdown processors. Pre-reveal digit keys (`1-9`) toggle options or click-reveal masks without auto-revealing the card; `Space` reveals and highlights the suggested grade. |

---

## 3. Graph view and hierarchy

Obsidian's force-directed Graph view is not a design constraint for this plugin. Standalone extracts and cloze notes are ordinary Markdown files, so they show up in Graph view naturally without special hiding logic.

| Structure | How it works |
| :--- | :--- |
| **Sources hierarchy (`Alt+I`)** | Dedicated parent -> extract -> flashcard tree in Collection with breadcrumbs and subtree reparenting. |
| **Go neural (`Alt+N`)** | Event-logged spreading-activation queue that walks parent/child links, wikilinks, backlinks, shared tags, and title mentions from your current card, with an inline **Due today** filter and same-day **Final Drill** for missed items. |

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
| **SuperMemo 20 item scheduler** | Runs five memory models in parallel (`SM-2`, `SM-15`, `SM-19`, `SM-20`, and `FSRS`), shifting weight toward whichever model predicts your recall most accurately (half-saturation at `150` reviews after an initial `10`-review floor), backed by per-device `sm20-matrix-<device>.json` caches (schema v4), sidecar-logged baselines, and deterministic `SplitMix32` interval dispersion that matches button previews and persists Undo re-rolls across reloads. |
| **FSRS-6 & local optimizer** | Runs `ts-fsrs` (clamping ultra-mature SM-20 stabilities cleanly to the FSRS 100-year ceiling on switch) with an optional local Adam optimizer over `review-history` using a deterministic `20%` held-out validation split, an explicit exclusion report, and one-click revert. Candidates worse than active or default weights on held-out log-loss cannot be applied. |
| **Reading topics & extracts** | Scheduled without grades using SuperMemo 20's length-based A-Factors (shorter extracts repeat sooner; child extracts inherit part of their parent's A-Factor and gently decay the parent inside `.ir/`). |
| **Collection-wide priority (`0-100`)** | Every element holds a strict relative rank across the collection. Priority cutoffs protect top material under your daily cap, passing grades nudge item priority slightly downward, and placement-priority side panels stage single or bulk imports without modal popups. |
| **Import & export** | Two-way SuperMemo `.xml` (including `<RepHist>` grade history, inline `[...]` clozes, and European/US locale dates), Q&A `.txt`, and SM18/SM20 binary collection exchange (local calendar `TDateTime` parity and 39-byte `RepetitionHistory.dat` rows), schema-documented browser inbox capture (`schemas/ir-inbox-envelope.schema.json`), read-only Zotero/CSL citation frontmatter harvesting, EPUB/HTML chapter import, duplicate detection, and HTML-aware Anki TSV export (translating typed clozes, `ir-mcq`, `ir-order`, wikilinks, and image embeds). |

---

## 5. Scheduler comparison picker

When **Show scheduler interval alerts** is turned on in Settings (off by default), grading a card compares all five Arena models (`SM-2`, `SM-15`, `SM-19`, `SM-20`, and `FSRS`) plus their weighted average against SuperMemo 20's three configurable alert thresholds: minimum interval (`14` days default), model difference (`40%` default), and jump factor (`2.5x` previous interval default). When an alert triggers, a non-blocking inline logarithmic comparison bar opens in the Review dock with `1-5` model picks, **Ask less** (one-click threshold relaxation), `Enter` to accept, and `Escape` to keep the default interval without dropping the grade. Manual overrides mark `overridden: true` on the grade event so SM-20 matrix calibration and history replay preserve them cleanly.

---

## 6. Mercy, postpones, and leeches

> [!NOTE]
> **Postponing is never a fake review**
> **Later today**, manual **Postpone**, **Advance**, and **Mercy** adjust queue due dates only, while **Jump interval** sets an explicit manual interval (`Ctrl+J` parity). None of them emit grade events or corrupt FSRS stability or SM-20 recall matrices.

| Tool | Role |
| :--- | :--- |
| **5-dimension Mercy (`Alt+M`)** | Ranks overflow across *Importance*, *Lateness*, *Easiness*, *Investment*, and *Recency*, caps maximum delay by priority, previews the 14-day stacked load chart, and records `batchId` + `previousDue` for one-step undo. |
| **Jump interval & Advance** | **Jump interval** sets an explicit day offset or `YYYY-MM-DD` target interval without logging a grade; **Advance** pulls selected or soonest-due items into `[0..horizonDays]` in priority order without touching intervals or Mercy postpone counters. |
| **Leech triage** | Flags cards by bounded lapse intervals, high-difficulty short-interval stalls, chronic postpones, and post-reset fail rates, with semi-leech warnings and confirmation-guarded **Forget / Reset schedule** (`card-reset`). |

---

## Core storage contracts (Q1 - Q3)

### Q1. Extract anchor relocation & source deletion

| Rule | Guarantee |
| :--- | :--- |
| **Layered anchor lookup** | Resolves UTF-16 character offset first, falls back to exact quote + prefix/suffix context, and then whitespace/Markdown-normalized quote + normalized context. Ambiguous matches persist `needs-reanchor` on the extract (activating Collection and Review repair banners) rather than guessing when recorded context does not match. |
| **Snapshot provenance fallback** | Generated blocks (Dataview, math, backlinks, transclusions), stale bundle edits, ambiguous duplicates, and readable external views never attach guessed offsets to host notes. Instead, they save a reviewable detached snapshot with optional additive provenance metadata so older plugin versions can still fold and review the item while newer builds preserve source hints and rename tracking. |
| **Deleted & restored sources** | Deleting a source file never deletes its child extracts (the verbatim quote lives in `.ir/`). Live deletes and startup scans write a tombstone and prompt to promote orphans to notes, keep them ledger-only, or keep waiting; if the file returns at that path, a prompt offers to re-link them. |

### Q2. Multi-device sync ledger & compaction

| Rule | Guarantee |
| :--- | :--- |
| **Per-device append-only shards** | Each device mints a persistent vault-local UUID in Obsidian `localStorage` (avoiding mobile and hostname collisions) and appends only to `.ir/log/<device>.jsonl` and `.ir/sidecar-log/<device>.jsonl`, preventing whole-file sync tools (Obsidian Sync, Syncthing, iCloud, Git) from clobbering concurrent reviews, bookmarks, concepts, or queues. Shards fold deterministically in `(lamport, id)` UTF-16 code-unit order over a pure `VaultFs` adapter, and older plugin versions skip unknown future event kinds with a diagnostic warning while leaving them uncovered for replay after upgrading. |
| **Safe compaction & checkpoints** | Shards compact locally above `250` events (or `7` days) after verifying archives, writing permanent grade logs to `review-history/<device>.jsonl` (feeding the FSRS optimizer, Stats, and SuperMemo exports) and coalescing older structural archives while pruning superseded sidecar events. Per-device checkpoints verify payload digests on read, skip cold-start archive scans when head signatures match, track `coveredElementIds` so recreated notes never inherit deleted schedules, and rebuild automatically from archives when older events or undos arrive. |

### Q3. Source-note pristine guarantee

Source Markdown notes and PDFs are never rewritten on disk when you mark topics, advance reading schedules, or create extracts and clozes. Instead, `.ir/` stores schedules, raw text slices, and character offsets, and the plugin paints `<mark class="ir-extract-source">` and `<mark class="ir-cloze-source">` dynamically from the stored source quote across Live Preview/Source mode (CodeMirror 6 decorations), Reading mode (multi-block, formatting-tolerant DOM post-processor), and Review's source context pane. Legacy notes that still contain older inline `<mark>` tags or `ir-*` YAML continue to resolve without forced migration.

### Q4. Diagnostics are bounded metadata, not user content

The in-memory diagnostic ring records stable plugin action names, coarse surfaces, outcomes, warnings, and errors. It does not record selected prose, note titles, filenames, vault paths, vault names, clipboard contents, media IDs, URLs, or custom folder/deck/separator values. Plugin errors and action breadcrumbs retain reserved capacity, while third-party console output has a separate cap so unrelated plugins cannot crowd out the sequence that led to a bug. The ring is never persisted and clears when Obsidian closes. **Report a bug** opens only on explicit user action, gives first-party events priority within the bounded issue URL, and copies a reviewable full report to the clipboard.
