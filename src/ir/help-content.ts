/**
 * Help-view content tables, extracted from `src/help-view.ts` so the cheat
 * sheet is importable by unit tests (help-view has Obsidian value imports
 * and cannot be imported directly under `node --test`).
 *
 * `test/help-cheatsheet-sync.test.ts` locks these rows to the real key
 * handlers: tree keys against `treeKeyCommand()` in `src/ir/tree-nav.ts`,
 * grade rows against the grade tables in `src/ir/review-keys.ts`, and the
 * review-pane bindings against the keydown handler source in
 * `src/review-view.ts`.
 */

/** Mirrors the review pane's keydown handler in `src/review-view.ts`. */
export const REVIEW_KEYS: Array<[string, string]> = [
  ["Space", "Reading: next card. Items: reveal, then confirm highlighted grade."],
  ["1 / 2 / 3 / 4", "Again / Hard / Good / Easy (4-point scale) once revealed."],
  ["0 / 1 / 2 / 3 / 4 / 5", "Null / Bad / Fail / Pass / Good / Bright (SM-20 6-point scale)."],
  ["Enter", "Reading: next card. Typed cloze: check answer, then confirm grade."],
  ["1 – 9 (pre-reveal)", "Toggle option 1–9 on multiple-choice (ir-mcq) or click-to-reveal occlusion masks."],
  ["Ctrl+Enter", "Reading: next card, even while editing the body."],
  ["I", "Toggle Element Info drawer (telemetry, curve, concept & reference)."],
  ["[", "Back to the previous card in this pass."],
  ["L", "Reading: later today. Reschedules without counting a review."],
  ["D", "Dismiss the current element."],
  ["Alt+X", "Extract the selection as a child element."],
  ["Alt+Z", "Cloze the selection into a separate item."],
  ["Esc", "Close open drawer/editor, or leave the review tab."],
];

/** Mirrors `treeKeyCommand` in `src/ir/tree-nav.ts`. */
export const TREE_KEYS: Array<[string, string]> = [
  ["J / K, arrows", "Move the focus up and down the tree."],
  ["Space", "Expand or collapse the focused element."],
  ["Enter", "Start a review pass at the focused element."],
  ["O", "Open the focused element's note."],
  ["P", "Edit priority inline."],
  ["D", "Dismiss or restore."],
  ["M", "Postpone."],
  ["X", "Pick the focused element (or the selection) up to move it."],
  ["V", "Drop what you picked up onto the focused element."],
  ["Esc", "Cancel a move."],
];

/** Concepts the UI assumes you already know. */
export const CONCEPTS: Array<[string, string]> = [
  [
    "Topic",
    "Something you read. Topics advance through a reading schedule; they are not graded.",
  ],
  [
    "Extract",
    "A span pulled out of a topic (or another extract). Keeps a link back to where it came from.",
  ],
  [
    "Item",
    "A card you grade: a cloze, typed Spell-Pad ({{c1:=answer}}), multiple-choice (ir-mcq), sequence order (ir-order), or image occlusion. Scheduled by FSRS-6 or SM-20.",
  ],
  [
    "Concept groups & references",
    "Assign a concept group or source citation in Element Info (I) or YAML frontmatter (ir_concept, ir_ref). Child extracts and items inherit them automatically.",
  ],
  [
    "Priority",
    "Priority is a collection-wide position from 0 (first) to 100 (last). The due session is a filtered queue built from that collection order; changing priority never makes future work due.",
  ],
  [
    "Later today",
    "Pushes a reading element back a few hours. Not a review, so it does not touch the schedule's growth.",
  ],
  [
    "Postpone (mercy)",
    "Mercy redistributes outstanding work without changing FSRS stability or reading A-Factor. Manual rescheduling is also not a review.",
  ],
  [
    "Requested retention / A-Factor",
    "FSRS items use requested retention; reading topics and extracts use A-Factor. Optional priority scheduling affects only schedules created by future reviews.",
  ],
  [
    "Random / neural review",
    "Random review samples the whole collection and really reschedules reviewed elements. Neural review is a bounded related-note graph walk; it is not random collection review.",
  ],
  [
    "Frontmatter priority",
    "The event ledger owns current collection position. A note's frontmatter priority is an import and fallback hint and may differ from the projected position.",
  ],
  [
    "Dismiss",
    "Takes an element out of the queue but keeps it and its children in the tree. Reversible.",
  ],
];