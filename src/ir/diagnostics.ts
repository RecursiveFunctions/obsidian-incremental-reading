/**
 * Bug-reporting diagnostics: an in-memory ring buffer, pure Markdown report
 * builder, and GitHub Issue Form URL pre-filler. No Obsidian import, so tests
 * can exercise the ring, metadata diffing, fault isolation, and URL assembly
 * without the app.
 *
 * Design & robustness invariants:
 * - The ring always records `error` and `warn` entries; verbose `debug`/`info`
 *   traces are recorded only while `enabled` is true (default off).
 * - Bulkhead: up to MAX_RESERVED_ERROR_SLOTS `error` entries are protected from
 *   eviction by `debug`/`info` floods when verbose logging is active.
 * - Sanitization: control/ANSI sequences, lone UTF-16 surrogates, credentials,
 *   URL userinfo, and OS home-directory usernames are scrubbed on ingest.
 * - Fault isolation: cyclic/deep/corrupt settings objects never throw during
 *   report generation, and URL assembly enforces MAX_ISSUE_URL_CHARS while
 *   prioritizing recent `error`/`warn` entries ahead of trailing debug lines.
 */

export type DiagnosticLevel = "debug" | "info" | "action" | "warn" | "error";
export type DiagnosticOrigin = "plugin" | "external";

export interface DiagnosticEntry {
  ts: number;
  level: DiagnosticLevel;
  tag: string;
  message: string;
  origin?: DiagnosticOrigin;
}

/** Hard cap on retained entries (~small: strings are truncated too). */
export const MAX_ENTRIES = 500;
/** Error slots protected from eviction by verbose debug/info or action floods. */
export const MAX_RESERVED_ERROR_SLOTS = 100;
/** Action breadcrumb slots protected from eviction by verbose debug/info floods. */
export const MAX_RESERVED_ACTION_SLOTS = 80;
/** Cap on retained third-party console/window entries so external plugin spam cannot flood the ring. */
export const MAX_EXTERNAL_ENTRIES = 40;
/** Tighter per-entry cap for external console dumps (e.g. BRAT JSON errors). */
export const MAX_EXTERNAL_MESSAGE_CHARS = 320;
/** Per-entry message cap so one stack trace can't evict the whole ring. */
export const MAX_MESSAGE_CHARS = 900;
/** Entries considered for a bug report (newest). */
export const MAX_REPORT_ENTRIES = 200;
/**
 * Conservative ceiling on the assembled GitHub new-issue URL so browsers and
 * GitHub's HTTP front-end never reject navigation with `414 URI Too Long`.
 */
export const MAX_ISSUE_URL_CHARS = 6500;

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_SETTING_DEPTH = 8;
const MAX_BREADCRUMB_FIELDS = 16;

const FORBIDDEN_BREADCRUMB_KEYS = new Set([
  "answer",
  "author",
  "authors",
  "basename",
  "body",
  "citekey",
  "clipboard",
  "content",
  "doi",
  "file",
  "filename",
  "filepath",
  "folder",
  "hint",
  "href",
  "html",
  "link",
  "markdown",
  "mediaid",
  "mediapath",
  "mediapathorurl",
  "name",
  "note",
  "notepath",
  "path",
  "prompt",
  "quote",
  "raw",
  "selectedtext",
  "selection",
  "sourcepath",
  "targetfolder",
  "targetpath",
  "text",
  "title",
  "uri",
  "url",
  "vault",
  "vaultname",
  "videoid",
]);

const CANONICAL_BREADCRUMB_KEY_ORDER: ReadonlyArray<string> = [
  "id",
  "action",
  "surface",
  "view",
  "mode",
  "phase",
  "kind",
  "format",
  "scope",
  "scheduler",
  "scale",
  "grade",
  "outcome",
  "reason",
];

const CANONICAL_KEY_RANK = new Map<string, number>(
  CANONICAL_BREADCRUMB_KEY_ORDER.map((k, idx) => [k, idx]),
);

export type ActionFieldValue = string | number | boolean | null | undefined;
export type ActionFields = Readonly<Record<string, ActionFieldValue>>;

export interface SelectionDiagnosticInput {
  surface?: string;
  stage?: string;
  fallback?: string;
  noSelectionReason?: string;
}

export interface SelectionDiagnosticCounters {
  bySurface: Record<string, number>;
  byStage: Record<string, number>;
  byFallback: Record<string, number>;
  byNoSelectionReason: Record<string, number>;
}

const MAX_SELECTION_COUNTER_KEYS = 64;

const SAFE_EVENT_NAME_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const SAFE_COARSE_TOKEN_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const INTERNAL_OPAQUE_ID_PREFIX_RE = /^(?:el|ev|cap|dev)[_-]|^sm-media-/;
const CONTENT_FILE_EXT_PATTERN =
  "(?:md|pdf|epub|x?html?|mp[34]|m4a|ogg|wav|webm|png|jpe?g|gif|webp|svg|avif)";
const QUOTED_CONTENT_FILE_RE = new RegExp(
  `(["'\`])[^"'\`\\r\\n]{1,160}?\\.${CONTENT_FILE_EXT_PATTERN}\\1`,
  "gi",
);
const SLASHED_CONTENT_PATH_RE = new RegExp(
  `(?:\\b[A-Za-z0-9_.-]+[/\\\\])+(?:[^/\\\\|"'\`:;<>\\r\\n]{1,120}?)\\.${CONTENT_FILE_EXT_PATTERN}\\b`,
  "gi",
);
const STANDALONE_CONTENT_FILE_RE = new RegExp(
  `(?<!:\\/\\/)\\b(?!obsidian\\.md\\b)[A-Za-z0-9_.-]+\\.${CONTENT_FILE_EXT_PATTERN}\\b`,
  "gi",
);
const REDACTED_SETTING_STRING_KEYS = new Set([
  "extractFolder",
  "ankiDeckName",
  "spanSeparatorCustom",
]);

/**
 * Strip ANSI terminal CSI escapes, non-whitespace ASCII control bytes, and
 * unpaired UTF-16 surrogates so diagnostic strings cannot trigger HTTP 400s
 * or malformed URI errors downstream.
 */
export function sanitizeControlAndSurrogates(text: string): string {
  const noAnsi = text
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");

  let out = "";
  for (let i = 0; i < noAnsi.length; i++) {
    const code = noAnsi.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < noAnsi.length ? noAnsi.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += noAnsi[i] + noAnsi[i + 1];
        i++;
      } else {
        out += "\uFFFD";
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += "\uFFFD";
    } else {
      out += noAnsi[i];
    }
  }
  return out;
}

/**
 * Scrub common credential / token patterns (Bearer tokens, GitHub PATs, API
 * keys, URL basic-auth userinfo, query-string secrets) and OS home-directory
 * usernames so a shared bug report never leaks secrets or local OS usernames.
 */
