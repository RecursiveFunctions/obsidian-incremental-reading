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

export type DiagnosticLevel = "debug" | "info" | "warn" | "error";

export interface DiagnosticEntry {
  ts: number;
  level: DiagnosticLevel;
  tag: string;
  message: string;
}

/** Hard cap on retained entries (~small: strings are truncated too). */
export const MAX_ENTRIES = 500;
/** Error slots protected from eviction by verbose debug/info floods. */
export const MAX_RESERVED_ERROR_SLOTS = 100;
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
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+:[^/\s@]+)@/gi, "$1[REDACTED]@")
    .replace(
      /([?&](?:token|access_token|api_key|apikey|secret|password|auth|sig|signature)=)[^&\s#]+/gi,
      "$1[REDACTED]",
    )
    .replace(/(\/(?:Users|home)\/)(?!Shared\/)([^/\s"'`:;<>|]+)(?=\/)/g, "$1[REDACTED]")
    .replace(/(\b[A-Za-z]:[\\/]Users[\\/])(?!Public[\\/])([^\\/\s"'`:;<>|]+)(?=[\\/])/gi, "$1[REDACTED]");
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

export class DiagnosticRing {
  private entries: DiagnosticEntry[] = [];
  /** Verbose (debug/info) tracing; errors and warnings are recorded regardless. */
  enabled = false;

  push(level: DiagnosticLevel, tag: string, message: string, ts = Date.now()): void {
    if ((level === "debug" || level === "info") && !this.enabled) return;
    const safeTs = Number.isFinite(ts) ? ts : Date.now();
    this.entries.push({
      ts: safeTs,
      level,
      tag: truncateMessage(tag || "ir", 48),
      message: truncateMessage(message),
    });
    while (this.entries.length > MAX_ENTRIES) {
      if (this.entries[0].level === "error") {
        let errorCount = 0;
        for (const e of this.entries) {
          if (e.level === "error") errorCount++;
        }
        if (errorCount <= MAX_RESERVED_ERROR_SLOTS) {
          const verboseIdx = this.entries.findIndex(
            (e) => e.level === "debug" || e.level === "info",
          );
          if (verboseIdx !== -1) {
            this.entries.splice(verboseIdx, 1);
            continue;
          }
        }
      }
      this.entries.shift();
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

  clear(): void {
    this.entries = [];
  }
}

/** Process-wide ring shared by the plugin; `enabled` tracks the setting. */
export const diagnostics = new DiagnosticRing();

/** Format one entry for console output when verbose tracing is on. */
export function formatForConsole(entry: DiagnosticEntry): string {
  const iso = Number.isFinite(entry.ts) ? new Date(entry.ts).toISOString() : "0000-00-00T00:00:00.000Z";
  const time = iso.slice(11, 23);
  return `[ir ${entry.level} ${time} ${entry.tag}] ${entry.message}`;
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

export interface BugReportMeta {
  pluginVersion: string;
  obsidianVersion: string;
  platform: string;
  userAgent: string;
  vaultName: string;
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
  lines.push(`- Vault: ${redactSecrets(meta.vaultName)}`);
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
  lines.push(`- User agent: \`${truncateMessage(meta.userAgent, 240)}\``);
  lines.push("");
  lines.push("### Recent activity log");
  lines.push("");
  lines.push("```text");
  if (entries.length === 0) {
    lines.push("(no entries — errors are always captured; enable Debug logging in settings for full traces)");
  } else {
    lines.push(...formatLogLines(entries));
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
): number[] {
  const order: number[] = [];
  const picked = new Set<number>();

  let errorsPicked = 0;
  for (let i = windowEntries.length - 1; i >= 0 && errorsPicked < maxErrors; i--) {
    if (windowEntries[i].level === "error") {
      order.push(i);
      picked.add(i);
      errorsPicked++;
    }
  }

  let warnsPicked = 0;
  for (let i = windowEntries.length - 1; i >= 0 && warnsPicked < maxWarns; i--) {
    if (windowEntries[i].level === "warn" && !picked.has(i)) {
      order.push(i);
      picked.add(i);
      warnsPicked++;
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
  const allLines = windowEntries.map(formatForConsole);
  if (allLines.length === 0) {
    const withPlaceholder = makeUrl(EMPTY_CONSOLE_PLACEHOLDER, metadataText);
    return {
      url: withPlaceholder.length <= maxUrlChars ? withPlaceholder : makeUrl(undefined, metadataText),
      includedLogCount: 0,
      truncatedLog: false,
    };
  }

  const fullConsole = allLines.join("\n");
  const fullUrl = makeUrl(fullConsole, metadataText);
  if (fullUrl.length <= maxUrlChars && entries.length <= allLines.length) {
    return {
      url: fullUrl,
      includedLogCount: allLines.length,
      truncatedLog: false,
    };
  }

  const totalEntries = entries.length;
  const priorityOrder = buildPriorityOrder(windowEntries);
  const formatTrimmed = (keepCount: number): string => {
    const chosenIndices = priorityOrder.slice(0, keepCount).sort((a, b) => a - b);
    const chosenLines = chosenIndices.map((idx) => allLines[idx]);
    const header = `# Showing ${keepCount} of ${totalEntries} log entries (errors prioritized; full report copied to clipboard)`;
    return `${header}\n${chosenLines.join("\n")}`;
  };

  if (fullUrl.length <= maxUrlChars && totalEntries > allLines.length) {
    const cappedWithHeader = formatTrimmed(allLines.length);
    const cappedUrl = makeUrl(cappedWithHeader, metadataText);
    if (cappedUrl.length <= maxUrlChars) {
      return {
        url: cappedUrl,
        includedLogCount: allLines.length,
        truncatedLog: true,
      };
    }
  }

  let lo = 1;
  let hi = allLines.length;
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
    while (bestCount < allLines.length) {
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
  const topLine = allLines[priorityOrder[0]];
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

function formatConsoleArgs(args: unknown[]): string {
  return args
    .map((arg) =>
      arg instanceof Error
        ? `${arg.message}${arg.stack ? `\n${arg.stack}` : ""}`
        : typeof arg === "string"
          ? arg
          : safeStringify(arg),
    )
    .join(" ");
}

/**
 * Install console taps so `console.error` and `console.warn` sites (plus
 * `Incremental Reading:` `console.info`/`console.debug` calls when debug
 * logging is active) land in the ring automatically without editing every
 * catch block. Always passes through to the originals and returns a restore fn.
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
        ring.error("console", formatConsoleArgs(args));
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
          ring.warn("console", formatConsoleArgs(args));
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
          if (/^(?:Incremental Reading|\s*\[ir\b)/i.test(msg)) {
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
          if (/^(?:Incremental Reading|\s*\[ir\b)/i.test(msg)) {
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
