/**
 * Browser capture inbox parser & normalizer (`<vault>/.ir/inbox/*.json` and
 * `obsidian://ir-capture?payload=...`, companion to `obsidian-ir-capture`, #138).
 *
 * Pure module: no Obsidian runtime dependency and zero network literals so the
 * zero-network bundle gate stays clean.
 */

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

function parseInboxItem(raw: unknown): IrInboxItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const kind = o.kind;

  if (kind === "topic") {
    const url = normalizeCaptureUrl(o.url);
    if (!url) return null;
    const title = cleanString(o.title, 500) ?? url;
    const markdown =
      cleanString(o.markdown, MAX_MARKDOWN_CHARS) ?? `[${title}](${url})`;
    const priority =
      typeof o.priority === "number" && Number.isFinite(o.priority)
        ? clampPriority(o.priority)
        : 33;
    const concept = cleanString(o.concept, 200);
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
    const selectionMarkdown = cleanString(o.selectionMarkdown, MAX_MARKDOWN_CHARS);
    if (!parentUrl || !selectionMarkdown) return null;
    const parentTitle = cleanString(o.parentTitle, 500) ?? parentUrl;
    const clozeHint = cleanString(o.clozeHint, 200);
    const priority =
      typeof o.priority === "number" && Number.isFinite(o.priority)
        ? clampPriority(o.priority)
        : undefined;
    const concept = cleanString(o.concept, 200);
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
    const transcript = cleanString(o.transcript, MAX_MARKDOWN_CHARS);
    const priority =
      typeof o.priority === "number" && Number.isFinite(o.priority)
        ? clampPriority(o.priority)
        : undefined;
    const concept = cleanString(o.concept, 200);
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
  if (typeof rawJson !== "string" || !rawJson.trim()) return null;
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