export function redactSecrets(text: string): string {
  return sanitizeControlAndSurrogates(text)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]")
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g,
      "[REDACTED]",
    )
    .replace(/\bobsidian:\/\/[^\s"'`<>|)]+/gi, "obsidian://[REDACTED]")
    .replace(/\b(el|ev)_mig_[0-9a-fA-F_]+\b/g, "$1_mig_[REDACTED]")
    .replace(/\{\{c\d+:(?::|=)[\s\S]*?\}\}/g, "{{cloze:[REDACTED]}}")
    .replace(/\[\[[^\r\n\]]+\]\]/g, "[[REDACTED]]")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+:[^/\s@]+)@/gi, "$1[REDACTED]@")
    .replace(
      /([?&](?:token|access_token|api_key|apikey|secret|password|auth|sig|signature)=)[^&\s#]+/gi,
      "$1[REDACTED]",
    )
    .replace(/(\/(?:Users|home)\/)(?!Shared\/)([^/\s"'`:;<>|]+)(?=\/)/g, "$1[REDACTED]")
    .replace(/(\b[A-Za-z]:[\\/]Users[\\/])(?!Public[\\/])([^\\/\s"'`:;<>|]+)(?=[\\/])/gi, "$1[REDACTED]")
    .replace(QUOTED_CONTENT_FILE_RE, "$1[REDACTED_FILE]$1")
    .replace(SLASHED_CONTENT_PATH_RE, "[REDACTED_FILE]")
    .replace(STANDALONE_CONTENT_FILE_RE, "[REDACTED_FILE]");
}

function sanitizeActionFieldValue(value: ActionFieldValue): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "nonfinite";
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
  }
  if (typeof value !== "string") return "[REDACTED]";
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!SAFE_COARSE_TOKEN_RE.test(trimmed) || INTERNAL_OPAQUE_ID_PREFIX_RE.test(trimmed)) {
    return "[REDACTED]";
  }
  return trimmed;
}

export function formatActionBreadcrumb(event: string, fields?: ActionFields): string {
  const cleanEventRaw = typeof event === "string" ? event.trim().toLowerCase() : "";
  const safeEvent =
    SAFE_EVENT_NAME_RE.test(cleanEventRaw) && !STANDALONE_CONTENT_FILE_RE.test(cleanEventRaw)
      ? cleanEventRaw
      : "invalid.event";
  STANDALONE_CONTENT_FILE_RE.lastIndex = 0;

  if (!fields || typeof fields !== "object") return safeEvent;

  const candidateKeys = Object.keys(fields).filter((k) => {
    if (FORBIDDEN_OBJECT_KEYS.has(k)) return false;
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(k)) return false;
    if (FORBIDDEN_BREADCRUMB_KEYS.has(k.toLowerCase())) return false;
    return fields[k] !== undefined && fields[k] !== null;
  });

  candidateKeys.sort((a, b) => {
    const ra = CANONICAL_KEY_RANK.get(a);
    const rb = CANONICAL_KEY_RANK.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  const parts: string[] = [safeEvent];
  for (const key of candidateKeys.slice(0, MAX_BREADCRUMB_FIELDS)) {
    const formattedVal = sanitizeActionFieldValue(fields[key]);
    if (formattedVal !== null) {
      parts.push(`${key}=${formattedVal}`);
    }
  }
  return parts.join(" ");
}

export function redactSettingsForBugReport<T extends Record<string, unknown>>(
  current: T,
  defaults: Record<string, unknown>,
): T {
  if (!current || typeof current !== "object") return current;
  const out = { ...current } as Record<string, unknown>;
  for (const key of REDACTED_SETTING_STRING_KEYS) {
    const val = out[key];
    if (typeof val === "string" && val !== "" && val !== defaults?.[key]) {
      out[key] = "(custom)";
    }
  }
  return out as T;
}

export function truncateMessage(text: string, max = MAX_MESSAGE_CHARS): string {
  const clean = redactSecrets(text);
  if (max <= 0) return "";
  if (clean.length <= max) return clean;
  if (max === 1) return "…";
  let cut = max - 1;
  const hi = clean.charCodeAt(cut - 1);
  const lo = clean.charCodeAt(cut);
  if (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff) {
    cut--;
  }
  return clean.slice(0, cut) + "…";
}

function sanitizeSelectionCounterKey(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    FORBIDDEN_OBJECT_KEYS.has(trimmed) ||
    !SAFE_COARSE_TOKEN_RE.test(trimmed) ||
    INTERNAL_OPAQUE_ID_PREFIX_RE.test(trimmed)
  ) {
    return "redacted";
  }
  return trimmed;
}

function incrementCounter(bucket: Record<string, number>, raw: string | undefined): void {
  const key = sanitizeSelectionCounterKey(raw);
  if (!key) return;
  if (Object.prototype.hasOwnProperty.call(bucket, key)) {
    bucket[key] = (bucket[key] ?? 0) + 1;
    return;
  }
  if (Object.keys(bucket).length >= MAX_SELECTION_COUNTER_KEYS) {
    bucket["other"] = (bucket["other"] ?? 0) + 1;
    return;
  }
  bucket[key] = 1;
}

export class DiagnosticRing {
  private entries: DiagnosticEntry[] = [];
  private selectionBySurface: Record<string, number> = {};
  private selectionByStage: Record<string, number> = {};
  private selectionByFallback: Record<string, number> = {};
  private selectionByNoSelectionReason: Record<string, number> = {};
  /** Verbose (debug/info) tracing; action breadcrumbs, warnings, and errors are recorded regardless. */
  enabled = false;

  push(
    level: DiagnosticLevel,
    tag: string,
    message: string,
    ts = Date.now(),
    origin: DiagnosticOrigin = "plugin",
  ): void {
    if ((level === "debug" || level === "info") && !this.enabled) return;
    const safeTs = Number.isFinite(ts) ? ts : Date.now();
    const maxChars = origin === "external" ? MAX_EXTERNAL_MESSAGE_CHARS : MAX_MESSAGE_CHARS;
    const rawMsg = origin === "external" ? redactConsoleUrls(message) : message;
    this.entries.push({
      ts: safeTs,
      level,
      tag: truncateMessage(tag || "ir", 48),
      message: truncateMessage(rawMsg, maxChars),
      ...(origin === "external" ? { origin } : {}),
    });
    if (origin === "external") {
      let extCount = 0;
      let firstExtIdx = -1;
      for (let i = 0; i < this.entries.length; i++) {
        if (this.entries[i]!.origin === "external") {
          extCount++;
          if (firstExtIdx === -1) firstExtIdx = i;
        }
      }
      if (extCount > MAX_EXTERNAL_ENTRIES && firstExtIdx !== -1) {
        this.entries.splice(firstExtIdx, 1);
      }
    }
    while (this.entries.length > MAX_ENTRIES) {
      const evictIdx = this.pickEvictionIndex();
      this.entries.splice(evictIdx, 1);
    }
  }

  private pickEvictionIndex(): number {
    const head = this.entries[0];
    if (!head) return 0;

    let pluginErrorCount = 0;
    let actionCount = 0;
    for (const e of this.entries) {
      if (e.level === "error" && e.origin !== "external") pluginErrorCount++;
      else if (e.level === "action") actionCount++;
    }

    const headProtectedError =
      head.level === "error" &&
      head.origin !== "external" &&
      pluginErrorCount <= MAX_RESERVED_ERROR_SLOTS;
    const headProtectedAction =
      head.level === "action" && actionCount <= MAX_RESERVED_ACTION_SLOTS;

    if (headProtectedError || headProtectedAction) {
      const verboseIdx = this.entries.findIndex(
        (e) => e.level === "debug" || e.level === "info",
      );
      if (verboseIdx !== -1) return verboseIdx;
    }

    if (headProtectedError) {
      const externalIdx = this.entries.findIndex((e) => e.origin === "external");
      if (externalIdx !== -1) return externalIdx;
      const nonErrorIdx = this.entries.findIndex(
        (e) => e.level !== "error" || e.origin === "external",
      );
      if (nonErrorIdx !== -1) return nonErrorIdx;
    }

    return 0;
  }

  action(tag: string, event: string, fields?: ActionFields, ts?: number): void {
    try {
      const cleanTag = sanitizeActionFieldValue(tag) ?? "action";
      this.push("action", cleanTag, formatActionBreadcrumb(event, fields), ts, "plugin");
    } catch {
      // Diagnostics must never interrupt user actions.
    }
  }

  insertActionAfter(
    anchor: DiagnosticEntry | undefined,
    tag: string,
    event: string,
    fields?: ActionFields,
    ts = Date.now(),
  ): void {
    try {
      const cleanTag = sanitizeActionFieldValue(tag) ?? "action";
      const safeTs = Number.isFinite(ts) ? ts : Date.now();
      const entry: DiagnosticEntry = {
        ts: safeTs,
        level: "action",
        tag: truncateMessage(cleanTag || "action", 48),
        message: truncateMessage(formatActionBreadcrumb(event, fields), MAX_MESSAGE_CHARS),
      };
      const anchorIdx = anchor ? this.entries.lastIndexOf(anchor) : -1;
      const insertIdx = anchor ? (anchorIdx === -1 ? 0 : anchorIdx + 1) : 0;
      this.entries.splice(insertIdx, 0, entry);
      while (this.entries.length > MAX_ENTRIES) {
        const evictIdx = this.pickEvictionIndex();
        this.entries.splice(evictIdx, 1);
      }
    } catch {
      // Diagnostics must never interrupt user actions.
    }
  }

  debug(tag: string, message: string): void {
    this.push("debug", tag, message);
  }

  info(tag: string, message: string): void {
    this.push("info", tag, message);
  }

  warn(tag: string, message: string): void {
    this.push("warn", tag, message);
  }

  error(tag: string, message: string): void {
    this.push("error", tag, message);
  }

  /** Snapshot, oldest first. */
  snapshot(): DiagnosticEntry[] {
    return [...this.entries];
  }

  count(): number {
    return this.entries.length;
  }

  recordSelection(event: SelectionDiagnosticInput): void {
    try {
      if (!event || typeof event !== "object") return;
      incrementCounter(this.selectionBySurface, event.surface);
      incrementCounter(this.selectionByStage, event.stage);
      incrementCounter(this.selectionByFallback, event.fallback);
      incrementCounter(this.selectionByNoSelectionReason, event.noSelectionReason);
    } catch {
      // Diagnostics must never interrupt user actions.
    }
  }

  selectionCounters(): SelectionDiagnosticCounters {
    return {
      bySurface: { ...this.selectionBySurface },
      byStage: { ...this.selectionByStage },
      byFallback: { ...this.selectionByFallback },
      byNoSelectionReason: { ...this.selectionByNoSelectionReason },
    };
  }

  clear(): void {
    this.entries = [];
    this.selectionBySurface = {};
    this.selectionByStage = {};
    this.selectionByFallback = {};
    this.selectionByNoSelectionReason = {};
  }
}

/** Process-wide ring shared by the plugin; `enabled` tracks the setting. */
export const diagnostics = new DiagnosticRing();

/** Format one entry for console or report output. */
export function formatForConsole(entry: DiagnosticEntry): string {
  const iso = Number.isFinite(entry.ts) ? new Date(entry.ts).toISOString() : "0000-00-00T00:00:00.000Z";
  const time = iso.slice(11, 23);
  const scope = entry.origin === "external" ? "ext" : "ir";
  return `[${scope} ${entry.level} ${time} ${entry.tag}] ${entry.message}`;
}

function formatReportSections(entries: ReadonlyArray<DiagnosticEntry>): string[] {
  if (entries.length === 0) return [];
  const pluginEntries = entries.filter((e) => e.origin !== "external");
  const externalEntries = entries.filter((e) => e.origin === "external");
  if (externalEntries.length === 0) {
    return pluginEntries.map(formatForConsole);
  }
  const out: string[] = [];
  if (pluginEntries.length > 0) {
    out.push("# Incremental Reading actions & diagnostics");
    out.push(...pluginEntries.map(formatForConsole));
    out.push("");
    out.push("# Other console output (external plugins / host)");
    out.push(...externalEntries.map(formatForConsole));
  } else {
    out.push("# Other console output (external plugins / host; no Incremental Reading actions recorded)");
    out.push(...externalEntries.map(formatForConsole));
  }
  return out;
}

/**
 * Select up to `limit` entries from `entries` in chronological order, keeping
 * the newest `error` (up to 40) and `warn` (up to 20) entries across the full
 * ring when `entries.length > limit` so verbose debug floods never hide errors.
 */
export function selectReportEntries(
  entries: ReadonlyArray<DiagnosticEntry>,
  limit = MAX_REPORT_ENTRIES,
): DiagnosticEntry[] {
  if (limit <= 0) return [];
  if (entries.length <= limit) return [...entries];
  const order = buildPriorityOrder(entries, Math.min(40, limit), Math.min(20, limit));
  const chosen = order.slice(0, limit).sort((a, b) => a - b);
  return chosen.map((idx) => entries[idx]);
}

/** Format the ring as log lines, newest last, capped at MAX_REPORT_ENTRIES. */
export function formatLogLines(entries: DiagnosticEntry[], limit = MAX_REPORT_ENTRIES): string[] {
  return selectReportEntries(entries, limit).map(formatForConsole);
}

export interface PlatformFlags {
  isMobile?: boolean;
  isDesktop?: boolean;
  isMobileApp?: boolean;
  isDesktopApp?: boolean;
  isIosApp?: boolean;
  isAndroidApp?: boolean;
  isPhone?: boolean;
  isTablet?: boolean;
  isWin?: boolean;
  isMacOS?: boolean;
  isLinux?: boolean;
  isSafari?: boolean;
}

/**
 * Resolve a descriptive OS + Obsidian runtime label (e.g. `Linux (desktop app)`,
 * `iOS (mobile app, phone)`). Checks `isIosApp` before `isMacOS` because
 * Obsidian sets `isMacOS = true` on iPhone/iPad for Cmd-hotkey parity and
 * iPadOS reports a `Macintosh` user agent.
 */
export function resolvePlatformLabel(
  flags: PlatformFlags | undefined,
  userAgent: string,
): string {
  let os = "";
  if (flags?.isIosApp) {
    os = "iOS";
  } else if (flags?.isAndroidApp) {
    os = "Android";
  } else if (flags?.isWin) {
    os = "Windows";
  } else if (flags?.isLinux) {
    os = "Linux";
  } else if (flags?.isMacOS && !flags?.isMobile) {
    os = "macOS";
  } else if (/\b(?:iPhone|iPad|iPod)\b/i.test(userAgent)) {
    os = "iOS";
  } else if (/\bAndroid\b/i.test(userAgent)) {
    os = "Android";
  } else if (/\bWindows\b/i.test(userAgent)) {
    os = "Windows";
  } else if (/\bLinux\b/i.test(userAgent)) {
    os = "Linux";
  } else if (/\b(?:Macintosh|Mac OS X)\b/i.test(userAgent)) {
    os = flags?.isMobile ? "iOS" : "macOS";
  }

  let runtime = "";
  if (flags?.isMobile) {
    const base = flags.isMobileApp ? "mobile app" : "mobile browser";
    const formFactor = flags.isTablet ? ", tablet" : flags.isPhone ? ", phone" : "";
    runtime = `${base}${formFactor}`;
  } else if (flags?.isDesktop || flags?.isDesktopApp) {
    runtime = flags.isDesktopApp ? "desktop app" : "desktop browser";
  }

  if (os && runtime) return `${os} (${runtime})`;
  if (os) return os;
  if (runtime) return runtime;
  return "unknown";
}

export interface BugReportTrackedCounts {
  topics: number;
  extracts: number;
  items: number;
}

export interface BugReportReviewSessionMeta {
  phase: string;
  cardType?: "topic" | "extract" | "item";
  editing?: boolean;
  revealed?: boolean;
  sessionComplete?: boolean;
  queueLength?: number;
  cursor?: number;
}

export interface BugReportMeta {
  pluginVersion: string;
  obsidianVersion: string;
  platform: string;
  userAgent: string;
  vaultName?: string;
  capturedAt: string;
  /** Active workspace leaf view type (e.g. "ir-review", "markdown", "pdf"). */
  activeView?: string;
  /** Sub-mode when `activeView === "markdown"` ("reading" | "live-preview" | "source"). */
  markdownMode?: "reading" | "live-preview" | "source";
  /** Whether `.ir/` ledger initialization completed. */
  ledgerReady?: boolean;
  /** Active color scheme ("dark" | "light"). */
  theme?: string;
  /** Viewport dimensions and device pixel ratio (e.g. "1440x900 @2x"). */
  viewport?: string;
  /** Electron runtime version parsed from desktop UA if present. */
  electronVersion?: string;
  /** Count of enabled community plugins in the vault. */
  enabledPluginCount?: number;
  /** Element counts by IR type (counts only, never note paths). */
  trackedNotes?: BugReportTrackedCounts;
  /** Current due count if known. */
  dueCount?: number;
  /** Coarse state of the active review session (counts/booleans/enums only, never paths). */
  reviewSession?: BugReportReviewSessionMeta;
  /** Count of held multi-select segments (0 when none; never segment text). */
  heldSelectionCount?: number;
  /** Active primary scheduler ("sm20" | "fsrs"). */
  scheduler?: string;
  /** Active grading scale ("4-point" | "sm20-6-point"). */
  gradingScale?: string;
  /** Whether verbose Debug logging is enabled. */
  debugLogging?: boolean;
  /** Compact diff of user settings that differ from defaults. */
  settingsOverrides?: Record<string, unknown>;
  /** Full serialized user settings, or undefined to omit (privacy). */
  settingsJson?: string;
}

export interface BugReportDraft {
  title?: string;
  whatHappened?: string;
  extra?: string;
  maxUrlChars?: number;
}

export interface BugReportIssueUrlResult {
  url: string;
  /** Number of diagnostic entries included in the `console` field. */
  includedLogCount: number;
  /** True when older log entries were trimmed to stay under GitHub's URL limit. */
  truncatedLog: boolean;
}

const SKIPPED_SETTING_KEYS = new Set(["fsrsPreviousParams", "notices"]);

function sanitizeSettingValue(
  key: string,
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactSecrets(value);
  if (typeof value === "bigint") return String(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "boolean") return value;
  if (typeof value !== "object") return String(value);

  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_SETTING_DEPTH) return "[MaxDepth]";

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeSettingValue(key, item, depth + 1, seen));
    }
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
      if (key === "fsrsParams" && k === "w" && Array.isArray(obj[k])) {
        Object.defineProperty(out, k, {
          enumerable: true,
          configurable: true,
          writable: true,
          value: (obj[k] as unknown[]).map((n) =>
            typeof n === "number" && Number.isFinite(n) ? Number(n.toFixed(4)) : String(n),
          ),
        });
      } else {
        Object.defineProperty(out, k, {
          enumerable: true,
          configurable: true,
          writable: true,
          value: sanitizeSettingValue(k, obj[k], depth + 1, seen),
        });
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function stableJson(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "bigint") return JSON.stringify(String(value));
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : JSON.stringify(String(value));
  }
  if (typeof value !== "object") {
    return JSON.stringify(value) ?? "undefined";
  }
  if (seen.has(value)) return '"[Circular]"';
  if (depth >= MAX_SETTING_DEPTH) return '"[MaxDepth]"';

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((v) => stableJson(v, depth + 1, seen)).join(",")}]`;
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => !FORBIDDEN_OBJECT_KEYS.has(k) && obj[k] !== undefined)
      .sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k], depth + 1, seen)}`)
      .join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

