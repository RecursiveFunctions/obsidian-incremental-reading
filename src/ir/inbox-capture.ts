/**
 * Browser capture inbox parser & normalizer (`<vault>/.ir/inbox/*.json` and
 * `obsidian://ir-capture?payload=...`, companion to `obsidian-ir-capture`, #138).
 *
 * Pure module: no Obsidian runtime dependency and zero network literals so the
 * zero-network bundle gate stays clean.
 */

import { stripRemoteMarkdownImages } from "./html-to-markdown";
import { clampPriority, type ReferenceMetadata } from "./model";
import { isSafeVaultRelativePath } from "./source-paths";

export interface CaptureReference {
  title?: string;
  author?: string;
  date?: string;
  source?: string;
  link: string;
}

export interface CapturedTopicItem {
  kind: "topic";
  url: string;
  title: string;
  markdown: string;
  priority: number;
  concept?: string;
  targetFolder?: string;
  reference: CaptureReference;
}

export interface CapturedExtractItem {
  kind: "extract" | "cloze";
  parentUrl: string;
  parentTitle: string;
  selectionMarkdown: string;
  clozeHint?: string;
  priority?: number;
  concept?: string;
  reference: CaptureReference;
}

export interface CapturedMediaClipItem {
  kind: "media-clip";
  url: string;
  title: string;
  startSec: number;
  stopSec: number;
  transcript?: string;
  priority?: number;
  concept?: string;
  reference: CaptureReference;
}

export type IrInboxItem =
  | CapturedTopicItem
  | CapturedExtractItem
  | CapturedMediaClipItem;

export interface IrInboxEnvelopeV1 {
  schemaVersion: 1;
  id: string;
  createdAt: number;
  items: IrInboxItem[];
}

const TRACKING_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
] as const;

const WEB_PROTOCOL_RE = /^https?:$/i;
const MAX_ENVELOPE_ITEMS = 500;
const MAX_MARKDOWN_CHARS = 500_000;
export const MAX_ENVELOPE_JSON_CHARS = 4 * 1024 * 1024;
export const MAX_URI_PAYLOAD_CHARS = 32_768;
export const MAX_INBOX_FILES_PER_SCAN = 50;
export const INBOX_DIR_PATH = ".ir/inbox";
export const SAFE_INBOX_FILE_RE = /^\.ir\/inbox\/[a-zA-Z0-9_.-]+\.json$/;
const FORBIDDEN_CONCEPT_NAMES = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Sanitizes captured Markdown/HTML from browser clips so untrusted web pages
 * cannot smuggle active HTML (`<script>`, `<iframe>`, `<object>`, `<embed>`,
 * `<svg onload=...>`) or remote tracking image beacons (`![](https://...)`)
 * into vault notes (SR-C1, SR-I1).
 */
