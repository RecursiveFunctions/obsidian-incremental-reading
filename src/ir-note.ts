/**
 * Operations on a note as an IR element.
 *
 * Every frontmatter mutation goes through Obsidian's
 * `fileManager.processFrontMatter`, which is atomic, preserves unrelated keys,
 * and round-trips YAML formatting correctly. Never hand-edit the file text.
 *
 * The Obsidian imports here are type-only so this module carries no runtime
 * dependency on the Obsidian API and can be exercised by an in-memory fake.
 */

import type { App, Editor, TFile } from "obsidian";
import { IR_KEYS } from "./types";
import { flattenLinksForMatch } from "./ir/extract-reading-marks";
import { clampPriority, type IrElement, type IrType, PRIORITY_MAX, PRIORITY_MIN } from "./ir/model";
import { newCard, writeCardToFrontmatter } from "./fsrs";
import {
  TopicScheduleSettings,
  newTopicState,
  readTopicFromFrontmatter,
  writeTopicToFrontmatter,
} from "./topic";
import { buildClozeBody, buildClozeFromText } from "./cloze";
import { sanitizeExtractSelection, stripFrontmatter } from "./ir/frontmatter-body";
import {
  computeExtractAFactorPair,
  spreadExtractPriority,
} from "./sm18-ir-mechanics";
import { expandSelectionAroundLinks } from "./ir/selection-map";
import {
  resolveChildConceptRouting,
  type ConceptRegistryState,
} from "./ir/concepts-references";
import { isSafeVaultRelativePath } from "./ir/source-paths";

/**
 * Slash-only stand-in for Obsidian's `normalizePath`: collapse repeats,
 * strip leading/trailing separators, trim. Enough for the folder and file
 * paths this module builds.
 */
export function normalizePath(p: string): string {
  return p
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .trim();
}

/**
 * Folder a generated note lives in.
 *
 * The configured extract folder wins. When it is empty the note goes beside
 * its source, which is what `createChildNote` and `occlusionFromImageFile`
 * already do; promotion was the one caller that dropped to the vault root
 * instead. A source that is itself at the vault root, or that cannot be
 * resolved at all, legitimately yields "" — there is no parent to sit beside.
 * An unsafe configured path never wins; it falls back to the source.
 */
export function generatedNoteBaseFolder(
  configuredFolder: string,
  sourceParentPath?: string | null,
): string {
  const configured = normalizePath(configuredFolder);
  const base =
    configured && isSafeVaultRelativePath(configured)
      ? configured
      : (sourceParentPath ?? "");
  return base && isSafeVaultRelativePath(base) ? base : "";
}

/** First unused `<folder>/<stem>.md` path, appending " 2", " 3", ... if taken. */
export function uniqueMarkdownNotePath(app: App, folder: string, stem: string): string {
  const dir = folder ? `${folder}/` : "";
  let candidate = normalizePath(`${dir}${stem}.md`);
  let n = 2;
  while (app.vault.getAbstractFileByPath(candidate)) {
    candidate = normalizePath(`${dir}${stem} ${n}.md`);
    n += 1;
  }
  return candidate;
}

/**
 * Settings the topic-mark and child-note creators need: priority + folder,
 * plus the topic schedule tunables so reading elements seed correctly.
 */
export interface IrNoteSettings extends TopicScheduleSettings {
  defaultPriority: number;
  extractFolder: string;
  /** Optional RNG for SM20 extract priority spreading (`0x00ca1140`). */
  extractPriorityRng?: () => number;
  /** Optional Concept Group registry for targetFolder / defaultPriority / template routing. */
  conceptRegistry?: ConceptRegistryState;
  /** Optional ledger-backed parent element so ledger-only source notes need no ir-type YAML. */
  parentElement?: Pick<IrElement, "type" | "priority" | "schedule" | "conceptId" | "reference">;
}

/**
 * Parent-note YAML copied onto a new IR child (promoted extract or cloze
 * item). Intentionally an allowlist: `ir-*` scheduling keys must never
 * hitch a ride, and one-off note ids / titles would collide.
 *
 * Covers the request in GitHub #1 (tags, and a source/url link when the
 * parent has one). Body wikilinks inside the extracted span are already
 * preserved because promotion copies the extract text verbatim.
 */