/**
 * Cycle-safe, BigInt-safe JSON serializer for diagnostic payloads so corrupted
 * in-memory state can never crash the bug-reporting path.
 */
export function safeJsonStringify(value: unknown, space?: number): string {
  const sanitized = sanitizeSettingValue("root", value);
  try {
    return redactSecrets(JSON.stringify(sanitized, null, space) ?? "null");
  } catch {
    return '"[Unserializable]"';
  }
}

/**
 * Compute the subset of user settings that differ from `defaults`, with
 * fitted FSRS weight vectors rounded to 4 decimals and string values scrubbed.
 * Never throws on cyclic, prototype-polluted, or non-JSON values.
 */
export function computeSettingsOverrides(
  current: Record<string, unknown>,
  defaults: Record<string, unknown>,
): Record<string, unknown> {
  const overrides: Record<string, unknown> = {};
  if (!current || typeof current !== "object") return overrides;
  const safeDefaults = defaults && typeof defaults === "object" ? defaults : {};
  for (const key of Object.keys(current).sort()) {
    if (SKIPPED_SETTING_KEYS.has(key) || FORBIDDEN_OBJECT_KEYS.has(key)) continue;
    const curVal = current[key];
    if (curVal === undefined) continue;
    if (
      stableJson(curVal, 0, new WeakSet([current])) !==
      stableJson(safeDefaults[key], 0, new WeakSet([safeDefaults]))
    ) {
      Object.defineProperty(overrides, key, {
        enumerable: true,
        configurable: true,
        writable: true,
        value: sanitizeSettingValue(key, curVal, 0, new WeakSet([current])),
      });
    }
  }
  return overrides;
}

