/**
 * Pure timestamp-anchored incremental video & audio helpers (Phase 3, #69).
 *
 * No network APIs in this module. Youtube URL construction lives in
 * `youtube.ts` behind the zero-network gate allowlist (see
 * `scripts/check-zero-network.mjs`); loading happens in the browser
 * iframe only after explicit per-card approval.
 */

import type { DeviceId, ElementId, EventId } from "./ids";
import {
  clampPriority,
  newElement,
  type IrElement,
  type IrEvent,
  type MediaSelector,
  type PriorityPlacement,
  type ReadSchedule,
} from "./model";
import { IR_KEYS } from "../types";
import {
  canonicalYouTubeWatchUrl,
  isYouTubeHostRef,
  parseYouTubeVideoId,
} from "./youtube";

export type { MediaSelector } from "./model";

export const MEDIA_EXTENSIONS = [
  "mp4",
  "webm",
  "mp3",
  "m4a",
  "ogg",
  "wav",
] as const;

const MEDIA_PATH_RE = /\.(?:mp4|webm|mp3|m4a|ogg|wav)$/i;
const VIDEO_PATH_RE = /\.(?:mp4|webm)$/i;
// Avoid literal banned scheme tokens in main.js (see scripts/check-zero-network.mjs).
const EXTERNAL_URI_RE = /^https?:/i;

export function isMediaPath(path: string): boolean {
  return MEDIA_PATH_RE.test(path.trim());
}

export function isMediaExtension(ext: string): boolean {
  const clean = ext.trim().replace(/^\./, "").toLowerCase();
  return (MEDIA_EXTENSIONS as readonly string[]).includes(clean);
}

