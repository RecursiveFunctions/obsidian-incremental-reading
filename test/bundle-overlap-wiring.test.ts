import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const main = readFileSync("main.ts", "utf8");
const review = readFileSync("src/review-view.ts", "utf8");

test("Markdown and Review bundle commits filter fresh overlap state before building extracts (#157)", () => {
  const mainCommit = main.slice(
    main.indexOf("private async commitCartInner"),
    main.indexOf("/** Recover an attachment", main.indexOf("private async commitCartInner")),
  );
  const reviewBundle = review.slice(
    review.indexOf("public async filterBundleItems"),
    review.indexOf("private async handleExtractNow", review.indexOf("public async filterBundleItems")),
  );

  assert.match(mainCommit, /resolvedExtractRangesForSource/,
    "Markdown must resolve current extract coverage");
  assert.match(mainCommit, /filterBundleItemsByExtractedRanges/,
    "Markdown must filter the commit snapshot");
  const mappedExtract = main.slice(
    main.indexOf("private async extractMappedBodyRange"),
    main.indexOf("private async clozeFromMarkdownView", main.indexOf("private async extractMappedBodyRange")),
  );
  assert.match(mappedExtract, /filterBundleItemsByExtractedRanges/,
    "Reading and editor sibling paths must filter at their shared extract boundary");
  assert.match(mainCommit, /skippedBodyCount/,
    "Markdown must report skipped parts");
  assert.ok(
    mainCommit.indexOf("filterBundleItemsByExtractedRanges") < mainCommit.indexOf("buildBundleBody"),
    "Markdown must filter before building the extract body",
  );

  assert.match(reviewBundle, /resolvedExtractRangesForSource/,
    "Review must resolve current extract coverage");
  assert.match(reviewBundle, /filterBundleItemsByExtractedRanges/,
    "Review must filter the commit snapshot");
  assert.match(reviewBundle, /skippedBodyCount/,
    "Review must report skipped parts");
  assert.ok(
    mainCommit.indexOf("filterBundleItems") < mainCommit.indexOf("buildBundleBody"),
    "Review host must filter before building the extract body",
  );

  assert.match(mainCommit, /await this\.ledger\?\.load\(\)/,
    "Markdown must read ledger state at commit time");
  assert.match(reviewBundle, /await this\.ledger\.load\(\)/,
    "Review must refresh ledger state instead of trusting its session map");
});