/**
 * Build the structured JSON payload for the GitHub bug report `metadata` box.
 * Never includes note contents or vault file paths.
 */
export function buildBugReportMetadata(meta: BugReportMeta, compact = false): string {
  const payload: Record<string, unknown> = {
    capturedAt: meta.capturedAt,
  };
  if (meta.activeView !== undefined) payload.activeView = meta.activeView;
  if (meta.markdownMode !== undefined) payload.markdownMode = meta.markdownMode;
  if (meta.ledgerReady !== undefined) payload.ledgerReady = meta.ledgerReady;
  if (meta.theme !== undefined) payload.theme = meta.theme;
  if (meta.viewport !== undefined) payload.viewport = meta.viewport;
  if (meta.electronVersion !== undefined) payload.electronVersion = meta.electronVersion;
  if (meta.scheduler !== undefined) payload.scheduler = meta.scheduler;
  if (meta.gradingScale !== undefined) payload.gradingScale = meta.gradingScale;
  if (meta.debugLogging !== undefined) payload.debugLogging = meta.debugLogging;
  if (meta.enabledPluginCount !== undefined) {
    payload.enabledCommunityPlugins = meta.enabledPluginCount;
  }
  if (meta.trackedNotes !== undefined) payload.trackedElements = meta.trackedNotes;
  if (meta.dueCount !== undefined) payload.dueCount = meta.dueCount;
  if (meta.reviewSession !== undefined) {
    payload.reviewSession = sanitizeSettingValue("reviewSession", meta.reviewSession);
  }
  if (meta.heldSelectionCount !== undefined) {
    payload.heldSelectionCount = meta.heldSelectionCount;
  }
  payload.userAgent = truncateMessage(meta.userAgent, 240);

  if (meta.settingsOverrides !== undefined) {
    payload.settingsOverrides = sanitizeSettingValue("settingsOverrides", meta.settingsOverrides);
  } else if (meta.settingsJson !== undefined) {
    try {
      payload.settings = sanitizeSettingValue("settings", JSON.parse(meta.settingsJson));
    } catch {
      payload.settings = redactSecrets(meta.settingsJson);
    }
  }

  return redactSecrets(JSON.stringify(payload, null, compact ? undefined : 2));
}

