/**
 * In-app "What's new" content. Pure (no Obsidian import) so tests can pin
 * the version-comparison behavior without loading the plugin.
 *
 * `main.ts` stamps `settings.lastSeenVersion` after showing the notice, so
 * each update announces once. The Help view lists every entry below
 * permanently. Headlines are user-facing one-liners in the same casual
 * voice as CHANGELOG.md: no internal module names, no hex offsets.
 */

export interface WhatsNewEntry {
  /** Plugin version this entry describes (matches manifest.json). */
  version: string;
  /** One-line, user-facing summary of what shipped. */
  headline: string;
}

/** Newest first. Add an entry when cutting a version with user-visible changes. */
export const WHATS_NEW: ReadonlyArray<WhatsNewEntry> = [
  {
    version: "0.19.1",
    headline:
      "Fixed mobile Reading-mode selection bar on notes with embeds, and kept child extracts from snapshot cards cleanly detached in Review.",
  },
  {
    version: "0.19.0",
    headline:
      "YouTube video topics, PDF region highlights, universal selection snapshot fallback with one-step recovery, and privacy-safe bug report trails.",
  },
  {
    version: "0.18.3",
    headline:
      "Fixed Alt+Z cloze and Alt+X extraction in Reading mode and Review, plus PDF rename highlight sync and promoted-note undo preservation.",
  },
  {
    version: "0.18.2",
    headline:
      "Settings search filter, What's new history in Help, visible error alerts, and accurate Obsidian version detection in bug reports.",
  },
  {
    version: "0.18.1",
    headline:
      "Selection bundles, SuperMemo 20 interval alerts across all five schedulers, and per-device sync so multiple devices stop clobbering each other.",
  },
  {
    version: "0.18.0",
    headline:
      "Click-to-reveal image occlusion, a capture inbox for the IR Capture browser extension, and a Diagnostics section with Report a bug.",
  },
  {
    version: "0.17.1",
    headline:
      "Mobile and tablet polish: single-row grade docks, bottom sheets that clear Android's navigation bars, and larger touch targets.",
  },
  {
    version: "0.17.0",
    headline:
      "SuperMemo 20's five memory models blended together, typed-spelling and multiple-choice quizzes, concept groups, and the Stats simulator.",
  },
];

/**
 * Compare dotted numeric versions. Numeric per segment, so "0.9.0" sorts
 * below "0.10.0" (string compare would get that backwards). Missing
 * segments count as 0, so "0.18" equals "0.18.0". Negative = a before b,
 * 0 = equal, positive = a after b.
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((p) => parseInt(p, 10) || 0);
  const pb = b.split(".").map((p) => parseInt(p, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}

/**
 * The newest WHATS_NEW entry the user has not seen yet: version greater
 * than `lastSeenVersion` and at or below `current`. Returns null on first
 * run (empty lastSeen: stamp silently, nothing to announce), when the user
 * is already on the newest documented version, or on a downgrade with no
 * entries in between.
 */
export function latestWhatsNewAbove(
  lastSeenVersion: string,
  current: string,
): WhatsNewEntry | null {
  if (!lastSeenVersion || lastSeenVersion === current) return null;
  let best: WhatsNewEntry | null = null;
  for (const entry of WHATS_NEW) {
    if (
      compareVersions(entry.version, lastSeenVersion) > 0 &&
      compareVersions(entry.version, current) <= 0
    ) {
      if (!best || compareVersions(entry.version, best.version) > 0) {
        best = entry;
      }
    }
  }
  return best;
}