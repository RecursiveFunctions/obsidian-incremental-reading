# PR #160 Owner Review Plan: YouTube Incremental Video Topics

## Scope and Baseline

| Field | Value |
| --- | --- |
| Issue | #159 (YouTube links as incremental video topics) |
| PR | #160 (`review/160-youtube`, contributor HEAD `c1a795c`) |
| Worktree | `/home/ray/code/ir-worktrees/pr-160` |
| Contributor commits | `f87e5df`, `aa58f25`, `acb8c90`, `c1a795c` (preserved) |
| Diff footprint | 17 files, +1609 / -118 lines |
| Baseline gates | `npm test` exit 0, `npm run build` (with zero-network check) exit 0 |

## Trust Boundary Statement

The plugin bundle itself continues to make zero network calls (`fetch`, `XMLHttpRequest`, `WebSocket`, `requestUrl`, dynamic script injection remain banned). The single runtime network boundary introduced by PR #160 is a user-approved `https://www.youtube-nocookie.com/embed/<11-char-id>?enablejsapi=1` iframe inside the review card, mounted only after an explicit click on `Load external media stream` for that specific `ElementId`.

## Audit Matrix Across Design Gates

| Dimension | Code Path | Status | Action |
| --- | --- | --- | --- |
| Per-card consent gating | `src/review-view.ts` `renderMediaSurface`, `mediaExternalStreamApproved` | Needs hardening | Add RED test and clear `mediaExternalStreamApproved` on view close and full session reset so approval does not leak across sessions |
| Strict URL and host canonicalization | `src/ir/youtube.ts` `parseYouTubeVideoId`, `YOUTUBE_HOSTS`, `SHORT_HOST_RE`, `VIDEO_ID_RE` | Grounded | Verify edge cases (`userinfo`, port, scheme, query/hash smuggling, path traversal) remain rejected |
| `postMessage` origin and source validation | `src/ir/youtube-player.ts` `YouTubePlayerClient` | Verify and lock | Confirm strict `event.origin === expectedOrigin` and `event.source === iframe.contentWindow` checks with unit coverage |
| Iframe sandbox, referrer, and privacy | `src/review-view.ts` `createYouTubePlayerAdapter` | Defect confirmed | Add explicit `referrerpolicy` and `sandbox` attributes compatible with `youtube-nocookie.com` embed playback; update `docs/SECURITY-THREAT-MODEL.md` |
| No preload or autoplay before click | `src/review-view.ts` `renderMediaSurface`, `removeYouTubeEmbedLines` | Grounded | Keep embed URL unmounted before click and standalone YouTube body lines stripped before `renderBody` |
| Restricted and embed-disabled videos | `src/review-view.ts` `createYouTubePlayerAdapter` error handler | Grounded | Error state hides clip controls and surfaces clear unavailable message |
| Local media regression | `src/review-view.ts` `<video>`/`<audio>` adapter, `src/ir/media.ts` | Grounded | Keep local media element path, clip bounds, resume, and sibling timeline marks intact |
| Mobile and iOS behavior | `styles.css` 46vh cap, `main.ts` mobile file-menu | Needs parity check | Verify mobile file-menu reachability and descriptor handling |
| Player lifecycle cleanup | `src/review-view.ts` `destroyMediaPlayers`, `onClose`, `removePostponed`, `ensureLoaded` | Defect confirmed | Add RED tests for player teardown on view close, session completion, and active-slot removal |
| Inline edit on `.md` descriptor notes | `src/review-view.ts` `canEdit`, descriptor rendering | Defect confirmed | Prevent broken inline body editing or unintended player state corruption on frontmatter-only media descriptor topics |
| Keyboard and accessibility | `src/review-view.ts` Escape, focus, `aria-label`, `title` | Grounded | Verify keyboard controls and accessible labels on consent button and iframe |
| Ledger-only type cache and file-menu parity | `main.ts` `file-menu` (`2130`), `markMediaAsTopic`, `markMediaDescriptorNoteAsTopic` | Defect confirmed | Update `irLedgerTypeByPath` on media/descriptor topic creation and use `effectiveIrType(file)` in `file-menu` |
| Duplicate prevention and clipboard race | `main.ts` `importYouTubeTopicFromClipboard` | Defect confirmed | Re-check live duplicate inside placement commit callback before file/event writes; test cancel path writes nothing |
| Timestamps, clip extraction, and anchor repair | `src/ir/media.ts`, `src/ir/anchor.ts` `mediaAnchorRepair` | Grounded | Timestamp clips bypass text drift checks and auto-repair legacy `needs-reanchor` state |
| Zero-network gate and security docs | `scripts/check-zero-network.mjs`, `SECURITY.md`, `docs/SECURITY-THREAT-MODEL.md` | Defect confirmed | Sync `docs/SECURITY-THREAT-MODEL.md` with `SECURITY.md` and `README.md` for the per-card YouTube iframe boundary |

