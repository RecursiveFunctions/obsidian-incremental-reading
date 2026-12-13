# Universal extract and cloze success plan

Status: Draft architecture plan
Baseline: `0c953d4d9508f4f9dc3144f465a9088f4303faf2`
Scope: Markdown Source mode, Live Preview, Reading view, Review card/body/source context, mobile/touch selections, PDF text, and rendered content whose source cannot be mapped exactly.

## Outcome

A deliberate Extract or Cloze action must never end with “could not map that selection” and no useful result.

The guarantee has two levels:

1. Creation guarantee: if the plugin can capture non-empty user-visible text, it creates a valid extract or cloze item from that exact captured text, or opens a recovery sheet containing that text when a final required choice remains.
2. Source-link guarantee: the plugin paints or edits the exact source range only when provenance is proven. If exact provenance cannot be proven, it creates a snapshot-backed detached item and explains that source highlighting or in-place replacement is unavailable until re-anchored.

This distinction is necessary. Some rendered text has no range in the current Markdown source: transclusions, Dataview output, backlinks, generated callout labels, CSS pseudo-content, iframe/webview content, PDF OCR, and selections spanning different source files. Guessing an anchor would satisfy neither correctness nor source integrity.

## Non-negotiable invariants

- Never silently anchor selected text to the wrong source occurrence.
- Never rewrite a source note merely to make extraction succeed.
- Never lose the captured visible text after the command or priority panel collapses the selection.
- Never report success before the ledger append and any required attachment write complete.
- Every successful action creates exactly one logical item unless the user explicitly selected a bundle.
- Retrying an action with the same operation ID is idempotent.
- Extract and Cloze share one capture/provenance pipeline; views only provide adapters.
- A mapping failure changes provenance quality, not whether a useful item can be created.
- Exact source highlights are allowed only for verified anchors.
- Detached items remain reviewable, searchable, promotable, and later re-anchorable.

## Problem-space model

### User requirement

When a user visibly selects content and invokes Extract or Cloze, preserve the selected knowledge immediately in incremental reading regardless of the active Obsidian view or rendering shape.

### Shared phenomena

The plugin can observe:

- Editor selection offsets and unsaved editor text
- DOM Range boundaries and cloned visible text
- Review slot identity and rendered/source buffers
- PDF page/text-layer selection or region geometry
- Active leaf, file, source path, and view mode
- Optional DOM ancestry hints for embeds, callouts, tables, and blocks

The plugin cannot assume:

- Rendered text exists literally in the active source file
- The DOM selection survives focus changes
- A rendered node belongs to the active note rather than a transclusion
- Repeated visible text has a unique raw occurrence
- PDF OCR text maps to stable text-layer coordinates
- Third-party view content exposes a writable backing source

Two current implementation hazards make this more than a missing fallback:

- The bundle anchor fallback can retain stale offsets after the source changes and contextual relocation fails. Universal selection must delete that behavior: stale evidence may downgrade to snapshot provenance but may never produce an exact anchor.
- Generated or transcluded DOM can coincidentally contain text that also appears in the host note. The resolver must classify the enclosing DOM/source before whole-note fuzzy matching, or it can create a plausible but wrong host-note anchor.

## Proposed architecture

### 1. Universal selection capture

Add `src/ir/selection-capture.ts` with a pure discriminated contract:

```ts
type SelectionSurface =
  | "markdown-source"
  | "markdown-live-preview"
  | "markdown-reading"
  | "review-body"
  | "review-source-context"
  | "pdf-text"
  | "pdf-region"
  | "rendered-external";

type ProvenanceStrength =
  | "exact"
  | "contextual"
  | "source-identified"
  | "snapshot-only";

interface SelectionCapture {
  operationId: string;
  action: "extract" | "cloze";
  surface: SelectionSurface;
  capturedText: string;
  capturedAt: number;
  sourcePath?: string;
  sourceElementId?: ElementId;
  editorRevision?: string;
  rawSnapshot?: string;
  editorOffsets?: { from: number; to: number };
  clonedRange?: Range;
  pdf?: PdfSelector;
  renderedContext?: {
    left: string;
    right: string;
    blockText?: string;
    nodePathHint?: string;
  };
  transclusionSourcePath?: string;
}
```

Capture happens synchronously at the command, toolbar, touch, radial, or context-menu boundary before any `await`, focus move, side panel, or modal. DOM Ranges are cloned. Editor selections include the unsaved buffer and offsets. Review captures include the current slot and render generation. PDF captures include page and selection/region data.

