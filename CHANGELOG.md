# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Click-to-reveal single-card image occlusion & browser capture inbox**: Image occlusion adds **Click to reveal (single card)** alongside *Hide all* and *Hide one* — draw rectangles (`R`) or polygons (`P`) on one card and tap or press `1`–`9` to uncover masks in any order before pressing `Space` to reveal the rest and grade. Also imports pending clips from `<vault>/.ir/inbox` and `obsidian://ir-capture` links from the **IR Capture** browser extension (multi-tab priority spreading, extracts/clozes, and video timestamps).
- **Report a bug button & optional debug logging**: Settings adds a **Diagnostics** section (plus **Report a bug** command) that copies versions, settings, and recent activity (paths and ids only, never note text) and opens the GitHub form, with an optional **Debug logging** toggle.

### Fixed

- **Sharp, accurate PDF source highlights**: PDF highlights and region crops now line up with the text instead of sitting slightly down and to the right, highlight only the characters you selected rather than the whole line, paint every overlapping extract on the same line, keep their highlight when promoted to a standalone note, and stop painting stale marks if a source PDF was deleted.
- **Extract across formatted lists & short or repeated phrases**: Selecting multiple bulleted, numbered, or task list items with bold, code, or links now extracts cleanly by matching line boundaries, and short or repeated selections in Reading mode use surrounding context automatically instead of asking you to re-select.
- **Cleaner mobile portrait keyboard & consistent Extract / Cloze buttons**: Portrait keyboards in Review and Quick Capture now slim inactive dock rows and lift sheets above the keyboard, the floating brain button hides while typing unless text is selected, duplicate Extract/Cloze popups above the Review dock are gone, and boundary drags, notes (Editing & Reading), PDFs, and *Extract with priority* keep your selection reliably.

## [0.17.1] — 2026-11-27

### Fixed

- **Cleaner review bars on Android tablets and landscape screens**: Tablets and landscape mobile panes now keep the review dock on one compact row of grade buttons plus `⋯` instead of stacking all 11 desktop action buttons, freeing up much more room to read. 8-inch Android tablets are now recognized properly as tablets in both portrait and landscape, and opening Element Info (`Info`) scrolls inside its own panel instead of pushing your grade buttons behind Obsidian's floating mobile toolbar.
- **Mobile bottom sheets, narrow phone drawers, and touch targets**: Bottom sheets in Collection and Review (`Filters`, `Collection actions`, `Bookmarks`, and `Priority`) now open cleanly above Obsidian's bottom navigation bar and stay clear of Android's 3-button system bar so bottom options are never blocked. Fixed sideways overflow in Collection tool drawers and image occlusion toolbars on narrow phones, bumped checkboxes and quiz/drawer buttons up to comfortable finger tap sizes, and silenced the one-time SM-20 switch prompt on vaults already using SM-20.
- **Smoother touch image occlusion**: You can now run `Image occlusion items from image` straight from any note or reading topic that has an embedded diagram without opening the raw image file first. Polygon masks now draw with finger taps, snap closed more forgivingly when you tap back on the first point, include an `Undo point` button, and stay steady without scrolling the page, flashing the image, or popping up the keyboard mid-draw.

## [0.17.0] — 2026-11-27

### Added

- **All five SuperMemo 20 schedulers working together, plus optional 0 to 5 grading**: SM-20 now runs SuperMemo 20's Algorithm Arena (`SM-2`, `SM-15`, `SM-19`, `SM-20`, and `FSRS`) at the same time, gradually giving more weight to whichever model predicts your memory best over 100 to 200 reviews (with manual sliders in Settings if you want to tune the mix). Sibling cards created on the same day spread out across nearby days instead of clumping together, grade-button previews match what gets scheduled, Undo rolls a fresh interval, and existing vaults upgrade in the background without moving any current due dates. You can also switch to SuperMemo's `0` to `5` grading scale, shown as a 2x3 Fail/Pass grid on narrow panes and phones.
- **Interactive quizzes, polygon occlusion, Concept Groups, and inherited citations**: Added typed Spell-Pad clozes (`{{c1:=answer}}`), multiple-choice (`ir-mcq`), and step-ordering (`ir-order`) quizzes (plus editor insert commands) that highlight the recommended grade on reveal so `Space` confirms it. The image occlusion editor now draws multi-point polygons alongside rectangles, Concept Groups route new extracts and cards into dedicated folders with templates and default priorities, source citations pass down automatically to child extracts and cards, and new chop commands trim finished reading text before or after your cursor.
- **3-year workload simulator, cleaner drawers, and SuperMemo import/export preview**: IR stats adds a Simulator tab to forecast daily reviews, backlog, and retention up to 3 years out, plus a stability-gain heatmap and scheduler accuracy comparisons. Element Info (`I`) gets a live forgetting curve and tucks detailed fields behind collapsible sections so panels stay easy to scan. Collection adds numeric range filters, Spread Priorities, subset search-and-replace, collection repair, and a preview drawer for importing and exporting SuperMemo `.xml`, Q&A `.txt`, and binary collections.

## [0.16.0] — 2026-11-26

### Added

- **Video and audio incremental reading**: You can now mark local video and audio files (`mp4`, `webm`, `mp3`, `m4a`, `ogg`, `wav`) — or notes pointing to a media stream — as IR topics. Review opens a built-in player that picks up right where you left off, pauses automatically at the end of a clip, shows your extracted clips on a timeline bar, and lets you mark start/stop points and extract timestamped clips with `Alt+X` (all 100% offline-first).
- **Keep going when you finish today's queue**: The "Nothing due right now" and "Session complete" screens now have a one-click button (plus `Alt+Shift+A`) to pull your next batch of soonest-due cards into today's session — and you can still undo the whole batch in one step if you change your mind.
- **Smarter leech options, interval chart, and CSV exports**: Added early "semi-leech" warnings when a card is one lapse away from becoming a leech, along with a simple setting to handle leeches manually, warn early, auto-postpone, or auto-reset on a fail. Stats also gets a new interval-spread bar chart and one-click CSV exports for recall and category difficulty, plus smoother daily tie-shuffling in custom queues.

### Fixed

- **PDF highlights on bullet lists and full-page extracts**: Extracting multi-bullet passages or whole pages from PDFs now highlights every selected line consistently instead of skipping bullets or paragraphs, and Review reuses its own PDF tab cleanly as you move from card to card.
- **Safer multi-select holds and reused note names**: Holding `Ctrl` selections in one note or PDF and pressing `Alt+X` somewhere else now warns you instead of quietly dropping what you held. Creating new clozes or extracts at a filename that used to belong to a renamed or deleted note works reliably again, alongside fixes for multi-cursor editor extracts, orphan recovery, and SuperMemo history imports.

## [0.15.4] — 2026-11-23

### Fixed

- **Highlights now show up right where you place them, in any mode**: Fixed a timing bug where creating a cloze could drop its highlight position, hooked up live highlights inside the Review pane's built-in editor, and made sure unsaved edits are picked up right away instead of lagging behind disk saves.
- **Short clozes and repeated words**: Short clozes like `ATP` or `SSH` (under 4 characters) now highlight properly in Preview and Reading mode, and repeated words or words near bold/italic text, links, or callouts highlight the exact spot you selected instead of jumping to another paragraph.
- **Edited extracts and Windows line endings**: Making a cloze after editing an extract card no longer shifts the highlight to the wrong words, notes with Windows (`CRLF`) line endings stay lined up in the editor, and `Alt+X` / `Alt+Z` in normal note tabs won't get grabbed by a Review tab open in the background.

## [0.15.3] — 2026-11-23

### Fixed

- **Block repeated reading interval stretch after `Previous` (`[`)** (`src/ir/review-keys.ts`, `src/review-view.ts`): Tracked reading elements already advanced via `Next` / `Space` in the active session (`advancedSlotIds`, `canAdvanceReadingInSession`) so stepping back with `[` and pressing `Space` advances the queue cursor without re-multiplying the element's interval or emitting duplicate `topic-advanced` events.
- **Prevent duplicate cards and grading bars on overlapping renders** (`src/review-view.ts`): Serialized and coalesced `renderCard()` with `renderSeq` + `renderInFlight`, cleared `host` immediately before building card columns and dock controls, and awaited transition renders inside `advance()` and `previousNow()` before releasing `actionGate`.

## [0.15.2] — 2026-11-23

### Fixed

- **Markdown heading extraction in Reading View & Live Preview** (`src/ir/selection-map.ts`, `main.ts`, `src/review-view.ts`): Skipped non-body preview chrome (`.mod-header`, `.inline-title`, `.metadata-container`, `.heading-collapse-indicator` SVGs) and scanned past textless children in `offsetAtBoundary` so selections starting on headings like `## examples` no longer fail mapping. Prioritized occurrence-aware fuzzy matching over `locateTextInBody` and added `expandSelectionAroundHeadingPrefix` so extracted cards preserve `## ` while clozes stay inside the heading.
- **Cross-block heading highlight painting** (`src/ir/extract-reading-marks.ts`, `src/ir/fuzzy-text.ts`): Inserted block-boundary spacing in `wrapNthOccurrenceAcrossNodes` so extracts spanning a heading and following paragraph highlight accurately in one pass.

## [0.15.1] — 2026-11-23

### Fixed

- **Legacy ledger ID compatibility** (`src/ir/model.ts`, `src/ir/ledger.ts`): Allowed `ev_mig_` / `el_mig_` migration IDs over 128 characters, `auto-postpone:<device>:<day>:<index>` event IDs containing colons, and `el_tomb:` / `el_restored:` sentinel targets on tombstone and restore events while still rejecting path-traversal and control characters.
- **Ledger reconcile `VaultFs.remove` context** (`src/ir/ledger.ts`): Invoked `this.fs.remove(...)` directly instead of detaching the method reference, preventing `Cannot read properties of undefined (reading 'adapter')` when pruning stale `.ir/state/` or `.ir/tombstones.json` files through `ObsidianVaultFs`.

## [0.15.0] — 2026-11-22

### Added

