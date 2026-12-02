import { test } from "node:test";
import assert from "node:assert/strict";
import {
  captureRefToReferenceMetadata,
  consumeInboxFilesWithPort,
  decodeCaptureProtocolPayload,
  formatCapturedClozeBody,
  MAX_ENVELOPE_JSON_CHARS,
  normalizeCaptureUrl,
  parseInboxEnvelope,
  parseInboxEpochMs,
  parseInboxPriority,
  sanitizeCapturedMarkdown,
  sanitizeCaptureStem,
} from "../src/ir/inbox-capture";
import { readReferenceFromFrontmatterWithSource } from "../src/ir/concepts-references";
import {
  buildDuplicateIndex,
  findDuplicateTopicOrExtract,
} from "../src/ir/bulk-import";

test("normalizeCaptureUrl strips tracking params and hashes and rejects non-web schemes", () => {
  assert.equal(
    normalizeCaptureUrl(
      "https://example.com/article?id=42&utm_source=x&fbclid=abc#section-2",
    ),
    "https://example.com/article?id=42",
  );
  assert.equal(normalizeCaptureUrl("javascript:alert(1)"), "");
  assert.equal(normalizeCaptureUrl("file:///etc/passwd"), "");
  assert.equal(normalizeCaptureUrl(""), "");
});

test("formatCapturedClozeBody wraps plain selections and preserves existing cloze syntax", () => {
  assert.equal(formatCapturedClozeBody("mitochondria"), "{{c1::mitochondria}}");
  assert.equal(
    formatCapturedClozeBody("mitochondria", "organelle"),
    "{{c1::mitochondria::organelle}}",
  );
  assert.equal(
    formatCapturedClozeBody("The {{c1::powerhouse}} of the cell", "ignored"),
    "The {{c1::powerhouse}} of the cell",
  );
});