The adapter must return either a non-empty `SelectionCapture` or a typed `NoSelection` result. It must never attempt source mapping itself.

### 2. Provenance resolver

Add `src/ir/selection-provenance.ts` as the only component allowed to map a capture to source coordinates.

```ts
type ResolvedSelection =
  | { kind: "anchored"; strength: "exact" | "contextual"; sourcePath: string; bodyRange: Span; anchor: TextAnchor; text: string }
  | { kind: "pdf"; strength: "exact" | "contextual"; sourcePath: string; selector: PdfSelector; text: string }
  | { kind: "source-snapshot"; strength: "source-identified"; sourcePath: string; text: string; sourceHint?: DetachedSourceHint }
  | { kind: "detached"; strength: "snapshot-only"; text: string; sourceHint?: DetachedSourceHint }
  | { kind: "empty"; reason: string };
```

Resolver ladder:

1. Editor offsets against the same unsaved buffer revision.
2. Existing exact raw-body position and quote checks.
3. Rendered-index mapping from the cloned Range.
4. Context-weighted quote mapping with whitespace, typography, escapes, and Markdown chrome normalization.
5. Per-block and per-line reconstruction.
6. Transclusion-aware resolution against a proven embedded source path. Generated, backlink, and cross-file containers are classified before this stage and are forbidden from falling through to context-free whole-host-note fuzzy matching.
7. PDF text selector or validated region.
8. Source-identified snapshot fallback.
9. Detached snapshot fallback.

Every stage returns evidence and confidence. Ambiguity falls forward to a weaker provenance class rather than guessing or failing creation.

### 3. Persist snapshot-backed provenance

Extend the ledger model with an optional detached provenance object rather than overloading an invalid `TextAnchor` or adding another `AnchorState` value:

```ts
interface DetachedProvenance {
  schema: 1;
  capturedText: string;
  sourcePath?: string;
  sourceElementId?: ElementId;
  surface: SelectionSurface;
  reason:
    | "ambiguous-source"
    | "generated-content"
    | "transclusion-unresolved"
    | "selection-collapsed"
    | "pdf-ocr"
    | "external-view"
    | "mapping-exhausted";
  leftContext?: string;
  rightContext?: string;
  capturedAt: number;
}
```

Add this as an optional field on extract/item creation events and folded `IrElement`. Older clients ignore the unknown optional field and continue using stored `text`. Readers remain forward-compatible; local writers validate size, paths, enums, and control characters.

Use the existing `anchorState: "detached"` for snapshot-backed elements. Do not add `anchorState: "snapshot"`: older versions strictly validate the current enum and would reject otherwise valid `element-created` events during multi-device sync. UI code must distinguish deleted-source detachment from snapshot provenance using the optional provenance field, while decoration and overlap code continues to skip both because neither has proven source offsets.

Do not encode snapshot fallback as `anchor.position = { start: 0, end: 0 }`. That creates false highlights and accidental repairs.

### 4. Unified creation service

Add `src/ir/selection-action.ts`:

```ts
performSelectionAction(capture, options, ports) -> Promise<SelectionActionResult>
```

Responsibilities:

- Resolve provenance once.
- Revalidate source/slot identity after each await.
- Apply duplicate/fully-covered checks only to proven anchored ranges.
- Build one immutable creation plan.
- Stage attachments before ledger commit.
- Append ledger event exactly once using `operationId` idempotency.
- Roll back staged attachments on append failure.
- Return one typed result for all UI adapters.

View code must not independently construct anchors, cloze bodies, notices, or rollback behavior.

### 5. Extract behavior

- Anchored/PDF: current behavior plus verified evidence.
- Source-identified snapshot: create a ledger-backed extract with text and source relationship, no source mark. Show `Extracted. Source highlight unavailable.` and expose **Re-anchor**.
- Detached snapshot: create a standalone or ledger item under an `Unlinked captures` root, depending on the existing storage policy selected during implementation. Show `Extracted from rendered content. Link source…`.
- A duplicate check for snapshot items uses operation ID first, then a conservative content/source fingerprint. It never suppresses a new item merely because the same prose exists elsewhere.

### 6. Cloze behavior

Cloze has two distinct modes:

- In-place source cloze: allowed only for a verified writable editor range where replacing the selected source text is explicitly part of the current product behavior.
- Snapshot cloze item: for Reading view, Review, generated content, ambiguous mapping, PDF OCR, or any non-writable source, create a new item containing a cloze over the exact captured text. Keep a source relationship when known, but do not modify the source or claim a source highlight.

