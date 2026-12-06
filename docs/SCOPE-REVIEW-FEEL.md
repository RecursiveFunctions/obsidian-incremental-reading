# Review feel and mobile badge record (shipped in 0.7.9 - 0.7.12)

> [!NOTE]
> **Historical release record (`0.7.9` - `0.7.12`)**
> Preserves the early UX and accessibility pass across Review, Collection, Stats, Help, and the mobile due badge. For current UI rules see [`UI-COMMITMENTS.md`](UI-COMMITMENTS.md).

---

## Shipped phases

| Phase / Release | Surface | What landed |
| :--- | :--- | :--- |
| **Phase A (`0.7.9`)** | Review grade buttons | Theme-variable semantic colors (`--color-red`, `--color-orange`, `--color-green`, `--color-cyan`) paired with text labels and hotkey hints. |
| **Phase B (`0.7.9`)** | Later today & Dismiss | Inline status flash messages plus single-step session undo via append-only reversal events in `.ir/`. |
| **Phase C (`0.7.9`)** | Empty / Nothing due state | Dedicated **Nothing due right now** view showing next-due time and 7-day load instead of silently closing restored tabs. |
| **Phase D (`0.7.9`)** | Destructive delete prompts | Replaced unthemed browser `window.confirm()` dialogs with themed `promptConfirm` modals (`src/confirm-modal.ts`). |
| **Phase E (`0.7.9`)** | Mobile priority & coach toast | Routed mobile `Alt+P` away from the hidden desktop status bar and capped the swipe hint toast after 3 appearances. |
| **Phase F (`0.7.10`)** | Mobile floating button | Added the live due-count badge (`99+` cap, `pointer-events: none`) on the mobile brain button to satisfy UI commitment #4 without a desktop status bar. |
| **Follow-up (`0.7.11` - `0.7.12`)** | Help, Stats & accessibility | Added the live `Alt+H` keyboard/vocabulary side panel (`src/help-view.ts`), keyboard/touch tree move mode (`X` / `V`), ARIA tree roles and live regions, and dashed outlines distinguishing image clozes from image extracts. |
