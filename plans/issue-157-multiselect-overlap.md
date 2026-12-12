# Issue 157: multi-selection overlap handling

## Problem and observed behavior

Issue #157 reports that a Reading-view multi-part extraction fails when one selected part was already extracted. The affected workflow captures several held DOM ranges and commits them as one anchored extract. Existing bulk extraction already treats resolved ledger anchors as the authority for whether source text has been extracted, but bundle commits currently pass every held item directly into one new extract.

Expected behavior, verified against the existing bundle, bulk-extract, anchor, and source-immutability code:

- A bundle containing previously extracted and new text must still create one extract from the valid new parts.
- A text part already fully covered by a resolved existing extract is skipped, not duplicated.
- A partially overlapping part is retained whole. Silently trimming it would change what the user selected and create invented boundaries.
- Exact duplicate and fully contained selections share the same skip semantics because all their selected bytes are already represented by an existing extract.
- Disjoint text, images, and regions retain capture order.
- If every candidate part is skipped, no extract is created and the user sees that nothing new was extracted.
- Successful partial commits report how many selected parts were skipped.
- Source Markdown remains byte-for-byte unchanged. The fix only changes ledger event input and UI feedback.

## Violated invariant

At the point an extract event is created, every text span in the new bundle must represent selected source bytes not already fully covered by a resolved, non-detached extract anchor for that source.

The current code enforces this invariant for bulk extraction but not for selection bundles. It also builds bundle text before checking current ledger state, so an already-extracted part remains in the new element text and anchor spans.

## Scope

Affected paths:

1. Markdown Reading view and Markdown source/live-preview bundle commit in `main.ts`.
2. `IrReviewView` bundle commit for card-body selections in `src/review-view.ts`.
3. The shared pure bundle policy in `src/ir/bundle.ts`.
4. Existing-anchor resolution in `main.ts`, including multi-span anchors.
5. Tests in `test/bundle.test.ts` and source-wiring tests where needed.
6. `CHANGELOG.md` under `[Unreleased]`.

PDF text segments are out of scope for this issue because their selectors use page/text-layer coordinates rather than Markdown body offsets. Image and region bundle items are retained unchanged.

## Contracts

### `filterBundleItemsByExtractedRanges(items, existingRanges)`

Requires:

- `items` is a commit snapshot, not `PendingSelections.list()` held across later mutation.
- Body selections use offsets into the same immutable body snapshot used to resolve `existingRanges`.
- Existing ranges are resolved, non-detached extract anchor spans for that source.

Effects:

- Returns retained items in original capture order.
- Retains every non-body item.
- Skips a body item only when one existing range fully covers `[start, end)`.
- Retains exact-boundary-touching, disjoint, and partially overlapping body items.
- Reports the number of skipped body items.
- Does not mutate `items`, held DOM ranges, source text, or existing ranges.

### Commit-time contract

- Snapshot pending selections before asynchronous work. `PendingSelections.list()` must remain a copied snapshot.
- Reject new holds while the commit is in flight using the existing busy gate.
- Read the current source body and current ledger state at commit time.
- Resolve existing anchors against that body, including every span in multi-span anchors.
- Filter before creating region attachments or building bundle text, so an all-skipped commit has no side effects.
- Rebuild the body, text length, first anchor, and `anchor.spans` from the same retained item list.
- For Review, refresh from the ledger before filtering so a sibling/device extract committed after the view opened is visible.
- The event append remains the final authority. Two truly concurrent commits can both pass the read check before either append; preventing that requires a ledger-level transactional uniqueness contract and is a residual risk, not safe to invent in this patch.

## Anchor overlap semantics

- Existing anchor resolution is quote/position based, not DOM-mark based.
- For existing multi-span extracts, every resolved anchor span is coverage, not only the primary anchor.
- Detached and unresolved anchors do not block extraction.
- Full coverage: `existing.start <= candidate.start && existing.end >= candidate.end`.
- Partial overlap is retained unchanged.
- Boundary contact without shared bytes is retained.

This deliberately differs from bulk extraction's broad `rangesOverlapAny` rule. Bundles represent an explicit user selection, so dropping a partly overlapping item would silently discard new selected bytes.

## Held ranges and source immutability

Held DOM ranges are capture-time UI state. Their mapped body offsets and text are copied into `HeldSelection` objects. Filtering operates on that immutable commit snapshot and must not remove entries from `PendingSelections` during an in-flight commit. On success, the existing cart clear removes held highlights; on failure or all-skipped outcome, no source note write occurs.

The source body comes from the live editor buffer when available and otherwise cached vault text. No `vault.modify`, editor flush, or inline `<mark>` insertion is added.

## Vertical TDD plan

1. RED: pure policy test for one fully covered item plus one new item. GREEN: add the minimal filter and rebuild assertions from retained items.
2. RED: exact duplicate/contained/boundary/partial-overlap matrix. GREEN: enforce full-coverage-only semantics.
3. RED: mixed text/image/region ordering and all-skipped result. GREEN: preserve non-text items and expose skipped count.
4. RED: resolved existing multi-span anchor contributes every span. GREEN: extend existing-range resolution to all anchor spans through a pure helper if needed.
5. RED: source-wiring assertions prove both Markdown and `IrReviewView` call the shared policy before body/event creation and expose skipped feedback. GREEN: wire both paths.
6. Run focused tests after every cycle, then `npm run test:ci`.

RED evidence is recorded from actual focused test output before each production edit.

## User feedback

- Partial success: report the created bundle and skipped count, for example, `Extracted 2 new spans; skipped 1 already extracted span.`
- All text parts skipped and no image/region remains: `Incremental Reading: all selected parts were already extracted.`
- Existing failure notices remain for stale source/card identity, unmappable selections, missing anchors, ledger errors, and attachment rollback.

## Robustness and usability checks

- No live pending array crosses an `await`.
- Commit busy gating remains active for the whole I/O window.
- A stale held offset is relocated using existing behavior before overlap filtering where necessary.
- Clear feedback distinguishes skipped old parts from a failed commit.
- Keyboard, priority-prompt, and Review-host dispatch all flow through the same filtered commit path.
- No duplicate Extract/Cloze UI is added.
- No persisted schema, migration, network, permission, or release workflow changes.

## Deployability

- Add an `[Unreleased]` changelog entry; do not bump versions or release.
- Run focused Node tests and `npm run test:ci` directly.
- Confirm `main.js` was rebuilt by the production build and contains the new feedback/policy wiring while source maps to the same implementation.
- Commit plan, code, tests, and changelog only on `fix/157-multiselect`.
- Do not stage the `node_modules` symlink, push, merge, close the issue, or create a tag/release.

## Rejected alternatives

- Reject the whole bundle on any overlap: reproduces the issue and discards valid new selections.
- Trim partial overlaps: changes the user's selected text and can split Markdown syntax.
- Remove overlapping parts when they are held: stale ledger state and later concurrent commits make capture-time filtering insufficient.
- Mutate source notes to mark extracted text: violates the repository's source immutability contract.
- Compare only text strings: repeated prose requires source offsets and resolved anchors.

## Independent review checklist

- Attack exact duplicate, containment, partial overlap, touching boundaries, stale/unresolved anchors, promoted extracts, multi-span anchors, held-plus-live selections, all-skipped bundles, and image/region mixtures.
- Confirm Markdown and Review use the same policy and same retained list for text, anchors, scheduling length, and feedback.
- Confirm fresh ledger/source reads happen before commit and no source write was introduced.
- Confirm no unresolved release blocker remains before commit.
