import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyInheritedFrontmatter,
  createCloze,
  createExtract,
  generatedNoteBaseFolder,
  getIrType,
  getPriority,
  inheritableFrontmatter,
  isDismissed,
  markAsTopic,
  setDismissed,
} from "../src/ir-note";
import { IR_KEYS } from "../src/types";
import { FakeApp, fakeEditor } from "./fake-obsidian";

const SETTINGS = {
  defaultPriority: 33,
  extractFolder: "",
  topicFirstInterval: 1,
  topicAFactor: 2,
  topicMaxInterval: 1825,
};

test("markAsTopic seeds type, priority, and a fresh topic schedule; idempotent", async () => {
  const app = new FakeApp();
  const file = app.seed("Note.md");

  assert.equal(await markAsTopic(app.asApp(), file as any, SETTINGS), true);
  const fm = app.frontmatterOf("Note.md")!;
  assert.equal(fm[IR_KEYS.type], "topic");
  assert.equal(fm[IR_KEYS.priority], 33);
  assert.equal(typeof fm[IR_KEYS.due], "string");
  // Topic schedule, not an FSRS card: no interval yet, default A-Factor,
  // and no FSRS-only state key.
  assert.equal(fm[IR_KEYS.interval], 0);
  assert.equal(fm[IR_KEYS.aFactor], 2);
  assert.equal(IR_KEYS.state in fm, false);

  // Second call is a no-op and leaves an existing priority untouched.
  fm[IR_KEYS.priority] = 7;
  assert.equal(
    await markAsTopic(app.asApp(), file as any, {
      ...SETTINGS,
      defaultPriority: 99,
    }),
    false,
  );
  assert.equal(app.frontmatterOf("Note.md")![IR_KEYS.priority], 7);
});

test("getIrType and getPriority read and clamp frontmatter", () => {
  const app = new FakeApp();
  const ex = app.seed("E.md", { [IR_KEYS.type]: "extract" });
  const plain = app.seed("P.md");

  assert.equal(getIrType(app.asApp(), ex as any), "extract");
  assert.equal(getIrType(app.asApp(), plain as any), null);

  assert.equal(
    getPriority(app.asApp(), app.seed("A.md", { [IR_KEYS.priority]: 12 }) as any, 33),
    12,
  );
  assert.equal(getPriority(app.asApp(), plain as any, 33), 33);
  assert.equal(
    getPriority(app.asApp(), app.seed("B.md", { [IR_KEYS.priority]: 999 }) as any, 33),
    100,
  );
});

test("inheritableFrontmatter copies tags/aliases/source and skips ir-* keys", () => {
  const got = inheritableFrontmatter({
    tags: ["exam", "cloud"],
    aliases: ["DP-900"],
    source: "https://learn.microsoft.com/dp-900",
    url: "https://example.com/notes",
    "ir-type": "topic",
    "ir-priority": 20,
    title: "should not copy",
  });
  assert.deepEqual(got, {
    tags: ["exam", "cloud"],
    aliases: ["DP-900"],
    source: "https://learn.microsoft.com/dp-900",
    url: "https://example.com/notes",
  });
  // Arrays are copied, not aliased.
  (got.tags as string[]).push("mutated");
  assert.deepEqual(
    inheritableFrontmatter({ tags: ["exam", "cloud"] }).tags,
    ["exam", "cloud"],
  );
});

test("inheritableFrontmatter is empty for missing parent", () => {
  assert.deepEqual(inheritableFrontmatter(undefined), {});
  assert.deepEqual(inheritableFrontmatter(null), {});
});

test("applyInheritedFrontmatter does not clobber keys already set", () => {
  const fm: Record<string, unknown> = { tags: ["keep"] };
  applyInheritedFrontmatter(fm, { tags: ["from-parent"], aliases: ["A"] });
  assert.deepEqual(fm.tags, ["keep"]);
  assert.deepEqual(fm.aliases, ["A"]);
});

test("createExtract makes a child beside the source, inheriting priority", async () => {
  const app = new FakeApp();
  const src = app.seed("src/Topic.md", {
    [IR_KEYS.type]: "topic",
    [IR_KEYS.priority]: 20,
  });

  const r = await createExtract(app.asApp(), src as any, "Hello world", SETTINGS);
  assert.ok(r.file, r.error);
  assert.equal(r.file!.path, "src/Hello world.md");
  assert.equal(app.bodyOf("src/Hello world.md"), "Hello world\n");

  const fm = app.frontmatterOf("src/Hello world.md")!;
  assert.equal(fm[IR_KEYS.type], "extract");
  assert.equal(fm[IR_KEYS.parent], "src/Topic.md");
  assert.equal(fm[IR_KEYS.priority], 20);
  assert.equal(typeof fm[IR_KEYS.due], "string");
  // An extract is a reading element: topic schedule, not an FSRS card.
  assert.equal(fm[IR_KEYS.interval], 0);
  assert.equal(IR_KEYS.state in fm, false);
});