## Confirmed Defects and TDD Execution Sequence

1. Consent and Player Teardown Lifecycle (`src/review-view.ts`)
   - RED: Test that closing `IrReviewView`, resetting a review session, or removing/completing the active slot via `removePostponed` destroys active media players and clears session-scoped `mediaExternalStreamApproved` entries.
   - GREEN: Clear `mediaExternalStreamApproved` on session teardown/close and ensure `destroyMediaPlayers()` runs whenever the active slot leaves view (`onClose`, session completion in `removePostponed`, session reload).

2. Iframe Security Attributes and Threat Model Documentation (`src/review-view.ts`, `docs/SECURITY-THREAT-MODEL.md`)
   - RED: Test that YouTube iframe creation sets explicit `referrerpolicy` (`strict-origin-when-cross-origin` so YouTube embed referer checks succeed without leaking vault paths) and `sandbox` (`allow-scripts allow-same-origin allow-presentation`), and assert `docs/SECURITY-THREAT-MODEL.md` documents the explicit per-card `youtube-nocookie.com` iframe boundary.
   - GREEN: Set `referrerpolicy` and `sandbox` on `.ir-review-media-iframe` and update `docs/SECURITY-THREAT-MODEL.md`.

3. Effective Ledger Type and File-Menu Parity (`main.ts`)
   - RED: Test that marking a ledger-only media file or `.md` media descriptor note updates `irLedgerTypeByPath`, and `file-menu` uses `effectiveIrType(file)` rather than YAML-only `getIrType(this.app, file)` so marked YouTube descriptor notes show IR topic actions instead of unmarked actions.
   - GREEN: Populate `irLedgerTypeByPath` in `markMediaAsTopic` and `markMediaDescriptorNoteAsTopic` (and bulk/folder mark paths if bypassed) and switch `main.ts` `file-menu` check to `this.effectiveIrType(file)`.

4. Clipboard Import Commit-Time Duplicate Guard and Cancel No-Write (`main.ts`)
   - RED: Test two concurrent/staged `importYouTubeTopicFromClipboard` flows for the same video ID so the second commit refuses to create a duplicate note or ledger event, and test cancelling the staged placement panel writes zero files and zero ledger events.
   - GREEN: Re-run the live YouTube duplicate check inside the `openPlacementPriorityPrompt` commit handler right before creating the pointer note.

5. Media Descriptor Inline Edit Guard (`src/review-view.ts`)
   - RED: Test `canEdit()` / review edit behavior on media descriptor `.md` slots so media-backed slots do not enter broken text-edit states when frontmatter-only or media-anchored.
   - GREEN: Guard `canEdit()` (or descriptor edit handling) consistently with media/PDF cards where appropriate.

## Verification and Git Hygiene

1. Run focused test files after each RED and GREEN step.
2. Run `npm run test:ci` and `npm run build`.
3. Verify `git status --porcelain` confirms `node_modules` symlink is unstaged and untracked files are clean.
4. Commit plan, tests, and minimal fixes in small conventional commits on top of `c1a795c` without `Co-authored-by` trailers, tags, pushes, or PR merges.