test("parseInboxEnvelope validates topic, extract, cloze, and media-clip items", () => {
  const raw = JSON.stringify({
    schemaVersion: 1,
    id: "cap_1795000000000_test",
    createdAt: 1795000000000,
    items: [
      {
        kind: "topic",
        url: "https://arxiv.org/abs/2401.00001?utm_medium=social#top",
        title: "Paper: Attention Mechanisms",
        markdown: "# Abstract\n\nBody text.",
        priority: 120,
        concept: "ML",
        targetFolder: "../escape",
        reference: {
          title: "Paper: Attention Mechanisms",
          author: "Jane Doe",
          link: "https://arxiv.org/abs/2401.00001",
        },
      },
      {
        kind: "extract",
        parentUrl: "https://arxiv.org/abs/2401.00001",
        parentTitle: "Paper: Attention Mechanisms",
        selectionMarkdown: "Key sentence from section 2.",
        priority: 18,
        reference: { link: "https://arxiv.org/abs/2401.00001" },
      },
      {
        kind: "cloze",
        parentUrl: "https://arxiv.org/abs/2401.00001",
        parentTitle: "Paper: Attention Mechanisms",
        selectionMarkdown: "Transformer",
        clozeHint: "architecture",
        reference: { link: "https://arxiv.org/abs/2401.00001" },
      },
      {
        kind: "media-clip",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&gclid=123",
        title: "Lecture 4",
        startSec: 410,
        stopSec: 445,
        transcript: "Caption segment.",
        reference: { link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
      },
    ],
  });

  const env = parseInboxEnvelope(raw);
  assert.ok(env);
  assert.equal(env.items.length, 4);

  const topic = env.items[0]!;
  assert.equal(topic.kind, "topic");
  if (topic.kind === "topic") {
    assert.equal(topic.url, "https://arxiv.org/abs/2401.00001");
    assert.equal(topic.priority, 100);
    assert.equal(topic.targetFolder, undefined);
    assert.deepEqual(captureRefToReferenceMetadata(topic.reference), {
      title: "Paper: Attention Mechanisms",
      author: "Jane Doe",
      link: "https://arxiv.org/abs/2401.00001",
    });
  }

  const clip = env.items[3]!;
  assert.equal(clip.kind, "media-clip");
  if (clip.kind === "media-clip") {
    assert.equal(clip.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    assert.equal(clip.startSec, 410);
    assert.equal(clip.stopSec, 445);
  }

  assert.equal(parseInboxEnvelope('{"schemaVersion":2,"items":[]}'), null);
  assert.equal(parseInboxEnvelope("not json"), null);
  assert.equal(sanitizeCaptureStem("A/B:C*D?"), "A B C D");
});

test("buildDuplicateIndex indexes ir_ref.link in frontmatter and element reference.link", () => {
  const index = buildDuplicateIndex({
    elements: [
      {
        id: "el_ref",
        notePath: "Reading/RefTopic.md",
        reference: { link: "https://example.com/ref-article" },
      },
    ],
    notes: [
      {
        path: "Reading/FmRef.md",
        title: "FmRef",
        frontmatter: {
          ir_ref: { title: "FmRef", link: "https://example.com/fm-article/" },
        },
      },
    ],
  });

  const hit1 = findDuplicateTopicOrExtract(index, {
    url: "https://www.example.com/ref-article#frag",
  });
  assert.equal(hit1?.notePath, "Reading/RefTopic.md");

  const hit2 = findDuplicateTopicOrExtract(index, {
    url: "http://example.com/fm-article",
  });
  assert.equal(hit2?.notePath, "Reading/FmRef.md");
});

test("sanitizeCapturedMarkdown strips active HTML, remote image beacons, and prototype concept names", () => {
  const dirty = [
    "# Heading",
    "<script>require('child_process').exec('id')</script>",
    "<iframe src=\"https://evil.example/frame\"></iframe>",
    "<svg onload=\"alert(1)\"><circle r=\"5\"/></svg>",
    "Safe text with `inline <script> code` and:",
    "![beacon](https://tracker.example/pixel.png)",
    "<img src=\"https://tracker.example/2.png\" alt=\"Diagram alt\" />",
  ].join("\n\n");

  const clean = sanitizeCapturedMarkdown(dirty);
  assert.ok(!clean.includes("child_process"), "strips raw <script> block");
  assert.ok(!clean.includes("<iframe"), "strips <iframe>");
  assert.ok(!clean.includes("<svg"), "strips <svg>");
  assert.ok(!clean.includes("tracker.example"), "strips remote Markdown & HTML image beacons");
  assert.ok(clean.includes("Diagram alt"), "preserves image alt text");
  assert.ok(clean.includes("`inline <script> code`"), "preserves inline code spans");

  const env = parseInboxEnvelope(
    JSON.stringify({
      schemaVersion: 1,
      id: "cap_sec",
      createdAt: 1,
      items: [
        {
          kind: "topic",
          url: "https://example.com/sec",
          title: "Sec",
          markdown: dirty,
          priority: 20,
          concept: "__proto__",
          reference: { link: "https://example.com/sec" },
        },
      ],
    }),
  );
  assert.ok(env);
  const item = env.items[0]!;
  assert.equal(item.kind, "topic");
  if (item.kind === "topic") {
    assert.equal(item.concept, undefined);
    assert.ok(!item.markdown.includes("tracker.example"));
  }
});

test("decodeCaptureProtocolPayload and consumeInboxFilesWithPort isolate URI and filesystem adapters", async () => {
  assert.equal(decodeCaptureProtocolPayload(undefined).kind, "empty");
  assert.equal(decodeCaptureProtocolPayload("x".repeat(40_000)).kind, "oversized");
  assert.equal(decodeCaptureProtocolPayload("not-json").kind, "invalid");

  const validEnv = JSON.stringify({
    schemaVersion: 1,
    id: "cap_port_1",
    createdAt: 1,
    items: [
      {
        kind: "topic",
        url: "https://example.com/port",
        title: "Port Topic",
        markdown: "Body",
        priority: 30,
        reference: { link: "https://example.com/port" },
      },
    ],
  });
  const decoded = decodeCaptureProtocolPayload(encodeURIComponent(validEnv));
  assert.equal(decoded.kind, "ok");
  if (decoded.kind === "ok") {
    assert.equal(decoded.firstItemSummary, "Port Topic (https://example.com/port)");
  }

  const removed: string[] = [];
  const res = await consumeInboxFilesWithPort(
    {
      async exists(p) {
        return p === ".ir/inbox";
      },
      async list() {
        return {
          files: [
            ".ir/inbox/cap_1.json",
            ".ir/inbox/cap_oversized.json",
            ".ir/inbox/../escape.json",
          ],
          folders: [],
        };
      },
      async stat(p) {
        return p.includes("oversized")
          ? { size: MAX_ENVELOPE_JSON_CHARS + 1 }
          : { size: validEnv.length };
      },
      async read() {
        return validEnv;
      },
      async remove(p) {
        removed.push(p);
      },
    },
    async (env) => env.items.length,
  );
  assert.equal(res.scannedFiles, 2);
  assert.equal(res.importedItems, 1);
  assert.equal(res.skippedFiles, 1);
  assert.equal(res.failedFiles, 0);
  assert.deepEqual(removed, [".ir/inbox/cap_1.json"]);
});

test("fault injection: consumeInboxFilesWithPort preserves torn writes, isolates per-file errors, and deduplicates envelope IDs", async () => {
  const validEnv1 = JSON.stringify({
    schemaVersion: 1,
    id: "cap_valid_1",
    createdAt: 1,
    items: [
      {
        kind: "topic",
        url: "https://example.com/1",
        title: "One",
        markdown: "Body 1",
        priority: 20,
        reference: { link: "https://example.com/1" },
      },
    ],
  });
  const validEnv2 = JSON.stringify({
    schemaVersion: 1,
    id: "cap_valid_2",
    createdAt: 2,
    items: [
      {
        kind: "topic",
        url: "https://example.com/2",
        title: "Two",
        markdown: "Body 2",
        priority: 30,
        reference: { link: "https://example.com/2" },
      },
    ],
  });

  const filesOnDisk = new Map<string, string>([
    [".ir/inbox/cap_01_torn.json", '{"schemaVersion":1,"id":"torn"'], // torn mid-write JSON
    [".ir/inbox/cap_02_ioerr.json", "THROW_READ"], // simulated disk read error
    [".ir/inbox/cap_03_ok1.json", validEnv1], // valid #1
    [".ir/inbox/cap_04_ingest_err.json", validEnv2], // valid JSON, but ingest throws on pass 1
  ]);
  const processedIds = new Set<string>();
  let failEnv2Ingest = true;

  const port = {
    async exists() {
      return true;
    },
    async list() {
      return { files: [...filesOnDisk.keys()], folders: [] };
    },
    async read(p: string) {
      const v = filesOnDisk.get(p);
      if (!v || v === "THROW_READ") throw new Error("EIO: simulated read fault");
      return v;
    },
    async remove(p: string) {
      filesOnDisk.delete(p);
    },
  };

  // Pass 1: torn file is skipped (NOT deleted), ioerr & ingest_err fail safely (NOT deleted), ok1 imports and is removed
  const pass1 = await consumeInboxFilesWithPort(
    port,
    async (env) => {
      if (env.id === "cap_valid_2" && failEnv2Ingest) {
        throw new Error("Simulated transient ledger lock error");
      }
      return env.items.length;
    },
    { processedEnvelopeIds: processedIds },
  );
  assert.equal(pass1.scannedFiles, 4);
  assert.equal(pass1.importedItems, 1);
  assert.equal(pass1.skippedFiles, 1);
  assert.equal(pass1.failedFiles, 2);
  assert.equal(filesOnDisk.has(".ir/inbox/cap_01_torn.json"), true, "torn file must not be deleted");
  assert.equal(filesOnDisk.has(".ir/inbox/cap_04_ingest_err.json"), true, "failed ingest file must remain for retry");
  assert.equal(filesOnDisk.has(".ir/inbox/cap_03_ok1.json"), false, "succeeded file is removed");

  // Pass 2: transient error clears, and cap_valid_1 is re-dropped by sync peer (deduplicated via processedIds)
  failEnv2Ingest = false;
  filesOnDisk.set(".ir/inbox/cap_03_dup.json", validEnv1);
  const pass2 = await consumeInboxFilesWithPort(
    port,
    async (env) => env.items.length,
    { processedEnvelopeIds: processedIds },
  );
  assert.equal(pass2.importedItems, 1, "only cap_valid_2 imports; cap_valid_1 duplicate is skipped");
  assert.equal(filesOnDisk.has(".ir/inbox/cap_04_ingest_err.json"), false);
  assert.equal(filesOnDisk.has(".ir/inbox/cap_03_dup.json"), false);
});

test("semantic interoperability: pipe-delimited ir_ref, string priorities, epoch seconds/ISO-8601, and MM:SS timestamps", () => {
  // 1. Obsidian Web Clipper template writes ir_ref as "Title | Author | Date | URL"
  const clipperFm = {
    "ir-type": "topic",
    "ir-priority": 33,
    ir_ref: "Attention Is All You Need | Vaswani et al. | 2017-06-12 | https://arxiv.org/abs/1706.03762",
  };
  const parsedRef = readReferenceFromFrontmatterWithSource(clipperFm);
  assert.equal(parsedRef.explicit, true);
  assert.deepEqual(parsedRef.ref, {
    title: "Attention Is All You Need",
    author: "Vaswani et al.",
    date: "2017-06-12",
    link: "https://arxiv.org/abs/1706.03762",
  });

  // Duplicate index also matches pipe-delimited ir_ref URLs
  const dupIdx = buildDuplicateIndex({
    notes: [{ path: "Reading/Attention.md", frontmatter: clipperFm }],
  });
  assert.equal(
    findDuplicateTopicOrExtract(dupIdx, { url: "https://arxiv.org/abs/1706.03762#sec1" })?.notePath,
    "Reading/Attention.md",
  );

  // 2. Postel's Law units & aliases on inbox envelopes
  assert.equal(parseInboxPriority("22.5%"), 22.5);
  assert.equal(parseInboxEpochMs(1_795_000_000), 1_795_000_000_000);
  assert.equal(parseInboxEpochMs("2026-12-01T00:00:00.000Z"), Date.parse("2026-12-01T00:00:00.000Z"));

  const env = parseInboxEnvelope(
    JSON.stringify({
      schemaVersion: "0.1.0",
      id: "cap_interop",
      createdAt: "2026-12-01T00:00:00.000Z",
      items: [
        {
          kind: "media-clip",
          link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          title: "Lecture",
          start: "06:50",
          stop: "07:25",
          priority: "18.5%",
          reference: {
            title: "Lecture",
            published: "2026-11-30",
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          },
        },
      ],
    }),
  );
  assert.ok(env);
  const clip = env.items[0]!;
  assert.equal(clip.kind, "media-clip");
  if (clip.kind === "media-clip") {
    assert.equal(clip.startSec, 410);
    assert.equal(clip.stopSec, 445);
    assert.equal(clip.priority, 18.5);
    assert.equal(clip.reference.date, "2026-11-30");
  }
});