If the captured selection is the answer only, the recovery sheet shows a local context preview and lets the user choose:

- Cloze selected text in captured sentence/block
- Make the entire captured text a cloze
- Cancel

The capture is retained while the sheet is open. Cancel produces no writes. A configurable default may be added later, but the initial rollout should avoid guessing where the question context ends.

### 7. Recovery sheet

Replace terminal mapping-error notices with a non-blocking `SelectionRecoveryView` or bottom sheet.

It appears only when:

- No non-empty text was captured
- Cloze context requires a user choice
- The selected content spans multiple unrelated sources
- The user requested an exact source edit but only snapshot provenance exists

Actions:

- Create detached extract
- Create snapshot cloze
- Choose/re-anchor source
- Copy captured text
- Cancel

The sheet displays captured text locally and never writes until the user confirms. Keyboard and touch paths are required; Escape cancels.

## Surface adapters

### Markdown Source and Live Preview

- Capture editor offsets and unsaved buffer synchronously.
- Prefer editor evidence over DOM mapping.
- If an editor transaction changes before commit, re-resolve against the captured raw snapshot; fall back to snapshot provenance rather than selecting a different occurrence.

### Markdown Reading view

- Clone the DOM Range and capture visible/context text immediately.
- Determine whether the range belongs to the note body, a transclusion, generated plugin output, backlinks/footer, or another external subtree.
- Classify `.internal-embed`, generated/plugin containers, backlinks, MathJax/KaTeX, and cross-file ranges before any host-note fuzzy mapping.
- Use current mapping only as one resolver stage.
- Generated or external text creates a detached/source-snapshot item instead of failing.

### Review body and source context

- Bind capture to slot ID and render generation.
- For ledger-only cards, offsets are local to `currentRaw`; do not reinterpret them against a provenance note.
- For source context, preserve the source element/path when proven.
- A card transition invalidates exact UI coordinates but not the captured snapshot text.

### PDF

- Text-layer selections use validated page/range evidence.
- Region selections keep normalized rectangles.
- OCR or accessibility text without stable text-layer coordinates becomes source-identified snapshot provenance with page hint.

### Embeds, callouts, tables, code, math, tasks, footnotes

- Include these in the DOM fixture matrix.
- Transclusions use their own source path when Obsidian exposes it.
- Generated labels or rendered math may be extracted as visible text but remain snapshot-backed unless a verified source transform exists.

### Unsupported external views

Canvas, Dataview tables, webviews, iframes, and third-party ItemViews can participate only when browser Selection exposes non-empty visible text. The fallback creates a detached item. Cross-origin iframe selections cannot be read by the plugin; the recovery sheet must say no readable selection was available and offer clipboard paste. This is the one physical browser boundary that cannot be bypassed.

## Failure behavior

| Condition | Current result | Required result |
| :--- | :--- | :--- |
| Exact mapping succeeds | Anchored item | Anchored item |
| Mapping ambiguous | Error/no item | Snapshot-backed item; optional re-anchor |
| Rendered text absent from raw source | Error/no item | Detached/source-snapshot item |
| Selection collapses after command | Error/no item | Use synchronous capture |
| Unsaved editor content | May map stale disk body | Use editor snapshot/revision |
| Source changes during priority prompt | Abort or mis-map risk | Re-resolve; snapshot fallback if changed |
| All selected parts already extracted | Nothing-new notice | Same, no duplicate writes |
| Empty/cross-origin selection | Generic failure | Recovery sheet with paste/cancel |
| Ledger append fails | Error | No success notice; rollback staged files; retain capture for retry |

## Data compatibility and migration

- Add only optional fields to current events/elements in the first release.
- Strict local writer validates the new provenance schema; tolerant readers preserve valid future fields.
- No migration of existing anchors is required.
- Existing `needs-reanchor` items remain unchanged. A later repair command may convert detached provenance into an anchor without changing item identity or review history.
- Exports include captured item text as today; provenance metadata remains plugin-local unless a format has an explicit extension point.

## Test architecture

### Contract tests

For every adapter, assert:

- Non-empty visible text yields `anchored`, `pdf`, `source-snapshot`, or `detached`, never null.
- Exact anchors round-trip to the selected raw substring.
- Ambiguous evidence never produces an exact anchor.
- Creation happens once and only after required writes succeed.
- Failures retain a retryable capture and do not mutate source files.

### Reading-view DOM matrix

Generate parametric fake-DOM cases across:

- Paragraphs and selections ending on trailing empty/skipped nodes
- Bold, italic, links, wikilinks, code, highlights, tags
- Bulleted, numbered, task, nested, and loose lists
- Blockquotes and nested callouts
- Tables, headings, footnotes, comments, HTML blocks
- Math/diagram output and syntax-hidden text
- Repeated text with same/different context
- Smart punctuation, escapes, entities, NBSP, zero-width characters
- CRLF, BOM, emoji, combining marks, surrogate pairs, RTL text
- Virtualized Reading panes and unmounted duplicate text
- Embedded notes, block embeds, backlinks, properties, and generated plugin output
- Selection crossing block boundaries or containing `<br>`/`<hr>`
- Selection endpoints on element nodes, text nodes, skipped nodes, and empty nodes

For every case, require either a proven raw anchor or an exact snapshot-backed item containing the visible selection.

### View integration matrix

Cross:

- Extract and Cloze
- Command palette, hotkey, context menu, radial hub, touch bar, Review dock, priority side panel
- Source, Live Preview, Reading, Review body, Review source context, PDF text, PDF region
- Desktop, phone, tablet, popout window
- Immediate and deferred priority commit
- Selection collapse, view close, source rename/delete, concurrent edit, duplicate command, ledger failure

### Sabotage tests

Disable each resolver stage in turn. The creation guarantee must continue through the next stage or snapshot fallback. Restore old terminal-null behavior and prove the new tests fail.

### Property/fuzz tests

- Random Markdown syntax insertion around a known visible token.
- Random DOM wrapper/skipped-node transformations preserving visible text.
- Random Unicode and newline normalization.
- Repeated-content ambiguity.
- Resolver invariant: `anchored` always slices to equivalent captured text; otherwise it must return weaker provenance.

### Manual Obsidian acceptance suite

Maintain a fixture vault page containing every supported Markdown construct plus transclusions and generated content. A script or checklist selects representative text in every mode and records:

- Item created
- Exact captured text preserved
- Source unchanged unless explicitly editing in Source mode
- Highlight correct or explicitly unavailable
- Re-anchor available for fallback provenance
- Keyboard/touch feedback clear

Run on desktop and one mobile/tablet target before release.

## Implementation phases

### Phase 0: Failure corpus and observability

- Convert all known selection-map incidents and existing tests into a named fixture corpus.
- Replace content-bearing console warnings with privacy-safe reason codes.
- Add regressions for the stale bundle-offset fallback and for generated/transcluded text that coincidentally appears in the host note; both must downgrade rather than produce an exact anchor.
- Add counters for capture surface, resolver stage, fallback class, and terminal no-selection reason. Keep them in the in-memory diagnostic ring only.

Acceptance: every current terminal failure is represented by a fixture and observable reason code.

### Phase 1: Universal capture contracts

- Add `selection-capture.ts` and adapters for editor, DOM, Review, and PDF.
- Capture synchronously at every action boundary.
- Keep existing creation paths behind a feature flag while shadow-running capture/resolution.

Acceptance: every entry point produces equivalent capture text for the same selection.

### Phase 2: Unified provenance resolver

- Move current Reading mapping behind `selection-provenance.ts`.
- Add editor-first, transclusion-aware, PDF, and snapshot fallback outcomes.
- Enforce evidence invariants and fuzz tests.

Acceptance: no non-empty capture returns null; no ambiguous case returns a false exact anchor.

### Phase 3: Snapshot-backed ledger support

- Extend model/events/fold/checkpoint/compaction validation with optional detached provenance.
- Add re-anchor support and source-relationship display.
- Test old/new device coexistence and unknown-field preservation.

Acceptance: detached items survive reload, sync fold, compaction, promotion, review, export, and deletion/relink workflows.

### Phase 4: Unified extract creation

- Route every extract entry point through `performSelectionAction`.
- Preserve duplicate/overlap, attachment rollback, priority, and source-pristine contracts.
- Remove duplicated per-view mapping/creation code only after parity tests pass.

Acceptance: extract creation guarantee passes the full matrix with the legacy paths disabled.

### Phase 5: Unified cloze creation

- Route every cloze entry point through the same capture/resolver service.
- Implement snapshot-cloze semantics and the context-choice recovery sheet.
- Preserve direct in-place edits only for verified writable editor ranges.

Acceptance: cloze always produces a valid item or a populated recovery sheet; never a dead-end mapping notice.

### Phase 6: Hardening and rollout

- Shadow metrics first, then opt-in feature flag, then default-on after fixture and manual acceptance gates.
- Keep a one-release fallback to legacy exact mapping for diagnosis, not as the default user path.
- Remove terminal “could not map” paths once all callers use typed results.

