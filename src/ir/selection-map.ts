/**
 * Map DOM / editor selections to offsets in a markdown note body (no YAML).
 */

import {
  fuzzyLocateInBody,
  fuzzyLocateWithContext,
  normalizedOccurrencesBefore,
  normalizeNeedle,
} from "./fuzzy-text";

/** Shown when a preview selection cannot be mapped onto source markdown. */
export const SWITCH_TO_EDIT_COPY =
  "Switch to Edit to extract the exact markdown.";

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "LI",
  "UL",
  "OL",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "PRE",
  "TABLE",
  "TR",
  "TD",
  "TH",
  "HR",
]);

/**
 * The rendered plain text plus where each text node and DOM node landed inside
 * it.
 *
 * `renderedPlainText` inserts a `\n` at every block boundary and every `<br>`,
 * so a text node's offset in that string is NOT the sum of the text-node
 * lengths before it. Recording `nodeStart` and `nodeEnd` for every visited DOM
 * node (including empty blocks, `<br>`, `<hr>`, `<img>`, and skipped preview
 * chrome like `.mod-footer`) ensures boundary endpoints that land outside a
 * `Text` node map to their true monotonic offset in `text` instead of `0`.
 */
interface RenderedIndex {
  text: string;
  offsets: Map<Text, number>;
  nodeStart: Map<Node, number>;
  nodeEnd: Map<Node, number>;
}

export type SelectionDomKind =
  | "host-body"
  | "transclusion"
  | "generated"
  | "backlinks"
  | "math"
  | "cross-file"
  | "external";

export type SelectionDomClassification =
  | { kind: "host-body" }
  | { kind: "transclusion"; embedSource?: string }
  | { kind: "generated"; containerHint?: string }
  | { kind: "backlinks" }
  | { kind: "math" }
  | { kind: "cross-file"; sources?: string[] }
  | { kind: "external" };

export function canMapSelectionToHostNote(
  classification: SelectionDomClassification,
): boolean {
  return classification.kind === "host-body";
}

const SKIPPED_PREVIEW_CLASSES = [
  "mod-header",
  "mod-footer",
  "embedded-backlinks",
  "inline-title",
  "metadata-container",
  "frontmatter-container",
  "heading-collapse-indicator",
  "list-collapse-indicator",
  "copy-code-button",
];

const BACKLINK_CLASSES = [
  "embedded-backlinks",
  "backlink-pane",
  "outgoing-link-pane",
];

const MATH_CLASSES = [
  "MathJax",
  "math",
  "math-block",
  "math-inline",
  "katex",
  "katex-display",
  "katex-html",
];

const MEDIA_EMBED_CLASSES = [
  "image-embed",
  "media-embed",
  "audio-embed",
  "video-embed",
];

const GENERATED_CLASSES = [
  "dataview",
  "dataviewjs",
  "block-language-dataview",
  "block-language-dataviewjs",
  "block-language-tasks",
  "block-language-query",
  "block-language-mermaid",
  "block-language-tracker",
  "internal-query",
  "mermaid",
  "ir-quiz-block",
  "ir-occlusion-block",
  "ir-pdf-mark-layer",
  "metadata-container",
  "frontmatter-container",
  "inline-title",
  "mod-header",
  "mod-footer",
  "callout-fold",
  "copy-code-button",
  "heading-collapse-indicator",
  "list-collapse-indicator",
];

const GENERATED_TAGS = new Set([
  "IFRAME",
  "WEBVIEW",
  "CANVAS",
  "SVG",
  "SCRIPT",
  "STYLE",
]);

function hasElementClass(el: HTMLElement, cls: string): boolean {
  if (el.classList && typeof el.classList.contains === "function") {
    if (el.classList.contains(cls)) return true;
  }
  const raw = (el as { className?: unknown }).className;
  if (typeof raw === "string" && raw.length > 0) {
    return raw.split(/\s+/).includes(cls);
  }
  return false;
}