test("createExtract copies parent tags and source url onto the child", async () => {
  const app = new FakeApp();
  const src = app.seed("src/Topic.md", {
    [IR_KEYS.type]: "topic",
    [IR_KEYS.priority]: 20,
    tags: ["exam", "azure"],
    source: "https://learn.microsoft.com/dp-900",
  });

  const r = await createExtract(app.asApp(), src as any, "Hello world", SETTINGS);
  assert.ok(r.file, r.error);
  const fm = app.frontmatterOf(r.file!.path)!;
  assert.deepEqual(fm.tags, ["exam", "azure"]);
  assert.equal(fm.source, "https://learn.microsoft.com/dp-900");
  assert.equal(fm[IR_KEYS.type], "extract");
  assert.equal(fm[IR_KEYS.parent], "src/Topic.md");
});

test("createCloze copies parent tags onto the item note", async () => {
  const app = new FakeApp();
  const src = app.seed("src/Topic.md", {
    [IR_KEYS.type]: "topic",
    tags: ["cloud"],
  });
  const editor = fakeEditor(
    ["The quick brown fox"],
    { line: 0, ch: 4 },
    { line: 0, ch: 9 },
  );

  const r = await createCloze(app.asApp(), src as any, editor, SETTINGS);
  assert.ok(r.file, r.error);
  const fm = app.frontmatterOf(r.file!.path)!;
  assert.deepEqual(fm.tags, ["cloud"]);
  assert.equal(fm[IR_KEYS.type], "item");
});

test("createExtract refuses a non-IR source and creates nothing", async () => {
  const app = new FakeApp();
  const plain = app.seed("Plain.md");
  const r = await createExtract(app.asApp(), plain as any, "text", SETTINGS);
  assert.equal(r.file, undefined);
  assert.match(r.error!, /not an IR topic/);
  assert.equal(app.has("text.md"), false);
});

test("createExtract dedupes the filename and honors the extract folder", async () => {
  const app = new FakeApp();
  const src = app.seed("Topic.md", { [IR_KEYS.type]: "topic" });
  app.seed("Box/Hello world.md", { [IR_KEYS.type]: "extract" });

  const r = await createExtract(app.asApp(), src as any, "Hello world", {
    ...SETTINGS,
    extractFolder: "Box",
  });
  assert.equal(r.file!.path, "Box/Hello world 2.md");
});

test("createExtract rejects an empty selection", async () => {
  const app = new FakeApp();
  const src = app.seed("T.md", { [IR_KEYS.type]: "topic" });
  const r = await createExtract(app.asApp(), src as any, "   ", SETTINGS);
  assert.equal(r.file, undefined);
  assert.match(r.error!, /Nothing selected/);
});

test("createExtract strips YAML accidentally included in the selection", async () => {
  const app = new FakeApp();
  const src = app.seed("T.md", { [IR_KEYS.type]: "topic" });
  const sel = "---\nir-type: topic\nir-priority: 33\n---\nKept text";
  const r = await createExtract(app.asApp(), src as any, sel, SETTINGS);
  assert.ok(r.file);
  assert.equal(app.bodyOf(r.file!.path), "Kept text\n");
});

test("createCloze hides the selected span inside its line context", async () => {
  const app = new FakeApp();
  const src = app.seed("src/Topic.md", { [IR_KEYS.type]: "topic" });
  const editor = fakeEditor(
    ["The quick brown fox"],
    { line: 0, ch: 4 },
    { line: 0, ch: 9 },
  );

  const r = await createCloze(app.asApp(), src as any, editor, SETTINGS);
  assert.ok(r.file, r.error);
  assert.equal(r.file!.path, "src/quick.md");
  assert.equal(app.bodyOf("src/quick.md"), "The {{c1::quick}} brown fox\n");
  const cfm = app.frontmatterOf("src/quick.md")!;
  assert.equal(cfm[IR_KEYS.type], "item");
  assert.equal(cfm[IR_KEYS.parent], "src/Topic.md");
  // A cloze item is graded, so it gets an FSRS card, not a topic schedule.
  assert.equal(cfm[IR_KEYS.state], 0);
  assert.equal(IR_KEYS.interval in cfm, false);
});

test("createCloze keeps multi-line context", async () => {
  const app = new FakeApp();
  const src = app.seed("Topic.md", { [IR_KEYS.type]: "extract" });
  const editor = fakeEditor(
    ["alpha beta", "gamma delta"],
    { line: 0, ch: 6 },
    { line: 1, ch: 5 },
  );

  const r = await createCloze(app.asApp(), src as any, editor, SETTINGS);
  assert.ok(r.file, r.error);
  assert.equal(app.bodyOf(r.file!.path), "alpha {{c1::beta\ngamma}} delta\n");
});