/**
 * Build the full markdown bug report (copied to clipboard as an untruncated
 * backup alongside the pre-filled GitHub form). Pure: callers gather the meta.
 */
export function buildBugReport(
  meta: BugReportMeta,
  entries: DiagnosticEntry[],
  draft?: BugReportDraft,
): string {
  const lines: string[] = [];
  lines.push("## What happened");
  lines.push("");
  if (draft?.whatHappened?.trim()) {
    lines.push(redactSecrets(draft.whatHappened.trim()));
  } else {
    lines.push("<!-- Describe the bug here, then keep everything below. -->");
  }
  lines.push("");
  lines.push("## Diagnostics");
  lines.push("");
  lines.push(`- Plugin version: ${meta.pluginVersion}`);
  lines.push(`- Obsidian version: ${meta.obsidianVersion}`);
  lines.push(`- Platform: ${meta.platform}`);
  if (meta.vaultName) {
    lines.push(`- Vault: ${redactSecrets(meta.vaultName)}`);
  }
  lines.push(`- Captured: ${meta.capturedAt}`);
  if (meta.activeView) {
    const modeSuffix = meta.markdownMode ? ` (${meta.markdownMode})` : "";
    lines.push(`- Active view: ${meta.activeView}${modeSuffix}`);
  }
  if (meta.ledgerReady !== undefined) {
    lines.push(`- Ledger ready: ${meta.ledgerReady}`);
  }
  if (meta.theme) lines.push(`- Theme: ${meta.theme}`);
  if (meta.viewport) lines.push(`- Viewport: ${meta.viewport}`);
  if (meta.electronVersion) lines.push(`- Electron: ${meta.electronVersion}`);
  if (meta.scheduler) {
    const scale = meta.gradingScale ? ` (${meta.gradingScale})` : "";
    lines.push(`- Scheduler: ${meta.scheduler}${scale}`);
  }
  if (meta.enabledPluginCount !== undefined) {
    lines.push(`- Enabled community plugins: ${meta.enabledPluginCount}`);
  }
  if (meta.trackedNotes) {
    const { topics, extracts, items } = meta.trackedNotes;
    lines.push(`- Tracked elements: ${topics} topics, ${extracts} extracts, ${items} items`);
  }
  if (meta.dueCount !== undefined) {
    lines.push(`- Due count: ${meta.dueCount}`);
  }
  if (meta.reviewSession) {
    const rs = meta.reviewSession;
    const rsParts = [`phase=${sanitizeActionFieldValue(rs.phase) ?? "other"}`];
    if (rs.cardType) rsParts.push(`card=${rs.cardType}`);
    if (rs.editing !== undefined) rsParts.push(`editing=${rs.editing}`);
    if (rs.revealed !== undefined) rsParts.push(`revealed=${rs.revealed}`);
    if (rs.cursor !== undefined && rs.queueLength !== undefined) {
      rsParts.push(`pos=${rs.cursor}/${rs.queueLength}`);
    }
    lines.push(`- Review session: ${rsParts.join(", ")}`);
  }
  if (meta.heldSelectionCount !== undefined && meta.heldSelectionCount > 0) {
    lines.push(`- Held selection segments: ${meta.heldSelectionCount}`);
  }
  lines.push(`- User agent: \`${truncateMessage(meta.userAgent, 240)}\``);
  lines.push("");
  lines.push("### Recent activity log");
  lines.push("");
  lines.push("```text");
  if (entries.length === 0) {
    lines.push("(no entries — actions and errors are always captured; enable Debug logging in settings for full traces)");
  } else {
    lines.push(...formatReportSections(selectReportEntries(entries)));
  }
  lines.push("```");
  if (meta.settingsJson) {
    lines.push("");
    lines.push("### Settings");
    lines.push("");
    lines.push("```json");
    lines.push(redactSecrets(meta.settingsJson));
    lines.push("```");
  }
  return lines.join("\n");
}

/** Base GitHub new-issue endpoint (allowlisted in `scripts/check-zero-network.mjs`). */
export const ISSUE_REPORT_BASE_URL =
  "https://github.com/RecursiveFunctions/obsidian-incremental-reading/issues/new";

/** Default issues URL targeting the structured bug report form. */
export const ISSUE_REPORT_URL = `${ISSUE_REPORT_BASE_URL}?template=bug_report.yml`;

const EMPTY_CONSOLE_PLACEHOLDER =
  "(no console errors or warnings recorded this session; enable Debug logging in IR Settings for verbose traces)";

function assembleIssueFormUrl(
  fields: ReadonlyArray<readonly [string, string | undefined]>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of fields) {
    if (value !== undefined && value !== "") {
      params.set(key, value);
    }
  }
  return `${ISSUE_REPORT_BASE_URL}?${params.toString().replace(/\+/g, "%20")}`;
}

/**
 * Rank entry indices in `windowEntries` so that when URL space is limited:
 * 1. The newest `error` entries (up to 20) come first,
 * 2. Followed by the newest `warn` entries (up to 10),
 * 3. Followed by the remaining newest trailing activity entries.
 * Taking the first `keepCount` ranked indices and sorting ascending yields a
 * monotonic, chronological subset that never buries an error under debug spam.
 */
function buildPriorityOrder(
  windowEntries: ReadonlyArray<DiagnosticEntry>,
  maxErrors = 20,
  maxWarns = 10,
  maxActions = 25,
): number[] {
  const order: number[] = [];
  const picked = new Set<number>();

  let errorsPicked = 0;
  for (let i = windowEntries.length - 1; i >= 0 && errorsPicked < maxErrors; i--) {
    const e = windowEntries[i]!;
    if (e.origin !== "external" && e.level === "error") {
      order.push(i);
      picked.add(i);
      errorsPicked++;
    }
  }

  let warnsPicked = 0;
  for (let i = windowEntries.length - 1; i >= 0 && warnsPicked < maxWarns; i--) {
    const e = windowEntries[i]!;
    if (e.origin !== "external" && e.level === "warn" && !picked.has(i)) {
      order.push(i);
      picked.add(i);
      warnsPicked++;
    }
  }

  let actionsPicked = 0;
  for (let i = windowEntries.length - 1; i >= 0 && actionsPicked < maxActions; i--) {
    const e = windowEntries[i]!;
    if (e.origin !== "external" && e.level === "action" && !picked.has(i)) {
      order.push(i);
      picked.add(i);
      actionsPicked++;
    }
  }

  for (let i = windowEntries.length - 1; i >= 0; i--) {
    const e = windowEntries[i]!;
    if (e.origin !== "external" && !picked.has(i)) {
      order.push(i);
      picked.add(i);
    }
  }

  for (let i = windowEntries.length - 1; i >= 0; i--) {
    if (!picked.has(i)) {
      order.push(i);
      picked.add(i);
    }
  }

  return order;
}