function readElementAttr(el: HTMLElement, name: string): string | null {
  if (typeof el.getAttribute === "function") {
    const val = el.getAttribute(name);
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function isBacklinkElement(el: HTMLElement): boolean {
  return BACKLINK_CLASSES.some((cls) => hasElementClass(el, cls));
}

function isTransclusionElement(el: HTMLElement): boolean {
  if (hasElementClass(el, "markdown-embed")) return true;
  if (
    hasElementClass(el, "internal-embed") &&
    !MEDIA_EMBED_CLASSES.some((cls) => hasElementClass(el, cls))
  ) {
    return true;
  }
  return false;
}

function isMathElement(el: HTMLElement): boolean {
  const tag = (el.tagName ?? "").toUpperCase();
  if (tag === "MJX-CONTAINER" || tag === "MATH") return true;
  return MATH_CLASSES.some((cls) => hasElementClass(el, cls));
}

function generatedContainerHint(el: HTMLElement): string | null {
  const tag = (el.tagName ?? "").toUpperCase();
  if (GENERATED_TAGS.has(tag)) return tag.toLowerCase();
  for (const cls of GENERATED_CLASSES) {
    if (hasElementClass(el, cls)) return cls;
  }
  for (const cls of MEDIA_EMBED_CLASSES) {
    if (hasElementClass(el, cls)) return cls;
  }
  if (hasElementClass(el, "file-embed")) return "file-embed";
  const rawClass = (el as { className?: unknown }).className;
  if (typeof rawClass === "string") {
    const match = /\b(block-language-[a-z0-9_-]+)\b/i.exec(rawClass);
    if (match) return match[1]!.toLowerCase();
  }
  return null;
}

function isSkippedPreviewElement(el: HTMLElement): boolean {
  const tag = (el.tagName ?? "").toUpperCase();
  if (tag === "SVG" || tag === "STYLE") return true;
  if (SKIPPED_PREVIEW_CLASSES.some((cls) => hasElementClass(el, cls))) return true;
  if (isTransclusionElement(el)) return true;
  if (isBacklinkElement(el)) return true;
  if (generatedContainerHint(el) !== null) return true;
  return false;
}

function ancestorsViaParentLinks(
  node: Node | null | undefined,
  root: HTMLElement,
): { insideRoot: boolean; ancestors: HTMLElement[] } {
  const chain: HTMLElement[] = [];
  let cur: Node | null | undefined = node;
  let guard = 0;
  while (cur && guard < 512) {
    if (cur === root) {
      chain.reverse();
      return { insideRoot: true, ancestors: chain };
    }
    if (cur.nodeType === Node.ELEMENT_NODE) {
      chain.push(cur as HTMLElement);
    }
    cur =
      cur.parentNode ??
      (cur as { parentElement?: Node | null }).parentElement ??
      null;
    guard += 1;
  }
  chain.reverse();
  return { insideRoot: false, ancestors: chain };
}

function classifyAncestorChains(
  chains: ReadonlyArray<ReadonlyArray<HTMLElement>>,
): SelectionDomClassification {
  if (chains.length === 0) return { kind: "host-body" };
  const embedIds = new Map<HTMLElement, number>();
  const distinctSourceKeys: string[] = [];
  const distinctSourceLabels: string[] = [];
  const addSource = (key: string, label: string) => {
    if (!distinctSourceKeys.includes(key)) {
      distinctSourceKeys.push(key);
      distinctSourceLabels.push(label);
    }
  };

  const perChain: SelectionDomClassification[] = [];
  for (const ancestors of chains) {
    if (ancestors.some((el) => isBacklinkElement(el))) {
      addSource("backlinks", "backlinks");
      perChain.push({ kind: "backlinks" });
      continue;
    }

    let innermostEmbed: HTMLElement | null = null;
    for (const el of ancestors) {
      if (isTransclusionElement(el)) innermostEmbed = el;
    }

    if (innermostEmbed) {
      let id = embedIds.get(innermostEmbed);
      if (id === undefined) {
        id = embedIds.size + 1;
        embedIds.set(innermostEmbed, id);
      }
      const embedSource =
        readElementAttr(innermostEmbed, "src") ??
        readElementAttr(innermostEmbed, "data-src") ??
        undefined;
      const key = `embed:${id}`;
      addSource(key, embedSource ?? key);

      let genHint: string | null = null;
      for (const el of ancestors) {
        genHint = generatedContainerHint(el);
        if (genHint) break;
      }
      if (genHint) {
        perChain.push({ kind: "generated", containerHint: genHint });
      } else if (ancestors.some((el) => isMathElement(el))) {
        perChain.push({ kind: "math" });
      } else {
        perChain.push({
          kind: "transclusion",
          ...(embedSource ? { embedSource } : {}),
        });
      }
      continue;
    }

    addSource("host", "host");
    let genHint: string | null = null;
    for (const el of ancestors) {
      genHint = generatedContainerHint(el);
      if (genHint) break;
    }
    if (genHint) {
      perChain.push({ kind: "generated", containerHint: genHint });
    } else if (ancestors.some((el) => isMathElement(el))) {
      perChain.push({ kind: "math" });
    } else {
      perChain.push({ kind: "host-body" });
    }
  }

  if (distinctSourceKeys.length > 1) {
    return { kind: "cross-file", sources: distinctSourceLabels };
  }
  for (const item of perChain) {
    if (item.kind === "backlinks") return item;
  }
  for (const item of perChain) {
    if (item.kind === "generated") return item;
  }
  for (const item of perChain) {
    if (item.kind === "math") return item;
  }
  for (const item of perChain) {
    if (item.kind === "transclusion") return item;
  }
  return { kind: "host-body" };
}

/**
 * Classify the rendered DOM subtree(s) touched by `range` before any host-note
 * text or fuzzy search runs. Prevents transclusions, Dataview/plugin blocks,
 * MathJax/KaTeX output, backlinks, and cross-file selections from matching
 * coincidental prose in the host note.
 */
export function classifyRenderedSelectionDom(
  root: HTMLElement,
  range: Range,
): SelectionDomClassification {
  const slices: Array<{ text: string; ancestors: HTMLElement[] }> = [];
  const selectedElementChains: HTMLElement[][] = [];
  let seenStart = false;
  let seenEnd = false;
  let inRange = false;
  let startAncestors: HTMLElement[] | null = null;
  let endAncestors: HTMLElement[] | null = null;

  const walk = (node: Node, ancestors: HTMLElement[]): void => {
    if (seenEnd) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const content = node.textContent ?? "";
      const len = content.length;
      if (node === range.startContainer && node === range.endContainer) {
        seenStart = true;
        seenEnd = true;
        startAncestors = ancestors;
        endAncestors = ancestors;
        const s = Math.max(0, Math.min(range.startOffset, len));
        const e = Math.max(0, Math.min(range.endOffset, len));
        if (e > s) slices.push({ text: content.slice(s, e), ancestors });
        return;
      }
      if (node === range.endContainer && !seenStart) {
        seenEnd = true;
        endAncestors = ancestors;
        return;
      }
      if (node === range.startContainer) {
        seenStart = true;
        inRange = true;
        startAncestors = ancestors;
        const s = Math.max(0, Math.min(range.startOffset, len));
        if (len > s) slices.push({ text: content.slice(s), ancestors });
        return;
      }
      if (node === range.endContainer) {
        const e = Math.max(0, Math.min(range.endOffset, len));
        if (inRange && e > 0) slices.push({ text: content.slice(0, e), ancestors });
        seenEnd = true;
        inRange = false;
        endAncestors = ancestors;
        return;
      }
      if (inRange && len > 0) {
        slices.push({ text: content, ancestors });
      }
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const nextAncestors = node === root ? ancestors : [...ancestors, el];
      const kids = Array.from(el.childNodes ?? []);
      const sOff = Math.max(0, Math.min(range.startOffset, kids.length));
      const eOff = Math.max(0, Math.min(range.endOffset, kids.length));
      if (node !== root && inRange && !(node === range.endContainer && eOff === 0)) {
        selectedElementChains.push(nextAncestors);
      }
      for (let i = 0; i <= kids.length; i += 1) {
        if (node === range.startContainer && i === sOff) {
          seenStart = true;
          startAncestors = nextAncestors;
          inRange = true;
        }
        if (node === range.endContainer && i === eOff) {
          endAncestors = nextAncestors;
          inRange = false;
          seenEnd = true;
          return;
        }
        if (i < kids.length) {
          walk(kids[i]!, nextAncestors);
          if (seenEnd) return;
        }
      }
      return;
    }

    if (node === range.startContainer) {
      seenStart = true;
      startAncestors = ancestors;
      inRange = node !== range.endContainer;
    }
    if (node === range.endContainer) {
      endAncestors = ancestors;
      inRange = false;
      seenEnd = true;
    }
  };

  walk(root, []);

  if (!seenStart) {
    const startChain = ancestorsViaParentLinks(range.startContainer, root);
    const endChain = ancestorsViaParentLinks(range.endContainer, root);
    if (!startChain.insideRoot || !endChain.insideRoot) {
      return { kind: "external" };
    }
    return classifyAncestorChains([startChain.ancestors, endChain.ancestors]);
  }

  const nonEmptySlices = slices.filter((s) => s.text.trim().length > 0);
  if (nonEmptySlices.length > 0) {
    return classifyAncestorChains(nonEmptySlices.map((s) => s.ancestors));
  }
  if (selectedElementChains.length > 0) {
    return classifyAncestorChains(selectedElementChains);
  }
  const boundaryChains: HTMLElement[][] = [];
  if (startAncestors) boundaryChains.push(startAncestors);
  if (endAncestors && endAncestors !== startAncestors) boundaryChains.push(endAncestors);
  return classifyAncestorChains(boundaryChains);
}

function recordSkippedSubtreeOffsets(
  node: Node,
  pos: number,
  nodeStart: Map<Node, number>,
  nodeEnd: Map<Node, number>,
): void {
  nodeStart.set(node, pos);
  for (const child of Array.from(node.childNodes ?? [])) {
    recordSkippedSubtreeOffsets(child, pos, nodeStart, nodeEnd);
  }
  nodeEnd.set(node, pos);
}

function buildRenderedIndex(root: HTMLElement): RenderedIndex {
  let text = "";
  const offsets = new Map<Text, number>();
  const nodeStart = new Map<Node, number>();
  const nodeEnd = new Map<Node, number>();

  const pushNewline = () => {
    if (text.length > 0 && !text.endsWith("\n")) text += "\n";
  };

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node as Text;
      nodeStart.set(t, text.length);
      offsets.set(t, text.length);
      text += t.textContent ?? "";
      nodeEnd.set(t, text.length);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      nodeStart.set(node, text.length);
      nodeEnd.set(node, text.length);
      return;
    }
    const el = node as HTMLElement;
    if (isSkippedPreviewElement(el)) {
      recordSkippedSubtreeOffsets(el, text.length, nodeStart, nodeEnd);
      return;
    }
    const tag = (el.tagName ?? "").toUpperCase();
    if (tag === "BR") {
      nodeStart.set(el, text.length);
      pushNewline();
      nodeEnd.set(el, text.length);
      return;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) pushNewline();
    nodeStart.set(el, text.length);
    for (const child of Array.from(el.childNodes)) walk(child);
    nodeEnd.set(el, text.length);
    if (isBlock) pushNewline();
  };

  walk(root);
  return collapseNewlineRuns(text, offsets, nodeStart, nodeEnd);
}

