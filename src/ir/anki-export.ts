import { MCQ_BLOCK_RE, ORDER_BLOCK_RE, parseMcqPayload, parseOrderPayload } from "./interactive-items";
import { compareCodeUnit, type IrElement } from "./model";

export interface AnkiExportOptions {
  deck: string;
  /**
   * When true, emit `#html:true`, HTML-escape raw `<`/`>`/`&`, render `\n` as
   * `<br>`, and convert `![[diagram.png]]` embeds to `<img src="diagram.png">`
   * (matching Anki's `collection.media` convention). Defaults to `false` so
   * plain-text callers keep `#html:false`.
   */
  html?: boolean;
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i;

function tsvSafeHeader(text: string | undefined): string {
  return (text ?? "")
    .replace(/\r/g, "")
    .replace(/\t/g, " ")
    .replace(/\n/g, " ");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function basenameOfVaultTarget(rawTarget: string): string {
  const withoutSubpath = rawTarget.split("#")[0]!.trim();
  const slash = withoutSubpath.lastIndexOf("/");
  return slash >= 0 ? withoutSubpath.slice(slash + 1) : withoutSubpath;
}

function formatWikilinkTarget(rawTarget: string): string {
  const [notePart = "", headingPart] = rawTarget.split("#", 2);
  const slash = notePart.lastIndexOf("/");
  const noteName = (slash >= 0 ? notePart.slice(slash + 1) : notePart).replace(/\.md$/i, "").trim();
  const heading = headingPart?.replace(/^\^/, "").trim();
  if (noteName && heading) return `${noteName} > ${heading}`;
  return noteName || heading || rawTarget.trim();
}

export function normalizeItemTextForAnki(rawText: string | undefined, htmlMode: boolean): string {
  let text = (rawText ?? "").replace(/\r/g, "");

  text = text.replace(new RegExp(MCQ_BLOCK_RE.source, "g"), (full, inner: string) => {
    const spec = parseMcqPayload(inner ?? "");
    if (!spec) return full;
    const correct = spec.options.filter((o) => o.correct).map((o) => o.text).join(" / ");
    const allOpts = spec.options.map((o) => o.text).join(" | ");
    const promptPrefix = spec.prompt ? `${spec.prompt}\n` : "";
    return `${promptPrefix}{{c1::${correct}}}\nOptions: ${allOpts}`;
  });

  text = text.replace(new RegExp(ORDER_BLOCK_RE.source, "g"), (full, inner: string) => {
    const spec = parseOrderPayload(inner ?? "");
    if (!spec) return full;
    const ordered = spec.items.map((it, idx) => `${idx + 1}. ${it}`).join(" -> ");
    const promptPrefix = spec.prompt ? `${spec.prompt}\n` : "";
    return `${promptPrefix}{{c1::${ordered}}}`;
  });

  text = text.replace(/\{\{c(\d+):=/g, "{{c$1::");

  const imgPlaceholders: string[] = [];
  text = text.replace(/!\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const [targetRaw = ""] = inner.split("|", 2);
    const fileName = basenameOfVaultTarget(targetRaw);
    if (!fileName) return "";
    if (htmlMode && IMAGE_EXT_RE.test(fileName)) {
      const token = `\u0000ANKIIMG_${imgPlaceholders.length}\u0000`;
      imgPlaceholders.push(`<img src="${escapeHtml(fileName)}">`);
      return token;
    }
    return `[Image: ${fileName}]`;
  });

  text = text.replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const pipeIdx = inner.indexOf("|");
    if (pipeIdx >= 0) {
      const alias = inner.slice(pipeIdx + 1).trim();
      if (alias) return alias;
    }
    return formatWikilinkTarget(inner);
  });

  if (!htmlMode) {
    return text.replace(/\t/g, " ").replace(/\n/g, " ");
  }

  let escaped = escapeHtml(text)
    .replace(/\t/g, " ")
    .replace(/\n/g, "<br>");
  for (let i = 0; i < imgPlaceholders.length; i += 1) {
    escaped = escaped.split(`\u0000ANKIIMG_${i}\u0000`).join(imgPlaceholders[i]!);
  }
  return escaped;
}

export function isOcclusionItem(element: IrElement): boolean {
  return /```ir-occlusion\b/.test(element.text);
}

export function toAnkiTsv(
  elements: IrElement[],
  opts: AnkiExportOptions,
): string {
  const htmlMode = opts.html === true;
  const items = elements
    .filter((e) => e.type === "item" && e.dismissed === false && !isOcclusionItem(e))
    .sort((a, b) => compareCodeUnit(a.id, b.id));

  const header = [
    "#separator:tab",
    htmlMode ? "#html:true" : "#html:false",
    "#notetype:Cloze",
    `#deck:${tsvSafeHeader(opts.deck)}`,
    `#columns:Text\tguid`,
    "#guid column:2",
  ];

  const rows = items.map(
    (el) => `${normalizeItemTextForAnki(el.text, htmlMode)}\t${el.id}`,
  );

  return [...header, ...rows].join("\n") + "\n";
}