/**
 * Build a GitHub Issue Form URL (`bug_report.yml`) that pre-populates the
 * `plugin-version`, `obsidian-version`, `os`, `console`, and `metadata` boxes
 * (plus `title`, `what-happened`, and `extra` when supplied in `draft`),
 * keeping the encoded URL within `maxUrlChars` so GitHub never returns 414.
 */
export function buildBugReportIssueUrl(
  meta: BugReportMeta,
  entries: DiagnosticEntry[],
  draft?: BugReportDraft,
): BugReportIssueUrlResult {
  const maxUrlChars = Math.max(512, draft?.maxUrlChars ?? MAX_ISSUE_URL_CHARS);
  const title = draft?.title?.trim() ? truncateMessage(draft.title.trim(), 200) : undefined;
  const whatHappened = draft?.whatHappened?.trim()
    ? truncateMessage(draft.whatHappened.trim(), 2000)
    : undefined;
  const extra = draft?.extra?.trim()
    ? truncateMessage(draft.extra.trim(), 1200)
    : undefined;

  let metadataText: string | undefined = buildBugReportMetadata(meta, false);

  const makeUrl = (consoleText: string | undefined, metaField: string | undefined): string =>
    assembleIssueFormUrl([
      ["template", "bug_report.yml"],
      ["title", title],
      ["what-happened", whatHappened],
      ["plugin-version", truncateMessage(meta.pluginVersion || "unknown", 64)],
      ["obsidian-version", truncateMessage(meta.obsidianVersion || "unknown", 80)],
      ["os", truncateMessage(meta.platform || "unknown", 80)],
      ["console", consoleText],
      ["metadata", metaField],
      ["extra", extra],
    ]);

  // Reserve room for recent console entries by compacting metadata first when tight.
  if (makeUrl(undefined, metadataText).length > maxUrlChars - 512) {
    metadataText = buildBugReportMetadata(meta, true);
  }
  if (makeUrl(undefined, metadataText).length > maxUrlChars) {
    const slimMeta: BugReportMeta = {
      ...meta,
      settingsOverrides: undefined,
      settingsJson: undefined,
    };
    metadataText = buildBugReportMetadata(slimMeta, true);
    if (makeUrl(undefined, metadataText).length > maxUrlChars) {
      metadataText = undefined;
    }
  }

  const windowEntries = selectReportEntries(entries, MAX_REPORT_ENTRIES);
  if (windowEntries.length === 0) {
    const withPlaceholder = makeUrl(EMPTY_CONSOLE_PLACEHOLDER, metadataText);
    return {
      url: withPlaceholder.length <= maxUrlChars ? withPlaceholder : makeUrl(undefined, metadataText),
      includedLogCount: 0,
      truncatedLog: false,
    };
  }

  const fullConsole = formatReportSections(windowEntries).join("\n");
  const fullUrl = makeUrl(fullConsole, metadataText);
  if (fullUrl.length <= maxUrlChars && entries.length <= windowEntries.length) {
    return {
      url: fullUrl,
      includedLogCount: windowEntries.length,
      truncatedLog: false,
    };
  }

  const totalEntries = entries.length;
  const priorityOrder = buildPriorityOrder(windowEntries);
  const formatTrimmed = (keepCount: number): string => {
    const chosenIndices = priorityOrder.slice(0, keepCount).sort((a, b) => a - b);
    const chosenEntries = chosenIndices.map((idx) => windowEntries[idx]!);
    const header = `# Showing ${keepCount} of ${totalEntries} log entries (errors prioritized; full report copied to clipboard)`;
    return `${header}\n${formatReportSections(chosenEntries).join("\n")}`;
  };

  if (fullUrl.length <= maxUrlChars && totalEntries > windowEntries.length) {
    const cappedWithHeader = formatTrimmed(windowEntries.length);
    const cappedUrl = makeUrl(cappedWithHeader, metadataText);
    if (cappedUrl.length <= maxUrlChars) {
      return {
        url: cappedUrl,
        includedLogCount: windowEntries.length,
        truncatedLog: true,
      };
    }
  }

  let lo = 1;
  let hi = windowEntries.length;
  let bestCount = 0;
  let bestUrl = "";
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = makeUrl(formatTrimmed(mid), metadataText);
    if (candidate.length <= maxUrlChars) {
      bestCount = mid;
      bestUrl = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (bestCount > 0) {
    while (bestCount < windowEntries.length) {
      const nextUrl = makeUrl(formatTrimmed(bestCount + 1), metadataText);
      if (nextUrl.length > maxUrlChars) break;
      bestCount++;
      bestUrl = nextUrl;
    }
    return {
      url: bestUrl,
      includedLogCount: bestCount,
      truncatedLog: true,
    };
  }

  // Even a single full line exceeded the remaining budget: slice the highest-priority line to fit.
  const topLine = formatForConsole(windowEntries[priorityOrder[0]!]!);
  let charHi = topLine.length;
  let charLo = 16;
  let slicedUrl = "";
  while (charLo <= charHi) {
    const mid = (charLo + charHi) >> 1;
    const candidate = makeUrl(truncateMessage(topLine, mid), metadataText);
    if (candidate.length <= maxUrlChars) {
      slicedUrl = candidate;
      charLo = mid + 1;
    } else {
      charHi = mid - 1;
    }
  }
  if (slicedUrl) {
    return {
      url: slicedUrl,
      includedLogCount: 1,
      truncatedLog: true,
    };
  }

  return {
    url: makeUrl(undefined, metadataText),
    includedLogCount: 0,
    truncatedLog: true,
  };
}

/**
 * Copy text to the clipboard. `navigator.clipboard` covers Obsidian desktop
 * and mobile; the textarea+execCommand path is a fallback for webviews
 * where the async API is unavailable or blocked.
 */
export async function copyToClipboard(text: string, doc: Document = document): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = doc.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    doc.body.appendChild(area);
    area.select();
    const ok = doc.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Extract Obsidian's app version across Desktop (Electron) and Mobile
 * (Capacitor iOS/Android).
 *
 * Why all three sources matter:
 * - `obsidianApiVersion` (`apiVersion` exported by `"obsidian"`) reflects the
 *   actual running app bundle version on both Desktop and Mobile (where the
 *   Capacitor WebView UA contains no `obsidian/` token at all).
 * - Electron's UA uses lowercase `obsidian/<installerVersion>` (the binary
 *   installer version, which lags behind auto-updated app versions). When both
 *   are present and differ, reporting `1.11.5 (installer 1.7.7)` surfaces
 *   stale Electron shells immediately.
 * - `appPlugins.manifests["obsidian"].version` is retained for custom hosts
 *   and test mocks.
 */
export function extractObsidianVersion(
  appPlugins: unknown,
  userAgent: string,
  obsidianApiVersion?: string,
): string {
  const apiVer = typeof obsidianApiVersion === "string" ? obsidianApiVersion.trim() : "";
  const plugins = appPlugins as { manifests?: Record<string, { version?: string }> } | undefined;
  const manifestVerRaw = plugins?.manifests?.["obsidian"]?.version;
  const manifestVer = typeof manifestVerRaw === "string" ? manifestVerRaw.trim() : "";
  const uaMatch = /\bobsidian\/([\d.]+(?:-[0-9A-Za-z.-]+)?)/i.exec(userAgent);
  const uaVer = uaMatch ? uaMatch[1] : "";

  const current = apiVer || manifestVer || uaVersionFallback(uaVer);
  if (!current) return "unknown";
  if (uaVer && uaVer !== current) {
    return `${current} (installer ${uaVer})`;
  }
  return current;
}