// `markExtractedSpan` and its three tests deleted under DESIGN §Q3: extracts
// and clozes no longer mutate the source body. Highlights now render as
// decoration-only overlays painted from ledger anchors, so the contract these
// tests defended (chrome present in the body, propagated to ancestors) is no
// longer one the plugin promises.

test("markAsTopic computes SM20 A-Factor from note body length when body is non-empty", async () => {
  const app = new FakeApp();
  const shortFile = app.seed("Short.md", {}, "Short body.");
  const longFile = app.seed("Long.md", {}, "x".repeat(10_000));

  await markAsTopic(app.asApp(), shortFile as any, SETTINGS);
  await markAsTopic(app.asApp(), longFile as any, SETTINGS);

  const shortAf = app.frontmatterOf("Short.md")![IR_KEYS.aFactor] as number;
  const longAf = app.frontmatterOf("Long.md")![IR_KEYS.aFactor] as number;
  assert.ok(shortAf > longAf);
  assert.ok(longAf > 1.25 && longAf < 1.3);
});

test("createExtract blends child A-Factor, decays parent A-Factor by 0.95, and spreads priority when rng is provided", async () => {
  const app = new FakeApp();
  const src = app.seed(
    "src/Topic.md",
    {
      [IR_KEYS.type]: "topic",
      [IR_KEYS.priority]: 30,
      [IR_KEYS.aFactor]: 2.0,
    },
    "A long parent body",
  );

  const r = await createExtract(app.asApp(), src as any, "Extracted child passage with enough characters", {
    ...SETTINGS,
    extractPriorityRng: () => 0.5,
  });
  assert.ok(r.file, r.error);
  const childFm = app.frontmatterOf(r.file!.path)!;
  const parentFm = app.frontmatterOf("src/Topic.md")!;
  // Parent A-Factor decayed from 2.0 to (2.0 - 1.01) * 0.95 + 1.01 = 1.9505
  assert.ok(Math.abs((parentFm[IR_KEYS.aFactor] as number) - 1.9505) < 1e-6);
  assert.equal(typeof childFm[IR_KEYS.aFactor], "number");
  assert.ok((childFm[IR_KEYS.aFactor] as number) >= 1.2 && (childFm[IR_KEYS.aFactor] as number) <= 2.0);
  assert.notEqual(childFm[IR_KEYS.priority], 30);
});

test("dismiss is reversible and lossless; non-IR is refused", async () => {
  const app = new FakeApp();
  const t = app.seed("T.md", {
    [IR_KEYS.type]: "topic",
    [IR_KEYS.priority]: 40,
  });

  assert.equal(isDismissed(app.asApp(), t as any), false);
  assert.equal(await setDismissed(app.asApp(), t as any, true), true);
  assert.equal(app.frontmatterOf("T.md")![IR_KEYS.dismissed], true);
  assert.equal(isDismissed(app.asApp(), t as any), true);

  assert.equal(await setDismissed(app.asApp(), t as any, false), true);
  assert.equal(IR_KEYS.dismissed in app.frontmatterOf("T.md")!, false);
  assert.equal(app.frontmatterOf("T.md")![IR_KEYS.priority], 40);

  const plain = app.seed("P.md");
  assert.equal(await setDismissed(app.asApp(), plain as any, true), false);
});

test("generatedNoteBaseFolder: configured folder wins over beside-source", () => {
  assert.equal(generatedNoteBaseFolder("Extracts", "Papers"), "Extracts");
  assert.equal(generatedNoteBaseFolder("  Extracts  ", "Papers"), "Extracts");
  assert.equal(generatedNoteBaseFolder("a/b/c", "Papers"), "a/b/c");
});

test("generatedNoteBaseFolder: empty means beside the source, not the vault root", () => {
  // Regression: promotion put generated notes at the vault root when the
  // folder was empty, while createChildNote and occlusionFromImageFile both
  // place them beside the source.
  assert.equal(generatedNoteBaseFolder("", "Papers"), "Papers");
  assert.equal(generatedNoteBaseFolder("", "Papers/Chapter"), "Papers/Chapter");
});

test("generatedNoteBaseFolder: root source and no source both mean root", async () => {
  assert.equal(generatedNoteBaseFolder("", "/"), "");
  assert.equal(generatedNoteBaseFolder("", ""), "");
  assert.equal(generatedNoteBaseFolder("", null), "");
  assert.equal(generatedNoteBaseFolder("", undefined), "");
});

test("generatedNoteBaseFolder: a traversal folder falls back to the source", () => {
  assert.equal(generatedNoteBaseFolder("../escape", "Papers"), "Papers");
  assert.equal(generatedNoteBaseFolder("../escape", ""), "");
  // A leading slash is normalization, not an escape: "/abs" is vault-relative.
  assert.equal(generatedNoteBaseFolder("/abs", "Papers"), "abs");
});
