/**
 * Browser capture inbox parser & normalizer (`<vault>/.ir/inbox/*.json` and
 * `obsidian://ir-capture?payload=...`, companion to `obsidian-ir-capture`, #138).
 *
 * Pure module: no Obsidian runtime dependency and zero network literals so the
 * zero-network bundle gate stays clean.
 */

import { diagnostics } from "./diagnostics";
import { stripRemoteMarkdownImages } from "./html-to-markdown";
import { parseMediaTimestamp } from "./media";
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
export const SAFE_INBOX_FILE_RE = /^\.ir\/inbox\/cap_[a-zA-Z0-9_.-]+\.json$/;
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

function sanitizeCaptureInlineText(v: unknown, maxLen = 500): string | undefined {
  const raw = cleanString(v, maxLen * 2);
  if (!raw) return undefined;
  const scrubbed = sanitizeCapturedMarkdown(raw)
    .replace(/[\r\n]+/g, " ")
    .replace(/[\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
  return scrubbed || undefined;
}

function normalizeReference(
  raw: unknown,
  fallbackUrl: string,
  fallbackTitle: string,
): CaptureReference {
  const rec =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const link = (
    normalizeCaptureUrl(rec.link ?? rec.url) || fallbackUrl
  ).slice(0, 2_048);
  const title = sanitizeCaptureInlineText(rec.title, 500) || fallbackTitle || link;
  const author = sanitizeCaptureInlineText(rec.author, 300);
  const date = sanitizeCaptureInlineText(rec.date ?? rec.published, 100);
  const source = sanitizeCaptureInlineText(rec.source, 300);
  return {
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ...(date ? { date } : {}),
    ...(source ? { source } : {}),
    link,
  };
}

/**
 * Postel's Law priority parser: accepts finite numbers or numeric strings
 * (`"22.5"`, `"22.5%"`) in the `[0, 100]` percentile range.
 */
export function parseInboxPriority(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return clampPriority(raw);
  }
  if (typeof raw === "string") {
    const cleaned = raw.trim().replace(/%$/, "").trim();
    if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      if (Number.isFinite(n)) return clampPriority(n);
    }
  }
  return undefined;
}

/**
 * Postel's Law timestamp parser for `createdAt`: accepts epoch ms, epoch
 * seconds (`1e9..1e11`), or ISO-8601 strings (`"2026-12-01T15:30:00Z"`).
 */
export function parseInboxEpochMs(raw: unknown, fallbackMs = Date.now()): number {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw >= 1e9 && raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      return n >= 1e9 && n < 1e11 ? Math.round(n * 1000) : Math.round(n);
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallbackMs;
}