export const INHERITED_FRONTMATTER_KEYS = [
  "tags",
  "tag",
  "aliases",
  "alias",
  "cssclasses",
  "cssclass",
  "source",
  "url",
  "ir_concept",
  "ir_ref",
] as const;

/** Pick inheritable keys from a parent note's frontmatter. */
export function inheritableFrontmatter(
  parent: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!parent) return out;
  for (const key of INHERITED_FRONTMATTER_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(parent, key)) continue;
    const v = parent[key];
    if (v === undefined) continue;
    out[key] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}

/** Write inherited keys onto `fm` without clobbering keys already set. */
export function applyInheritedFrontmatter(
  fm: Record<string, unknown>,
  inherited: Record<string, unknown>,
): void {
  for (const [k, v] of Object.entries(inherited)) {
    if (fm[k] === undefined) fm[k] = v;
  }
}

/** The current IR type of a file, or null if it isn't an IR element yet. */
export function getIrType(app: App, file: TFile): IrType | null {
  const t = app.metadataCache.getFileCache(file)?.frontmatter?.[IR_KEYS.type];
  return t === "topic" || t === "extract" || t === "item" ? t : null;
}

/**
 * Mark a note as an IR *topic* (a reading source): set `ir-type`/`ir-priority`
 * and seed a fresh topic schedule (SuperMemo reading model, not FSRS - topics
 * are never graded). Idempotent on identity: if the note is already a topic
 * this is a no-op and returns false so the caller can inform the user.
 */
export async function markAsTopic(
  app: App,
  file: TFile,
  settings: IrNoteSettings,
  priority?: number,
): Promise<boolean> {
  if (getIrType(app, file) === "topic") return false;

  let bodyLength: number | undefined;
  try {
    const raw = await app.vault.cachedRead(file);
    const stripped = stripFrontmatter(raw);
    if (stripped.length > 0) bodyLength = stripped.length;
  } catch {}

  await app.fileManager.processFrontMatter(file, (fm) => {
    fm[IR_KEYS.type] = "topic" satisfies IrType;
    if (priority !== undefined) {
      fm[IR_KEYS.priority] = clampPriority(priority);
    } else if (typeof fm[IR_KEYS.priority] !== "number") {
      fm[IR_KEYS.priority] = clampPriority(settings.defaultPriority);
    }
    writeTopicToFrontmatter(fm, newTopicState(settings, new Date(), bodyLength));
  });

  return true;
}

/** Read a note's IR priority, falling back to `defaultPriority` if unset. */
export function getPriority(
  app: App,
  file: TFile,
  defaultPriority: number,
): number {
  const v = app.metadataCache.getFileCache(file)?.frontmatter?.[
    IR_KEYS.priority
  ];
  return clampPriority(typeof v === "number" ? v : defaultPriority);
}

/**
 * Set an IR element's priority (0-100 SuperMemo percentile, lower = more
 * important), clamping into range. Returns false if the file is not an IR
 * element. Touches only `ir-priority`, so it never disturbs the schedule.
 */
export async function setPriority(
  app: App,
  file: TFile,
  priority: number,
): Promise<boolean> {
  if (!getIrType(app, file)) return false;
  await app.fileManager.processFrontMatter(file, (fm) => {
    fm[IR_KEYS.priority] = clampPriority(priority);
  });
  return true;
}

/** True if the file is currently dismissed (held out of the queue). */
export function isDismissed(app: App, file: TFile): boolean {
  return (
    app.metadataCache.getFileCache(file)?.frontmatter?.[
      IR_KEYS.dismissed
    ] === true
  );
}

/**
 * Dismiss or restore an IR element. Dismissing keeps the note and all its
 * FSRS state untouched; it only sets a flag the queue honors, so it is fully
 * reversible. Returns false if the file is not an IR element.
 */
export async function setDismissed(
  app: App,
  file: TFile,
  dismissed: boolean,
): Promise<boolean> {
  if (!getIrType(app, file)) return false;
  await app.fileManager.processFrontMatter(file, (fm) => {
    if (dismissed) fm[IR_KEYS.dismissed] = true;
    else delete fm[IR_KEYS.dismissed];
  });
  return true;
}

