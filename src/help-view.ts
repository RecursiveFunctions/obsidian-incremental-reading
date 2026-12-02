/**
 * Keyboard cheat sheet and orientation panel.
 *
 * The plugin ships about thirty commands and twenty-five default bindings,
 * and until now had no in-app surface that named any of them: a new user's
 * only path was the empty review pane, which says "Alt+T then Alt+R" and
 * stops. This is the missing first-run answer to "what can I press".
 *
 * Side panel, not a modal (UI commitment #6), so it can stay open next to
 * the review pane while you learn the keys.
 *
 * Two sources of truth, deliberately different:
 *
 * - **Commands** come from the plugin's own registration list, so a command
 *   added later shows up here without anyone remembering to update a doc.
 * - **In-review keys** are hardcoded below because they are not commands at
 *   all; they live in the review view's `keydown` handler. Change them in
 *   `src/review-view.ts` and change them here.
 */

import { ItemView, WorkspaceLeaf, type App, type Command } from "obsidian";

import {
  effectiveHotkeys,
  formatHotkeys,
  qualifiedCommandId,
  type HotkeyLookup,
} from "./ir/hotkeys";

export const IR_HELP_VIEW_TYPE = "ir-help-view";

/** Must match manifest.json; Obsidian files hotkeys under `<id>:<command>`. */
const PLUGIN_ID = "incremental-reading";

/**
 * Obsidian's hotkey manager, if this build still exposes it.
 *
 * Deliberately typed as a probe rather than cast: the panel degrades to the
 * registered defaults if the internals move, which is the old behavior and
 * strictly better than throwing inside a render.
 */
function hotkeyLookup(app: App): HotkeyLookup | undefined {
  const mgr = (app as App & { hotkeyManager?: unknown }).hotkeyManager;
  return mgr && typeof mgr === "object" ? (mgr as HotkeyLookup) : undefined;
}

/** Mirrors the review pane's keydown handler in `src/review-view.ts`. */
const REVIEW_KEYS: Array<[string, string]> = [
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
const TREE_KEYS: Array<[string, string]> = [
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
const CONCEPTS: Array<[string, string]> = [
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

export class IrHelpView extends ItemView {
  constructor(
    leaf: WorkspaceLeaf,
    private readonly commands: ReadonlyArray<Command>,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return IR_HELP_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "IR help";
  }

  getIcon(): string {
    return "keyboard";
  }

  async onOpen(): Promise<void> {
    this.render();
    // Hotkeys are edited in Settings, which is a different leaf, so re-read
    // them whenever this panel comes back to the foreground. Without this the
    // sheet would show whatever was true when you first opened it.
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf === this.leaf) this.render();
      }),
    );
  }

  async onClose(): Promise<void> {}

  private render(): void {
    const c = this.contentEl;
    c.empty();
    c.addClass("ir-help-view");

    c.createEl("h4", { text: "Incremental Reading" });
    c.createEl("p", {
      cls: "ir-help-lede",
      text: "Mark a note as a topic, read it in the review pane, pull extracts out of it as you go, and turn the parts worth remembering into cloze items.",
    });

    this.section(c, "In a review session", REVIEW_KEYS, "kbd");
    c.createDiv({
      cls: "ir-help-note",
      text: "These keys belong to the review pane itself and are fixed. They only fire while the review pane has focus.",
    });

    this.section(c, "In Collection", TREE_KEYS, "kbd");
    c.createDiv({
      cls: "ir-help-note",
      text: "Also fixed, and only while Collection has focus.",
    });

    // Commands are the rebindable half, so show what the user will actually
    // press, not what was registered. A sheet that reports defaults is wrong
    // for anyone who has ever opened Settings, Hotkeys.
    const lookup = hotkeyLookup(this.app);
    this.section(
      c,
      "Commands",
      this.commands.map((cmd): [string, string] => [
        formatHotkeys(
          effectiveHotkeys(
            lookup,
            qualifiedCommandId(PLUGIN_ID, cmd),
            cmd.hotkeys,
          ),
        ),
        cmd.name,
      ]),
      "kbd",
    );
    c.createDiv({
      cls: "ir-help-note",
      text: "Commands work anywhere. Set or clear their keys in Settings, Hotkeys, searching for Incremental Reading.",
    });
    this.section(c, "Vocabulary", CONCEPTS, "term");
  }

  private section(
    parent: HTMLElement,
    title: string,
    rows: Array<[string, string]>,
    kind: "kbd" | "term",
  ): void {
    if (rows.length === 0) return;
    parent.createEl("h5", { cls: "ir-help-section-title", text: title });
    const list = parent.createEl("dl", { cls: `ir-help-list ir-help-list--${kind}` });
    for (const [left, right] of rows) {
      const dt = list.createEl("dt", { cls: "ir-help-key" });
      if (kind === "kbd" && left) dt.createEl("kbd", { text: left });
      else dt.setText(left || "—");
      list.createEl("dd", { cls: "ir-help-desc", text: right });
    }
  }
}
