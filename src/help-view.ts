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
 * - **In-review keys** are hardcoded in `src/ir/help-content.ts` because they
 *   are not commands at all; they live in the review view's `keydown` handler.
 *   Change them in `src/review-view.ts` and change them there. The sync test
 *   in `test/help-cheatsheet-sync.test.ts` fails if the two drift apart.
 */

import { ItemView, WorkspaceLeaf, type App, type Command } from "obsidian";

import {
  effectiveHotkeys,
  formatHotkeys,
  qualifiedCommandId,
  type HotkeyLookup,
} from "./ir/hotkeys";
import { CONCEPTS, REVIEW_KEYS, TREE_KEYS } from "./ir/help-content";
import { WHATS_NEW } from "./ir/whats-new";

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
    this.section(
      c,
      "What's new",
      WHATS_NEW.map((entry): [string, string] => [
        entry.version,
        entry.headline,
      ]),
      "term",
    );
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