/**
 * Turn a chunk of text into a stem for a generated note's filename:
 * first words only, no Markdown noise, no characters illegal in a vault path.
 */
function fileStem(text: string): string {
  // Flatten links first: the raw `[label](https://…)` would otherwise put
  // the whole URL in the note's filename.
  const cleaned = flattenLinksForMatch(text)
    .replace(/\s+/g, " ")
    .replace(/[#*_`>\[\]()~]/g, "")
    .replace(/[\\/:*?"<>|]/g, "")
    .trim();
  const stem = cleaned.split(" ").slice(0, 8).join(" ").slice(0, 60).trim();
  return stem.replace(/^\.+|\.+$/g, "") || "IR note";
}

/**
 * The result of a child-note creation. `file` is the created note;
 * `error` explains a refusal so the caller can surface a precise Notice.
 */
export type IrNoteResult =
  | { file: TFile; error?: undefined }
  | { file?: undefined; error: string };

/**
 * Shared core for extract/cloze: validate the source is a readable IR
 * element, place the new note (extract folder or beside the source), seed
 * its frontmatter (type, parent, inherited priority, fresh FSRS card).
 */
async function createChildNote(
  app: App,
  source: TFile,
  type: Extract<IrType, "extract" | "item">,
  body: string,
  nameFrom: string,
  settings: IrNoteSettings,
): Promise<IrNoteResult> {
  const sourceType = settings.parentElement?.type ?? getIrType(app, source);
  if (sourceType !== "topic" && sourceType !== "extract") {
    return {
      error: `"${source.basename}" is not an IR topic. Mark it as a topic first.`,
    };
  }

  const rawSourceFm = app.metadataCache.getFileCache(source)?.frontmatter;
  const sourceFm =
    settings.parentElement && (settings.parentElement.conceptId || settings.parentElement.reference)
      ? {
          ...(rawSourceFm ?? {}),
          ...(settings.parentElement.conceptId && !rawSourceFm?.ir_concept
            ? { ir_concept: settings.parentElement.conceptId }
            : {}),
          ...(settings.parentElement.reference && !rawSourceFm?.ir_ref
            ? { ir_ref: settings.parentElement.reference }
            : {}),
        }
      : rawSourceFm;
  const baseFolder = generatedNoteBaseFolder(
    settings.extractFolder,
    source.parent?.path,
  );
  const parentPriority =
    settings.parentElement?.priority ?? getPriority(app, source, settings.defaultPriority);
  const routed = resolveChildConceptRouting(
    sourceFm,
    settings.conceptRegistry,
    type,
    body.trim(),
    baseFolder,
    parentPriority,
  );
  const candidateFolder = routed.folder ? normalizePath(routed.folder) : "";
  const folder =
    candidateFolder && isSafeVaultRelativePath(candidateFolder)
      ? candidateFolder
      : baseFolder && isSafeVaultRelativePath(baseFolder)
        ? baseFolder
        : "";
  if (folder && !app.vault.getAbstractFileByPath(folder)) {
    await app.vault.createFolder(folder);
  }

  const path = uniqueMarkdownNotePath(app, folder, fileStem(nameFrom));
  const finalBody = routed.body;
  const file = await app.vault.create(path, finalBody + "\n");

  const inheritedMeta = inheritableFrontmatter(sourceFm);
  const parentAFactor =
    settings.parentElement?.schedule?.aFactor ??
    readTopicFromFrontmatter(sourceFm, settings).aFactor;
  const cleanBodyLen = finalBody.length;
  const extractAfPair =
    type === "extract"
      ? computeExtractAFactorPair(parentAFactor, cleanBodyLen)
      : null;
  const basePriority = routed.priority;
  const childPriority =
    type === "extract" && settings.extractPriorityRng
      ? clampPriority(
          spreadExtractPriority(basePriority, cleanBodyLen, settings.extractPriorityRng),
        )
      : basePriority;

  await app.fileManager.processFrontMatter(file, (fm) => {
    fm[IR_KEYS.type] = type satisfies IrType;
    fm[IR_KEYS.parent] = source.path;
    fm[IR_KEYS.priority] = childPriority;
    if (type === "item") {
      writeCardToFrontmatter(fm, newCard());
    } else {
      const childState = newTopicState(settings);
      if (extractAfPair) childState.aFactor = extractAfPair.childAFactor;
      writeTopicToFrontmatter(fm, childState);
    }
    applyInheritedFrontmatter(fm, inheritedMeta);
  });

  // Source notes stay 100% untouched on disk; parent aFactor decay is recorded
  // strictly in the .ir/ ledger by the caller.
  return { file };
}

/**
 * Create a child *extract* note from text selected inside an IR topic or
 * extract. The new note holds only the selected text and enters the queue
 * as a sub-topic.
 */
export async function createExtract(
  app: App,
  source: TFile,
  selection: string,
  settings: IrNoteSettings,
): Promise<IrNoteResult> {
  const text = sanitizeExtractSelection(selection);
  if (!text) return { error: "Nothing selected." };
  return createChildNote(app, source, "extract", text, text, settings);
}

/**
 * Create a child *item* note holding a cloze deletion. The selected span
 * becomes the hidden answer; the full lines it spans are kept as context so
 * the question still makes sense on its own during review.
 */
export async function createCloze(
  app: App,
  source: TFile,
  editor: Editor,
  settings: IrNoteSettings,
  hint?: string,
): Promise<IrNoteResult> {
  const anchor = editor.getCursor("from");
  const head = editor.getCursor("to");
  const rawStart = editor.posToOffset(anchor);
  const rawEnd = editor.posToOffset(head);
  if (rawEnd <= rawStart) return { error: "Nothing selected." };

  // Snap out to whole markdown/wiki links so a selection inside
  // `[data.tf](#datatf)` can't produce `[{{c1::data.tf}}](#datatf)` — the
  // hidden answer would then include the link's URL syntax in a way the
  // user never highlighted.
  const { start: selStart, end: selEnd } = expandSelectionAroundLinks(
    editor.getValue(),
    rawStart,
    rawEnd,
  );
  const fromPos = editor.offsetToPos(selStart);
  const toPos = editor.offsetToPos(selEnd);
  const spanned: string[] = [];
  for (let line = fromPos.line; line <= toPos.line; line += 1) {
    spanned.push(editor.getLine(line));
  }

  const { body, answer } = buildClozeBody(
    spanned,
    fromPos.ch,
    toPos.ch,
    hint,
  );
  const trimmed = answer.trim();
  if (!trimmed) return { error: "Nothing selected." };
  return createChildNote(app, source, "item", body, trimmed, settings);
}

/**
 * Editor-free variant of `createCloze`: same cloze child-note creation, but
 * driven by a raw text and absolute selection offsets. Used by the Review
 * modal, where there is no Obsidian `Editor` to read selection through.
 */
export async function createClozeFromText(
  app: App,
  source: TFile,
  raw: string,
  selStart: number,
  selEnd: number,
  settings: IrNoteSettings,
  hint?: string,
): Promise<IrNoteResult> {
  if (selEnd <= selStart) return { error: "Nothing selected." };
  // Second-line defense: callers (review-view) already expand, but keep the
  // guard here so any other call site gets the same "no cloze across link
  // syntax" guarantee.
  const { start, end } = expandSelectionAroundLinks(raw, selStart, selEnd);
  const { body, answer } = buildClozeFromText(raw, start, end, hint);
  const trimmed = answer.trim();
  if (!trimmed) return { error: "Nothing selected." };
  return createChildNote(app, source, "item", body, trimmed, settings);
}

/**
 * Create a new graded IR **item** note under `parent` (topic or extract file).
 * Used when the active editor belongs to a different file (e.g. an item) but
 * `ir-parent` should still point at the reading source.
 */
export async function createIrItemChildNote(
  app: App,
  parent: TFile,
  body: string,
  nameFrom: string,
  settings: IrNoteSettings,
): Promise<IrNoteResult> {
  return createChildNote(app, parent, "item", body, nameFrom, settings);
}

/**
 * Dual-write YAML after the ledger already succeeded. Failures are logged
 * once; the user still has IR. Do not toast "see the developer console."
 */
export async function quietFrontmatterWrite(
  work: () => Promise<void>,
  context: string,
): Promise<void> {
  try {
    await work();
  } catch (e) {
    console.error(
      `Incremental Reading: frontmatter dual-write failed (${context}); the ledger still has this change.`,
      e,
    );
  }
}