function uaVersionFallback(uaVer: string): string {
  return uaVer;
}

/** Extract Electron runtime version from Desktop User-Agent when present. */
export function extractElectronVersion(userAgent: string): string | undefined {
  const match = /\bElectron\/([\d.]+(?:-[0-9A-Za-z.-]+)?)/i.exec(userAgent);
  return match ? match[1] : undefined;
}

export interface ConsoleTapTarget {
  error: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
  debug?: (...args: unknown[]) => void;
}

function redactConsoleUrls(text: string): string {
  // Scrub remote/custom URLs from console/window errors without matching Electron app://obsidian.md frames.
  // Avoids literal banned scheme tokens enforced by scripts/check-zero-network.mjs.
  return text.replace(
    /\b(?!app:\/\/obsidian\.md\b)[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>)\]}]+/gi,
    "[REDACTED_URL]",
  );
}

const FIRST_PARTY_CONSOLE_PREFIX_RE = /^\s*(?:Incremental Reading\b|\[ir\b|ir:)/i;
const JS_ERROR_HEADER_RE = /^\s*(?:Uncaught\s+(?:in\s+promise\s+)?)?(?:[A-Z][A-Za-z0-9]*Error|DOMException):\s/;
const THIRD_PARTY_CONSOLE_PREFIX_RE = /^\s*[A-Za-z0-9_.-]{2,32}:\s/;
const FIRST_PARTY_STACK_RE =
  /(?:plugin:(?:obsidian-)?incremental-reading\b|[/\\]plugins[/\\](?:obsidian-)?incremental-reading[/\\])/i;

function hasThirdPartyPluginPrefix(text: string): boolean {
  return THIRD_PARTY_CONSOLE_PREFIX_RE.test(text) && !JS_ERROR_HEADER_RE.test(text);
}

export function classifyConsoleOrigin(args: ReadonlyArray<unknown>, formatted: string): DiagnosticOrigin {
  if (FIRST_PARTY_CONSOLE_PREFIX_RE.test(formatted)) return "plugin";
  if (hasThirdPartyPluginPrefix(formatted)) return "external";
  for (const arg of args) {
    if (arg instanceof Error && typeof arg.stack === "string" && FIRST_PARTY_STACK_RE.test(arg.stack)) {
      return "plugin";
    }
  }
  return "external";
}

export interface WindowErrorCaptureInput {
  error?: unknown;
  message?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  reason?: unknown;
  unhandledRejection?: boolean;
}

export function recordWindowError(ring: DiagnosticRing, input: WindowErrorCaptureInput): void {
  try {
    if (input.unhandledRejection) {
      const reason = input.reason;
      const rawText =
        reason instanceof Error
          ? `${reason.message ?? "error"}${reason.stack ? `\n${reason.stack}` : ""}`
          : String(reason);
      const origin: DiagnosticOrigin =
        FIRST_PARTY_CONSOLE_PREFIX_RE.test(rawText) ||
        (!hasThirdPartyPluginPrefix(rawText) && FIRST_PARTY_STACK_RE.test(rawText))
          ? "plugin"
          : "external";
      ring.push(
        "error",
        "window",
        redactConsoleUrls(`unhandled rejection: ${rawText}`),
        undefined,
        origin,
      );
      return;
    }

    const errObj = input.error;
    const rawText =
      errObj instanceof Error
        ? `${errObj.message ?? "error"}\n${errObj.stack ?? ""}`
        : `${input.message ?? "error"}${input.filename ? ` @ ${input.filename}:${input.lineno ?? 0}:${input.colno ?? 0}` : ""}`;
    const origin: DiagnosticOrigin =
      FIRST_PARTY_CONSOLE_PREFIX_RE.test(rawText) ||
      (!hasThirdPartyPluginPrefix(rawText) &&
        (FIRST_PARTY_STACK_RE.test(rawText) ||
          (typeof input.filename === "string" && FIRST_PARTY_STACK_RE.test(input.filename))))
        ? "plugin"
        : "external";
    ring.push("error", "window", redactConsoleUrls(rawText), undefined, origin);
  } catch {
    // Never break host window error handlers.
  }
}

function formatConsoleArgs(args: unknown[]): string {
  return redactConsoleUrls(
    args
      .map((arg) =>
        arg instanceof Error
          ? `${arg.message}${arg.stack ? `\n${arg.stack}` : ""}`
          : typeof arg === "string"
            ? arg
            : safeStringify(arg),
      )
      .join(" "),
  );
}

/**
 * Install console taps so `console.error` and `console.warn` sites (plus
 * `Incremental Reading:` `console.info`/`console.debug` calls when debug
 * logging is active) land in the ring automatically without editing every
 * catch block. Classifies third-party console chatter (`origin: "external"`)
 * separately so unrelated plugins (e.g. BRAT) cannot crowd out IR context.
 */
export function installConsoleErrorTap(
  ring: DiagnosticRing,
  target: ConsoleTapTarget = console,
): () => void {
  let inTap = false;
  const origError = target.error.bind(target);
  const origWarn = typeof target.warn === "function" ? target.warn.bind(target) : undefined;
  const origInfo = typeof target.info === "function" ? target.info.bind(target) : undefined;
  const origDebug = typeof target.debug === "function" ? target.debug.bind(target) : undefined;

  const savedError = target.error;
  const savedWarn = target.warn;
  const savedInfo = target.info;
  const savedDebug = target.debug;

  target.error = (...args: unknown[]) => {
    if (!inTap) {
      inTap = true;
      try {
        const msg = formatConsoleArgs(args);
        const origin = classifyConsoleOrigin(args, msg);
        ring.push("error", "console", msg, undefined, origin);
      } catch {
        // Never break host logging.
      } finally {
        inTap = false;
      }
    }
    origError(...args);
  };

  if (origWarn) {
    target.warn = (...args: unknown[]) => {
      if (!inTap) {
        inTap = true;
        try {
          const msg = formatConsoleArgs(args);
          const origin = classifyConsoleOrigin(args, msg);
          ring.push("warn", "console", msg, undefined, origin);
        } catch {
          // Never break host logging.
        } finally {
          inTap = false;
        }
      }
      origWarn(...args);
    };
  }

  if (origInfo) {
    target.info = (...args: unknown[]) => {
      if (!inTap && ring.enabled) {
        inTap = true;
        try {
          const msg = formatConsoleArgs(args);
          if (FIRST_PARTY_CONSOLE_PREFIX_RE.test(msg)) {
            ring.info("console", msg);
          }
        } catch {
          // Never break host logging.
        } finally {
          inTap = false;
        }
      }
      origInfo(...args);
    };
  }

  if (origDebug) {
    target.debug = (...args: unknown[]) => {
      if (!inTap && ring.enabled) {
        inTap = true;
        try {
          const msg = formatConsoleArgs(args);
          if (FIRST_PARTY_CONSOLE_PREFIX_RE.test(msg)) {
            ring.debug("console", msg);
          }
        } catch {
          // Never break host logging.
        } finally {
          inTap = false;
        }
      }
      origDebug(...args);
    };
  }

  return () => {
    target.error = savedError;
    if (origWarn) target.warn = savedWarn;
    if (origInfo) target.info = savedInfo;
    if (origDebug) target.debug = savedDebug;
  };
}

function safeStringify(value: unknown): string {
  if (typeof value === "bigint") return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

const VIEW_TYPE_SURFACES: Readonly<Record<string, string>> = {
  "ir-review-view": "review",
  "ir-review": "review",
  "ir-tree-view": "collection",
  "ir-stats-view": "stats",
  "ir-session-view": "session-log",
  "ir-help-view": "help",
  "ir-occlusion-editor": "occlusion-editor",
  pdf: "pdf",
  empty: "empty",
};

export function resolveDiagnosticSurface(
  activeView: string | undefined,
  markdownMode?: "reading" | "live-preview" | "source",
): string {
  if (!activeView) return "none";
  const clean = activeView.trim().toLowerCase();
  if (clean === "markdown") {
    if (markdownMode === "reading") return "markdown-reading";
    if (markdownMode === "source") return "markdown-source";
    return "markdown-live-preview";
  }
  const mapped = VIEW_TYPE_SURFACES[clean];
  if (mapped) return mapped;
  return SAFE_COARSE_TOKEN_RE.test(clean) && !INTERNAL_OPAQUE_ID_PREFIX_RE.test(clean)
    ? clean
    : "other";
}

const STATIC_HUB_TITLES: Readonly<Record<string, string>> = {
  "start ir review": "start-review",
  "open ir collection": "open-collection",
  "go neural": "go-neural",
  "mark as ir topic": "mark-topic",
  "extract selection": "extract-selection",
  "extract to standalone note": "extract-standalone",
  "cloze selection": "cloze-selection",
  "new cloze item (separate note)": "new-cloze-separate",
  "split cloze into separate item notes": "split-cloze",
  "fork this extract": "fork-extract",
  "promote this extract to a note": "promote-extract",
  "show ir stats": "show-stats",
  "postpone overdue (mercy)": "mercy-postpone",
  "extract paragraph at cursor": "extract-paragraph",
  "extract heading section at cursor": "extract-heading",
};

export function hubActionSlug(title: string): string {
  const norm = typeof title === "string" ? title.trim().toLowerCase() : "";
  const exact = STATIC_HUB_TITLES[norm];
  if (exact) return exact;
  if (/^extract every blockquote(?:\s*\(\d+\))?$/.test(norm)) return "extract-blockquotes";
  if (/^extract every list item(?:\s*\(\d+\))?$/.test(norm)) return "extract-list-items";
  if (/^extract every paragraph(?:\s*\(\d+\))?$/.test(norm)) return "extract-paragraphs";
  return "other-hub-action";
}

export interface HubEntryBreadcrumbMeta {
  mode: "radial" | "sheet";
  surface: string;
}

export function wrapHubEntries<T extends { title: string; run: () => unknown }>(
  entries: ReadonlyArray<T>,
  ring: DiagnosticRing,
  meta: HubEntryBreadcrumbMeta,
): T[] {
  return entries.map((entry) => ({
    ...entry,
    run: () => {
      const slug = hubActionSlug(entry.title);
      ring.action("hub", "hub.select", {
        action: slug,
        surface: meta.surface,
        mode: meta.mode,
      });
      return observeInvocationResult(entry.run, ring, "hub", "hub.error", {
        action: slug,
        surface: meta.surface,
        mode: meta.mode,
      });
    },
  }));
}

export interface DiagnosticCommandShape {
  id: string;
  name?: string;
  callback?: () => unknown;
  checkCallback?: (checking: boolean) => boolean | void;
  editorCallback?: (...args: any[]) => unknown;
  editorCheckCallback?: (checking: boolean, ...args: any[]) => boolean | void;
}

function isPromiseLike(val: unknown): val is PromiseLike<unknown> {
  return (
    val !== null &&
    (typeof val === "object" || typeof val === "function") &&
    typeof (val as PromiseLike<unknown>).then === "function"
  );
}

function observeInvocationResult<R>(
  fn: () => R,
  ring: DiagnosticRing,
  tag: string,
  errorEvent: string,
  fields: ActionFields,
): R {
  try {
    const res = fn();
    if (isPromiseLike(res)) {
      res.then(undefined, () => {
        ring.error(tag, formatActionBreadcrumb(errorEvent, fields));
      });
    }
    return res;
  } catch (err) {
    ring.error(tag, formatActionBreadcrumb(errorEvent, fields));
    throw err;
  }
}

export function wrapCommandCallbacks<T extends DiagnosticCommandShape>(
  cmd: T,
  ring: DiagnosticRing,
  getSurface: () => string,
): T {
  if (!cmd || cmd.id === "report-bug") return cmd;
  const wrapped: T = { ...cmd };

  const safeSurface = (): string => {
    try {
      return sanitizeActionFieldValue(getSurface()) ?? "other";
    } catch {
      return "other";
    }
  };

  if (typeof cmd.callback === "function") {
    const orig = cmd.callback.bind(cmd);
    wrapped.callback = () => {
      const fields: ActionFields = { id: cmd.id, surface: safeSurface() };
      ring.action("cmd", "command.invoke", fields);
      return observeInvocationResult(orig, ring, "cmd", "command.error", fields);
    };
  }

  if (typeof cmd.editorCallback === "function") {
    const orig = cmd.editorCallback.bind(cmd);
    wrapped.editorCallback = (...args: unknown[]) => {
      const fields: ActionFields = { id: cmd.id, surface: safeSurface() };
      ring.action("cmd", "command.invoke", fields);
      return observeInvocationResult(() => orig(...args), ring, "cmd", "command.error", fields);
    };
  }

  if (typeof cmd.checkCallback === "function") {
    const orig = cmd.checkCallback.bind(cmd);
    wrapped.checkCallback = (checking: boolean) => {
      if (checking) return orig(true);
      const snapEntries = ring.snapshot();
      const anchor = snapEntries[snapEntries.length - 1];
      const startTs = Date.now();
      const surface = safeSurface();
      const fields: ActionFields = { id: cmd.id, surface };
      try {
        const ok = orig(false);
        if (ok !== false) {
          ring.insertActionAfter(anchor, "cmd", "command.invoke", fields, startTs);
        }
        return ok;
      } catch (err) {
        ring.insertActionAfter(anchor, "cmd", "command.invoke", fields, startTs);
        ring.error("cmd", formatActionBreadcrumb("command.error", fields));
        throw err;
      }
    };
  }

  if (typeof cmd.editorCheckCallback === "function") {
    const orig = cmd.editorCheckCallback.bind(cmd);
    wrapped.editorCheckCallback = (checking: boolean, ...args: unknown[]) => {
      if (checking) return orig(true, ...args);
      const snapEntries = ring.snapshot();
      const anchor = snapEntries[snapEntries.length - 1];
      const startTs = Date.now();
      const surface = safeSurface();
      const fields: ActionFields = { id: cmd.id, surface };
      try {
        const ok = orig(false, ...args);
        if (ok !== false) {
          ring.insertActionAfter(anchor, "cmd", "command.invoke", fields, startTs);
        }
        return ok;
      } catch (err) {
        ring.insertActionAfter(anchor, "cmd", "command.invoke", fields, startTs);
        ring.error("cmd", formatActionBreadcrumb("command.error", fields));
        throw err;
      }
    };
  }

  return wrapped;
}
