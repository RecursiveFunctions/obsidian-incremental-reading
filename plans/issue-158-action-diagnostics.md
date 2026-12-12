# Issue 158: Privacy-Preserving Action Breadcrumbs and Bug-Report Diagnostics

[![Zero network calls](https://img.shields.io/badge/network-zero%20requests-16a34a)](../SECURITY.md)
[![Storage](https://img.shields.io/badge/storage-in--memory%20ring%20only-2563eb)](#contracts-and-invariants)

## Problem and root cause

Issue #158 shows a real pre-filled bug report produced on Windows (`0.18.3`, Obsidian `1.15.1 (installer 1.13.7)`, `debugLogging: false`):

1. `DiagnosticRing.push()` drops `debug` and `info` entries whenever `debugLogging` is `false` (the default). Because users leave `debugLogging` off during normal reading and review, the ring holds zero plugin activity traces when a bug occurs.
2. Even with `debugLogging` enabled, the plugin only recorded startup, raw ledger appends, and inbox warnings. Commands, hotkeys, radial/mobile hub actions, context menus, selection-mapping blocks, review session steps, and PDF/occlusion workflows left no structured intent trail.
3. `installConsoleErrorTap()` and `window` error/rejection listeners record every global error in Obsidian's shared Electron renderer at the same priority as Incremental Reading errors. Third-party chatter such as `BRAT: Error adding plugin RecursiveFunctions/obsidian-incremental-reading: ...` (rate-limit JSON) shares the plugin error tier, formats as `[ir error ... console]`, and crowds out plugin context under the `6,500`-character GitHub Issue Form URL ceiling.
4. Security audit of existing `console.warn` / `console.error` / `diagnostics.*` call sites found content and path leaks that land in bug reports:
   - `main.ts` (`extractFromMarkdownView` and `clozeFromMarkdownView`) and `src/review-view.ts` (`handleExtract` and `handleCloze`) log up to `200` characters of unmapped selected note text via `console.warn`.
   - `main.ts` (`runBulkExtractAnchored`, `executeBulkMark`, `nukeCollection`) logs raw `Span` objects and vault note paths (`ref.path`, `file.path`) via `console.warn` / `console.error`.
   - `src/ir/ledger.ts` (`appendEvents`) logs `target=${event.target}`, where `el_mig_<hex>` is a reversible UTF-8 hex encoding of the vault path (`src/ir/migrate.ts`).
   - `src/ir/inbox-capture.ts` interpolates non-conformant filenames, inbox file paths, and raw `cap_*` envelope IDs into `diagnostics.warn` / `diagnostics.debug`.
   - `main.ts` (`copyAndOpenBugReport`) includes raw `vaultName` and unmasked custom folder/deck/separator strings (`extractFolder`, `ankiDeckName`, `spanSeparatorCustom`) in report payloads.

---

## Architecture and data flow

```mermaid
flowchart LR
    subgraph EntryPoints["Centralized UI adapters (zero bespoke prose)"]
        Cmd["main.ts irCommand wrapper<br/>All registered commands & hotkeys"]
        Hub["openIrActionsHub + addIrMenuItem<br/>Radial wheel, mobile sheet, editor/file/PDF/image menus"]
        Mob["Mobile selection bar & quick capture"]
        Work["Shared workflow choke points<br/>Review, Extract, Cloze, PDF, Occlusion, Bulk Mark"]
        Tap["installConsoleErrorTap + recordWindowError<br/>Classifies plugin vs external"]
    end

    subgraph PureDiag["src/ir/diagnostics.ts (pure, in-memory, 0 network)"]
        Guard["Schema & PII guard<br/>formatActionBreadcrumb + redactSecrets"]
        Ring["DiagnosticRing (max 500)<br/>100 plugin-error + 80 action bulkheads<br/>40 external-entry cap"]
        Report["buildBugReportIssueUrl (<= 6,500 chars)<br/>Plugin errors -> warns/actions -> traces -> external"]
    end

    Cmd & Hub & Mob & Work --> Guard --> Ring
    Tap --> Guard
    Ring -->|Explicit user click only| Report
```

---

## Exact source and on-disk touchpoints

| File | Role | Persistence / disk impact |
| :--- | :--- | :--- |
| `src/ir/diagnostics.ts` | Add `"action"` level, `origin` (`"plugin" \| "external"`), `formatActionBreadcrumb`, strict key/value privacy allowlist, `redactSettingsForBugReport`, ring bulkheads, external console & window-error classification (`classifyConsoleOrigin`, `recordWindowError`), URL scrubbing on console/window errors, section formatting, priority ordering, `wrapCommandCallbacks`, `wrapHubEntries`, `hubActionSlug`, and `resolveDiagnosticSurface`. | None (in-memory only). |
| `main.ts` | Wire `irCommand` through `wrapCommandCallbacks`, wrap `openIrActionsHub` via `wrapHubEntries`, route `editor-menu`/`file-menu`/`pdf-menu`/image-menu items through `addIrMenuItem`, instrument mobile selection bar, mobile quick capture, ribbon, `openReviewWithSession`, extract/cloze/PDF-region/occlusion outcomes, route `window` errors through `recordWindowError`, emit `plugin.load`, scrub selection/path `console.*` leaks, omit `vaultName`, and mask custom string settings in `copyAndOpenBugReport`. | None. |
| `src/review-view.ts` | Record coarse `review.session`, `review.grade`, `review.step` (`advance`, `previous`, `later`, `dismiss`, `undo-grade`, `undo-later`, `undo-dismiss`), `extract.commit`/`extract.blocked`, and `cloze.commit`/`cloze.blocked`; remove selected-text `console.warn` leaks; expose coarse `getDiagnosticState()`. | None. |
| `src/ir/ledger.ts` & `src/ir/inbox-capture.ts` | Stop logging `target=${event.target}` (`el_mig_<hex>`) in `ledger.ts` and stop interpolating filenames, inbox paths, or raw envelope IDs in `inbox-capture.ts`. | None. |
| `src/settings.ts`, `SECURITY.md`, `docs/SECURITY-THREAT-MODEL.md`, `.github/ISSUE_TEMPLATE/bug_report.yml`, `CHANGELOG.md` | Synchronize user-facing privacy copy, threat-model row, issue form description, and unreleased changelog notes. | Docs / UI copy only; zero `.ir/` or `data.json` schema changes. |
| `test/action-breadcrumbs.test.ts` | Vertical TDD suite covering privacy redaction, debug-disabled behavior, ring eviction bulkheads, BRAT console & window-error isolation, ordering, `6,500`-char URL ceiling, command/hub wrappers, ledger/inbox leak absence, and plugin wiring. | Test-only. |

> [!NOTE]
> **Schema, version, and migration strategy**
> Zero on-disk files, `.ir/` ledger events, sidecar logs, checkpoints, or `IrSettings` keys change. Cross-version multi-device sync is unaffected.

---

## Affected UI surfaces

| Surface | Entry mechanism | Coarse diagnostic tag & event |
| :--- | :--- | :--- |
| **Command palette & hotkeys** | Every command registered via `main.ts` `irCommand` (`callback`, `checkCallback`, `editorCallback`, `editorCheckCallback` when `checking === false`, excluding `report-bug`) | `cmd` -> `command.invoke` (`id`, `surface`) and `command.error` |
| **Markdown (source, live-preview, reading)** | Selection extract/cloze, in-place cloze, separate cloze, cursor/bulk extracts, editor/file context menus | `extract` / `cloze` / `menu` -> `*.commit`, `*.blocked`, `menu.invoke` |
| **Review view** | Session start/adopt, 4-point/6-point/drill grading, advance/previous/later/dismiss/undo, card/context extract & cloze | `review` / `extract` / `cloze` -> `review.session`, `review.grade`, `review.step` |
| **PDF & Image Occlusion** | PDF text extract, PDF context menu, PDF rectangle crop (`cart` / `occlusion`), image context menu, occlusion editor open & card creation | `pdf` / `occlusion` / `menu` -> `extract.commit`, `pdf.region`, `occlusion.open`, `occlusion.commit` |
| **Mobile & Radial Hub** | Mobile thumb selection bar (`extract`, `cloze`, `clear`), Workspace FAB sheet / desktop radial wheel (`hub.open`, `hub.select`), mobile Quick Capture sheet | `mobile` / `hub` -> `hub.open`, `hub.select`, `mobile.selection-bar`, `mobile.capture` |

---

## Assumptions and measurable QA scenarios

| Attribute | Threat / Scenario | Measurable target |
| :--- | :--- | :--- |
| **Privacy / Confidentiality** | Callers or runtime `Error` objects pass note text, selections, vault paths, `.md`/`.pdf`/media filenames, `el_mig_*` hex IDs, `obsidian://` or remote URLs, wikilinks, clozes, clipboard text, or mixed-case media IDs. | `0` sensitive substrings survive `formatActionBreadcrumb`, `redactSecrets`, or console/window error ingestion across adversarial corpus tests. |
| **Default usefulness (`debugLogging: false`)** | User hits a bug with default settings (`debugLogging: false`) and clicks **Report a bug**. | `action`, `warn`, and `error` entries are retained while `debug` and `info` entries are dropped (`0` verbose entries). |
| **Fault isolation & Bulkheads** | Heavy sessions (`>500` actions), verbose debug floods (`>700` debug traces), or BRAT rate-limit storms (`>150` `console.error` calls) precede bug reporting. | Ring length `<= 500`; up to `100` plugin `error` slots and `80` `action` slots survive debug/external floods; external entries never exceed `40` slots. |
| **URL Reliability & Ordering** | Browsers/GitHub reject oversized URLs (`414 URI Too Long`), or BRAT errors visually bury IR breadcrumbs. | `buildBugReportIssueUrl` output `<= maxUrlChars` (default `6,500`), prioritizing plugin errors -> plugin warnings -> recent actions -> trailing traces -> external console output, and rendering IR entries ahead of `# Other console output (external plugins / host)`. |
| **Zero Network** | Production bundle must contain zero banned network APIs or unallowlisted URLs. | `node scripts/check-zero-network.mjs main.js` exits `0`. |

---

## Contracts and invariants

### 1. `formatActionBreadcrumb(event, fields?) -> string`
- **Requires:** `event: string`, optional `fields: Record<string, string | number | boolean | null | undefined>`.
- **Effects:**
  - Normalizes `event` to `/^[a-z][a-z0-9._-]{0,63}$/` (excluding content-file extensions) or `"invalid.event"`.
  - Drops `null`/`undefined`, prototype keys, and keys in `FORBIDDEN_BREADCRUMB_KEYS` (`text`, `body`, `content`, `quote`, `selection`, `selectedText`, `raw`, `markdown`, `html`, `title`, `name`, `file`, `filename`, `filePath`, `basename`, `note`, `notePath`, `path`, `sourcePath`, `targetPath`, `folder`, `targetFolder`, `vault`, `vaultName`, `url`, `href`, `uri`, `link`, `clipboard`, `hint`, `answer`, `prompt`, `mediaId`, `videoId`, `mediaPath`, `mediaPathOrUrl`, `author`, `authors`, `doi`, `citekey`).
  - Orders remaining keys (up to `16`) by canonical reading keys (`id`, `action`, `surface`, `view`, `mode`, `phase`, `kind`, `format`, `scope`, `scheduler`, `scale`, `grade`, `outcome`, `reason`) then code-unit order.
  - Permits booleans, finite numbers (rounded to `<= 2` decimals), and lowercase enum/slug tokens `/^[a-z0-9][a-z0-9_-]{0,47}$/` that do not start with opaque/reversible prefixes (`el_`, `ev_`, `cap_`, `dev_`, `sm-media-`). Replaces any other string value with `"[REDACTED]"`.

### 2. `redactSecrets(text) -> string`
- Preserves existing credential, URL userinfo, query-secret, ANSI/control, surrogate, and OS home-username redaction contracts in `test/diagnostics.test.ts`.
- Scrubs `obsidian://...` URIs, reversible `(el|ev)_mig_<hex>` IDs, `{{cN::...}}` / `{{cN:=...}}` clozes, `[[...]]` wikilinks, and vault document/media/image filenames and paths (`*.md`, `*.pdf`, `*.epub`, `*.html`, `*.htm`, `*.xhtml`, `*.mp3`, `*.mp4`, `*.m4a`, `*.ogg`, `*.wav`, `*.webm`, `*.png`, `*.jpg`, `*.jpeg`, `*.gif`, `*.webp`, `*.svg`, `*.avif`, while preserving `obsidian.md` bundle host frames).

### 3. `DiagnosticRing` & origin classification invariants
- `entries.length <= 500`; external entries (`origin === "external"`) `<= 40` and truncated to `320` chars with remote URLs scrubbed.
- `classifyConsoleOrigin` & `recordWindowError` require an explicit leading IR prefix (`Incremental Reading`, `[ir`, `ir:`) or a `plugin:obsidian-incremental-reading` stack/filename without a leading third-party prefix (`BRAT:`), preventing `BRAT: Error adding plugin RecursiveFunctions/obsidian-incremental-reading` from being misclassified as first-party.
- `insertActionAfter(anchor, ...)` splices `command.invoke` immediately after the pre-call ring tail once `checkCallback(false)` returns non-`false`, keeping causal order before synchronous command warnings without invoking `checkCallback` twice.

---

## Failure and recovery behavior (HAZOP)

| Guide word | Deviation | Cause | Impact | Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| **NO** | `debugLogging` is off | Default setting | Empty log in bug report | Always record `action`, `warn`, and `error`; gate only `debug`/`info`. |
| **MORE** | BRAT emits 160 rate-limit errors | GitHub API 403 in shared renderer | Evicts IR errors/actions and fills URL | Classify as `external`, cap at `40` ring slots / `320` chars, rank last in URL priority, render below IR section. |
| **OTHER THAN** | Uncaught promise rejection from third-party plugin | Shared `window` event | Misattributed to IR + leaks request URL | Route `window` `error` and `unhandledrejection` through `recordWindowError` with stack/filename origin check and URL scrubbing. |
| **PART OF** | Obsidian polls `checkCallback(true)` | Command palette / hotkey scan | Hundreds of bogus command breadcrumbs | Ignore `checking === true` and `checkCallback(false) === false`. |
| **AS WELL AS** | Diagnostics callback throws | Unexpected host state | Interrupts user action | Wrap `action()` and `insertActionAfter()` in `try/catch` no-ops. |

---

## Rejected alternatives

1. **Enable `debugLogging` by default:** Rejected because `debug` logs every ledger event append and internal fold step, creating unnecessary memory churn and hiding high-signal user intent inside low-level trace lines.
2. **Persist breadcrumbs to `.ir/` on disk:** Rejected to preserve the zero-disk-telemetry guarantee in `SECURITY.md` and avoid Sync file churn.
3. **Drop external console errors completely:** Rejected because host/Electron crashes can affect the plugin without an `"Incremental Reading:"` prefix; capping and separating them preserves signal without crowding out first-party context.

---

## Vertical TDD matrix

1. **Slice 1 (Redaction & breadcrumb schema):** `formatActionBreadcrumb`, `redactSecrets`, and `redactSettingsForBugReport` block prose, selections, filenames, paths, URLs, `el_mig_*`, wikilinks, clozes, clipboard text, and media IDs.
2. **Slice 2 (Debug-disabled retention & ring bulkheads):** `ring.action()` records with `enabled = false`; `MAX_RESERVED_ERROR_SLOTS` and `MAX_RESERVED_ACTION_SLOTS` survive action and verbose debug floods.
3. **Slice 3 (External console & window-error isolation + ordering + URL length):** BRAT repo-slug errors and third-party window rejections classify as `external`, cap at `40`, scrub URLs, render after IR activity, and respect `<= 6,500`-char URL limits.
4. **Slice 4 (Centralized command/hub wrappers & coarse state metadata):** `wrapCommandCallbacks`, `wrapHubEntries`, `hubActionSlug`, `resolveDiagnosticSurface`, and `buildBugReportMetadata` (`reviewSession`, `heldSelectionCount`).
5. **Slice 5 (Plugin/ledger/inbox wiring & leak elimination):** Wire `main.ts`, `src/review-view.ts`, `src/ir/ledger.ts`, and `src/ir/inbox-capture.ts`; verify zero `el_mig_*`/`cap_*`/selection/path leaks and update docs/changelog.

---

## Release and rollback strategy

- Commit on `fix/158-diagnostics` in `/home/ray/code/ir-worktrees/issue-158` only; never stage `node_modules` symlink or `main.js`; do not push, merge, close issue, or cut a BRAT release.
- Verify focused unit suites and `npm run test:ci` (unit tests + mobile layout check + typecheck + production bundle + zero-network check).
- Rollback is a single `git revert` with zero data migration.