- **3-layer progressive disclosure UX** (#61–#65): Calm Review dock with card-header utilities, humanized rank chip, unified `Reschedule…` bar, on-demand `Element Info (I)` telemetry drawer (`R%`, `S`, `D`, `SInc`, shadow intervals, rank/delta, reading stats), 3-tab `IR stats` (`Overview | Triage | Models & SM-20`) with clickable 20-category Priority FI subsets, collapsible **Advanced scheduling & SM-20** settings, and responsive `compact`/`medium`/`expanded` container tiers with the unified Mobile Hub FAB and Touch Selection Bar.
- **Non-modal placement-priority panels** (#89, #90, #91): Unbound commands and context-menu entries to mark a note/PDF with an explicit placement priority (`Use default` or route already-IR files to the priority editor), bulk-stage folders and multi-selected files (`files-menu`) with default / fixed / even-spaced range priorities, and extract selections with `Use computed`, `Use default`, or 0–100 child priority while preserving parent A-Factor decay.
- **SM-20 post-lapse curve, 3D `SInc` smoothing & retention reconciliation** (#68, #70, #73): Difficulty/lapse `0x00ce0600` scaling in `computePostLapseStability`, `smoothSm20SincCube` (`0x00a93480`/`0x00a93510`), `> 0.5` retention-bin outlier reconciliation (`0x00c243f0`) in `calibrateSm20Retrievability`, `computeBlendedForgettingCurveRetention` (`0x00cad6a0`), and non-positive interval (`0x00d1e8a0`) + grade/lapse mismatch (`0x00d1bde0`) repairs on SuperMemo import.

### Fixed

- **Scale & import hardening** (#74–#77, #82–#86, #92–#95): O(N) `planFinalOrder` + debounced Distribute inputs, Aho-Corasick title-mention matching in Neural review, O(N) colliding title suffixes, single-write frontmatter + `reconcileNew` batch import, `.mem` `filespace_slot` (`0x16`) + HTML/image attachment resolution, Delphi `TDateTime` clamping, vault-relative path containment, empty-quote guard in `resolveAnchor`, bookmark load-failure guard, `Later today` undo tagging, and divergence tooltip keys.

## [0.14.2] — 2026-11-21

### Added

- **Vault-wide duplicate URL & content guard** (`src/ir/bulk-import.ts`, `main.ts`): `bulkImport` and mobile capture now check normalized URLs (ledger `anchor.url` plus Markdown frontmatter `url`/`source`) and content fingerprints (ledger text plus frontmatter-stripped Markdown bodies), surfacing a non-blocking Notice with **Open existing**, **Append as extract**, and **Import anyway** actions.
- **Zero-dependency EPUB & HTML document importer** (`src/ir/zip-read.ts`, `src/ir/html-to-markdown.ts`, `src/ir/epub-opf.ts`, `src/ir/epub-import.ts`, `main.ts`): Added PKZIP decoding with zip-bomb caps, shared HTML-to-Markdown conversion (tables, lists, fenced code, `<img src>` / SVG `<image href>` attachment embeds), and `Import EPUB or HTML document` (plus file-menu entry) producing a Book parent topic, ordered Chapter child topics, wikilink TOC/cross-links, and attachments.
- **SM-20 `Advance` & Obsidian `via search` review sessions** (`src/ir/manual-schedule.ts`, `src/ir/search-view.ts`, `src/review.ts`, `src/review-view.ts`, `src/tree-view.ts`, `main.ts`): Added priority-ordered `Advance` rescheduling across `[0..horizonDays]` (with undoable `manual-reschedule` events), `Review Obsidian search results (due / all)`, and `Review filtered` in Collection with a `via search` session provenance chip.
- **Neural session `Due today` toggle** (`src/ir/neural.ts`, `src/ir/settings-data.ts`, `src/review.ts`, `src/review-view.ts`, `main.ts`): Added an inline `Due today` toggle chip (`neuralDueOnly`) on the Neural session bar that filters candidate/popped slots to elements due today while keeping unvisited seeds and associative bridges intact.
- **Stats 26-week activity heatmap, rolling true retention & bounded leech triage** (`src/ir/leech.ts`, `src/ir/stats.ts`, `src/stats-view.ts`, `src/sm18-ir-mechanics.ts`, `src/settings.ts`, `main.ts`): Added interval-bounded leech detection (`maxLapseIntervalDays`), post-reset `failRate`, interactive leech threshold inputs and `Forget / Reset` action, 26-week calendar activity heatmap, 30-day rolling 7-day true retention trend, and simulated `(position, 100 - P)` dispersion curve preview in Settings.

### Changed

- **SM-20 early-review stability damping & growth-floor bypass** (`src/ir/sm20-matrix.ts`, `src/ir/sm20-scheduler.ts`): Reviews completed before `prevS` (`elapsedDays < prevS` and `retrievability > desiredRetention`) proportionally scale stability gain by `(1 - R) / (1 - target)` and bypass the `1.1x` minimum interval growth floor.

### Fixed

- **Mobile FAB viewport coordinates, bottom-nav clearance & active-review hiding** (`styles.css`, `src/ir/mobile-hub.ts`, `main.ts`): Added safe-area `right`/`bottom` positioning for `.ir-mobile-capture-fab` and `.ir-mobile-review-fab` (preventing `(0, 0)` header overlap), raised `.ir-mobile-shell` above Obsidian's mobile bottom bar, and auto-hid auxiliary mobile overlays while `IrReviewView` is active so `.ir-review-dock` is never obstructed.
- **Mobile vertical scroll vs. swipe gesture collision** (`src/ir/review-touch-gestures.ts`): Guarded vertical (`up`/`down`) swipe locking when `.ir-review-swipe-zone` has scrollable vertical overflow so reading or scrolling long cards never triggers accidental advances or grades.
- **Desktop Review overflow parity & Tablet Live Preview** (`src/review-view.ts`, `src/ir/review-live-preview.ts`, `styles.css`): Exposed `Jump interval…` and SM-20 `Advance…` via the `⋯` overflow menu on desktop, enabled Live Preview editing on tablets (`Platform.isTablet`), and widened the landscape tablet Source column.
- **Collection mode-switch filter preservation & touch tap responsiveness** (`src/tree-view.ts`): Preserved active search text and type filters when toggling `Priority` ↔ `Sources` and bypassed the 300 ms double-click disambiguation timer on touch devices.
- **Divergence Picker log scale & theme CSS variables** (`src/review-view.ts`, `styles.css`): Switched `DIVERGENCE_TRACK_SCALE` to `"log"` so long SM-20/SM-2 intervals do not crush short FSRS segments and replaced inline `hsl(...)` fills with Obsidian theme variables.
- **Conditional Settings sub-sliders & Leech `Forget / Reset` confirmation** (`src/settings.ts`, `src/stats-view.ts`): Hid custom dispersion sliders unless `Priority queue preset` is `Custom`, hid `Priority-aware scheduling` sub-sliders when disabled, and added `promptConfirm` before `Forget / Reset` clears card memory in Stats Leech triage.
- **SM-20 scheduler, matrix & priority A-Factor edge cases** (`src/ir/sm20-scheduler.ts`, `src/ir/sm20-matrix.ts`, `src/ir/ledger.ts`, `src/ir/priority-scheduling.ts`, `src/review-view.ts`, `main.ts`): Fixed 0-based `(dIdx-1, sIdx-1, rIdx-1)` indexing of `alg17/*.dat` 21×21×21 cubes to match `0x00cde2d0` (`ABC of SuperMemo 20` `StabilityIncrease.dat`), aligned `calibrateSm20Retrievability` with `0x00ce5140` + `0x00a8d320` (`Recall = A * R + B` weighted by `round(cases) + 1e-5`), bumped `sm20-matrix.json` cache schema to v2, inferred `elapsedDays` from `due` and `scheduledDays` when `lastReview` is absent, restricted the early-review growth-floor bypass to `elapsedDays < prevS && retrievability > desiredRetention`, excluded unmemorized first reps (`prevReps === 0`) and overridden grades from SM-20 matrix updates, handled compacted `afterEventId` cursors, and preserved valid `[1.01, 1.1)` reading A-Factors when priority scheduling is disabled.
- **SuperMemo collection import fidelity** (`src/ir/sm-collection-import.ts`, `main.ts`): Recursively scanned nested `TFileSpace` bucket directories (`elements/<bucket>/<slot>.*`), accepted topic A-Factors down to `1.01`, filtered non-item / status codes (e.g. `grade = 8`) in `RepetitionHistory.dat`, decoded per-history `int16 / 10000` difficulty, and preserved authoritative `ElementInfo.dat` card schedules across `IrLedger` replay.
- **Mercy, Postpone, JumpInterval & `Later today` consistency** (`src/ir/mercy.ts`, `src/ir/manual-schedule.ts`, `src/ir/stats.ts`, `src/ir/mercy-modal.ts`, `src/tree-view.ts`, `main.ts`): Excluded `later-today` events from `readingReps`, leech `recentPostponeCount` resets, and the 26-week activity heatmap; fixed `planAdvancedPostpone` (`dilute` no longer pulls future-due items backwards and `advance` shifts earlier from `entry.dueMs` clamped to `>= now`); accounted for already-protected overdue items in startup advanced auto-postpone; passed per-element priority-scheduled retention into `buildMercyEntries`; clamped far-future `YYYY-MM-DD` `JumpInterval` due timestamps; batched Collection `bulkPostpone` under a single undoable `batchId` with frontmatter `ir-due` sync; and guarded `undoLastMercy` against `card-reset`.

## [0.14.1] — 2026-11-20

### Fixed

- **Mobile shell, Capture FAB, and Review FAB `.is-hidden` rules & immediate toggle sync** (`styles.css`, `main.ts`, `src/settings.ts`): Added `display: none` rules for `.ir-mobile-shell.is-hidden`, `.ir-mobile-capture-fab.is-hidden`, and `.ir-mobile-review-fab.is-hidden`, and triggered `refreshMobileVisibility()` immediately when mobile settings toggles change (#48).
- **Review edit-mode selection loss on toolbar click** (`src/review-view.ts`): Kept `.ir-review-textarea` enabled (`readOnly` instead of `disabled`) while `runAction` is active and fell back to `.ir-review-textarea` in `resolveSelection()` when focus shifts to a dock button (#49).
- **CRLF and UTF-8 BOM frontmatter stripping & offset alignment** (`src/ir/frontmatter-body.ts`, `src/ir/extract-decorations.ts`, `src/ir/extract-range.ts`): Unified `FRONTMATTER_RE` (`/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/`) across frontmatter stripping, body offset mapping, and decoration/editor range calculation (#47).
- **First-run migration `metadataCache` readiness guard** (`main.ts`): Added `awaitMetadataCacheReady()` before `enumerateIrNotes()` in `runMigrationIfOwed` and aborted empty migration commits when markdown files exist with unindexed `metadataCache` entries (#44).
- **Startup orphan recovery $O(N \cdot M)$ scaling bottleneck** (`src/ir/orphan-notes.ts`): Pre-sorted ledger events once, indexed historical and vault paths by basename and prefix rewrite, and maintained incremental collection sort order during `planOrphanRecoveries` (#45).
- **Obsidian API version floor & adapter guards** (`manifest.json`, `versions.json`, `main.ts`, `src/ir/obsidian-vault-fs.ts`): Raised `minAppVersion` to `1.7.2`, added `trashFileSafe` and `getAvailableAttachmentPathSafe` fallbacks in `main.ts`, and guarded `adapter.mkdir` / `adapter.remove` in `ObsidianVaultFs` (#46).

## [0.14.0] — 2026-11-19

### Added

- **Pure analytical SM-20 item scheduler & unified dispatcher** (`src/ir/sm20-scheduler.ts`, `src/ir/item-scheduler.ts`, `src/ir/grade-divergence.ts`, `src/ir/grade-preview.ts`, `src/review-view.ts`): Added SuperMemo 20's analytical stability-increase (`SInc`) item scheduler with bankers-rounded 1..20 difficulty/stability/repetition axis transforms, minimum interval growth floor, and lossless switching between `sm20` and `fsrs`. Upgraded the post-grade Divergence Picker to compare all four schedulers (`SM-20`, `FSRS`, `DSR`, `SM-2`).
- **SM-20 new-vault default & one-time upgrade offer** (`src/ir/settings-data.ts`, `src/ir/settings-resolve.ts`, `src/sm20-offer-modal.ts`, `src/settings.ts`, `src/stats-view.ts`, `main.ts`): New installs default to `SM-20` while existing vaults grandfather to `FSRS-6` and display a one-time modal offering to switch or keep current settings.
- **SM-20 queue randomization curve, priority postpone ceiling & 20-category forgetting index** (`src/sm18-ir-mechanics.ts`, `src/queue.ts`, `src/ir/mercy.ts`, `src/ir/priority-analytics.ts`, `src/settings.ts`, `src/stats-view.ts`): Wired `sliderToRepSortFactor` with a live dispersion preview bar in Settings, capped per-element postpone horizons by priority (`postponeCeilingForPriority`), and added a 20-category forgetting-index breakdown by priority in Stats.
- **Persisted same-day Final Drill** (`src/ir/drill.ts`, `src/ir/ledger.ts`, `src/review.ts`, `src/review-view.ts`, `main.ts`): Recall items graded Again or Hard (`< Good`) automatically enter a generation-scoped daily `drill.json` queue and re-test at the end of the session (or via `Start Final Drill`) until passed without altering long-term intervals or adding duplicate ledger grades.
- **Dynamic spreading-activation Neural Queue** (`src/ir/neural.ts`, `src/ir/ledger.ts`, `src/review.ts`, `src/review-view.ts`, `main.ts`): Persisted the active neural frontier in `neural.json`, dynamically exciting neighbors on review/extract/cloze/edit actions with recency cooldown and capacity eviction, plus a `Resume Neural Queue` command.
- **Multi-criteria leech diagnostics & isolated schedule reset** (`src/ir/leech.ts`, `src/ir/model.ts`, `src/ir/log.ts`, `src/ir/optimizer/revlog.ts`, `src/tree-view.ts`, `main.ts`): Added leech detection across lapses, high-difficulty short-interval items, and chronic postpones; added a `Leeches only` filter and row badge in Collection; and added `Forget / Reset schedule` (`card-reset`) to reset an element's schedule while excluding pre-reset reviews from optimizer fitting.
- **JumpInterval rescheduling, branch/subset review & sibling duplication** (`src/ir/manual-schedule.ts`, `src/ir/tree.ts`, `src/review.ts`, `src/review-view.ts`, `src/tree-view.ts`, `main.ts`): Added inline `Jump interval…` rescheduling (by day count or `YYYY-MM-DD` date with topic A-Factor scaling), `Review branch (due / all)`, multi-select `Review (N)` and `+ Session` in Collection, and sibling duplication for extracts and cloze items.
- **SM18 / SM20 rich collection importer & duplicate guard** (`src/sm18-format-read.ts`, `src/ir/sm-collection-import.ts`, `src/ir/bulk-import.ts`, `main.ts`): Completed binary registry parsing (`.mem`, `.ptr`, `.rtx`), added `Import SuperMemo collection (SM18 / SM20)` supporting stride-1 `compon.dat` resynchronization, 9-kind registry joins, `DisplayAt` Q&A cloze synthesis, `RepetitionHistory.dat` migration, and reading bookmarks, plus URL/content-fingerprint duplicate guards.

### Removed

- **Duplicate DSR shadow scheduler & unused tree-actions helper** (`src/dsr-scheduler.ts`, `src/ir/tree-actions.ts`): Consolidated DSR shadow predictions onto `src/sm18-scheduler.ts`.

## [0.13.3] — 2026-11-17

### Fixed

- **Manual postpone anchor & undo metadata** (`src/ir/mercy.ts`, `main.ts`, `src/review-view.ts`): Manual postpone now anchors at `max(currentDue, now)` so future-scheduled elements always move forward, and records `previousDue`, `batchId`, and `operation` for undo (#27).
- **Duplicate grading & dismissed-card resurfacing on Previous** (`src/review-view.ts`, `src/ir/review-navigation.ts`): Navigating backward via **Previous** no longer allows re-grading an already-graded item unless undone, and dismissed elements are spliced out of the active queue (#33).
- **Ledger read/write error surfacing** (`src/ir/ledger.ts`, `src/review-view.ts`, `main.ts`, `src/ir/status-bar.ts`): Failed ledger writes abort in-session review transitions with an explicit notice, and corrupt ledger shards surface an error banner in review and `!` state in the status bar (#31, #32).
- **Mercy ordinal weights, repetition count, and auto-postpone horizon** (`src/ir/mercy.ts`, `main.ts`): Fixed weight-to-dimension mapping in `mercyOrdinal`, wired actual review counts into startup auto-postpone, and spread startup overflow across the 14-day horizon (#26, #30, #34).
- **Settings wiring for `reviewsPerReading` and mobile review layout** (`src/ir/scheduler.ts`, `src/review-view.ts`, `src/settings.ts`): Wired `reviewsPerReading` into interleaving when priority queue policy is disabled and applied `mobileReviewLayout`, `mobileFontScale`, and `mobileButtonSize` to the review pane (#29).
- **Review reading extract guard, bookmark cursor offset, and edit flush** (`src/ir/extract-spans.ts`, `src/review-view.ts`, `main.ts`): Fixed inverted `isReading` guard in `buildHubExtractEntries`, preserved character-offset bookmarks in `reviewBodyCursor`, guarded `next` / `later` / `dismiss` / `endNeuralMode` on `flushEdits()`, and synced `elementsById` + `A-Factor` frontmatter dual-writes (#40).
- **Anchor normalized offset mapping & frontmatter stripping on re-anchor** (`src/ir/anchor.ts`, `main.ts`): Aligned normalized index mapping with `normalizeForMatch` when notes start with markdown syntax, and stripped YAML frontmatter before resolving anchors in `applyIrReanchor` (#37).
- **Bulk import paragraph breaks** (`src/ir/bulk-import.ts`): Preserved blank lines between body paragraphs when synthesizing a topic title from the first line (#39).
- **Mobile capture scheduling & mode inputs** (`src/ir/mobile-capture.ts`, `main.ts`): Initialized FSRS cards and topic schedules on mobile-captured items/extracts, created vault notes for captured topics, and toggled hint/title inputs when switching capture modes (#38).
- **Monotonic Lamport clock & batch priority dual-write** (`main.ts`): Stamped monotonic `Math.max(now, nextLamport)` across live mutations and `recordElement`, and resolved note files during batch priority updates so `ir-priority` dual-writes to YAML frontmatter (#36).
- **Session/Stats concurrent render guards & Collection state filter expand** (`src/session-view.ts`, `src/stats-view.ts`, `src/ir/session-log.ts`, `src/tree-view.ts`): Guarded async renders with `renderToken`, fell back to `anchor.sourcePath` in session log entries, cancelled pending click timers on tree close, and expanded ancestor rows when state filters are active (#41).

### Changed

- **DRY/KISS refactoring** (`src/ir/extract-spans.ts`, `src/review-view.ts`, `src/tree-view.ts`, `main.ts`): Unified structural extract span discovery, replaced positional view constructors with typed `IrTreeViewHost` and `IrReviewViewHost` bags, and consolidated ledger/frontmatter mutation plumbing.

## [0.13.2] — 2026-11-14

### Fixed

- **Review pane reuse when sole tab is open** (`main.ts`, `src/review-view.ts`): Re-running `Start IR review`, `Start neural review`, `Start random review`, or resuming a reading bookmark when the review pane is the only tab in the workspace now adopts the new session in place (`IrReviewView.adoptSession`) instead of detaching the leaf and throwing `No tab group found` (#21 — reported by @smdecomp).
- **Collection view (`Alt+I`) open latency and scale bottlenecks** (`src/tree-view.ts`, `main.ts`): Precomputed global priority ranks once per render ($O(n \log n)$ vs. $O(n^2 \log n)$ per-row sorting), eliminated the duplicate render on `openTreeView()` when a review pane is active, skipped loading cloze note bodies when spoilers are not masked, and added progressive chunked DOM rendering so 2,000–10,000 element collections paint their initial viewport in milliseconds (#22 — reported by @smdecomp).

## [0.13.1] — 2026-11-14

### Added

- **14-day Mercy load distribution chart** (`src/ir/mercy-chart.ts`, `src/ir/mercy-modal.ts`, `styles.css`): Replaced the plain-text future load list in the `Alt+M` Mercy preview modal with a stacked horizontal bar chart comparing existing scheduled load against newly postponed `+Mercy` overflow and the daily ceiling (#14).

### Fixed

- **Mercy modal slider focus & drag continuity** (`src/ir/mercy-modal.ts`): Separated static control rows from the live results container so dragging **Daily ceiling** or **Priority cutoff** updates the preview in place without destroying the active slider element (#14).

## [0.13.0] — 2026-11-14

### Added

- **Multi-factor Mercy scoring** (`src/ir/mercy.ts`, `src/settings.ts`): Mercy and auto-postpone now rank due overflow across five weighted dimensions (**Importance**, **Lateness**, **Easiness**, **Investment**, and **Recency**) paired with a baseline interval-growth curve.
- **Interactive Mercy preview (`Alt+M`)** (`src/ir/mercy-modal.ts`): Live controls for **Daily ceiling**, **Priority cutoff**, and the **Multi-factor Mercy scoring** toggle that recompute the redistribution on the fly and preview the elements and target dates being postponed.
- **3-model scheduler divergence (`FSRS` / `DSR` / `SM-2`)** (`src/dsr-scheduler.ts`, `src/ir/grade-divergence.ts`): Added a power-law **DSR** shadow scheduler alongside FSRS-6 and SM-2 in the post-grade Divergence Picker.
- **Priority-scaled first topic intervals** (`src/topic.ts`): When priority-aware scheduling is enabled, fresh topics scale their initial interval by collection priority position.
- **Ledger history and starvation protection** (`src/ir/mercy.ts`, `main.ts`): Derived real `topic-advanced` review counts and `recentPostponeCount` (resetting to `0` once reviewed) from the ledger, and wired the advanced auto-postpone policy into startup execution.

## [0.12.1] — 2026-10-09

### Changed

- **README and positioning copy** now lead with the reading workflow, overload
  control (Mercy, daily ceiling, priority protection), and an honest alpha
  status. Adds `docs/FORUM-SHOWCASE-DRAFT.md` for forum-style outreach.

## [0.12.0] — 2026-10-09

### Added

- **Mobile capture, review, and shell.** Capture FAB (extract / cloze / topic),
  review FAB with compact and comfortable layouts, bottom navigation shell,
  mobile settings (FAB toggles, layout, font size, buttons), and CSS for sheets
  and docks. Pure helpers in `src/ir/mobile-capture.ts` and
  `src/ir/mobile-review-logic.ts`.

## [0.11.1] — 2026-10-08

### Fixed

- **Collection priority controls** expose percentage placement and adjacent
  block moves in the tree (wired through the relative-priority planners).

## [0.11.0] — 2026-10-08

### Changed

- **Collection (Alt+I)** overhauls priority and Sources UX: clearer hierarchy,
  move/drag flows, and README wording that matches “source-aware collection”
  instead of a generic element tree label.

## [0.10.0] — 2026-10-08

### Added

- **Deterministic priority queue policies** with Strict, Balanced, and
  Discovery presets, separate item/reading jitter, random mid-interval review,
  and restart-safe session snapshots.
- **Opt-in startup auto-postpone** that preserves work newly due today, plus
  priority-aware FSRS retention and topic A-Factor scheduling for future
  reviews.
- **Priority-protection analytics** (exact daily storage) and grade-time
  priority audit metadata for retention analysis.
- **Position-aware and bulk priority planning** for adjacent moves, multiplier
  changes, Spread, and Adjust.

## [0.9.1] — 2026-10-08

### Fixed

- **Priority is one strict collection-wide relative order.** Setting or
  inheriting a percentage inserts the element at that position and shifts later
  elements; legacy duplicate priorities migrate newest-first, then by element
  id. Priority controls display and accept up to four decimal places.

## [0.9.0] — 2026-10-08

### Changed

- **Mercy and review deferral** can postpone child elements with the parent,
  with an expanded Mercy preview and modal flow.

## [0.8.3] — 2026-09-28

### Fixed

- **Dismiss and other review actions** route through the ledger again so
  persistence and action safety match the store-backed queue (recovering cases
  where frontmatter-only dismiss could drift from `.ir/`).

## [0.8.2] — 2026-09-27

### Fixed

- **Ledger migrations now prove their data is durable before they commit.** A
  migration writes and reads back its generation log before `meta.json` marks
  it complete. Reset and nuke start an empty generation, so stale root or old
  generation logs cannot revive previous reviews.
- **Compaction recovery keeps durable work instead of dropping a whole shard.**
  When a verified matching archive exists, the loader keeps every complete,
  validated event before a syntactically torn final JSONL line, writes a
  verified recovery archive, and repairs the local shard before another event
  can append. A failed repair cannot erase complete post-compaction events.
  Corrupt middle lines, schema-invalid events, unreadable archives, and
  conflicting event ids still stop loading rather than guessing.
- **Live writes no longer race first-run migration.** Event and bookmark writes
  wait for the generated ledger to commit, so a command used during startup
  cannot acknowledge data that the generation switch then hides.
- **Storage failures no longer look like an empty collection.** Adapter errors
  propagate to initialization; the plugin reports the failure and disables
  ledger-backed actions for that load instead of presenting partial state.
- **Anki export is explicit about unsupported image occlusions.** TSV export
  writes supported clozes only and reports both written and skipped counts.

### Changed

- The live queue now refreshes status and decorations in a single pass after a
  mutation, avoiding duplicate redraw work.
- CI enforces the browser layout gate and release-version alignment alongside
  the production type-check, build, and zero-network gate.

## [0.8.1] — 2026-09-22

### Fixed

- **"Source note is gone" no longer comes back after you answer it.** On a
  synced vault, a device that still had a stale copy of the deleted note
  offered to re-link it on load. Closing that prompt erased the answer you
  gave on the other device, so that device asked again on its next open.
  Load-time re-link now only runs for deletions this device recorded.
  A note restored while Obsidian is open still offers re-link.
- Missing-source checks wait for the vault to finish loading, and the
  startup file scan no longer counts as notes being restored.

## [0.8.0] — 2026-09-15

Everything from 0.7.14 through 0.7.25 plus this release: the FSRS-6
upgrade, the recorded review log, and the full local parameter
optimizer (fit engine, CI oracle against fsrs-rs, and the Scheduler
panel in stats), now verified in real-vault use.

### Changed

- **The scheduler is FSRS-6 now.** ts-fsrs moved from 4.7.1 to 5.4.2, which
  upgrades the algorithm from FSRS-4.5 to FSRS-6 (21 trained parameters
  instead of 17) with explicit learning steps (1m, 10m for new material,
  10m after a lapse). Existing cards carry over as-is: stability and
  difficulty keep their meaning and scale, and the one new piece of card
  state, the learning-step index, is persisted under `ir-learning-steps`
  and reads as 0 on notes written by older versions. A card that was
  mid-learning-step when you upgraded restarts its minutes-scale steps
  once; review-state cards are untouched. The dependency is now pinned
  exact (`5.4.2`, no semver range), so a rebuild from the lockfile cannot
  silently pick up a different scheduler.

### Fixed

- **Grades are recorded now, and retention finally measures something.**
  Every grade writes the rating (1 Again through 4 Easy) into the `graded`
  event, not just the rescheduled card. The stats view has been reading
  that rating since it shipped, but no review ever wrote it, so retention,
  the grade spread, and the review sparkline were computed over an empty
  list. From this version they fill in as you review. Reviews graded on
  older versions have no recorded rating and cannot appear retroactively;
  they will be listed as excluded, with the reason, when the parameter
  optimizer ships. Choosing the SM-2 interval in the divergence picker is
  also marked on the event (`overridden`), so the optimizer can account
  for it.

### Added

- **The zero-network claim is now enforced by the build, and documented
  in SECURITY.md.** `npm run build` ends with a gate that fails if the
  compiled `main.js` contains any network-capable API (`fetch`,
  `XMLHttpRequest`, `WebSocket`, `requestUrl`, `sendBeacon`,
  `EventSource`, `new Image(`, `importScripts`, WebRTC) or any
  `http(s)://` literal. The gate runs on every push and on every
  release build, and is itself covered by tests. `SECURITY.md` states
  the threat model, the grep command to verify your installed copy,
  and the reproducible-build check: `npm ci && npm run build` from the
  tag produces a `main.js` byte-identical to the release asset
  (verified for 0.7.22, including across Node 18 and 20).

### Changed

- **The "store" is now the "ledger", in code and docs.** The plugin's
  persistence layer (the `.ir/` folder: append-only per-device event
  journals that state is replayed from) was internally called the
  store, which collided with the Obsidian community store and said
  nothing about the append-only design. It is now `IrLedger` /
  `src/ir/ledger.ts` throughout the source and DESIGN.md. Pure rename:
  no on-disk file or format changes, no migration, nothing
  user-visible.

- **One meaning per word, everywhere.** The UI used element, item, and
  card interchangeably; now each has exactly one job, matching the
  README's Concepts table. An **element** is anything scheduled (topic,
  extract, or item). An **item** is the graded kind: a cloze or an
  image occlusion. A **card** is only what the review pass puts on
  screen ("Card 3 of 12"), never a stored thing. Renamed accordingly:
  "New cloze item (separate note)", "Image occlusion items from
  image/PDF region", the occlusion editor's "Create N items", and the
  optimizer surfaces now count items instead of cards. Command ids are
  unchanged, so existing hotkey bindings keep working.

### Added

- **Scheduler section in the stats view: optimize FSRS to your own
  reviews.** Stats (Alt+S) gained a Scheduler section showing which
  parameters are active (FSRS-6 defaults or a fit with its date, review
  count and held-out log-loss) and a desired-retention slider
  (0.70-0.97). "Optimize from review log" runs the fit with a progress
  bar and Cancel, then shows the result before anything changes: usable
  review/card counts, the exclusion table, candidate vs current
  log-loss on the same held-out cards, and the next-interval shift
  (median, how many cards get longer vs shorter). Apply archives the
  previous parameters and takes effect from each card's next review; no
  due date moves. Revert swaps back (and forward again, if you change
  your mind). A candidate that does not beat the currently active
  parameters cannot be applied. Invalid hand-edited parameters in
  plugin data fall back to the defaults with a notice instead of
  breaking grading.

- **The optimizer engine (no UI yet).** The fit behind the upcoming
  "optimize scheduler parameters" feature is in the codebase and fully
  tested, with nothing user-visible until the stats panel lands. It
  tunes the 21 FSRS-6 weights to this vault's review log (Adam over
  binary cross-entropy, numerical gradients, seeded and deterministic),
  holds out 20% of cards it never trains on, and refuses to return a
  candidate that predicts that held-out set worse than the stock
  parameters. CI now compares it against the canonical Rust optimizer
  (fsrs-rs) on synthetic review histories; the current run lands ahead
  of the reference on held-out log-loss. The Rust binding is a dev-only
  dependency: the shipped `main.js` contains no trace of it, and the
  runtime dependency count stays at one.

- **"Copy optimizer data report" command.** First piece of the local
  FSRS parameter optimizer (docs/PLAN-OPTIMIZER.md, stage 1). It reads
  the review log and puts a markdown report on the clipboard: how many
  rated reviews are usable for training, what a fit could do with them
  today (full 21-parameter fit, initial-stability only, or nothing yet),
  and a table of everything excluded with the reason and count — undone
  reviews, reviews of deleted elements, sync duplicates, cards with
  fewer than two rated reviews, and reviews from before 0.7.15, which
  never recorded a rating. Read-only; it schedules and changes nothing.

- **The review pane, the element tree and the quick-actions wheel now talk
  to assistive tech.** The review pane announces each card (position in the
  pass, kind, label) through a polite live region; a card change used to be
  a visual-only event. Tree rows carry expanded / selected / level state and
  nested lists are marked as groups, so expand-collapse and multi-select
  finally reach a screen reader. The wheel behaves like a dialog: it takes
  focus when it opens, keeps Tab inside itself instead of letting focus walk
  out behind the dimmed backdrop, and gives focus back when it closes.

- **The stats view answers questions now.** It was five rows and a
  sparkline. It gained a seven-day forecast (how much lands each day, with
  overdue counted separately so a backlog does not flatten the rest of the
  week), a due-now split by topic / extract / item, the window's grade
  spread, and a refresh button. Retention says what it counts, Hard or
  better, so nobody compares it to Anki's again-rate by accident. The
  sparkline gained day labels, a peak caption and an axis, and short bars
  are no longer floored at 8% of the chart, which used to make a one-review
  day look nearly as tall as the busiest one.
- **A help panel, on Alt+H.** The plugin registers thirty commands and
  about twenty-five default bindings and had no in-app surface naming any
  of them. The panel lists the in-review keys, the element-tree keys, every
  command with its default binding, and a short vocabulary section that
  finally states in the UI that priority runs 0 to 100 with lower meaning
  more important, and how later-today, mercy postpone and dismiss differ.
  The command list is generated from what the plugin actually registers, so
  it cannot drift.
- **The first review screen teaches the loop.** A brand-new user used to
  land on two sentences and a Close button. It now walks the three steps
  (mark a topic, review, extract or cloze) and offers the shortcut sheet.
- **Move elements in the tree without a mouse.** Reparenting was HTML5
  drag only, so it did not exist on touch and had no keyboard path. Pick an
  element up with X, the Move to... context entry, or Move... in the
  selection toolbar; every legal destination grows a Move here button;
  drop with V, or send it to the root from the banner. Drag still works.

- **The mobile FAB shows how many elements are due.** Obsidian mobile has
  no status bar, so the glanceable queue-load indicator had no mobile
  implementation at all: the plugin was painting those numbers into an
  element the platform never renders. The floating IR button now carries a
  due-count badge that updates as you grade, postpone, and dismiss, and
  disappears when the queue is clear. Desktop is unchanged.
- **The four grade buttons look like four choices.** Again / Hard / Good /
  Easy carried their own CSS classes since the grade bar was written and
  nothing ever styled them, so they rendered as four identical grey
  buttons. Each now takes a label tint and a bottom border from Obsidian's
  own color variables. Every button still shows its word and its hotkey, so
  the meaning never rests on color alone.
- **Later today and Dismiss can be undone.** Undo used to cover grades
  only, which made a mis-tapped Dismiss a trip to the element tree. Both
  actions now record a one-level session snapshot, and the dock's Undo
  control reverses whichever happened last and rewinds to that card. The
  reversal is appended to the log like any other event, so review history
  stays append-only.
- **Nothing due is a surface instead of a toast.** Starting review with
  nothing due said "nothing due for review" and stopped, which never
  answered when to come back. The review pane now opens on a panel with the
  next due time, how many land tomorrow, how many land inside a week, and a
  way through to the element tree. A restored review tab that finds an empty
  queue shows the same panel instead of silently closing itself.

### Fixed

- **The help panel shows your keybindings, not the shipped defaults.** The
  Commands list rendered whatever was registered at load, so it was wrong
  for anyone who had ever rebound anything: change Extract to Ctrl+W and the
  panel still said Alt+X. It now reports the key you will actually press,
  including "no key" when you have cleared one, and re-reads itself when you
  come back to the panel after visiting Settings. The review and element-tree
  sections now say plainly that those keys belong to their panes and are
  fixed, which is the honest answer for the parts of the sheet that Settings
  does not govern.

- **The quick-actions wheel stops overlapping itself.** Petals sit on the
  ring's circumference at a fixed radius, so once there were enough actions
  they collided and their labels became unreadable. The ring now grows with
  the number of entries. Petal labels were also 8px; they are bigger now,
  and no hardcoded font size remains anywhere in the stylesheet.
- **An image cloze and an image extract no longer differ only by color.**
  Extracts outline solid, clozes outline dashed. Text spans already carried
  a second signal; images did not.
- **The element tree stops re-rendering on every keystroke.** Typing in the
  filter box ran a full render per character, which reloads the store and
  reads every non-dismissed cloze note, then stole focus back afterwards.
  It now waits until you stop typing.
- **Later today and Dismiss say something.** Later today wrote the new due
  time and moved on in silence, so the card simply vanished; Dismiss
  confirmed itself only when another card followed, which meant dismissing
  the card you were finishing on said nothing at all. Both confirm now, and
  the session-complete screen carries the last confirmation.
- **Delete confirmations honor your theme.** Both tree delete paths used the
  platform dialog, unthemed and with OS button order. They now use the same
  in-plugin confirmation the Danger zone uses, and the copy says out loud
  that the note behind the element is not trashed.
- **Set IR priority works on mobile.** Obsidian mobile has no status bar, so
  the priority prompt opened an input where nothing is rendered: it took
  focus off-screen and cancelled itself, which read as the command doing
  nothing. Priority editing now routes to the element tree's inline editor,
  and a note that isn't in the tree yet says so.
- **The swipe coach mark stops after three showings.** It only recorded
  "seen" from inside a real swipe, so anyone who taps the dock buttons got
  an eight-second notice at the top of every session, forever.

- **A cloze made on a store-only extract card was painted yellow, like an
  extract.** Those cards have no note behind them, so the card paints its
  children straight from the element tree, and that path hardcoded the
  extract class for every child. Cloze children now read green there like
  they do everywhere else, so the card tells you what was extracted from
  what was clozed.

- **A Ctrl multi-selection now anchors every span, so the editor paints
  all of them.** Markdown anchors recorded only the first span (PDF anchors
  already kept `segments`), so Live Preview and source mode highlighted the
  first slice of a multi-span extract and dropped the rest. Anchors gained
  a `spans` list; the top-level quote still duplicates the first span, so
  older elements and older readers are unaffected.
- **Extracting or clozing a sentence that repeats in the note works, and
  marks the twin you actually selected.** The locator refused ambiguous
  matches, so the command failed outright; the painter then numbered marks
  by arrival order, so it could highlight the first twin when you extracted
  the second. The rendered offsets now say which occurrence was selected,
  and the painter takes the occurrence from the source offsets. The
  reading-view post-processor counts inside the block it was handed, and no
  longer double-paints the review card.
- **An extract or cloze whose span is a figure is now visible.** An image
  contributes no text to match, so nothing was painted. The rendered
  `<img>` is flagged instead (yellow outline for extracts, green for
  clozes).

- **Cloze and extract highlights now paint on text that is also a link.**
  The stored quote for a cloze on link text is the whole
  `[label](url)` (the selection is deliberately snapped out to the whole
  link so the anchor round-trips), and no rendered text node contains that
  string, so nothing was highlighted. Needles now flatten link syntax to
  what the renderer shows: `[label](url)` to `label`, `[[note|alias]]` to
  `alias`, images and embeds to nothing.
- **Extracting or clozing a span that crosses a link works at all.** The
  rendered selection `points at the anchor guide` could not be located in
  the raw `points at [the anchor guide](https://…)`, so the command failed
  with "could not map that selection" and created nothing. The fuzzy
  locator now drops link chrome from the raw side and the mapper falls back
  to it.
- **Cloze note filenames no longer bake in the URL.** A cloze across a link
  was named `... the anchor guidehttpsexample.coman.md`.

- **Extracts captured a span shifted a few characters off what you
  selected, and the highlight followed the shift.** The rendered-text
  offset mapper counted text-node lengths while the rendered string also
  gets a newline at every block boundary and `<br>`, so a selection drifted
  one character per boundary above it: the further down the note, the
  bigger the miss. On a list it drifted far enough to swallow the `- `
  bullet, and then no highlight painted at all.
- **List and multi-span extracts now highlight in the review card and
  reading view.** The painter only ever tried the whole extract as one
  needle. A list extract keeps the `- ` chrome the rendered DOM never
  shows, and a Ctrl multi-select extract stores its spans joined by a
  blank line, so neither could match anything and both painted nothing.
  That is the case where you cannot tell a span was already extracted and
  pull it twice. The painter now falls back block by block, then line by line with
  list / blockquote / heading chrome stripped.

- **Ctrl/Cmd-drag multi-select no longer drops the review card into edit
  mode.** Ctrl/Cmd-click used to force the reading card into the editor, so
  every held span ended the drag in Live Preview (and the hold was lost when
  the card re-rendered). Reading mode is now single-click-proof: only a
  deliberate double-click, or Edit, leaves it.

- **Occlusion masks read as masks in the light theme** (accent-tinted
  opaque fill; the editor's masks are no longer see-through).
- **PDF-extract cards paint their child extracts** on the card body.

- **PDF highlights persist after extract.** The overlay painter was
  re-triggering its own mutation observer (paint → mutate → paint), and
  a viewer hidden behind another tab measured 0×0 rects. The observer
  now ignores IR's own layers, and the painter re-runs when the viewer
  gets a real size or becomes the active leaf.
- **Extract from a PDF-sourced card's own text.** Selecting text on the
  review card of a PDF extract and pressing `Alt+X` now extracts from the
  card (child of that extract) instead of demanding a PDF viewer selection.

- **Review card / reading view: extracts now highlight even when they
  cross bold, links, or code.** The painter falls back to a
  formatting-tolerant match that wraps every text node the extract
  touches.
- **`Alt+X` in reading view never switches to edit mode.** When the
  rendered selection cannot be mapped byte-exactly, a formatting-tolerant
  match is used; if that also fails you get a notice, not the editor.
- **PDF highlights are visible.** pdf.js keeps its text layer nearly
  transparent, so class-based span highlights were invisible. Extract
  marks (and Ctrl-held spans) now paint on their own overlay layer
  between the canvas and the text layer.
- **Focus PDF** activates and focuses the viewer leaf instead of only
  revealing it.
- **Image occlusion masks are opaque.** They previously used translucent
  theme colors and read as highlights.

### Added

- **Extract image region from an embedded image.** Right-click an image in
  an IR note or on the review card → **Extract image region**; drag a
  rectangle, the crop becomes a PNG attachment extract anchored on the
  image's embed markup.

- **Ctrl multi-selection extracts** (SuperMemo Assistant style). Hold
  Ctrl/Cmd while releasing each selection to hold it (painted with the CSS
  Custom Highlight API); one `Alt+X` joins every held span plus the live
  one into a single extract, one paragraph per span, anchored on the
  first. PDF spans may sit on different pages and all of them paint as
  highlights (`anchor.pdf.segments`). Works in the PDF viewer, the editor
  (becomes a native multi-selection), reading view, and the review card.
  `Esc` / **Clear held selections** (`Alt+Shift+C`) drops them.
- **Image extracts.** `Alt+Shift+I` drags a rectangle on a PDF page and
  saves the crop as a PNG attachment extract (`anchor.pdf.rect`).
  Right-click an embedded image in an IR note → **Extract image (IR)**
  (anchored on the embed markup).
- **Image occlusion cards.** New workspace-leaf editor (no modal): draw
  masks, label them, pick hide-all / hide-one, `Enter` creates one item
  card per mask. Entry points: `Alt+Shift+O` on a PDF region (the crop is
  promoted to a note and the cards filed under it), right-click on an
  embedded image, `Alt+O` / file menu on an image file. Cards are
  `ir-occlusion` code blocks rendered by a code-block processor, so they
  display in any note; the review pane reveals and grades them like text
  clozes. New setting: **Image occlusion default mode**.

### Fixed

- **Extracted spans stay highlighted on the topic in IR reading view.**
  After Alt+X (or Extract) while reading a topic, the pulled-out passage
  is painted as `mark.ir-extract-source` on the card body and in Obsidian
  reading view. Marks are applied to the rendered DOM (HTML-in-markdown
  splicing was silently dropped by ItemView renders), needles normalize
  markdown emphasis so `**bold**` still matches, and promoted
  (standalone-note) extracts keep their source highlights. Extract mark
  color no longer disappears when a theme sets `--text-highlight-bg` to
  transparent.

- **Visible drag-select in reading mode.** Obsidian disables text
  selection app-wide (`user-select: none`); the review card now opts
  back in and paints an accent-colored `::selection` so highlight →
  extract is visible before Alt+X.

## [0.6.23] — 2026-08-21

### Fixed

- **Escape while editing returns to reading mode.** In Live Preview /
  Source edit, Escape was closing the IR review tab. It now exits edit
  first; a second Escape (or Escape in reading mode) leaves IR.

## [0.6.22] — 2026-08-21

### Fixed

- **Reading mode: highlight and extract without entering edit.** Plain
  single-click no longer opens the in-card editor (that stole the
  selection before Alt+X). Drag-to-select stays in preview; double-click
  enters edit only when it did not create a selection (word-select stays
  extractable). Ctrl/Cmd-click still jumps to Live Preview at the caret.
  The Edit button is unchanged.

## [0.6.21] — 2026-08-20

### Fixed

- **IR-marked notes missing from the store after a folder move.** A
  folder rename used to delete those elements from `.ir/` while leaving
  `ir-type` on the files. Load now puts them back under their original
  ids (so parent links survive) instead of ignoring them.

## [0.6.20] — 2026-08-20

### Fixed

- **Folder rename/move no longer looks like a mass delete.** Stored
  `notePath` / anchors follow the folder (and delete+create moves), so
  IR does not prompt once per note.

### Changed

- **Source-gone prompt: do this for all.** When several sources are
  missing at once, a checkbox applies the same choice to the rest.

## [0.6.19] — 2026-08-20

### Fixed

- **Reading position is shared across reader and editor.** Scroll, %
  read, and resume use the same 0–1 progress in Live Preview and in
  the rendered card, so Escape and Edit land where you were.

## [0.6.18] — 2026-08-20

### Fixed

- **Preview after Escape keeps your place.** Leaving Live Preview no
  longer jumps the reader back to the top of the note.

## [0.6.17] — 2026-08-20

### Fixed

- **Review click-to-edit keeps your place.** The caret and viewport land
  on the text you clicked, instead of jumping to the start of the note.

## [0.6.16] — 2026-08-20

### Fixed

- **Review click-to-edit went blank.** The in-card Live Preview opened
  without the note in view state, and the nested editor had no height.
  Edit keeps the file and fills the card.

## [0.6.15] — 2026-08-20

### Changed

- **Review edit stays in Live Preview.** Clicking the card (or Edit) no
  longer swaps the note into a raw source textarea. Vault notes open in
  Obsidian's editing view in the card. **Source** still opens raw
  markdown. Phone and store-only extracts still use the textarea.

## [0.6.14] — 2026-08-20

### Added

- **Folder → Mark folder notes as IR topics:** right-click a folder in
  the file explorer (or the command palette while a note in that folder
  is open). Nested markdown and PDFs are included; notes already in IR
  are skipped. Confirms above 10 files, or for the vault root.

### Fixed

- **Focus PDF** no longer re-opens the file. Reloading remounted pdf.js
  and dropped extract highlights. If the viewer is already open, the
  button reveals it and turns the page in place.

## [0.6.13] — 2026-08-19

### Fixed

- **PDF review focus:** a PDF card splits the built-in viewer beside
  review and focuses it so you can select text immediately. Extract
  (Alt+X) still records the highlight if the click onto review cleared
  the selection. Yellow marks paint on the text layer after extract.

## [0.6.12] — 2026-08-19

### Added

- **PDF topics and extracts:** Alt+T on an open PDF queues it as a
  store-only topic (PDFs have no YAML). Alt+X on a text selection in the
  built-in viewer creates an anchored extract (page + selection fragment).
  Highlights paint in the viewer from the store; the PDF file is never
  written. Review opens the PDF at that page. Cloze stays markdown-only
  (extract first). Scanned pages with no text layer cannot be extracted.

- **Space after cloze reveal:** in review, the first Space still shows the
  answer; the next Space grades Good by default. Settings → Review can
  point it at Again / Hard / Easy, or turn it off (reveal only). Reading
  cards keep Space as Next.

- **Already-clozed spans** on a topic paint as a green underline
  (`ir-cloze-source`) beside extract highlights, using the existing editor /
  reading-view / review decoration pipeline — not a second viewer.

### Fixed

- **Alt+T on a PDF:** the core PDF viewer often has no `getActiveFile()`,
  so the command now reads the file from the active PDF leaf.

## [0.6.11] — 2026-08-14

### Added

- **Source gone prompt:** deleting a source note (or finding it missing on
  launch) asks once: make orphan highlights into notes, keep them as
  review cards only, or undo (tree unchanged). A Notice Undo reverses
  make-notes / keep-without-notes and trashes notes the plugin created.
- **Settings → When a source note is deleted** picks the default if you
  close that prompt. On (default) makes them notes.

### Changed

- **FAB during review:** the radial wheel keeps **Start IR review** on the
  ring (with the tree and Go neural), so the phone entry still starts
  today's due queue mid-session.
- Docs no longer sell Obsidian Graph view as a product goal. Anchored
  extracts stay the default so a session of highlights does not mint a
  file per span.

## [0.6.10] — 2026-08-14

### Added

- **Restore defaults** at the top of Settings puts every slider, toggle,
  and text field back to a new vault's values. Notes and review history
  are untouched.

## [0.6.9] — 2026-08-14

### Changed

- **Settings** are grouped the way people think: Review, Extracts, Topics,
  Overload, Anki export, Danger zone. Mercy ceiling sits under Overload,
  not next to the Anki deck name.
- **Empty vault:** Start review opens a one-leaf pane
  (“Mark a note as a topic (Alt+T), then start review (Alt+R)”) instead of
  a Notice.
- **Deleted source comes back** (trash/Sync/git restore): a prompt lists
  extracts from that source. Re-link restores provenance; leave detached
  forgets the offer. Never re-links silently.
- **Frontmatter dual-write** failures after a successful store write are
  logged once. No “see the developer console” toast — the store still has
  the change.

## [0.6.8] — 2026-08-14

### Changed

- **Neural is a mode.** Session bar chip is Neural vs Due (no `Neuro=`
  prefix). Escape when not editing ends the neural pass and offers
  **Start outstanding (Alt+R)** instead of closing the tab.
- **Why this card:** a muted line on neural cards —
  `via wikilink ← Foo`, `via child of Bar`, or `via tag #dogs`.
- **Empty neural** tells you what to do: add wikilinks, extract children,
  or mark linked notes. A seed with nothing related no longer opens a
  one-card session.

## [0.6.7] — 2026-08-14

### Changed

- **Editor cloze hint is the same inline bar as review**, not a modal.
  Enter confirms (empty = no hint), Esc cancels.
- **Preview extract/cloze that cannot map onto markdown** switches to
  Edit and keeps the selection when it can: “Switch to Edit to extract
  the exact markdown.”
- **Reading view** marks each occurrence of a duplicate quote instead of
  collapsing them to one highlight. Spans that cross formatting
  boundaries are still a known gap.
- **Glossary:** anchored extract vs standalone note. Menus and Settings
  no longer say “child note.”

## [0.6.6] — 2026-08-14

### Changed

- **Status bar** shows `due · postponed · +inflow/7d`. Postponed means the
  last due-changing event is mercy and the due is still in the future.
  Later-today stays in the tooltip, split by topic / extract / item.
- **Stats leaf** drops Refresh and redraws with the status bar. Empty
  vault: “Mark a note as a topic (Alt+T) to start.” A 14-day grade spark
  sits under the five numbers.
- **Session log is this review**, stamped when Alt+R / Alt+N actually
  opens a queue, not at plugin load. Click a row to jump that card in the
  open review, or open the note.

## [0.6.5] — 2026-08-13

### Changed

- **Tree is a keyboard home.** `j`/`k` or arrows move; Enter opens (or
  jumps) review; `o` opens the note; `p` edits priority; `d` dismisses;
  `m` postpones; Space toggles collapse. Click a row to reveal it in an
  open review session, or open the note if none is running. Double-click
  always opens the note. Expand/collapse survives filter and Refresh; the
  current review card keeps a **reviewing** chip.
- **Needs-reanchor banner on the review card** with Re-anchor / Detach /
  Open source, instead of only a tree context-menu item.

## [0.6.4] — 2026-08-13

### Fixed

- **Mobile: Open IR element tree is on the FAB hub** (and the editor ⋯
  menu), not only behind the file-menu swipe. During review the same petal
  is there so you can jump from a card to the tree.
- **Go neural is only offered on something already in IR.** A plain note
  no longer auto-marks and opens a one-card neural session. Mark it as a
  topic first; the command, hub petal, and status-bar item stay hidden
  until then.

## [0.6.3] — 2026-08-13

### Fixed

- **Mobile: Incremental Reading actually shows up.** 0.6.1 left the phone
  with no status bar, one ribbon icon behind a swipe, a FAB that hid on the
  file explorer, and a hub that listed no Start-review action on a plain
  note. The purple FAB is now always on (brain icon), and the hub always
  includes **Start IR review** / **Go neural** (and **Mark as IR topic** on
  a plain note). Plugin load no longer waits on `.ir/` IO, so a hung hidden
  folder on iOS cannot register zero commands.

## [0.6.2] — 2026-08-13

### Changed

- **Live review session.** Extract, cloze, promote, fork, and hub bulk
  extract append the new card immediately after the current one instead of
  waiting for the next Alt+R. The session bar shows `Due · N left` or
  `Neural · Neuro=N · seed`. Finishing the pass leaves a **Session complete**
  pane (Alt+R / Escape / Close) rather than closing the tab.
- **Source chip on mobile** lives on the session bar so it is not scrolled
  off the card. Cloze items prefer the nearest extract ancestor in the
  source column.
- **Resume chrome.** Reading cards with a saved position show **Resumed from
  last time** and **From the top**.

## [0.6.1] — 2026-08-13

### Changed

- **Scheduler divergence picker is now a setting** (DESIGN §5). New vaults
  default to off: grades follow FSRS with no prompt. Existing installs are
  grandfathered on (same as 0.6.0's always-on picker) until the user turns
  **Settings → Show scheduler divergence picker** off.
- **One ribbon icon.** Only **Start IR review** remains on the left ribbon.
  Tree, quick actions, and mark-as-topic stay in the command palette; right-
  click (or long-press) the status bar for the same menu.
- **Review success feedback is in-dock.** Extract, cloze, dismiss, and undo
  flash a one-line status in the review dock instead of a Notice. Failures
  and "nothing due" still toast. Starting review no longer announces the
  queue composition (the progress line already shows it).

### Fixed

- **Empty review tab after workspace restore.** A leftover IR review leaf
  with no session now rebuilds today's due queue, or detaches if nothing is
  due, instead of showing a dead "Close this tab then Alt+R" pane.

## [0.6.0] — 2026-08-13

### Added

- **Go neural (`Alt+N`).** SuperMemo-style subset review from the current
  note, review card, or tree row. Spreading activation walks the element
  tree, wikilinks/backlinks, and shared tags (CombinePriority weights).
  Associated not-due material is included; grading is a real repetition.
  Progress shows `Neural · Neuro=N`. `Alt+R` is unchanged.
- **Settings → Extract to standalone note** (off by default). Off keeps
  today's anchored extracts (DESIGN §2). On is GitHub #1: each extract
  becomes a child markdown note and inherits the parent's tags, aliases,
  and source/url.
- **One-shot promote** when the setting is off: `Alt+Shift+X` extracts to
  a note once; `Alt+Shift+P` promotes the current anchored extract
  (review card or tree selection). The tree context-menu action was
  already there.
- **Parent metadata on new IR notes:** promoted extracts and cloze item
  notes copy `tags` / `aliases` / `cssclasses` and `source` / `url` from
  the parent, and promoted extracts now set `ir-parent`.

## [0.3.9] — 2026-05-24

### Fixed

- **Landscape edit mode: textarea content invisible when the keyboard
  opens.** The Preview pill was `position: absolute` over the textarea,
  with a 3rem padding-top on the textarea to compensate. In landscape
  with the keyboard up, the visible viewport above the keyboard is
  ~140px, so the 3rem padding plus the cursor at position 0 pushed
  content below the visible area and the user saw a black void. Moved
  the topbar into normal flex flow (`order: -1` puts it visually first
  in the already-column host) so it consumes layout space and the
  textarea starts naturally below it. Removed the padding-top hack.

### Changed

- **Edit topbar pill nudged in from the right edge** (0.85rem of inset
  instead of 0.5rem) so it no longer crowds Obsidian's three-dot view
  menu.
- **Compact edit topbar in landscape:** pill height 38→32px and smaller
  vertical padding, since every line of textarea visibility counts when
  the keyboard is open in landscape.
- **Dock buttons nudged clear of Android's nav area:** portrait dock
  bottom padding 4rem → 5rem, landscape 3.5rem → 4rem. Added a 0.25rem
  margin-bottom on the buttons grid for a visible floor.

## [0.3.8] — 2026-05-24

### Changed

- **Doc progress bar now actually scales with the percentage.** The fill
  element had `flex: 1 1 auto` inside a flex container, so flex-grow
  overrode the inline `width: N%` and the bar always rendered full-width
  regardless of how far the user had scrolled. Wrapped the fill in a
  track element so the track does the flex-grow and the fill inside
  takes the real width. The fill is also dimmed (accent at 50% opacity,
  3px tall) so it reads as a secondary scroll indicator versus the
  solid 4px accent session bar at the top of the pane.
- **Preview button in mobile edit mode moved to a floating top-right
  pill.** The bottom-anchored dock toggle sat in the device gesture zone
  and behind Obsidian's floating nav pill. Native edit-confirm controls
  (iOS Done, Android checkmark) live in the top app bar, so the pill
  now floats over the top-right of the textarea. The textarea gets
  3rem of top padding so the first line clears the pill.
- **Workspace FAB suppressed inside the IR review pane.** The dock
  already has a "Quick actions" button, so the FAB in the corner was
  redundant and competed with the grade/edit buttons for the bottom-
  right of the pane. Also added a `document.activeElement` check
  (input/textarea/contenteditable) so the FAB hides while typing on
  devices where the WebView does not shrink `visualViewport.height`
  on IME open.

## [0.3.7] — 2026-05-24

### Fixed

- **Mobile review, edit-mode Preview button overlaps Obsidian's nav pill
  and sits in the gesture zone.** The edit-mode dock had only ~8px of
  bottom padding, so when the keyboard was closed the Preview button
  ended up under Obsidian's floating nav strip and right where the
  device's back/home gestures originate. Added 4rem of clearance when
  the card host is not pinned (keyboard closed) and kept the minimal
  padding only while the card host is pinned to the visible viewport
  (keyboard open), so the textarea still gets max space while typing.

## [0.3.6] — 2026-05-24

### Fixed

- **Mobile portrait: card body invisible behind a tall dock.** In reading
  mode the dock was ~460px tall (Quick actions + Priority + "0 = most
  important" hint + A-Factor + "interval multiplier" hint + 4 rows of
  buttons + 5.25rem of bottom-nav padding), which on a 750px portrait
  viewport left no room for the card body once the source column took its
  40vh. Three coordinated changes:
  - Inline the hub button, priority editor, and A-Factor editor on a
    single row above the buttons grid.
  - Hide the priority/A-Factor hint copy on mobile in both orientations.
  - Trim portrait bottom-nav padding from 5.25rem to 4rem (still clears
    Obsidian's nav strip; saves ~20px of card height).
- **Mobile review, source column starves the card body.** The portrait
  context column had `flex: 0 0 40vh`, meaning it could not shrink to
  make room for the main column. Switched to `flex: 0 1 30vh` (basis
  30vh, can shrink) and dropped the expanded basis from 75vh to 55vh.
  Added `min-height: 18vh` to the main column so the card body always
  shows at least a few lines regardless of dock or source size.

## [0.3.5] — 2026-05-24

### Fixed

- **Mobile review, portrait source column collapsed to header height:**
  The context column had `flex: 0 0 auto`, but its scroll child has
  `flex: 1 1 0` + `overflow: auto` so the column basis collapsed to just
  the header. Switched to an explicit `flex: 0 0 40vh` (and `0 0 75vh`
  when the user taps the header to expand). The source body now actually
  shows alongside the card again.
- **Mobile review, landscape dock clipped by Obsidian's bottom nav bar:**
  The landscape rule had dropped the dock's bottom-nav padding to
  ~0.5rem, on the assumption that Obsidian hides its nav strip in
  landscape. It does not (the strip with back/forward/search/etc. still
  sits over the dock). Bumped to ~3.5rem so Previous, Later today, and
  Dismiss are no longer covered.

## [0.3.4] — 2026-05-24

### Changed

- **Mobile review dock, landscape layout:** Dropped the `@media
  (orientation: landscape) and (max-height: ...)` gate that wasn't firing
  reliably inside the Obsidian webview, and switched to a JS-driven
  `.ir-review--landscape` class applied whenever `window.innerWidth >
  window.innerHeight` on a mobile platform. Grade buttons
  (Again/Hard/Good/Easy, or Next/Show answer) sit on one row, with utility
  buttons (Previous/Edit/Dismiss/Later/Undo) on a second row below. Hub
  button, priority editor, and A-Factor editor share a single line above
  the buttons grid; the long hint copy ("0 = most important", "interval
  multiplier") is hidden in landscape. Dock no longer scrolls internally so
  every button is reachable without a sub-scroll.
- **Mobile review dock, portrait:** Trimmed vertical padding on the dock and
  controls so a short card body stays visible above the dock. Swipe legend
  dismisses itself after the first swipe (remembered across sessions via
  localStorage).
- **Mobile review, tap to expand the source column:** The "Source ..." header
  is now a button. Tap once to expand the parent column to ~75% of the
  viewport (portrait) or ~68% width (landscape) for long parents; tap again
  to collapse back to the default cap.
- **Workspace IR FAB:** Hides automatically while the on-screen keyboard is
  open so it no longer floats over the IME on iOS/Android.

## [0.0.24] — 2026-05-24

### Changed

- **IR quick actions:** Replaced the list modal with a **radial wheel** (ring of buttons around a center help card). The wheel **always opens** from the ribbon, **Alt+Shift+U**, menus, or review **Quick actions** so the gesture is predictable; when nothing applies, the center explains which context unlocks each action. The ring is **centered on the active workspace pane** (not the cursor). Command palette name is **IR quick actions (radial wheel)**; ribbon and menus use clearer copy.

### Notes for testers (BRAT)

- Installs use **GitHub Releases** assets (`main.js`, `manifest.json`, `styles.css`) built by `.github/workflows/release.yml` when a semver tag is pushed — not the bare git tree.

## [0.0.23] — 2026-05-23

### Added

- **IR actions hub** — Ribbon icon, command palette entry (**Open IR actions hub**), editor/file (IR) menus, mobile file menu, and an **IR actions…** button in the review dock. Lists contextual actions so the main chrome stays uncluttered.
- **New cloze card (separate item)** — Command + hub + editor menu: on an IR **item** note, creates a sibling item under `ir-parent` instead of adding `{{cN::}}` in place. Default hotkey **Alt+Shift+Z** (distinct from **Alt+Z** cloze).
- **Split cloze into separate IR item notes** — Hub + command: one new graded note per `{{cN::…}}` group (original unchanged). Assign a hotkey in Settings if desired.
- **Fork extract** — IR tree context menu on extracts; hub when a promoted extract note is active. Store-only extracts get a second reading element; promoted extracts are forked by copying the markdown file.
- **IR review: Previous** — Button and **`[`** hotkey (left bracket; `BracketLeft` for non-US layouts) move to the prior element in the **current session** only. Schedules you already advanced past are not rolled back; use this to revisit a reading card for another extract/cloze or to re-read a cloze before grading.

## [0.0.22] — 2026-05-23

### Fixed

- **Review: extract/cloze from anchored (store-only) extracts:** `canMakeChild` no longer requires `slot.file`. The view walks the ancestor chain for a vault `notePath` (or `anchor.sourcePath`) for provenance, finds a vault-backed topic/extract for cloze placement, wraps highlights in the store body when there is no file, and reparents cloze items created under a store-backed card.

## [0.0.21] — 2026-05-23

### Fixed

- **Extract: truncated stored text after highlight wrap:** `buildExtractEvent` was slicing selection offsets against the post-wrap note body, so `quote.exact` and `element.text` were cut off mid-passage (often after the opening `<mark class="ir-extract-source">`). Anchors now use the pre-wrap body plus an explicit `persistedExtractMark` flag so the stored extract matches the full selection.

## [0.0.16] — 2026-05-22

### Changed

- **Extract: block-anchored by default:** Review and Alt+X extract no longer create a separate vault note per selection. Extracts are stored in `.ir/` with an anchor into the source note, so the Obsidian graph stays clean until you **Promote to standalone note** in the tree.

## [0.0.15] — 2026-05-22

### Fixed

- **Cloze: multi-line selections:** Review preview and the editor now keep full line context when a cloze spans multiple lines (not just the line with the cursor).
- **Extract highlights:** Extracted text is marked with `<mark class="ir-extract-source">` in the source note and ancestor topics (via `ir-parent`), with styles so highlights show in Reading view and IR review.

## [0.0.14] — 2026-05-22

### Added

- **Extract: source highlight:** Creating an extract wraps the selected span in the parent topic/extract with Obsidian `==highlight==` so you can see what was already pulled out.

### Fixed

- **Review: Escape in edit mode:** Escape leaves the textarea and returns to preview instead of closing the whole review session.
- **Review: duplicate front matter after extract:** Reloading the card after extract/cloze no longer injects YAML into the edit buffer; selections that accidentally include front matter are stripped before creating a child note.

## [0.0.13] — 2026-05-22

### Added

- **Tree view: search/filter:** Type-to-filter input in the tree header narrows the tree to matching elements plus their ancestors. All nodes auto-expand during filtering.
- **Tree view: drag-to-reparent (UI commitment #5):** Drag any row onto another to make it a child. Cycle detection prevents dropping a parent onto its own descendant. A root drop zone appears during drag to promote elements to root level.
- **Tree view: element deletion:** "Delete element" in the context menu reparents children to the deleted element's parent, with a confirmation dialog.
- **Tree view: promote extract:** "Promote to standalone note" context menu item for extracts that don't yet have a note path. Creates the note on disk and emits a `promoted` event.
- **Tree view: anchor state badges:** Warning triangle icon for `needs-reanchor` elements, unlink icon for `detached` elements. Visual feedback for drifted anchors.
- **Tree view: re-anchor action:** "Re-anchor to source" context menu item for drifted extracts. Re-resolves the anchor against the current source text and emits an `anchor-repaired` event on success.
- **Review: visual progress bar:** Thin accent-colored bar above the card showing session completion. Queue composition breakdown in the progress text (e.g. "3 topics, 8 items left").
- **Review: per-element A-Factor editing:** Reading elements (topics/extracts) now show an A-Factor input in the review dock, next to priority. Adjusting the interval multiplier writes a `topic-advanced` event.
- **Review: queue composition notice:** Starting a review session shows a Notice with the breakdown (e.g. "Starting review: 3 topics, 5 items (8 total)").
- **Review: divergence picker (DESIGN.md Section 5):** When FSRS and SM-2 predict significantly different next intervals after grading, an inline picker bar appears so the user can choose which interval to use. SM-2 state is approximated from the FSRS card.

### Changed

- **Review: Escape exits editing:** Pressing Escape in the textarea returns to preview mode. "Next" button always shows "Space" since Escape then Space is the natural flow.
- **Review: focus management:** `ensureFocus()` restores keyboard focus to the review view after every card render, cloze/extract creation, and grading, so hotkeys work without clicking first.
- **Code cleanup:** Deduplicated `IrType`, `PRIORITY_MIN/MAX`, `clampPriority` across `src/types.ts`, `src/ir/model.ts`, `src/ir-note.ts`. Extracted `stripFrontmatter`/`saveBody` into `src/ir/frontmatter-body.ts`. Removed dead code from `src/review.ts`.

### Fixed

- **Review: inline hint bar steals hotkeys:** The cloze hint input now blocks keyboard shortcuts while typing (broadened `isTypingInInput` to cover `HTMLInputElement`, not just `HTMLTextAreaElement`). Typing "d" in the hint input no longer triggers dismiss.
- **Review: Alt+X / Alt+Z broken in review view:** Extract and cloze commands used `editorCheckCallback` which only fires in a MarkdownView. Switched to `checkCallback` with review view priority so the hotkey works in the IR review ItemView.
- **Review: 1-4 grading hotkeys broken on revealed cloze:** Removed the `isTypingInTextarea` guard for grade keys on revealed cloze cards. Grading is the primary action and should work regardless of textarea focus.
- **Review: Ctrl+Enter for Next:** Added a contentEl-level Ctrl+Enter handler so Next works even when focus is not on the textarea.

## [0.0.12] — 2026-05-21

### Fixed

- **Review hotkeys broken by textarea/input focus guards:** 1-4 grade keys, Alt+X/Z extract/cloze, Ctrl+Enter for Next, and inline hint bar input all fixed (see Unreleased for details of each fix that shipped in 0.0.12).

## [0.0.11] — 2026-05-21

### Added

- **Tree view: context menu:** Right-click any tree row for a native Obsidian context menu with Open note, Dismiss/Restore, and Postpone (1/3/7/14/30 days). Postpone writes a `mercy-postponed` event without corrupting scheduler state.
- **Review: inline cloze hint bar (UI commitment #6 partial reversal):** Cloze hint entry in the review view is now an inline bar in the dock instead of a modal dialog. The editor path (Alt+Z) still uses the modal. Updated `docs/UI-COMMITMENTS.md` to reflect the partial reversal.
- **Tree view: dismiss/restore action:** Dismissed elements in the tree have a Restore button that writes a `dismiss-set` event and updates frontmatter.
- **Extract highlighting in source column:** When reviewing an extract, the parent note body highlights the exact range the extract was pulled from.
- **Tree view: expand/collapse all, due-date badges, dismissed toggle.**
- **Reading position bookmarks** persisted to `.ir/bookmarks.json`.
- **Bulk import (Alt+B):** Import clipboard text as an IR topic.
- **Release automation** via `.github/workflows/release.yml`.

### Changed

- **`findExtractRange` and `formatDueLabel` extracted to pure modules** (`src/ir/extract-range.ts`, `src/ir/due-label.ts`) for direct unit testing.
- **`formatDueLabel`:** Added year-scale support (365+ days shows "Ny").

## [0.0.10] — 2026-05-21

### Added

- **Cloze hints (SuperMemo-style):** Optional hint using Anki-compatible `{{cN::answer::hint}}`. Creating a cloze from the note editor or IR review opens a short prompt (leave blank for none); in review, the hint appears in muted parentheses next to the hidden gap. You can also type the syntax by hand; answers may contain `::`, but hints cannot.

### Changed

- **IR review reading pane:** Topics and extracts open in **rendered** markdown (wikilinks, emphasis, like preview). **Click the card body** (outside links and embedded controls) to switch to the source editor; **Edit** / **Preview** still toggles explicitly. Use **Edit** when extract/cloze selection must map exactly to raw markdown.
- **IR review cloze cards:** Hidden and revealed cloze deletions use a SuperMemo-style highlight band (theme `text-highlight-bg`); hidden gaps use a dashed outline and `[ ... ]` inside the mark.

### Fixed

- **IR review:** Extract/Cloze clicks no longer move focus off the textarea before the handler runs (selection + "click into the editor first" bug). **Alt+X** / **Alt+Z** use `KeyboardEvent.code` so layouts where Alt changes `key` still work; while editing a reading body, **Ctrl+Enter** ( **Cmd+Enter** on macOS) runs **Next** and the Next button label reflects that.

## [0.0.9] — 2026-05-20

### Fixed

- **Mobile IR review:** Do not autofocus the reading textarea on phones; the soft keyboard no longer opens until you tap the note body, so controls and text stay visible when a topic or extract loads.

## [0.0.8] — 2026-05-20

### Added

- **`version-bump.mjs`:** `npm version patch` syncs `manifest.json` and `versions.json` with `package.json` for BRAT installs.
- **Cursor rule** `.cursor/rules/brat-version-on-commit.mdc`: agents bump the plugin version whenever they commit shipped plugin changes.

### Fixed

- **Mobile IR review dock:** Extra bottom padding on the review control bar so buttons sit above Obsidian's floating mobile navigation instead of underneath it.

### Changed

- **IR review reading pane:** Topics and extracts open in the body editor by default (no required **Edit** click). **Preview** switches to rendered markdown; **Edit** returns to the editor. Cloze review cards are unchanged (still start rendered until you choose **Edit**).
- **Docs:** README BRAT blurb points at `manifest.json` for the current version string; modal-removal doc references the version script again.

## [0.0.6] — 2026-05-20

### Fixed

- **Review "session not prepared":** `startReview` cleared the pending queue in a `finally` after `await setViewState`, but the workspace can construct the `ItemView` after that await settles, so the factory sometimes saw `null` and threw. Session payload now lives on the plugin instance and is consumed only inside the `registerView` factory; opening failures clear it in `catch`. If a review leaf is restored from an older workspace with no payload, the view opens with an empty queue and explains how to start again instead of throwing.

## [0.0.5] — 2026-05-20

### Added

- **In-tree priority edit (v0.3 / modal-removal phase B1):** In the IR element tree, click the `pNN` priority badge (or focus it and press Enter/Space) to edit inline. Commits append a `priority-set` store event and dual-write `ir-priority` on the note, same as the review pane. The status-bar *Set IR priority* path (Alt+P / file menu) now also updates the store so the queue cannot drift behind frontmatter-only edits.
- **Alt+P tree focus:** When the active markdown note is an IR element, **Set IR priority** reveals the element tree and opens the inline `pNN` field for that row; otherwise the status-bar prompt is used.
- **Review source column (UI commitment #2):** During review, when the current element has a parent, the parent's note body (or stored text) renders in a scrollable column beside the card in the same `ItemView` (no modal).
- **Mobile file menu (parity):** On Obsidian mobile, the note file menu gains the same IR commands that desktop users reach via hotkeys or the ribbon: start review, open element tree, session log, stats, mercy postpone, and Anki TSV export (after *Mark as IR topic* or the IR priority/dismiss entries).
- **Mobile tree tap targets:** The element tree view uses larger rows, chevrons, and priority controls when `Platform.isMobile` so expand/collapse and inline priority editing are easier to hit with a thumb.

### Fixed

- **Priority hotkey vs queue:** Changing priority via the status-bar prompt previously wrote only frontmatter while the folded store kept the old value until some other review event ran; queue order now stays consistent.

## [0.0.2] — 2026-05-19

### Added
- **Element tree view** (v0.2 roadmap): right-pane *IR element tree* view, ribbon action, and command *Open IR element tree*. Surfaces the parent/extract/cloze hierarchy from the v0.2 store via the existing `buildTree` pure core, with an icon and priority badge per node and click-to-open for elements that are backed by a vault note. Read-only in 0.0.2; future versions will add inline actions (priority, dismiss, postpone).

### Changed
- Manifest marks the plugin mobile-eligible (`isDesktopOnly: false`). The bundle has no Node-only imports, but iOS/Android Obsidian is not yet tested end-to-end.

## [0.0.1] — 2026-05-19

First BRAT-installable pre-release. Bundles the v0.1 MVP (topic mark, extract, cloze, review, interleaved queue, dismiss, priority slider) and the v0.2 storage substrate (per-element state files + per-device append-only log shards under `<vault>/.ir/`, migration from frontmatter on first load, dual-write fallback). Seven v0.2 pure cores (extract/promote, mercy, tree, deletion, SM-2+divergence, anki-export, stats) are landed but not yet wired to commands or UI; subsequent releases will surface them.

### Added
- **SuperMemo topic scheduling** (`src/topic.ts`): reading elements (topics and extracts) are no longer graded. The review modal shows **Next** / **Later today** / **Dismiss** instead of Again/Hard/Good/Easy. Next stretches the interval by a per-element A-Factor (first interval then `interval *= A-Factor`, capped at a max); Later today postpones without advancing. State is plain hand-editable frontmatter (`ir-interval`, `ir-a-factor`, shared `ir-due`). Items (cloze) still use FSRS unchanged. Settings gain First interval / Default A-Factor / Max interval.
- **Editable priority**: inline 0-100 priority control on every element in the review modal, plus a *"Set IR priority of current element"* command, since reordering the queue is a core part of the SuperMemo flow.
- Headless test suite (`npm test`, `node:test` + `tsx`), now 35 tests wired into CI, runs without Obsidian. Covers cloze offset math, FSRS frontmatter round-trip, queue interleave/ordering, the full extract/cloze/dismiss/topic-mark file flows via an in-memory fake App and Editor (`test/fake-obsidian.ts`), and the topic scheduler (first/grow/cap/override/migration).

### Changed
- Topics and extracts now seed a topic schedule instead of an FSRS card. Pre-existing topics with stale FSRS keys migrate cleanly: they read as interval 0, so the first Next seeds the interval; leftover keys are harmless and round-trip.
- Extracted the cloze offset math into `buildClozeBody` (`src/cloze.ts`) and the queue ordering into `interleavedQueue` (`src/queue.ts`), both free of the Obsidian API so they can be unit tested directly. Behavior unchanged.
- `src/ir-note.ts` no longer imports the Obsidian API at runtime: the imports are type-only and a local `normalizePath` replaces the one from `obsidian`. This is what lets the in-memory fake exercise it. Behavior unchanged.

### Added (MVP)
- **Interleaved queue** (MVP item 6): the review session now folds reading elements (topics, extracts) in among due review items by a configurable "reviews per reading" ratio (default 3, 0 disables). Completes the v0.1 MVP.
- **Dismiss action** (MVP item 7): command *"Dismiss / restore current IR element"* sets a reversible `ir-dismissed` flag. Dismissed elements are skipped by the queue; FSRS state is left untouched so restoring is lossless.
- **Review UI** (MVP item 5): command and ribbon *"Start IR review"* open a modal that walks every due IR note, ordered by priority then due date. Cloze answers stay hidden until `Space`; `1`/`2`/`3`/`4` grade Again/Hard/Good/Easy. Each grade runs the card through FSRS and writes the rescheduled state back to frontmatter. Adds `schedule()` to the FSRS layer and `src/review.ts`.
- **Cloze from selection** (MVP item 4): command *"Cloze selection into an IR item"* and an editor context-menu action. The selected span becomes the hidden answer in a `{{c1::...}}` cloze; the full lines it spans are kept as context. Creates a child `ir-type: item` note linked to its source.
- SuperMemo-style default hotkeys: `Alt+X` extract, `Alt+Z` cloze. Rebindable in Settings, Hotkeys.
- **Extract from selection** (MVP item 3): command *"Extract selection to IR child note"* and an editor context-menu action. Creates a child note holding the selected text, sets `ir-type: extract` and `ir-parent`, inherits the source priority, seeds a fresh FSRS card, then opens the new note. Refuses if the source is not an IR topic or extract.
- **Topic mark** (MVP item 1): command *"Mark current note as IR topic"* and a ribbon action that set `ir-type: topic` plus `ir-priority` and seed a fresh FSRS card in note frontmatter. Re-marking an existing topic is a no-op.
- Settings tab with a configurable default topic priority (0 to 100 slider) and an optional extract folder.
- Frontmatter/FSRS serialization layer (`src/fsrs.ts`, `src/ir-note.ts`, `src/types.ts`), the shared foundation later IR features build on.
- Initial repository scaffold: Obsidian plugin skeleton, TypeScript + esbuild build pipeline, `ts-fsrs` dependency for scheduling, MIT license, CI build workflow, issue templates.

[Unreleased]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.8.2...HEAD
[0.8.2]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.8.1...0.8.2
[0.8.1]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.8.0...0.8.1
[0.8.0]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.7.25...0.8.0
[0.0.13]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.12...0.0.13
[0.0.12]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.11...0.0.12
[0.0.11]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.10...0.0.11
[0.0.10]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.9...0.0.10
[0.0.9]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.8...0.0.9
[0.0.8]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.6...0.0.8
[0.0.6]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.5...0.0.6
[0.0.5]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/compare/0.0.2...0.0.5
[0.0.2]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/releases/tag/0.0.2
[0.0.1]: https://github.com/RecursiveFunctions/obsidian-incremental-reading/releases/tag/0.0.1
