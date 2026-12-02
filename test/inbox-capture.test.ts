import { test } from "node:test";
import assert from "node:assert/strict";
import {
  captureRefToReferenceMetadata,
  formatCapturedClozeBody,
  normalizeCaptureUrl,
  parseInboxEnvelope,
  sanitizeCaptureStem,
} from "../src/ir/inbox-capture";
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