/** `\n{3,}` -> `\n\n`, carrying the text-node and element offsets through the edit. */
function collapseNewlineRuns(
  text: string,
  offsets: Map<Text, number>,
  nodeStart: Map<Node, number>,
  nodeEnd: Map<Node, number>,
): RenderedIndex {
  if (!/\n{3,}/.test(text)) return { text, offsets, nodeStart, nodeEnd };
  let out = "";
  const shift = new Array<number>(text.length + 1);
  let run = 0;
  for (let i = 0; i < text.length; i += 1) {
    shift[i] = out.length;
    const c = text[i]!;
    if (c === "\n") {
      run += 1;
      if (run <= 2) out += c;
    } else {
      run = 0;
      out += c;
    }
  }
  shift[text.length] = out.length;
  const nextOffsets = new Map<Text, number>();
  for (const [node, off] of offsets) nextOffsets.set(node, shift[off] ?? out.length);
  const nextStart = new Map<Node, number>();
  for (const [node, off] of nodeStart) nextStart.set(node, shift[off] ?? out.length);
  const nextEnd = new Map<Node, number>();
  for (const [node, off] of nodeEnd) nextEnd.set(node, shift[off] ?? out.length);
  return { text: out, offsets: nextOffsets, nodeStart: nextStart, nodeEnd: nextEnd };
}

