/**
 * Sync Obsidian plugin metadata after `npm version` bumps package.json, and
 * enforce the release contract on `CHANGELOG.md` (promoting `[Unreleased]`
 * into `[<version>]` when needed and verifying the section is <= 2,000 chars
 * for the Discord release webhook) plus `src/ir/whats-new.ts`.
 *
 * BRAT keys off manifest.json; versions.json maps each release to minAppVersion.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_CHANGELOG_SECTION_CHARS = 2_000;

const root = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = pkg.version;
// Plain X.Y.Z or intentional feature builds like 0.6.0-feat.neural-review.1.
if (!/^\d+\.\d+\.\d+([+-][0-9A-Za-z.-]+)*$/.test(version)) {
  throw new Error(`Unexpected package.json version: ${version}`);
}

const changelogPath = join(root, "CHANGELOG.md");
let changelog = readFileSync(changelogPath, "utf8");
const escVer = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const versionRe = new RegExp(
  `^## \\[${escVer}\\][^\n]*\n([\\s\\S]*?)(?=^## \\[|$(?!\\n))`,
  "m",
);

let versionMatch = changelog.match(versionRe);
if (!versionMatch) {
  const unreleasedRe = /^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|$(?!\n))/m;
  const unMatch = changelog.match(unreleasedRe);
  const unBody = unMatch ? unMatch[1].trim() : "";
  if (!unBody) {
    throw new Error(
      `Release gate failed: CHANGELOG.md has no ## [${version}] section and ## [Unreleased] is empty.`,
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  changelog = changelog.replace(
    unreleasedRe,
    `## [Unreleased]\n\n## [${version}] - ${today}\n\n${unBody}\n\n`,
  );
  writeFileSync(changelogPath, changelog);
  versionMatch = changelog.match(versionRe);
}

const sectionBody = versionMatch ? versionMatch[1].trim() : "";
if (!sectionBody) {
  throw new Error(`Release gate failed: CHANGELOG.md section ## [${version}] is empty.`);
}
if (sectionBody.length > MAX_CHANGELOG_SECTION_CHARS) {
  throw new Error(
    `Release gate failed: CHANGELOG.md section ## [${version}] is ${sectionBody.length} chars (max ${MAX_CHANGELOG_SECTION_CHARS} for Discord webhook).`,
  );
}

// Keep `WHATS_NEW[0]` synchronized with plain X.Y.Z releases (`test/whats-new.test.ts` interlock).
const baseVersion = version.split(/[-+]/)[0];
const whatsNewPath = join(root, "src", "ir", "whats-new.ts");
let whatsNewSrc = readFileSync(whatsNewPath, "utf8");
const hasVersionRe = new RegExp(`version:\\s*["']${baseVersion.replace(/\./g, "\\.")}["']`);
if (!hasVersionRe.test(whatsNewSrc)) {
  const envHeadline = (process.env.WHATS_NEW_HEADLINE ?? "").trim();
  let headline = envHeadline;
  if (!headline) {
    const bulletMatch = sectionBody.match(/^-\s+(.+)$/m);
    const raw = bulletMatch ? bulletMatch[1] : sectionBody.split("\n")[0] ?? "";
    const plain = raw
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    headline = plain.length > 200 ? `${plain.slice(0, 197).trimEnd()}...` : plain;
  }
  if (headline.length <= 20) {
    headline = `${headline} (release ${baseVersion} improvements and fixes).`;
  }
  const arrayAnchor = "export const WHATS_NEW: ReadonlyArray<WhatsNewEntry> = [\n";
  if (!whatsNewSrc.includes(arrayAnchor)) {
    throw new Error("Could not locate WHATS_NEW array header in src/ir/whats-new.ts");
  }
  const entryBlock =
    `  {\n` +
    `    version: ${JSON.stringify(baseVersion)},\n` +
    `    headline:\n` +
    `      ${JSON.stringify(headline)},\n` +
    `  },\n`;
  whatsNewSrc = whatsNewSrc.replace(arrayAnchor, `${arrayAnchor}${entryBlock}`);
  writeFileSync(whatsNewPath, whatsNewSrc);
}

const manifestPath = join(root, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.version = version;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);

const versionsPath = join(root, "versions.json");
const versions = JSON.parse(readFileSync(versionsPath, "utf8"));
versions[version] = manifest.minAppVersion;
writeFileSync(versionsPath, `${JSON.stringify(versions, null, 2)}\n`);