export function sanitizeCapturedMarkdown(raw: string): string {
  if (!raw) return "";
  const codeTokens: string[] = [];
  const stash = (block: string): string => {
    const tok = `\uE000IRCAP${codeTokens.length}\uE001`;
    codeTokens.push(block);
    return tok;
  };

  let s = raw
    .replace(/\0/g, "")
    .replace(/```[\s\S]*?```/g, (m) => stash(m))
    .replace(/`[^`\n]+`/g, (m) => stash(m));

  s = s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|noscript|iframe|object|embed|applet|svg|form|math)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(
      /<(?:script|style|iframe|object|embed|applet|svg|form|meta|link|base)\b[^>]*\/?>/gi,
      "",
    )
    .replace(/<img\b[^>]*\balt=["']([^"']*)["'][^>]*\/?>/gi, "$1")
    .replace(/<img\b[^>]*\/?>/gi, "")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/</g, "&lt;");

  s = stripRemoteMarkdownImages(s);
  s = s.replace(/\uE000IRCAP(\d+)\uE001/g, (_, idx: string) => codeTokens[Number(idx)] ?? "");
  return s.trim().slice(0, MAX_MARKDOWN_CHARS);
}

/**
 * Strips tracking query parameters (`utm_*`, `fbclid`, `gclid`) and URL hashes,
 * rejecting non-web protocols. Avoids banned URL-scheme literals in `main.js`.
 */
export function normalizeCaptureUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (!WEB_PROTOCOL_RE.test(u.protocol)) return "";
    u.hash = "";
    for (const param of TRACKING_PARAMS) {
      u.searchParams.delete(param);
    }
    return u.toString();
  } catch {
    return "";
  }
}

function cleanString(v: unknown, maxLen = 2_000): string | undefined {
  if (typeof v !== "string") return undefined;
  const trimmed = v.replace(/\0/g, "").trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function normalizeReference(
  raw: unknown,
  fallbackUrl: string,
  fallbackTitle: string,
): CaptureReference {
  const rec =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const link = normalizeCaptureUrl(rec.link) || fallbackUrl;
  const title = cleanString(rec.title, 500) || fallbackTitle || link;
  const author = cleanString(rec.author, 300);
  const date = cleanString(rec.date, 100);
  const source = cleanString(rec.source, 300);
  return {
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ...(date ? { date } : {}),
    ...(source ? { source } : {}),
    link,
  };
}

export function captureRefToReferenceMetadata(
  ref: CaptureReference,
): ReferenceMetadata {
  return {
    ...(ref.title ? { title: ref.title } : {}),
    ...(ref.author ? { author: ref.author } : {}),
    ...(ref.date ? { date: ref.date } : {}),
    ...(ref.source ? { source: ref.source } : {}),
    ...(ref.link ? { link: ref.link } : {}),
  };
}

export function sanitizeCaptureStem(title: string, fallback = "IR capture"): string {
  const cleaned = title
    .replace(/\0/g, "")
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
  return cleaned || fallback;
}

export function formatCapturedClozeBody(
  selectionMarkdown: string,
  clozeHint?: string,
): string {
  const trimmed = selectionMarkdown.replace(/\0/g, "").trim();
  if (!trimmed) return "";
  if (/\{\{c\d+::/.test(trimmed)) return trimmed;
  const safeAnswer = trimmed.replace(/\}\}/g, "} }");
  const safeHint = clozeHint
    ? clozeHint.replace(/\0/g, "").replace(/\}\}/g, "").trim()
    : "";
  return safeHint ? `{{c1::${safeAnswer}::${safeHint}}}` : `{{c1::${safeAnswer}}}`;
}

function cleanConcept(v: unknown): string | undefined {
  const c = cleanString(v, 200);
  if (!c || FORBIDDEN_CONCEPT_NAMES.has(c.toLowerCase())) return undefined;
  return c;
}

function parseInboxItem(raw: unknown): IrInboxItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const kind = o.kind;

  if (kind === "topic") {
    const url = normalizeCaptureUrl(o.url);
    if (!url) return null;
    const title = cleanString(o.title, 500) ?? url;
    const rawMd = cleanString(o.markdown, MAX_MARKDOWN_CHARS);
    const markdown =
      (rawMd ? sanitizeCapturedMarkdown(rawMd) : "") || `[${title}](${url})`;
    const priority =
      typeof o.priority === "number" && Number.isFinite(o.priority)
        ? clampPriority(o.priority)
        : 33;
    const concept = cleanConcept(o.concept);
    const rawFolder = cleanString(o.targetFolder, 300)?.replace(/^\/+|\/+$/g, "");
    const targetFolder =
      rawFolder && isSafeVaultRelativePath(rawFolder) ? rawFolder : undefined;
    return {
      kind: "topic",
      url,
      title,
      markdown,
      priority,
      ...(concept ? { concept } : {}),
      ...(targetFolder ? { targetFolder } : {}),
      reference: normalizeReference(o.reference, url, title),
    };
  }

  if (kind === "extract" || kind === "cloze") {
    const parentUrl = normalizeCaptureUrl(o.parentUrl);
    const rawSel = cleanString(o.selectionMarkdown, MAX_MARKDOWN_CHARS);
    const selectionMarkdown = rawSel ? sanitizeCapturedMarkdown(rawSel) : "";
    if (!parentUrl || !selectionMarkdown) return null;
    const parentTitle = cleanString(o.parentTitle, 500) ?? parentUrl;
    const clozeHint = cleanString(o.clozeHint, 200);
    const priority =
      typeof o.priority === "number" && Number.isFinite(o.priority)
        ? clampPriority(o.priority)
        : undefined;
    const concept = cleanConcept(o.concept);
    return {
      kind,
      parentUrl,
      parentTitle,
      selectionMarkdown,
      ...(clozeHint ? { clozeHint } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(concept ? { concept } : {}),
      reference: normalizeReference(o.reference, parentUrl, parentTitle),
    };
  }

  if (kind === "media-clip") {
    const url = normalizeCaptureUrl(o.url);
    if (!url) return null;
    const startRaw = typeof o.startSec === "number" && Number.isFinite(o.startSec) ? o.startSec : 0;
    const stopRaw = typeof o.stopSec === "number" && Number.isFinite(o.stopSec) ? o.stopSec : startRaw + 30;
    const startSec = Math.max(0, Math.round(startRaw * 100) / 100);
    const stopSec = Math.max(startSec + 1, Math.round(stopRaw * 100) / 100);
    const title = cleanString(o.title, 500) ?? url;
    const rawTranscript = cleanString(o.transcript, MAX_MARKDOWN_CHARS);
    const transcript = rawTranscript ? sanitizeCapturedMarkdown(rawTranscript) : undefined;
    const priority =
      typeof o.priority === "number" && Number.isFinite(o.priority)
        ? clampPriority(o.priority)
        : undefined;
    const concept = cleanConcept(o.concept);
    return {
      kind: "media-clip",
      url,
      title,
      startSec,
      stopSec,
      ...(transcript ? { transcript } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(concept ? { concept } : {}),
      reference: normalizeReference(o.reference, url, title),
    };
  }

  return null;
}

export function parseInboxEnvelope(rawJson: string): IrInboxEnvelopeV1 | null {
  if (
    typeof rawJson !== "string" ||
    !rawJson.trim() ||
    rawJson.length > MAX_ENVELOPE_JSON_CHARS
  ) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const rec = parsed as Record<string, unknown>;
  if (rec.schemaVersion !== 1 || !Array.isArray(rec.items)) return null;
  const id =
    cleanString(rec.id, 160)?.replace(/[^a-zA-Z0-9_.-]/g, "_") ??
    `cap_${Date.now()}`;
  const createdAt =
    typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt)
      ? rec.createdAt
      : Date.now();
  const items: IrInboxItem[] = [];
  for (const rawItem of rec.items.slice(0, MAX_ENVELOPE_ITEMS)) {
    const item = parseInboxItem(rawItem);
    if (item) items.push(item);
  }
  if (items.length === 0) return null;
  return {
    schemaVersion: 1,
    id,
    createdAt,
    items,
  };
}

export type DecodedCapturePayloadResult =
  | { kind: "empty" }
  | { kind: "oversized" }
  | { kind: "invalid" }
  | {
      kind: "ok";
      envelope: IrInboxEnvelopeV1;
      firstItemSummary: string;
    };

export function summarizeFirstInboxItem(envelope: IrInboxEnvelopeV1): string {
  const first = envelope.items[0];
  if (!first) return "0 items";
  return first.kind === "topic" || first.kind === "media-clip"
    ? `${first.title} (${first.url})`
    : `${first.parentTitle} (${first.parentUrl})`;
}

export function decodeCaptureProtocolPayload(
  rawPayload: string | undefined,
): DecodedCapturePayloadResult {
  if (!rawPayload) return { kind: "empty" };
  if (rawPayload.length > MAX_URI_PAYLOAD_CHARS) return { kind: "oversized" };
  let decoded = rawPayload;
  try {
    decoded = decodeURIComponent(rawPayload);
  } catch {
    // Already decoded by caller; fall back to rawPayload.
  }
  const envelope =
    parseInboxEnvelope(decoded) ?? parseInboxEnvelope(rawPayload);
  if (!envelope) return { kind: "invalid" };
  return {
    kind: "ok",
    envelope,
    firstItemSummary: summarizeFirstInboxItem(envelope),
  };
}

/** Narrow hexagonal port for `.ir/inbox` filesystem operations (ISP/DIP). */
export interface InboxFsPort {
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  stat?(path: string): Promise<{ size: number } | null>;
  read(path: string): Promise<string>;
  remove(path: string): Promise<void>;
}

export async function consumeInboxFilesWithPort(
  fs: InboxFsPort,
  ingest: (envelope: IrInboxEnvelopeV1) => Promise<number>,
): Promise<{ scannedFiles: number; importedItems: number }> {
  if (!(await fs.exists(INBOX_DIR_PATH))) {
    return { scannedFiles: 0, importedItems: 0 };
  }
  const listed = await fs.list(INBOX_DIR_PATH);
  const jsonFiles = listed.files
    .filter((f) => SAFE_INBOX_FILE_RE.test(f))
    .sort()
    .slice(0, MAX_INBOX_FILES_PER_SCAN);
  if (jsonFiles.length === 0) {
    return { scannedFiles: 0, importedItems: 0 };
  }
  let importedItems = 0;
  for (const filePath of jsonFiles) {
    if (typeof fs.stat === "function") {
      const st = await fs.stat(filePath);
      if (st && st.size > MAX_ENVELOPE_JSON_CHARS) {
        continue;
      }
    }
    const raw = await fs.read(filePath);
    const env = parseInboxEnvelope(raw);
    if (env) {
      importedItems += await ingest(env);
    }
    await fs.remove(filePath);
  }
  return { scannedFiles: jsonFiles.length, importedItems };
}
