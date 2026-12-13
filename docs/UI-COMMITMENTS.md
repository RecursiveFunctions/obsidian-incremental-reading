# UI commitments

Every pull request that touches the interface either satisfies all seven rules below, or includes a written override block in the PR description naming which rule was bent and when it will be fixed.

UI polish is what makes incremental reading usable day after day. Short, testable rules get followed in code review; vague style aspirations get ignored.

---

## Review layout contract

```mermaid
flowchart TB
    subgraph ReviewTab["Single Review tab (no popup modals during review)"]
        TopBar["Session bar: Queue count, #rank / Priority chip, Source & Info toggles"]
        Card["Card body: Reading topic, extract, quiz, media clip, or cloze"]
        Source["Source context: Side split on desktop, overlay bottom sheet on mobile"]
        Dock["Bottom dock: Single-row actions/grades + inline Hint / Jump / Advance bars"]
    end
```

---

## The seven commitments

| # | Commitment | Satisfied when | Common violations |
| :--- | :--- | :--- | :--- |
| **1** | **Keyboard-first** | Every core workflow has a keyboard path, works cleanly with Vim mode, and never traps focus or swallows `Esc`. | Ribbon-only or mouse-drag-only actions with no keyboard equivalent (or touch equivalent on mobile). |
| **2** | **Single review surface** | Starting or resuming review reuses one review tab with inline bars and optional source context; closing review leaves no orphan panes or sheets. | Modal flashcard popups, per-card tabs, or auto-switching mobile tabs away from a PDF extract's card text. |
| **3** | **Native Obsidian look** | Colors, spacing, and fonts come from Obsidian CSS variables and stay readable in default light, default dark, and community themes. | Hardcoded hex colors in widgets, low-contrast `<mark>` text in dark mode, or custom font overrides. |
| **4** | **Glanceable queue load** | Due count (plus postponed and 7-day inflow on desktop, or due badge on the mobile brain button) updates automatically without opening a panel. | Queue numbers hidden inside a view you have to open manually, or counts that go stale after grading. |
| **5** | **Real hierarchy tree** | Collection's Sources view expands/collapses parent -> extract -> card lineages, moves subtrees together, and shows breadcrumbs in Review. | Flat indented lists that lose parent/child structure or cannot reparent on touch/keyboard. |
| **6** | **No blocking popups** | Everyday prompts (priority, cloze hints, reschedule, stats) live inline or in side panels/sheets; modals are reserved for destructive or irreversible choices. | Confirmation modals on undoable actions, or popup forms for extracts and hints. |
| **7** | **Session audit** | One command (`Alt+L`) lists every topic, extract, and card touched in the current review pass with timestamps and click-to-jump links. | Session history only visible in the developer console, or wiped between cards. |

---

## Documented exceptions

| Surface | Why it is an exception | Current behavior |
| :--- | :--- | :--- |
| **PDF source viewer (Commitment #2)** | Obsidian renders PDFs in its built-in PDF tab rather than an inline Markdown column. | On desktop splits, PDF pages sync beside Review without stealing focus from extract text. On mobile, PDF extracts stay on the Review card text with an `Open PDF · page N` button; raw PDF topics focus the PDF tab. |
| **YouTube embed player (Commitment #3)** | YouTube insists on rendering its own player chrome inside the embed iframe; the plugin cannot restyle it with theme variables. | The embed appears only inside the single review surface's media card and only after the explicit per-card load approval. The surrounding shell uses theme variables, transport actions stay on the card's existing buttons/keyboard paths, and videos that cannot be embedded show an unavailable message instead of a broken player. |
| **Mobile status bar (Commitment #4)** | Obsidian mobile has no bottom status bar. | The floating brain button displays the live due badge (hiding automatically while you type or during Review), and the Hub sheet shows full queue counts. |
| **Deleted source & re-link prompts (Commitment #6)** | Deleting a source note or re-attaching a returned file permanently alters provenance. | Uses explicit choice modals (`source-gone-modal.ts`, `relink-confirm-modal.ts`) instead of silent toasts. |
| **One-time SM-20 upgrade offer (Commitment #6)** | Existing FSRS vaults upgrading to `0.17+` should choose their scheduler explicitly once. | Shows once on legacy FSRS vaults (`sm20-offer-modal.ts`); new vaults default to SM-20 silently. |
| **External video playback (Commitments #2 and #6)** | Remote playback necessarily embeds a provider-controlled surface and creates network traffic outside the plugin bundle. | Review first shows the provider and target, then requires an explicit **Load video** action for that card. Consent lasts only for the current Review session and is cleared on close/reset; no iframe is created before approval. |
| **Unreadable selection recovery (Commitment #6)** | Cross-origin iframes, image-only PDFs without OCR, canvas views, and context-free clozes cannot expose selectable text programmatically. | Opens a one-step recovery prompt pre-filled with any captured text and a clear reason; Escape or Cancel closes with zero vault or ledger writes. |

## Extraction feedback contract

- Bundle extraction is atomic for the retained parts: already extracted parts are skipped, while new text, image, and region parts keep capture order.
- Partial overlaps are not trimmed or guessed. The user-selected boundary remains authoritative.
- The completion notice reports both the number created and the number skipped.
- If every selected part was already extracted, show a clear "nothing new" notice and perform no vault or ledger writes.
- When exact source anchoring is unavailable (generated blocks, transclusions, math, ambiguous duplicates, or stale bundle edits), the plugin saves a reviewable snapshot extract or cloze and explicitly states that source highlighting is unavailable rather than dropping the selection.
- PDF regions expose distinct drag, held, committed, and focused states using Obsidian theme variables. Decorative overlays are hidden from assistive technology and are removed when the source view closes or rerenders.

## Diagnostic feedback contract

- Bug reports describe actions and outcomes, never note content or identity-bearing paths.
- Action breadcrumbs use stable workflow names such as command, review, extract, PDF, and import, with coarse surface/state fields only.
- Third-party console errors are shown separately from Incremental Reading errors and cannot displace the plugin action trail.
- Debug logging may add traces, but normal action/error context remains available when Debug logging is off.

---

## Override template for PRs

> [!IMPORTANT]
> If a PR legitimately needs to bend one of the seven rules above, include this block in the PR description. If three PRs override the same rule without landing a reversal, update this document instead of pretending the rule still holds.

```text
UI commitment override:
- Commitment violated: #N (name)
- Justification: <one sentence>
- Reversal plan: <when this becomes compliant>
```
