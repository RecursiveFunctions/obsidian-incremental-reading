import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cloneDomRange,
  commitStagedPriorityExtract,
  type CapturedReviewSelection,
  type StagedPriorityExtractTarget,
} from "../src/ir/priority-extract-target";

interface FakeRange {
  text: string;
  cloneRange(): FakeRange;
}

function makeFakeRange(initial: string): FakeRange {
  const r: FakeRange = {
    text: initial,
    cloneRange() {
      return makeFakeRange(r.text);
    },
  };
  return r;
}

test("cloneDomRange snapshots the DOM Range before input focus mutates live selection (#146)", () => {
  const live = makeFakeRange("selected reading passage");
  const captured = cloneDomRange(live);
  live.text = "";
  assert.ok(captured);
  assert.equal(captured.text, "selected reading passage");
  assert.equal(cloneDomRange(null), null);
});

test("commitStagedPriorityExtract commits Markdown reading-view range even after active leaf moved to priority panel (#146)", async () => {
  const live = makeFakeRange("reading view sentence");
  const capturedRange = cloneDomRange(live);
  live.text = "";

  const mv = { filePath: "notes/topic.md" };
  const staged: StagedPriorityExtractTarget<string, unknown, typeof mv, FakeRange> = {
    kind: "markdown",
    view: mv,
    filePath: "notes/topic.md",
    capturedRange,
    hadSelection: true,
    computed: { priority: 28, label: "reading view sentence" },
  };

  const calls: Array<{ priority: number; rangeText: string | null }> = [];
  const notices: string[] = [];

  const committed = await commitStagedPriorityExtract(17, staged, {
    extractPdf: async () => {
      throw new Error("unexpected pdf branch");
    },
    currentReviewElementId: () => null,
    extractReview: async () => {
      throw new Error("unexpected review branch");
    },
    markdownCurrentFilePath: (v) => v.filePath,
    markdownHasLiveOrHeldSelection: () => false,
    extractMarkdown: async (_v, opts, range) => {
      calls.push({
        priority: opts.priorityOverride,
        rangeText: range?.text ?? null,
      });
    },
    onStaleTarget: (msg) => notices.push(msg),
  });

  assert.equal(committed, true);
  assert.deepEqual(notices, []);
  assert.deepEqual(calls, [{ priority: 17, rangeText: "reading view sentence" }]);
});

test("commitStagedPriorityExtract commits Markdown source-mode or held Ctrl-selection when capturedRange is null (#146)", async () => {
  const mv = { filePath: "notes/source.md" };
  const staged: StagedPriorityExtractTarget<string, unknown, typeof mv, FakeRange> = {
    kind: "markdown",
    view: mv,
    filePath: "notes/source.md",
    capturedRange: null,
    hadSelection: true,
    computed: { priority: 35, label: "editor selection" },
  };

  let receivedPriority: number | null = null;
  const committed = await commitStagedPriorityExtract(42, staged, {
    extractPdf: async () => {},
    currentReviewElementId: () => null,
    extractReview: async () => {},
    markdownCurrentFilePath: (v) => v.filePath,
    markdownHasLiveOrHeldSelection: () => true,
    extractMarkdown: async (_v, opts, range) => {
      receivedPriority = opts.priorityOverride;
      assert.equal(range, null);
    },
    onStaleTarget: () => {
      throw new Error("should not be stale");
    },
  });

  assert.equal(committed, true);
  assert.equal(receivedPriority, 42);
});

test("commitStagedPriorityExtract warns instead of silently dropping when Markdown note closed or switched before commit (#146)", async () => {
  const mv = { filePath: "notes/other.md" };
  const staged: StagedPriorityExtractTarget<string, unknown, typeof mv, FakeRange> = {
    kind: "markdown",
    view: mv,
    filePath: "notes/original.md",
    capturedRange: makeFakeRange("hello"),
    hadSelection: true,
    computed: { priority: 20, label: "hello" },
  };

  const notices: string[] = [];
  let extracted = false;
  const committed = await commitStagedPriorityExtract(15, staged, {
    extractPdf: async () => {},
    currentReviewElementId: () => null,
    extractReview: async () => {},
    markdownCurrentFilePath: (v) => v.filePath,
    markdownHasLiveOrHeldSelection: () => true,
    extractMarkdown: async () => {
      extracted = true;
    },
    onStaleTarget: (msg) => notices.push(msg),
  });

  assert.equal(committed, false);
  assert.equal(extracted, false);
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /changed or closed/i);
});