Release gate:

- `npm run test:ci`
- Full fixture matrix and sabotage tests
- Desktop/mobile manual vault acceptance
- No source mutations outside verified editor replacement
- No exact anchor may survive a failed source-revision/context check, and generated/cross-file DOM may never use context-free host-note fuzzy matching
- No privacy regressions in diagnostics
- Independent design and code review with no unresolved high-risk findings

Rollback: disable the unified-selection feature flag. New snapshot-backed items remain valid review items because their text is self-contained; older builds ignore optional provenance metadata.

## Exact code touchpoints

New modules:

- `src/ir/selection-capture.ts`
- `src/ir/selection-provenance.ts`
- `src/ir/selection-action.ts`
- `src/selection-recovery-view.ts` or a shared mobile/desktop sheet adapter
- `test/selection-capture.test.ts`
- `test/selection-provenance.test.ts`
- `test/selection-action.test.ts`
- `test/universal-selection-matrix.test.ts`

Primary integrations:

- `main.ts`: command/menu/touch/editor/Reading/PDF adapters only
- `src/review-view.ts`: Review body/source adapters only
- `src/ir/selection-map.ts`: retained as an exact/contextual resolver implementation
- `src/ir/editor-selection-snapshot.ts`: folded into or adapted by universal capture
- `src/ir/scoped-selection-snapshot.ts`: folded into or adapted by universal capture
- `src/ir/touch-selection.ts`: supplies captures, not independent mapping
- `src/ir/bundle.ts`: consumes resolved creation plans
- `src/ir/model.ts`, ledger fold/checkpoint/compaction: optional provenance schema
- `src/ir/anchor.ts`, `src/ir/extract.ts`, `src/ir/cloze.ts`: pure domain construction
- `src/priority-extract-target.ts`: stores immutable capture rather than a view-specific target
- `src/ir/diagnostics.ts`: privacy-safe resolver outcome events
- `docs/DESIGN.md`, `docs/UI-COMMITMENTS.md`, `docs/SECURITY-THREAT-MODEL.md`, `CHANGELOG.md`

## Rejected approaches

- More regexes inside `mapRenderedSelectionToRaw`: improves known Markdown cases but cannot solve generated or cross-source content.
- Switching Reading view to Source mode: destroys the user’s context and selection, repeats the bug class fixed in #153, and fails for generated content.
- Always use `indexOf(selectedText)`: wrong for repeated text, formatting differences, transclusions, and hidden source syntax.
- Store fake zero offsets: creates phantom highlights and unsafe future edits.
- Rewrite the source with selected rendered text: violates the source-pristine guarantee and can corrupt notes.
- Clipboard-only fallback: loses provenance and makes a deliberate in-app action unnecessarily manual.
- Silent detached fallback: technically succeeds but misleads users about source linkage; fallback provenance must be visible and repairable.

## Residual limits

The plugin cannot read selections inside cross-origin iframes or inaccessible third-party canvases. In those cases, "always succeed" means opening a recovery sheet with paste support, not bypassing browser security. It also cannot guarantee a source highlight for text that has no stable source range. It can guarantee that readable selected text is preserved as a valid item and that failure never becomes a dead end.

## Grounded implementation adjustments

During implementation against the live codebase, the following API details were adapted while preserving every architectural invariant:

- Persisted optional provenance uses `captureProvenance` (`surface`, `strength`, optional `reason`, `sourcePath`, `pdfPageHint`) on `IrElement` alongside existing `anchorState: "detached"` rather than duplicating full `capturedText` inside a separate `DetachedProvenance` object, since `IrElement.text` already stores the verbatim sanitized text and older readers ignore the optional field cleanly.
- Unified creation is exposed as `SelectionActionService.execute(capture, opts)` in `src/ir/selection-action.ts` with an injected `SelectionActionPort` (routing `element-created` through `appendCreatedWithPlacement` in `main.ts`), enabling stateful bounded `operationId` idempotency and unit testing without Obsidian runtime imports.
- Recovery UI is implemented as `SelectionRecoveryModal` (`src/selection-recovery-view.ts`) backed by pure controller helpers in `src/ir/selection-recovery.ts`, supporting Escape cancel with zero writes, `Ctrl/Cmd+Enter` submit, clipboard copy without `setClipboard`, and optional cloze context editing.
- Rollback toggle is exposed in Settings as `universalSelectionFallback` (default `true`, normalized via `saved.universalSelectionFallback !== false` in `src/ir/settings-resolve.ts`).