export function isVideoPath(pathOrUrl: string): boolean {
  const stripped = pathOrUrl.split(/[?#]/)[0] ?? pathOrUrl;
  return VIDEO_PATH_RE.test(stripped.trim());
}

export function isExternalMediaRef(pathOrUrl: string): boolean {
  return EXTERNAL_URI_RE.test(pathOrUrl.trim());
}

export function formatMediaTimestamp(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad2 = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${pad2(mins)}:${pad2(secs)}`;
  }
  return `${mins}:${pad2(secs)}`;
}

export function parseMediaTimestamp(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }
  const parts = trimmed.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  let total = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]!.trim();
    if (!/^\d+(?:\.\d+)?$/.test(p)) return null;
    const n = Number(p);
    if (!Number.isFinite(n) || n < 0) return null;
    if (i > 0 && n >= 60) return null;
    total = total * 60 + n;
  }
  return total;
}

export function normalizeMediaSelector(sel: MediaSelector): MediaSelector {
  const startSec =
    Number.isFinite(sel.startSec) && sel.startSec > 0
      ? Math.round(sel.startSec * 100) / 100
      : 0;
  const stopSec =
    sel.stopSec !== undefined &&
    Number.isFinite(sel.stopSec) &&
    sel.stopSec > startSec
      ? Math.round(sel.stopSec * 100) / 100
      : undefined;
  const rawResume =
    Number.isFinite(sel.resumeSec) && sel.resumeSec >= 0
      ? Math.round(sel.resumeSec * 100) / 100
      : startSec;
  const resumeSec = Math.max(
    startSec,
    stopSec !== undefined ? Math.min(stopSec, rawResume) : rawResume,
  );
  return {
    mediaPathOrUrl: sel.mediaPathOrUrl.trim(),
    startSec,
    ...(stopSec !== undefined ? { stopSec } : {}),
    resumeSec,
  };
}

export function resolveClipBounds(opts: {
  currentTimeSec: number;
  draftStartSec: number | null;
  draftStopSec: number | null;
  parentMedia: MediaSelector;
}): { startSec: number; stopSec: number } | null {
  const { currentTimeSec, draftStartSec, draftStopSec, parentMedia } = opts;
  const startCandidate =
    draftStartSec !== null && Number.isFinite(draftStartSec) && draftStartSec >= 0
      ? draftStartSec
      : parentMedia.resumeSec;
  const stopCandidate =
    draftStopSec !== null && Number.isFinite(draftStopSec) && draftStopSec >= 0
      ? draftStopSec
      : currentTimeSec;
  if (!Number.isFinite(startCandidate) || !Number.isFinite(stopCandidate)) {
    return null;
  }
  const startSec = Math.max(
    parentMedia.startSec,
    Math.round(startCandidate * 100) / 100,
  );
  const maxStop =
    parentMedia.stopSec !== undefined
      ? Math.min(parentMedia.stopSec, stopCandidate)
      : stopCandidate;
  const stopSec = Math.round(maxStop * 100) / 100;
  if (stopSec <= startSec) return null;
  return { startSec, stopSec };
}

/**
 * Strict descriptor validation. A note carrying any media key has
 * declared intent to be a media topic, so a malformed descriptor is an
 * error the caller must surface — never a silent fall-through to a text
 * topic with the wrong type. `ir-type` alongside a media key is the
 * same class of conflict: the type is decided by the descriptor alone.
 */
export type MediaDescriptorValidation =
  | { kind: "absent" }
  | { kind: "valid"; media: MediaSelector; priority?: number }
  | { kind: "invalid"; reason: string };

const MEDIA_ALIAS_KEYS = ["ir-media", "media", "video", "audio"] as const;
const MEDIA_TIMESTAMP_KEYS = [
  "media-start",
  "ir-media-start",
  "media-stop",
  "ir-media-stop",
  "media-resume",
  "ir-media-resume",
] as const;

/** True when frontmatter carries any media-descriptor key (valid or not). */
export function hasMediaDescriptorKeys(
  frontmatter: Record<string, unknown> | null | undefined,
): boolean {
  if (!frontmatter) return false;
  return MEDIA_ALIAS_KEYS.some((key) => frontmatter[key] !== undefined);
}

export function validateMediaDescriptorFrontmatter(
  frontmatter: Record<string, unknown> | null | undefined,
): MediaDescriptorValidation {
  if (!frontmatter) return { kind: "absent" };
  const presentAliases = MEDIA_ALIAS_KEYS.filter(
    (key) => frontmatter[key] !== undefined,
  );
  if (presentAliases.length === 0) return { kind: "absent" };

  const invalid = (reason: string): MediaDescriptorValidation => ({
    kind: "invalid",
    reason,
  });

  if (frontmatter[IR_KEYS.type] !== undefined) {
    return invalid(
      `"${IR_KEYS.type}" cannot be combined with a media reference; remove "${IR_KEYS.type}" (the media reference alone decides the topic type)`,
    );
  }

  const refs: string[] = [];
  for (const key of presentAliases) {
    const value = frontmatter[key];
    if (typeof value !== "string" || !value.trim()) {
      return invalid(`"${key}" must be a single URL or vault path`);
    }
    refs.push(value.trim());
  }
  if (new Set(refs).size > 1) {
    return invalid(`conflicting media references (${presentAliases.join(", ")})`);
  }
  let mediaRef = refs[0]!;

  let priority: number | undefined;
  if (frontmatter[IR_KEYS.priority] !== undefined) {
    const raw = frontmatter[IR_KEYS.priority];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return invalid(`"${IR_KEYS.priority}" must be a number`);
    }
    priority = raw;
  }

  for (const key of MEDIA_TIMESTAMP_KEYS) {
    if (
      frontmatter[key] !== undefined &&
      parseMediaTimestamp(frontmatter[key]) === null
    ) {
      return invalid(`"${key}" is not a valid timestamp`);
    }
  }
  const startSec =
    parseMediaTimestamp(frontmatter["media-start"] ?? frontmatter["ir-media-start"]) ??
    0;
  const stopParsed = parseMediaTimestamp(
    frontmatter["media-stop"] ?? frontmatter["ir-media-stop"],
  );
  if (stopParsed !== null && stopParsed <= startSec) {
    return invalid(`"media-stop" must be after "media-start"`);
  }
  const resumeParsed = parseMediaTimestamp(
    frontmatter["media-resume"] ?? frontmatter["ir-media-resume"],
  );

  if (isYouTubeHostRef(mediaRef)) {
    const videoId = parseYouTubeVideoId(mediaRef);
    if (!videoId) {
      return invalid("YouTube media reference must contain exactly one video ID");
    }
    // Canonical form keeps sibling clips from different URL spellings on
    // one timeline (clip grouping matches on the exact stored string).
    mediaRef = canonicalYouTubeWatchUrl(videoId);
  }

  return {
    kind: "valid",
    media: normalizeMediaSelector({
      mediaPathOrUrl: mediaRef,
      startSec,
      ...(stopParsed !== null ? { stopSec: stopParsed } : {}),
      resumeSec: resumeParsed ?? startSec,
    }),
    ...(priority !== undefined ? { priority } : {}),
  };
}

/**
 * Live topic already anchored to this exact media reference, if any.
 * Dismissed topics and clip extracts deliberately do not count: the
 * clipboard import guard uses this to avoid duplicate topics while
 * still allowing re-import after dismissal and further clips.
 */
export function findLiveMediaTopicByUrl(
  elements: Iterable<IrElement>,
  mediaPathOrUrl: string,
): IrElement | null {
  for (const el of elements) {
    if (
      el.type === "topic" &&
      !el.dismissed &&
      el.anchor?.media?.mediaPathOrUrl === mediaPathOrUrl
    ) {
      return el;
    }
  }
  return null;
}

/** Explicit priority (panel/envelope/bulk) > frontmatter > default. */
export function resolveMediaDescriptorPriority(
  explicit: number | undefined,
  descriptorPriority: number | undefined,
  defaultPriority: number,
): number {
  return clampPriority(explicit ?? descriptorPriority ?? defaultPriority);
}

export type YouTubeTopicImportOutcome =
  | "created"
  | "duplicate"
  | "in-flight"
  | "invalid"
  | "not-marked";

export async function commitYouTubeTopicImport(opts: {
  videoId: string;
  canonicalUrl: string;
  priority: number;
  inFlightUrls: Set<string>;
  loadElements: () => Promise<Iterable<IrElement>>;
  createAndMarkNote: (args: {
    videoId: string;
    canonicalUrl: string;
    priority: number;
    media: MediaSelector;
    descriptorPriority?: number;
  }) => Promise<boolean>;
  onDuplicate?: (existing: IrElement) => void;
  onInvalid?: (reason: string) => void;
}): Promise<YouTubeTopicImportOutcome> {
  if (opts.inFlightUrls.has(opts.canonicalUrl)) {
    return "in-flight";
  }
  opts.inFlightUrls.add(opts.canonicalUrl);
  try {
    const validation = validateMediaDescriptorFrontmatter({
      "ir-media": opts.canonicalUrl,
      [IR_KEYS.priority]: opts.priority,
    });
    if (validation.kind !== "valid") {
      opts.onInvalid?.(
        validation.kind === "invalid" ? validation.reason : "invalid YouTube topic",
      );
      return "invalid";
    }
    const elements = await opts.loadElements();
    const existing = findLiveMediaTopicByUrl(elements, opts.canonicalUrl);
    if (existing) {
      opts.onDuplicate?.(existing);
      return "duplicate";
    }
    const marked = await opts.createAndMarkNote({
      videoId: opts.videoId,
      canonicalUrl: opts.canonicalUrl,
      priority: opts.priority,
      media: validation.media,
      descriptorPriority: validation.priority,
    });
    return marked ? "created" : "not-marked";
  } finally {
    opts.inFlightUrls.delete(opts.canonicalUrl);
  }
}

export function parseMediaDescriptorFrontmatter(
  frontmatter: Record<string, unknown> | null | undefined,
): MediaSelector | null {
  const validation = validateMediaDescriptorFrontmatter(frontmatter);
  return validation.kind === "valid" ? validation.media : null;
}

export function mediaStemLabel(mediaPathOrUrl: string): string {
  const clean = (mediaPathOrUrl.split(/[?#]/)[0] ?? mediaPathOrUrl).trim();
  const base = clean.split("/").pop() || clean;
  return base.replace(MEDIA_PATH_RE, "") || base;
}

/**
 * Label stem for a media element: the descriptor note's own name when
 * there is one (a youtube watch URL would otherwise label every topic
 * "watch"), otherwise the media file stem.
 */
function sourceLabelStem(sourcePathOrUrl: string): string {
  return mediaStemLabel(sourcePathOrUrl).replace(/\.md$/i, "");
}

export function formatMediaClipRangeLabel(media: MediaSelector): string {
  const start = formatMediaTimestamp(media.startSec);
  if (media.stopSec !== undefined) {
    return `${start}–${formatMediaTimestamp(media.stopSec)}`;
  }
  return `${start}+`;
}

export function buildMediaTopicEvent(input: {
  mediaPathOrUrl: string;
  notePath?: string;
  startSec?: number;
  stopSec?: number;
  elementId: ElementId;
  eventId: EventId;
  device: DeviceId;
  lamport: number;
  now: number;
  priority: number;
  schedule: ReadSchedule;
  placement?: PriorityPlacement;
}): IrEvent {
  const media = normalizeMediaSelector({
    mediaPathOrUrl: input.mediaPathOrUrl,
    startSec: input.startSec ?? 0,
    ...(input.stopSec !== undefined ? { stopSec: input.stopSec } : {}),
    resumeSec: input.startSec ?? 0,
  });
  const sourcePath = input.notePath ?? media.mediaPathOrUrl;
  const element: IrElement = {
    ...newElement({
      id: input.elementId,
      type: "topic",
      priority: clampPriority(input.priority),
      notePath: input.notePath,
      text: `${sourceLabelStem(sourcePath)} [${formatMediaClipRangeLabel(media)}]`,
      anchor: {
        sourcePath,
        quote: { exact: "", prefix: "", suffix: "" },
        media,
      },
      now: input.now,
    }),
    schedule: input.schedule,
  };
  return {
    id: input.eventId,
    ts: input.now,
    lamport: input.lamport,
    device: input.device,
    kind: "element-created",
    target: input.elementId,
    payload: {
      element,
      ...(input.placement ? { placement: input.placement } : {}),
    },
  };
}

export function buildMediaExtractEvent(input: {
  sourcePath: string;
  mediaPathOrUrl: string;
  startSec: number;
  stopSec: number;
  note?: string;
  parentId: ElementId;
  priority: number;
  elementId: ElementId;
  eventId: EventId;
  device: DeviceId;
  lamport: number;
  now: number;
  schedule: ReadSchedule;
  placement?: PriorityPlacement;
}): IrEvent {
  const media = normalizeMediaSelector({
    mediaPathOrUrl: input.mediaPathOrUrl,
    startSec: input.startSec,
    stopSec: input.stopSec,
    resumeSec: input.startSec,
  });
  const rangeStr = formatMediaClipRangeLabel(media);
  const stem = sourceLabelStem(input.sourcePath || media.mediaPathOrUrl);
  const noteTrimmed = input.note?.trim() ?? "";
  const text = noteTrimmed
    ? `${noteTrimmed}\n\n_(Clip: ${stem} [${rangeStr}])_`
    : `${stem} [${rangeStr}]`;

  const element: IrElement = {
    ...newElement({
      id: input.elementId,
      type: "extract",
      priority: clampPriority(input.priority),
      parentId: input.parentId,
      text,
      anchor: {
        sourcePath: input.sourcePath,
        quote: { exact: rangeStr, prefix: "", suffix: "" },
        media,
      },
      now: input.now,
    }),
    schedule: input.schedule,
  };
  return {
    id: input.eventId,
    ts: input.now,
    lamport: input.lamport,
    device: input.device,
    kind: "element-created",
    target: input.elementId,
    payload: {
      element,
      ...(input.placement ? { placement: input.placement } : {}),
    },
  };
}

export function buildMediaResumedEvent(input: {
  elementId: ElementId;
  resumeSec: number;
  eventId: EventId;
  device: DeviceId;
  lamport: number;
  now: number;
}): IrEvent {
  return {
    id: input.eventId,
    ts: input.now,
    lamport: input.lamport,
    device: input.device,
    kind: "media-resumed",
    target: input.elementId,
    payload: {
      resumeSec: Math.max(0, Math.round(input.resumeSec * 100) / 100),
    },
  };
}
