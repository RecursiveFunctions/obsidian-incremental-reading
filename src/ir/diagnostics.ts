/**
 * Bug-reporting diagnostics: an in-memory ring buffer plus a pure report
 * builder. No Obsidian import, so tests can exercise the ring and the
 * report format without loading the app.
 *
 * Design (see AGENTS-adjacent decisions):
 * - The ring always records `error`-level entries (rare, high value).
 * - Verbose `debug` traces are only recorded while `enabled` is true,
 *   which mirrors the `debugLogging` setting (default off).
 * - Entries carry timestamps, a level, a subsystem tag, and a short
 *   message. Never raw note text — paths and ids only, so a report shared
 *   on GitHub doesn't leak note contents.
 * - The buffer is bounded: oldest entries are dropped past MAX_ENTRIES.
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
/** Per-entry message cap so one stack trace can't evict the whole ring. */
export const MAX_MESSAGE_CHARS = 900;
/** Entries included in a bug report (newest). */
export const MAX_REPORT_ENTRIES = 200;

/**
 * Scrub common credential / token patterns (Bearer tokens, GitHub PATs, API
 * keys, and query-string secrets) before storing diagnostic messages so a
 * shared bug report never leaks secrets from error stacks.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{16,})\b/g, "[REDACTED]")
    .replace(/([?&](?:token|access_token|api_key|apikey|secret|password|auth|sig|signature)=)[^&\s#]+/gi, "$1[REDACTED]");
}

export function truncateMessage(text: string, max = MAX_MESSAGE_CHARS): string {
  const clean = redactSecrets(text);
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1) + "…";
}

export class DiagnosticRing {
  private entries: DiagnosticEntry[] = [];
  /** Verbose (debug/info) tracing; errors are recorded regardless. */
  enabled = false;

  push(level: DiagnosticLevel, tag: string, message: string, ts = Date.now()): void {
    if ((level === "debug" || level === "info") && !this.enabled) return;
    this.entries.push({ ts, level, tag, message: truncateMessage(message) });
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_ENTRIES);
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
  const time = new Date(entry.ts).toISOString().slice(11, 23);
  return `[ir ${entry.level} ${time} ${entry.tag}] ${entry.message}`;
}

/** Format the ring as log lines, newest last, capped at MAX_REPORT_ENTRIES. */
export function formatLogLines(entries: DiagnosticEntry[], limit = MAX_REPORT_ENTRIES): string[] {
  return entries.slice(-limit).map(formatForConsole);
}

export interface BugReportMeta {
  pluginVersion: string;
  obsidianVersion: string;
  platform: string;
  userAgent: string;
  vaultName: string;
  capturedAt: string;
  /** Serialized user settings, or undefined to omit (privacy). */
  settingsJson?: string;
}

/**
 * Build the full markdown bug report. Pure: callers gather the meta,
 * callers decide what goes in settingsJson.
 */
export function buildBugReport(meta: BugReportMeta, entries: DiagnosticEntry[]): string {
  const lines: string[] = [];
  lines.push("## What happened");
  lines.push("");
  lines.push("<!-- Describe the bug here, then keep everything below. -->");
  lines.push("");
  lines.push("## Diagnostics");
  lines.push("");
  lines.push(`- Plugin version: ${meta.pluginVersion}`);
  lines.push(`- Obsidian version: ${meta.obsidianVersion}`);
  lines.push(`- Platform: ${meta.platform}`);
  lines.push(`- Vault: ${meta.vaultName}`);
  lines.push(`- Captured: ${meta.capturedAt}`);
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
    lines.push(meta.settingsJson);
    lines.push("```");
  }
  return lines.join("\n");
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

/** Issues page for one-click "Report bug" (body kept short; report goes via clipboard). */
export const ISSUE_REPORT_URL =
  "https://github.com/RecursiveFunctions/obsidian-incremental-reading/issues/new" +
  "?template=bug_report.yml";

/**
 * Extract Obsidian's app version defensively. Community plugins reach the
 * app's plugin manager at runtime, but the field is not in the type defs;
 * fall back to the Obsidian token in the user agent.
 */
export function extractObsidianVersion(
  appPlugins: unknown,
  userAgent: string,
): string {
  const plugins = appPlugins as { manifests?: Record<string, { version?: string }> } | undefined;
  const version = plugins?.manifests?.["obsidian"]?.version;
  if (typeof version === "string" && version) return version;
  const match = /Obsidian\/([\d.]+)/.exec(userAgent);
  return match ? match[1] : "unknown";
}

/**
 * Install a console.error tap so every existing `console.error(...)` site
 * in the plugin lands in the ring without editing each catch block. The
 * wrapper always passes through to the original. Returns a restore fn.
 */
export function installConsoleErrorTap(
  ring: DiagnosticRing,
  target: { error: (...args: unknown[]) => void } = console,
): () => void {
  const original = target.error.bind(target);
  target.error = (...args: unknown[]) => {
    try {
      const message = args
        .map((arg) =>
          arg instanceof Error
            ? `${arg.message}${arg.stack ? `\n${arg.stack}` : ""}`
            : typeof arg === "string"
              ? arg
              : safeStringify(arg),
        )
        .join(" ");
      ring.error("console", message);
    } catch {
      // A tap that throws would break the app's logging; swallow.
    }
    original(...args);
  };
  return () => {
    target.error = original;
  };
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
