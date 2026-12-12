/**
 * Pure youtube URL handling for media-descriptor notes.
 *
 * A descriptor note stores one canonical watch URL (see media.ts); the
 * 11-character video ID is the only part of a user-supplied URL that ever
 * reaches an embed `src`, so a crafted URL cannot steer the iframe to a
 * different host, path, or playlist. Parsing is allowlist-only: known
 * youtube hosts and known path shapes, nothing else.
 */

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const SHORT_HOST_RE = /^(www\.)?youtu\.be$/;

function parseHttpUrl(ref: string): URL | null {
  try {
    const url = new URL(ref.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function idFromPathSegment(segment: string | undefined): string | null {
  if (!segment) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return null;
    }
  })();
  return decoded !== null && VIDEO_ID_RE.test(decoded) ? decoded : null;
}

/** True when the ref points at a youtube host, even if no valid ID parses. */
export function isYouTubeHostRef(ref: string): boolean {
  const url = parseHttpUrl(ref);
  if (!url) return false;
  return YOUTUBE_HOSTS.has(url.hostname) || SHORT_HOST_RE.test(url.hostname);
}

/**
 * Extract the single video ID from a youtube URL, or null. Accepts watch,
 * youtu.be, shorts, live, embed, and legacy /v/ forms. Playlist-only and
 * otherwise ID-less URLs return null: one descriptor note is one video.
 */
export function parseYouTubeVideoId(ref: string): string | null {
  const url = parseHttpUrl(ref);
  if (!url) return null;
  const segments = url.pathname.split("/").filter((s) => s.length > 0);

  if (SHORT_HOST_RE.test(url.hostname)) {
    return idFromPathSegment(segments[0]);
  }
  if (!YOUTUBE_HOSTS.has(url.hostname)) return null;

  if (segments[0] === "watch") {
    const v = url.searchParams.get("v");
    return v !== null && VIDEO_ID_RE.test(v) ? v : null;
  }
  if (
    segments[0] === "shorts" ||
    segments[0] === "live" ||
    segments[0] === "embed" ||
    segments[0] === "v"
  ) {
    return segments.length === 2 ? idFromPathSegment(segments[1]) : null;
  }
  return null;
}

/**
 * First youtube video ID found in copied text: the whole text trimmed,
 * then whitespace-separated tokens with surrounding punctuation stripped.
 * Deterministic first-match so a clipboard containing prose plus a link
 * imports that link; text without any parseable youtube URL returns null.
 */
export function findYouTubeVideoIdInText(text: string): string | null {
  const whole = parseYouTubeVideoId(text.trim());
  if (whole) return whole;
  for (const token of text.split(/\s+/)) {
    const cleaned = token.replace(/^[<("'\[]+/, "").replace(/[<>"')\]]+$/, "");
    const id = parseYouTubeVideoId(cleaned);
    if (id) return id;
  }
  return null;
}

/** Canonical stored form for a youtube media reference. */
export function canonicalYouTubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

/**
 * Embed URL handed to the iframe. Built only from a validated ID and the
 * fixed nocookie host — never from the raw user-supplied URL.
 * `enablejsapi=1` is what makes the player answer postMessage commands
 * and volunteer position updates; without it the embed is opaque.
 */
export function buildYouTubeEmbedUrl(
  videoId: string,
  opts?: { startSec?: number },
): string {
  const start =
    opts?.startSec !== undefined &&
    Number.isFinite(opts.startSec) &&
    opts.startSec > 0
      ? `&start=${Math.round(opts.startSec)}`
      : "";
  return `https://www.youtube-nocookie.com/embed/${videoId}?enablejsapi=1${start}`;
}

export function buildYouTubeIframeAttrs(
  videoId: string,
  opts?: { startSec?: number },
): {
  src: string;
  title: string;
  allow: string;
  sandbox: string;
  referrerpolicy: string;
} {
  return {
    src: buildYouTubeEmbedUrl(videoId, opts),
    title: "YouTube video",
    allow: "autoplay; encrypted-media; picture-in-picture; fullscreen",
    sandbox: "allow-scripts allow-same-origin allow-presentation",
    referrerpolicy: "strict-origin-when-cross-origin",
  };
}

/**
 * Remove standalone youtube embed/bare-URL lines from markdown. Used when
 * rendering a media topic's body in review: the plugin's own player is
 * the only youtube surface on the card, and a body embed would both
 * duplicate it and load youtube before the consent click. Inline links
 * inside a sentence are left alone.
 */
export function removeYouTubeEmbedLines(markdown: string): string {
  return markdown
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      const embed = trimmed.match(/^!\[[^\]]*\]\(\s*(\S+?)(?:\s+["'][^"']*["'])?\s*\)$/);
      const candidate = embed ? embed[1]! : trimmed;
      return parseYouTubeVideoId(candidate) === null;
    })
    .join("\n");
}