/** Walk rendered HTML into a plain string with `\n` between block elements. */
export function renderedPlainText(root: HTMLElement): string {
  return buildRenderedIndex(root).text;
}

/** Deepest first indexed text node under `node`, for element-boundary start offsets. */
function firstTextIn(node: Node, index: RenderedIndex): Text | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return index.offsets.has(node as Text) ? (node as Text) : null;
  }
  const kids = node.childNodes;
  for (let i = 0; i < kids.length; i += 1) {
    const t = firstTextIn(kids[i]!, index);
    if (t) return t;
  }
  return null;
}

/** Deepest last indexed text node under `node`, for element-boundary end offsets. */
function lastTextIn(node: Node, index: RenderedIndex): Text | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return index.offsets.has(node as Text) ? (node as Text) : null;
  }
  const kids = node.childNodes;
  for (let i = kids.length - 1; i >= 0; i -= 1) {
    const t = lastTextIn(kids[i]!, index);
    if (t) return t;
  }
  return null;
}

function offsetAtBoundary(
  container: Node,
  offset: number,
  index: RenderedIndex,
): number | null {
  if (container.nodeType === Node.TEXT_NODE) {
    const t = container as Text;
    const base = index.offsets.get(t);
    if (base !== undefined) {
      return base + Math.max(0, Math.min(offset, t.length));
    }
    // Text node inside a skipped chrome subtree (e.g. copy-code-button): snap
    // to where that skipped element sat in `index.text`.
    const skippedPos = index.nodeStart.get(t);
    return skippedPos ?? null;
  }
  if (container.nodeType === Node.ELEMENT_NODE) {
    const el = container as Element;
    const childCount = el.childNodes.length;
    for (let i = Math.max(0, offset); i < childCount; i += 1) {
      const first = firstTextIn(el.childNodes[i]!, index);
      if (first) {
        const base = index.offsets.get(first);
        if (base !== undefined) return base;
      }
    }
    // Past the last text-bearing child: the boundary is the END of what came
    // before, skipping non-text siblings like collapse-indicator SVGs or <hr>.
    for (let i = Math.min(offset - 1, childCount - 1); i >= 0; i -= 1) {
      const last = lastTextIn(el.childNodes[i]!, index);
      if (last) {
        const base = index.offsets.get(last);
        if (base !== undefined) return base + last.length;
      }
    }
    // Container itself held no indexed text (e.g. `<br>`, `<hr>`, `<img>`, or
    // trailing `.mod-footer` / empty block): use its recorded position in
    // `index.text` rather than returning document offset `0`.
    if (offset >= 0 && offset < childCount) {
      const childPos = index.nodeStart.get(el.childNodes[offset]!);
      if (childPos !== undefined) return childPos;
    }
    if (offset > 0) {
      const endPos = index.nodeEnd.get(el);
      if (endPos !== undefined) return endPos;
    }
    const startPos = index.nodeStart.get(el);
    return startPos ?? null;
  }
  return index.nodeStart.get(container) ?? null;
}

