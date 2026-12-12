# PR #156 Review & Hardening Plan: PDF Region Source Highlights (Issue #155)

Base branch: `main` (`49d1410`, v0.18.3)
Contributor commit: `fa76bea` (`feat(pdf): paint source outlines for region extracts`, PR #156 by `smdecomp`, closes #155)
Review branch: `review/156-pdf-region` (owner-side corrective commits stacked on `fa76bea`, preserving contributor history)

## 1. Requirements & Current Implementation Matrix

| Requirement (Issue #155 / Repo Invariants) | Current Implementation (`fa76bea` + base) | Status & Gaps |
|---|---|---|
| Drag accent while selecting PDF region | Exists at base (`49d1410`): `src/ir/pdf-rect-select.ts:59-60` and `main.ts:9224-9225` (`startPdfRightDrag`) render `.ir-pdf-rect-overlay > .ir-pdf-rect-box`; `styles.css:3040-3046` paints `var(--interactive-accent)` at `opacity: 0.25`. | **CodeRabbit inconclusive gap confirmed:** works via base CSS/DOM, but completely untested; also `paint()` in both drag handlers does not clamp preview coordinates to `[0, 1]` when dragging past page edges, unlike `normalizeDragRect` on mouseup. |
| Held orange while region sits in bundle | `heldPdfRegions` (`src/ir/multi-select.ts:125-145`), `paintHeldPdfRegionOverlays` (`src/ir/multi-select-dom.ts:70-121`), `MultiSelectController` repaint hook, `PdfHighlightPainter.setHeldRegionProvider`, `styles.css:3227-3230` (`--color-orange`). | **Gaps:** (1) `heldPdfRegions` misses `[0,1]` bounds checks (`x < 0`, `y < 0`, `x + w > 1`, `y + h > 1`). (2) `paintHeldPdfRegionOverlays` cleans only global `document`, not popout-window leaf containers, and returns early on empty regions before cleaning popout containers — causing duplicate overlays on ticks and leaked orange boxes after clear/dispose in popout windows. (3) Zero DOM-render tests for `paintHeldPdfRegionOverlays`. |
| Committed yellow after extraction | `pdfMarksBySourcePath` (`src/ir/pdf-marks.ts:146-162`) emits region marks; `paintPage`/`paintOverlayRects` (`src/ir/pdf-decorations.ts:53-219`) paints `.ir-pdf-mark.ir-pdf-mark--region`; `styles.css:3215-3221` uses `--color-yellow` + inset border. | **CodeRabbit concrete gap confirmed:** renderer (`paintOverlayRects` / `paintPdfView` / `PdfHighlightPainter`) has zero region-painting tests. Removing `pdf-decorations.ts:210-217` leaves all PR #156 tests passing. Also `paintOverlayRects` aborts painting fraction regions on mixed pages when `pageBox` is `0x0`, and inserts empty `.ir-pdf-mark-layer` divs when all rects are skipped. |
| Focus state on reviewed extract | `paintPage` sets `focus: emphasizeId !== null && m.elementId === emphasizeId`; `paintOverlayRects` adds `.ir-pdf-mark--focus`; `styles.css:3222-3226` draws `3px` inset `var(--text-accent)`; `main.ts:1221` calls `paintPdfHighlights()` on card change. | Implemented; needs direct renderer unit tests for focused vs unfocused region marks and sibling text marks. |
| One rectangle per region (no double paint) | `pdfMarksBySourcePath` prefers `pdf.rects` when non-empty and falls back to singular `pdf.rect`. | Implemented; verify via renderer test that `rect` + `rects` emits only `rects.length` region divs (no duplicate for `rect`). |
| Mixed text + region extracts & no phantom item-0 highlight | `paintPage` splits `textMarks = marks.filter(m => !m.rect)` and `regionMarks = marks.filter(m => m.rect)`. | **Contract gap:** `pdfTextItemPaint` and `pdfItemCoveredRanges` in `src/ir/pdf-marks.ts:203-244` do NOT skip region marks (`m.rect` or `[0,0,0,0]`). Calling them on `pdfMarksBySourcePath` output matches `idx === 0` (`lo=0, hi=0`), creating a phantom item-zero highlight. Singular `pdf.rect` also copied `pdf.selection` instead of `[0,0,0,0]`. |
| Multi-region / multi-page bundles | `main.ts:3235-3265` collects `pdfRegions` and writes `rects` (plus `rect` for region-only backward compat); `buildPdfExtractEvent` copies `rects`; `model.ts` validates `rects`. | **Two bugs:** (1) `main.ts:3237,3248-3252` runs for `target.kind === "slot" && file.extension === "pdf"` and does not check `i.page !== undefined`: cropping an embedded image on a PDF-sourced review card fabricates `{ page: 1, rect: <image-local rect> }` on the PDF! (2) `main.ts:4012` Notice page label ignores `pdf.rects`, reporting only `p. 2` for a multi-page region bundle on pages 2 and 5. |
| Rename persistence | `main.ts:7737` `rewriteSourcePaths` emits `source-renamed` (`src/ir/source-paths.ts`); `log.ts:346-366` updates `anchor.sourcePath` preserving `anchor.pdf` (`rect`/`rects`); `refreshExtractDecorations` repaints. | Implemented; lacks regression test proving `sourcePathRewrites` + `fold` + `pdfMarksBySourcePath` preserves single and multi-region marks under new path. |
| Malformed selector filtering | `model.ts:359-387` (`validRect`, `validPdfRegionSegment`, `validPdf`) validates strictly on event validation. | **Gap:** `pdfMarksBySourcePath`, `heldPdfRegions`, `paintOverlayRects`, and `commitCartInner` do not share `validRect` bounds (`0 <= x, 0 <= y, w > 0, h > 0, x + w <= 1, y + h <= 1`) or `page >= 1` integer checks. Corrupt/legacy selectors pass straight into paint marks and CSS `%` styles. |
| Source PDF untouched | `ensureIrSource` writes only to `.ir/` ledger; `cropPdfPage` writes a new PNG attachment; overlays are DOM-only. | Verified in `main.ts` (`ensureIrSource`, `commitPdfExtract`), `pdf-canvas.ts`, `pdf-decorations.ts`, `multi-select-dom.ts`. |
| Lifecycle cleanup & virtualization | `subscribePdfTextLayer` listens to `textlayerrendered`, `pagerendered`, `MutationObserver` (filtering `ir-pdf-*`), and `ResizeObserver`; `MultiSelectController.dispose()` repaints empty; `onunload()` calls `pdfHighlights.detach()`. | **Gap:** `PdfHighlightPainter` has no `dispose()` method, so `onunload()` leaves committed `.ir-pdf-mark-layer` nodes behind in open PDF tabs. Popout-window cleanup missing in `paintHeldPdfRegionOverlays`. |
| Accessibility & theme variables | Overlays use `pointer-events: none`, sit before `.textLayer`, and use Obsidian CSS variables (`--interactive-accent`, `--color-orange`, `--color-yellow`, `--text-accent`). | Add `aria-hidden="true"` to decorative `.ir-pdf-mark-layer`, `.ir-pdf-held-layer`, and `.ir-pdf-rect-overlay` layers so assistive tech ignores empty paint containers. |
| Mobile & desktop behavior | Desktop mouse drag + Ctrl/Cmd+right-drag + popout windows; mobile PDF leaves render committed highlights via `PdfHighlightPainter` while `resolveReviewPdfAutoOpenPolicy` prevents tab hijacking in Review. | Residual risk: `startPdfRectSelect` uses mouse events only (pre-existing; touch-drag region capture on phones/tablets is not wired by this PR). |

## 2. Design Gates Summary

- **Interface specs & contracts (`design-interface-specs`):**
  - Export `isValidNormalizedRect(value)` from `src/ir/model.ts` as the single predicate (`finite`, `x >= 0`, `y >= 0`, `w > 0`, `h > 0`, `x + w <= 1`, `y + h <= 1`) shared by `validRect`, `pdfMarksBySourcePath`, `heldPdfRegions`, `buildPdfBundleSelector`, and `paintOverlayRects`.
  - `pdfTextItemPaint` and `pdfItemCoveredRanges` guarantee: marks with `rect` or non-range `[0,0,0,0]` selections NEVER match any text item index (including `0`).
  - `buildPdfBundleSelector(items)` pure contract: only `kind === "region"` items with an explicit integer `page >= 1` and valid `NormalizedRect` contribute to `pdf.rects`/`pdf.rect`; note/review-card image crops (`page === undefined`) never fabricate PDF page rects.
  - `PdfHighlightPainter.dispose()` detaches all subscriptions/timers, clears `heldRegionProvider`, and removes `.ir-pdf-mark-layer` from open PDF views.
- **Robustness (`design-for-robustness`):**
  - Mixed page `0x0` `pageBox` must not block fraction-based region marks; invalid fractions never create empty `.ir-pdf-mark-layer` nodes; popout-window PDF containers clean up held region overlays before painting and on empty/clear/dispose with zero duplicate nodes across repeated ticks/rerenders.
  - Drag preview clamps to `[0, 1]` matching `normalizeDragRect` on commit.
- **Security & vault integrity (`design-for-security`):**
  - Zero network calls (verified by `scripts/check-zero-network.mjs`), no `innerHTML`, no mutation of source PDF bytes, safe vault-relative paths unchanged, strict validation on persisted `PdfSelector.rects` events, forward-compatible optional field (`rects?: PdfRegionSegment[]`) with `rect` fallback for older readers.
- **Testability (`design-for-testability`):**
  - Extract pure helpers (`isValidNormalizedRect`, `buildPdfBundleSelector`, `pdfSelectorPages`, `clampUnitRect`) and exercise DOM rendering (`paintOverlayRects`, `paintPdfView`, `PdfHighlightPainter`, `paintHeldPdfRegionOverlays`, `startPdfRectSelect`) with bounded DOM fakes supporting `ownerDocument`, `querySelector`/`querySelectorAll`, `insertBefore`, `appendChild`, `remove`, and `setAttribute`.
- **Usability & accessibility (`design-for-usability`):**
  - Four distinct visual states match Issue #155 using Obsidian theme variables; drag preview matches exact clamped crop; decorative overlay layers set `aria-hidden="true"`; multi-page region bundle Notice displays all extracted pages (`pp. 2, 5`).
- **Deployability (`design-for-deployability`):**
  - Keep contributor commit `fa76bea` intact; add owner-side corrective commit(s); verify with focused tests + `npm run test:ci` (`npm test && npm run test:layout && npm run build` including zero-network check); verify `CHANGELOG.md` `[Unreleased]` entry stays concise and under 2,000 chars; do not push, merge, tag, or release.

## 3. Vertical RED-GREEN-REFACTOR Plan

Each slice writes failing tests first (observing real RED failures), then applies the minimal fix and verifies GREEN:

1. **Slice 1 — `pdf-marks.ts` contract: no phantom item-zero & malformed selector filtering**
   - RED tests in `test/pdf-marks.test.ts`:
     - `pdfTextItemPaint(0, marks, id)` and `pdfItemCoveredRanges(0, marks, id)` ignore region marks (both `rect`-only and mixed) and `[0,0,0,0]` placeholders.
     - `pdfMarksBySourcePath` filters malformed `pdf.rects` entries and malformed `pdf.rect` (`page <= 0`, non-integer `page`, `NaN`, `w <= 0`, `h <= 0`, `x < 0`, `y < 0`, `x + w > 1`, `y + h > 1`) while keeping valid sibling entries.
     - `sourcePathRewrites` + `fold` + `pdfMarksBySourcePath` preserves single-region, multi-region, and mixed marks across PDF rename.
   - GREEN fix: export `isValidNormalizedRect` in `src/ir/model.ts`; use it in `src/ir/pdf-marks.ts`; guard `pdfTextItemPaint` and `pdfItemCoveredRanges` against `m.rect` and `!pdfSelectionIsRange(m.selection)`.

2. **Slice 2 — Bundle selector & Notice pages (`buildPdfBundleSelector`, `pdfSelectorPages`, `heldPdfRegions` bounds)**
   - RED tests in `test/multi-select.test.ts` and `test/pdf-marks.test.ts`:
     - `heldPdfRegions` rejects out-of-bounds rects (`x < 0`, `y < 0`, `x + w > 1`, `y + h > 1`).
     - `buildPdfBundleSelector` handles region-only, multi-region across pages, mixed text+region, filters malformed rects, and ignores review-card image crops (`page: undefined`, `anchorImagePath`) on PDF-sourced slots instead of fabricating `page: 1`.
     - `pdfSelectorPages` includes pages from both `segments` and `rects`.
   - GREEN fix: tighten `heldPdfRegions` with `isValidNormalizedRect`; add `buildPdfBundleSelector` & `pdfSelectorPages`; wire `main.ts` (`commitCartInner`, `commitPdfExtract`).

3. **Slice 3 — Committed region renderer (`paintOverlayRects`, `paintPdfView`, `PdfHighlightPainter`)**
   - RED tests in `test/pdf-canvas.test.ts` (directly addressing CodeRabbit's finding):
     - Region-only page renders exact `%` geometry, `.ir-pdf-mark--region`, `.ir-pdf-mark--focus`, `aria-hidden="true"`, and zero text-item-0 highlight.
     - Mixed text+region page paints both text marks and region marks with independent focus states, no phantom item-0 highlight, and still paints region marks even when `pageBox` is `0x0`.
     - Multi-region / multi-page view (`paintPdfView`) paints one rectangle per region (no double paint when `rect` + `rects` both exist), skips malformed fractions, and creates no empty `.ir-pdf-mark-layer`.
     - `PdfHighlightPainter` repaints committed + held regions on page virtualization/re-render without duplicating overlay nodes, and `dispose()` removes all overlay layers and stops listeners/timers.
   - GREEN fix: update `src/ir/pdf-decorations.ts` (`ownerDocument`, `isValidNormalizedRect`, `0x0` `pageBox` fallback for mixed pages, no empty layer insertion, `aria-hidden="true"`, `dispose()`) and wire `pdfHighlights?.dispose()` in `main.ts:onunload()`.

4. **Slice 4 — Held region DOM overlays (`paintHeldPdfRegionOverlays`) & popout/dedupe lifecycle**
   - RED tests in `test/multi-select-dom.test.ts`:
     - `paintHeldPdfRegionOverlays` paints orange `.ir-pdf-held-rect.ir-pdf-held-region` with exact `%` geometry on matching PDF source+page, preserves held text `.ir-pdf-held-rect` divs in the same `.ir-pdf-held-layer`, does not duplicate nodes on repeated repaints, and cleans up popout-window containers (`ownerDocument !== document`) on repaint, undo, clear, and dispose.
   - GREEN fix: update `src/ir/multi-select-dom.ts` to clean leaf containers across all documents before early return, use `page.ownerDocument ?? document`, and set `aria-hidden="true"` on `.ir-pdf-held-layer`.

5. **Slice 5 — Drag accent proof & preview clamping (`startPdfRectSelect`, `styles.css`)**
   - RED tests in `test/pdf-canvas.test.ts`:
     - `startPdfRectSelect` creates `.ir-pdf-rect-overlay` (`aria-hidden="true"`) + `.ir-pdf-rect-box`, prevents duplicate overlays on repeated `mousedown`, updates `%` geometry clamped to `[0, 1]` when dragging past page bounds, invokes `onDone` with normalized rect and removes overlay/listeners on `mouseup`, and removes overlay/listeners and calls `onCancel` on `Escape`.
     - CSS contract check verifying `.ir-pdf-rect-box` uses `var(--interactive-accent)`, `.ir-pdf-held-rect` uses `var(--color-orange`, `.ir-pdf-mark--region` uses `var(--color-yellow`, and `.ir-pdf-mark--region.ir-pdf-mark--focus` uses `var(--text-accent)`.
   - GREEN fix: dedupe stale overlays in `startPdfRectSelect`, clamp drag preview to `[0, 1]` in `startPdfRectSelect` and `main.ts:startPdfRightDrag`, and set `aria-hidden="true"` on `.ir-pdf-rect-overlay`.

## 4. Verification & Non-Destructive Constraints

- Run focused tests after every RED and GREEN step.
- Run full `npm run test:ci` (`npm test && npm run test:layout && npm run build`) and check `git status` + `git diff` to ensure `node_modules` is untouched and unstaged.
- Run independent pre-commit review over the full `49d1410..HEAD` range before final report.
- Never push, merge, close issue #155, cut a release, or touch any other worktree.