function isSupportedEnvelopeVersion(v: unknown): boolean {
  return v === 1 || v === "1" || v === "1.0" || v === "1.0.0" || v === "0.1.0";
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
  const trimmed = sanitizeCapturedMarkdown(selectionMarkdown);
  if (!trimmed) return "";
  if (/\{\{c\d+::/.test(trimmed)) return trimmed;
  const safeAnswer = trimmed.replace(/\}\}/g, "} }");
  const safeHint = clozeHint
    ? (sanitizeCaptureInlineText(clozeHint, 200) ?? "").replace(/\}\}/g, "").replace(/::/g, ":")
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
    const url = normalizeCaptureUrl(o.url ?? o.link);
    if (!url) return null;
    const title = sanitizeCaptureInlineText(o.title, 500) ?? url;
    const rawMd = cleanString(o.markdown ?? o.content ?? o.text, MAX_MARKDOWN_CHARS);
    const markdown =
      (rawMd ? sanitizeCapturedMarkdown(rawMd) : "") || `[${title}](${url})`;
    const priority = parseInboxPriority(o.priority) ?? 33;
    const concept = cleanConcept(o.concept);
    const rawFolder = cleanString(o.targetFolder ?? o.folder, 300)?.replace(/^\/+|\/+$/g, "");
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
    const parentUrl = normalizeCaptureUrl(o.parentUrl ?? o.url ?? o.link);
    const rawSel = cleanString(
      o.selectionMarkdown ?? o.selection ?? o.text ?? o.markdown,
      MAX_MARKDOWN_CHARS,
    );
    const selectionMarkdown = rawSel ? sanitizeCapturedMarkdown(rawSel) : "";
    if (!parentUrl || !selectionMarkdown) return null;
    const parentTitle = sanitizeCaptureInlineText(o.parentTitle ?? o.title, 500) ?? parentUrl;
    const clozeHint = sanitizeCaptureInlineText(o.clozeHint ?? o.hint, 200)?.replace(/\}\}/g, "");
    const priority = parseInboxPriority(o.priority);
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
    const url = normalizeCaptureUrl(o.url ?? o.link);
    if (!url) return null;
    const startRaw = parseMediaTimestamp(o.startSec ?? o.start) ?? 0;
    const stopRaw = parseMediaTimestamp(o.stopSec ?? o.stop) ?? startRaw + 30;
    const startSec = Math.max(0, Math.round(startRaw * 100) / 100);
    const stopSec = Math.max(startSec + 1, Math.round(stopRaw * 100) / 100);
    const title = sanitizeCaptureInlineText(o.title, 500) ?? url;
    const rawTranscript = cleanString(o.transcript ?? o.text, MAX_MARKDOWN_CHARS);
    const transcript = rawTranscript ? sanitizeCapturedMarkdown(rawTranscript) : undefined;
    const priority = parseInboxPriority(o.priority);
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
  if (!isSupportedEnvelopeVersion(rec.schemaVersion) || !Array.isArray(rec.items)) {
    return null;
  }
  const rawCleanedId = cleanString(rec.id, 160)?.replace(/[^a-zA-Z0-9_.-]/g, "_");
  const id = !rawCleanedId
    ? `cap_${Date.now()}`
    : rawCleanedId.startsWith("cap_")
      ? rawCleanedId
      : `cap_${rawCleanedId.slice(0, 156)}`;
  if (rawCleanedId && !rawCleanedId.startsWith("cap_")) {
    diagnostics.debug("inbox", `Normalized non-prefixed inbox envelope id to ${id}`);
  }
  if (rec.schemaVersion !== 1) {
    diagnostics.debug(
      "inbox",
      `Normalized inbox envelope ${id} schemaVersion from ${String(rec.schemaVersion)} to 1`,
    );
  }
  const rawCreated = rec.createdAt;
  const createdAt = parseInboxEpochMs(rawCreated);
  if (
    typeof rawCreated !== "number" ||
    !Number.isFinite(rawCreated) ||
    (rawCreated >= 1e9 && rawCreated < 1e11)
  ) {
    diagnostics.debug("inbox", `Normalized inbox envelope ${id} createdAt to UTC epoch ms`);
  }
  const slicedRawItems = rec.items.slice(0, MAX_ENVELOPE_ITEMS);
  const items: IrInboxItem[] = [];
  for (const rawItem of slicedRawItems) {
    const item = parseInboxItem(rawItem);
    if (item) items.push(item);
  }
  if (items.length < slicedRawItems.length) {
    diagnostics.warn(
      "inbox",
      `Inbox envelope ${id}: skipped ${slicedRawItems.length - items.length} invalid item(s)`,
    );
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

export interface ConsumeInboxOptions {
  /** Optional set of already-processed envelope IDs for idempotency across retries. */
  processedEnvelopeIds?: Set<string>;
}

export interface ConsumeInboxSummary {
  scannedFiles: number;
  importedItems: number;
  skippedFiles: number;
  failedFiles: number;
}

export async function consumeInboxFilesWithPort(
  fs: InboxFsPort,
  ingest: (envelope: IrInboxEnvelopeV1) => Promise<number>,
  opts?: ConsumeInboxOptions,
): Promise<ConsumeInboxSummary> {
  if (!(await fs.exists(INBOX_DIR_PATH))) {
    return { scannedFiles: 0, importedItems: 0, skippedFiles: 0, failedFiles: 0 };
  }
  const listed = await fs.list(INBOX_DIR_PATH);
  for (const f of listed.files) {
    if (f.endsWith(".json") && !SAFE_INBOX_FILE_RE.test(f)) {
      diagnostics.warn(
        "inbox",
        `Ignoring inbox file with non-conformant filename: ${f} (expected .ir/inbox/cap_*.json)`,
      );
    }
  }
  const jsonFiles = listed.files
    .filter((f) => SAFE_INBOX_FILE_RE.test(f))
    .sort()
    .slice(0, MAX_INBOX_FILES_PER_SCAN);
  if (jsonFiles.length === 0) {
    return { scannedFiles: 0, importedItems: 0, skippedFiles: 0, failedFiles: 0 };
  }
  let importedItems = 0;
  let skippedFiles = 0;
  let failedFiles = 0;
  const seenIds = opts?.processedEnvelopeIds;

  for (const filePath of jsonFiles) {
    try {
      if (typeof fs.stat === "function") {
        const st = await fs.stat(filePath);
        if (st && st.size > MAX_ENVELOPE_JSON_CHARS) {
          diagnostics.warn(
            "inbox",
            `Skipping oversized inbox file ${filePath} (${st.size} bytes > ${MAX_ENVELOPE_JSON_CHARS})`,
          );
          skippedFiles += 1;
          continue;
        }
      }
      const raw = await fs.read(filePath);
      const env = parseInboxEnvelope(raw);
      if (!env) {
        // Do NOT remove unparseable files: a browser or sync client may still
        // be mid-write (torn write), and deleting it would lose user data.
        diagnostics.warn("inbox", `Skipping unparseable or mid-write inbox file ${filePath}`);
        skippedFiles += 1;
        continue;
      }
      if (seenIds?.has(env.id)) {
        await fs.remove(filePath);
        skippedFiles += 1;
        continue;
      }
      importedItems += await ingest(env);
      seenIds?.add(env.id);
      await fs.remove(filePath);
    } catch {
      // Bulkhead per file: keep the file on disk for retry and continue scanning
      // the remaining files in the batch.
      failedFiles += 1;
    }
  }
  return {
    scannedFiles: jsonFiles.length,
    importedItems,
    skippedFiles,
    failedFiles,
  };
}