/** Character offsets of a DOM Range inside `renderedPlainText(root)`. */
export function rangeOffsetsInRendered(
  root: HTMLElement,
  range: Range,
): { start: number; end: number } | null {
  const index = buildRenderedIndex(root);
  const start = offsetAtBoundary(range.startContainer, range.startOffset, index);
  const end = offsetAtBoundary(range.endContainer, range.endOffset, index);
  if (start === null || end === null || end <= start) return null;
  return { start, end: Math.min(end, index.text.length) };
}

/** Collapsed caret offset in `renderedPlainText(root)`. */
export function caretOffsetInRendered(
  root: HTMLElement,
  container: Node,
  offset: number,
): number | null {
  const index = buildRenderedIndex(root);
  const pos = offsetAtBoundary(container, offset, index);
  if (pos === null) return null;
  return Math.max(0, Math.min(pos, index.text.length));
}

const RAW_MARKUP = /[#*_`~[\]()!>+-\\]/;

/**
 * Walk `rendered` and `raw` together, skipping markdown punctuation that
 * preview does not show, so a caret in rendered text lands in the source.
 */
export function alignRenderedOffsetToRaw(
  rendered: string,
  raw: string,
  rel: number,
): number {
  const target = Math.max(0, Math.min(rel, rendered.length));
  let r = 0;
  let w = 0;
  while (r < target && w < raw.length) {
    const rc = rendered[r]!;
    const wc = raw[w]!;
    if (/\s/.test(rc) && /\s/.test(wc)) {
      while (r < rendered.length && /\s/.test(rendered[r]!)) r += 1;
      while (w < raw.length && /\s/.test(raw[w]!)) w += 1;
      continue;
    }
    if (rc === wc) {
      r += 1;
      w += 1;
      continue;
    }
    if (RAW_MARKUP.test(wc) && rc !== wc) {
      w += 1;
      continue;
    }
    r += 1;
  }
  return w;
}

/**
 * Inverse of {@link alignRenderedOffsetToRaw}: a body offset in markdown
 * `raw` mapped onto `rendered` (preview text without punctuation).
 */
export function alignRawOffsetToRendered(
  rendered: string,
  raw: string,
  rawOff: number,
): number {
  const target = Math.max(0, Math.min(rawOff, raw.length));
  let r = 0;
  let w = 0;
  while (w < target && w < raw.length) {
    if (r >= rendered.length) return rendered.length;
    const rc = rendered[r]!;
    const wc = raw[w]!;
    if (/\s/.test(rc) && /\s/.test(wc)) {
      while (r < rendered.length && /\s/.test(rendered[r]!)) r += 1;
      while (w < raw.length && /\s/.test(raw[w]!)) w += 1;
      continue;
    }
    if (rc === wc) {
      r += 1;
      w += 1;
      continue;
    }
    if (RAW_MARKUP.test(wc) && rc !== wc) {
      w += 1;
      continue;
    }
    r += 1;
  }
  return r;
}

/**
 * Visible phrase around a raw caret, for finding that spot in preview
 * `textContent` after leaving the editor.
 */
export function previewScrollNeedle(
  raw: string,
  offset: number,
): string | null {
  const pos = Math.max(0, Math.min(offset, raw.length));
  const strip = (s: string) =>
    s.replace(/[#*_`~[\]()!>+-]/g, "").replace(/\s+/g, " ").trim();
  for (const width of [24, 40, 64]) {
    const needle = strip(raw.slice(pos, Math.min(raw.length, pos + width)));
    if (needle.length >= 12) return needle.slice(0, 48);
  }
  for (const width of [24, 40, 64]) {
    const needle = strip(raw.slice(Math.max(0, pos - width), pos));
    if (needle.length >= 12) return needle.slice(-48);
  }
  return null;
}

export function uniqueIndex(hay: string, needle: string): number | null {
  if (!needle) return null;
  const i = hay.indexOf(needle);
  if (i === -1) return null;
  if (hay.indexOf(needle, i + 1) !== -1) return null;
  return i;
}

/** Text-node point at a `textContent` offset inside `root`. */
export function textPointAtTextOffset(
  root: HTMLElement,
  offset: number,
): { node: Text; offset: number } | null {
  const target = Math.max(0, offset);
  let pos = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode as Text;
    const len = t.length;
    if (pos + len >= target) {
      return { node: t, offset: Math.max(0, Math.min(target - pos, len)) };
    }
    pos += len;
  }
  return null;
}

/**
 * Map a caret in rendered preview text onto a body offset in markdown `raw`.
 */
export function mapRenderedCaretToRaw(
  raw: string,
  rendered: string,
  caret: number,
): number | null {
  if (!raw) return 0;
  if (!rendered) return 0;
  const pos = Math.max(0, Math.min(caret, rendered.length));

  for (const width of [16, 32, 48, 80]) {
    const from = Math.max(0, pos - width);
    const to = Math.min(rendered.length, pos + width);
    const slice = rendered.slice(from, to);
    if (!slice.trim()) continue;
    const loc = locateTextInBody(raw, slice) ?? fuzzyLocateInBody(raw, slice);
    if (!loc) continue;
    const rel = pos - from;
    const inner = alignRenderedOffsetToRaw(slice, loc.text, rel);
    return Math.max(loc.start, Math.min(loc.start + inner, loc.end));
  }

  const loc = locateTextInBody(raw, rendered) ?? fuzzyLocateInBody(raw, rendered);
  if (!loc) return null;
  const inner = alignRenderedOffsetToRaw(rendered, loc.text, pos);
  return Math.max(loc.start, Math.min(loc.start + inner, loc.end));
}

/**
 * Locate `needle` in `raw` for highlighting / selection recovery.
 * Tries exact match first, then line-bridged match when the DOM collapsed
 * newlines to spaces.
 */
export function locateTextInBody(
  raw: string,
  needle: string,
): { start: number; end: number; text: string } | null {
  const trimmed = needle.trim();
  if (!trimmed) return null;

  const exact = raw.indexOf(needle);
  if (exact !== -1 && raw.indexOf(needle, exact + 1) === -1) {
    return { start: exact, end: exact + needle.length, text: needle };
  }

  const exactTrim = raw.indexOf(trimmed);
  if (exactTrim !== -1 && raw.indexOf(trimmed, exactTrim + 1) === -1) {
    return { start: exactTrim, end: exactTrim + trimmed.length, text: trimmed };
  }

  const lineParts = trimmed.split(/\n/).map((l) => l.trim()).filter(Boolean);
  if (lineParts.length < 2) {
    const collapsed = trimmed.replace(/\s+/g, " ");
    const re = new RegExp(
      collapsed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s\\n]+"),
    );
    const m = re.exec(raw);
    if (!m) return null;
    re.lastIndex = 0;
    if (re.test(raw.slice(m.index + 1))) return null;
    return {
      start: m.index,
      end: m.index + m[0].length,
      text: raw.slice(m.index, m.index + m[0].length),
    };
  }

  const first = lineParts[0]!;
  const last = lineParts[lineParts.length - 1]!;
  const start = raw.indexOf(first);
  if (start === -1) return null;
  const lastIdx = raw.indexOf(last, start);
  if (lastIdx === -1) return null;
  const end = lastIdx + last.length;
  const text = raw.slice(start, end);
  if (raw.indexOf(text, start + 1) !== -1) return null;
  return { start, end, text };
}

/**
 * If `[start, end]` begins at the first character of a markdown ATX heading's
 * visible text (`## examples`) and covers the remainder of that heading line
 * (either the full heading or a multi-line selection extending past it),
 * pull `start` back to include the `## ` markers so extracted cards keep
 * their markdown header. Mid-heading selections stay unexpanded.
 */
export function expandSelectionAroundHeadingPrefix(
  raw: string,
  start: number,
  end: number,
): { start: number; end: number } {
  if (end <= start) return { start, end };
  const lineStart = raw.lastIndexOf("\n", start - 1) + 1;
  const prefix = raw.slice(lineStart, start);
  if (!/^[ \t]*#{1,6}[ \t]+$/.test(prefix)) return { start, end };
  const lineEndIdx = raw.indexOf("\n", start);
  const lineEnd = lineEndIdx === -1 ? raw.length : lineEndIdx;
  if (end < lineEnd && raw.slice(end, lineEnd).trim() !== "") {
    return { start, end };
  }
  const leadingWs = prefix.length - prefix.trimStart().length;
  return { start: lineStart + leadingWs, end };
}

/**
 * Map a rendered preview selection to offsets in the markdown body string.
 */
export function mapRenderedSelectionToRaw(
  raw: string,
  root: HTMLElement,
  range: Range,
  opts?: { includeHeadingPrefix?: boolean },
): { start: number; end: number; text: string } | null {
  const domClass = classifyRenderedSelectionDom(root, range);
  if (!canMapSelectionToHostNote(domClass)) return null;
  const rendered = renderedPlainText(root);
  const rOff = rangeOffsetsInRendered(root, range);
  if (!rOff) return null;
  const slice = rendered.slice(rOff.start, rOff.end);
  if (!slice.trim()) return null;

  const leftCtx = rendered.slice(Math.max(0, rOff.start - 64), rOff.start);
  const rightCtx = rendered.slice(rOff.end, Math.min(rendered.length, rOff.end + 64));

  const hit = (() => {
    const exact = raw.indexOf(slice);
    const exactIsUnique = exact !== -1 && raw.indexOf(slice, exact + 1) === -1;
    // Only trust a unique literal substring directly when normalized space does
    // not contain a second formatted occurrence (e.g. plain `ipsum lorem` in an
    // unmounted section above vs `text: *ipsum* lorem` under the user's cursor).
    if (
      exactIsUnique &&
      normalizedOccurrencesBefore(raw, raw.length, slice) <= 1
    ) {
      return { start: exact, end: exact + slice.length, text: slice };
    }
    const nth = normalizedOccurrencesBefore(rendered, rOff.start, slice);
    const located =
      fuzzyLocateWithContext(raw, slice, leftCtx, rightCtx, nth) ??
      fuzzyLocateInBody(raw, slice, nth) ??
      (exactIsUnique
        ? { start: exact, end: exact + slice.length, text: slice }
        : locateTextInBody(raw, slice));
    if (located) return located;

    if (slice.includes("\n")) {
      const lines = slice.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
      if (lines.length >= 2) {
        const firstLine = lines[0]!;
        const lastLine = lines[lines.length - 1]!;
        const headNth = normalizedOccurrencesBefore(rendered, rOff.start, firstLine);
        const tailStart = Math.max(rOff.start, rOff.end - lastLine.length);
        const tailNth = normalizedOccurrencesBefore(rendered, tailStart, lastLine);
        const head =
          fuzzyLocateWithContext(raw, firstLine, leftCtx, "", headNth) ??
          fuzzyLocateInBody(raw, firstLine, headNth) ??
          locateTextInBody(raw, firstLine);
        const tail =
          fuzzyLocateWithContext(raw, lastLine, "", rightCtx, tailNth) ??
          fuzzyLocateInBody(raw, lastLine, tailNth) ??
          locateTextInBody(raw, lastLine);
        if (head && tail && tail.end > head.start) {
          return {
            start: head.start,
            end: tail.end,
            text: raw.slice(head.start, tail.end),
          };
        }
      }
    }

    const caretStart = mapRenderedCaretToRaw(raw, rendered, rOff.start);
    const caretEnd = mapRenderedCaretToRaw(raw, rendered, rOff.end);
    if (
      caretStart !== null &&
      caretEnd !== null &&
      caretEnd > caretStart &&
      normalizeNeedle(raw.slice(caretStart, caretEnd)) === normalizeNeedle(slice)
    ) {
      return {
        start: caretStart,
        end: caretEnd,
        text: raw.slice(caretStart, caretEnd),
      };
    }
    return null;
  })();
  if (!hit) return null;

  const snappedLinks = expandSelectionAroundLinks(raw, hit.start, hit.end);
  const snapped = opts?.includeHeadingPrefix
    ? expandSelectionAroundHeadingPrefix(raw, snappedLinks.start, snappedLinks.end)
    : snappedLinks;
  if (snapped.start === hit.start && snapped.end === hit.end) return hit;
  return {
    start: snapped.start,
    end: snapped.end,
    text: raw.slice(snapped.start, snapped.end),
  };
}

export type HostRenderedSelectionResolution =
  | {
      kind: "mapped";
      start: number;
      end: number;
      text: string;
      domClassification: SelectionDomClassification;
    }
  | {
      kind: "blocked-non-host";
      domClassification: SelectionDomClassification;
    }
  | {
      kind: "unmapped";
      domClassification: SelectionDomClassification;
    };

/**
 * Resolve a rendered DOM Range against `raw` only when `range` belongs to the
 * host note body. Non-host subtrees (transclusions, generated blocks, math,
 * backlinks, cross-file selections) return `blocked-non-host` without running
 * whole-note `fuzzyLocateInBody`.
 */
export function resolveHostRenderedSelection(
  raw: string,
  root: HTMLElement,
  range: Range,
  opts?: { includeHeadingPrefix?: boolean; rawSelectionText?: string },
): HostRenderedSelectionResolution {
  const domClassification = classifyRenderedSelectionDom(root, range);
  if (!canMapSelectionToHostNote(domClassification)) {
    return { kind: "blocked-non-host", domClassification };
  }
  const mapped = mapRenderedSelectionToRaw(raw, root, range, {
    includeHeadingPrefix: opts?.includeHeadingPrefix,
  });
  if (mapped) {
    return { kind: "mapped", ...mapped, domClassification };
  }
  const fallbackNeedle = opts?.rawSelectionText ?? range.toString();
  if (fallbackNeedle.trim()) {
    const hit = fuzzyLocateInBody(raw, fallbackNeedle);
    if (hit) {
      const snappedLinks = expandSelectionAroundLinks(raw, hit.start, hit.end);
      const snapped = opts?.includeHeadingPrefix
        ? expandSelectionAroundHeadingPrefix(raw, snappedLinks.start, snappedLinks.end)
        : snappedLinks;
      return {
        kind: "mapped",
        start: snapped.start,
        end: snapped.end,
        text:
          snapped.start === hit.start && snapped.end === hit.end
            ? hit.text
            : raw.slice(snapped.start, snapped.end),
        domClassification,
      };
    }
  }
  return { kind: "unmapped", domClassification };
}

const LINK_PATTERNS: readonly RegExp[] = [
  /!?\[[^\]\n]*\]\([^)\n]*\)/g,
  /\[\[[^\]\n]+?\]\]/g,
];

/**
 * If `[start, end]` straddles a markdown link, wikilink, or image token,
 * expand outward so the whole token is inside the selection.
 */
export function expandSelectionAroundLinks(
  raw: string,
  start: number,
  end: number,
): { start: number; end: number } {
  if (end <= start) return { start, end };
  let s = start;
  let e = end;
  for (let guard = 0; guard < 8; guard += 1) {
    let moved = false;
    for (const re of LINK_PATTERNS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw)) !== null) {
        const L = m.index;
        const R = L + m[0].length;
        if (L >= e) break;
        if (R <= s) continue;
        // Skip backslash-escaped `\[[` or `\[`: not a real link token.
        let slashes = 0;
        for (let k = L - 1; k >= 0 && raw[k] === "\\"; k -= 1) slashes += 1;
        if (slashes % 2 === 1) continue;
        if (s > L && s < R) {
          s = L;
          moved = true;
        }
        if (e > L && e < R) {
          e = R;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return { start: s, end: e };
}