test("commitStagedPriorityExtract commits Review card selection after priority panel stole focus (#146)", async () => {
  const capturedSelection: CapturedReviewSelection = {
    ok: true,
    text: "review card span",
    start: 10,
    end: 26,
  };
  const rv = { elementId: "el_card_1" };
  const staged: StagedPriorityExtractTarget<string, typeof rv, unknown, FakeRange> = {
    kind: "review",
    view: rv,
    elementId: "el_card_1",
    capturedSelection,
    computed: { priority: 22, label: "review card span" },
  };

  const reviewCalls: Array<{
    priority: number;
    sel: CapturedReviewSelection | undefined;
  }> = [];
  const committed = await commitStagedPriorityExtract(11, staged, {
    extractPdf: async () => {},
    currentReviewElementId: (v) => v.elementId,
    extractReview: async (_v, opts) => {
      reviewCalls.push({
        priority: opts.priorityOverride,
        sel: opts.capturedSelection,
      });
    },
    markdownCurrentFilePath: () => null,
    markdownHasLiveOrHeldSelection: () => false,
    extractMarkdown: async () => {},
    onStaleTarget: () => {
      throw new Error("should not be stale");
    },
  });

  assert.equal(committed, true);
  assert.deepEqual(reviewCalls, [{ priority: 11, sel: capturedSelection }]);
});

test("commitStagedPriorityExtract warns if Review card advanced or closed before commit", async () => {
  const rv = { elementId: "el_card_2" };
  const staged: StagedPriorityExtractTarget<string, typeof rv, unknown, FakeRange> = {
    kind: "review",
    view: rv,
    elementId: "el_card_1",
    capturedSelection: { ok: true, text: "abc", start: 0, end: 3 },
    computed: { priority: 22, label: "abc" },
  };

  const notices: string[] = [];
  const committed = await commitStagedPriorityExtract(11, staged, {
    extractPdf: async () => {},
    currentReviewElementId: (v) => v.elementId,
    extractReview: async () => {
      throw new Error("must not extract from wrong card");
    },
    markdownCurrentFilePath: () => null,
    markdownHasLiveOrHeldSelection: () => false,
    extractMarkdown: async () => {},
    onStaleTarget: (msg) => notices.push(msg),
  });

  assert.equal(committed, false);
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /review card changed/i);
});

test("commitStagedPriorityExtract dispatches staged PDF selection with chosen priority", async () => {
  const staged: StagedPriorityExtractTarget<
    { pdfPath: string; text: string },
    unknown,
    unknown,
    FakeRange
  > = {
    kind: "pdf",
    selection: { pdfPath: "papers/a.pdf", text: "theorem 1" },
    computed: { priority: 30, label: "theorem 1" },
  };

  const pdfCalls: Array<{ pdfPath: string | undefined; priority: number }> = [];
  const committed = await commitStagedPriorityExtract(9, staged, {
    extractPdf: async (sel, opts) => {
      pdfCalls.push({ pdfPath: sel?.pdfPath, priority: opts.priorityOverride });
    },
    currentReviewElementId: () => null,
    extractReview: async () => {},
    markdownCurrentFilePath: () => null,
    markdownHasLiveOrHeldSelection: () => false,
    extractMarkdown: async () => {},
    onStaleTarget: () => {},
  });

  assert.equal(committed, true);
  assert.deepEqual(pdfCalls, [{ pdfPath: "papers/a.pdf", priority: 9 }]);
});

test("commitStagedPriorityExtract preserves immutable capturedText when live selection and Range collapse before commit", async () => {
  const mv = { filePath: "notes/reading.md" };
  const staged: StagedPriorityExtractTarget<unknown, unknown, typeof mv, FakeRange> = {
    kind: "markdown",
    view: mv,
    filePath: "notes/reading.md",
    capturedRange: null,
    capturedText: "Immutable captured prose that survived virtualization.",
    hadSelection: false,
    computed: { priority: 33, label: "Immutable captured prose" },
  };

  const calls: Array<{ priority: number; capturedText?: string }> = [];
  const committed = await commitStagedPriorityExtract(33, staged, {
    extractPdf: async () => {},
    currentReviewElementId: () => null,
    extractReview: async () => {},
    markdownCurrentFilePath: (v) => v.filePath,
    markdownHasLiveOrHeldSelection: () => false,
    extractMarkdown: async (_v, opts) => {
      calls.push({
        priority: opts.priorityOverride,
        capturedText: opts.capturedText,
      });
    },
    onStaleTarget: () => {
      throw new Error("should not report stale target when capturedText is staged");
    },
  });

  assert.equal(committed, true);
  assert.deepEqual(calls, [
    {
      priority: 33,
      capturedText: "Immutable captured prose that survived virtualization.",
    },
  ]);
});
