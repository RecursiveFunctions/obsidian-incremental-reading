import { test } from "node:test";
import assert from "node:assert/strict";
import { locateInTextNodes } from "../src/ir/pdf-text-nodes";

test("locateInTextNodes: single text node keeps its offsets", () => {
  assert.deepEqual(locateInTextNodes([10], 3, 7), {
    startNode: 0,
    startOffset: 3,
    endNode: 0,
    endOffset: 7,
  });
});

test("locateInTextNodes: a range spanning two nodes lands on both boundaries", () => {
  assert.deepEqual(locateInTextNodes([10, 10], 5, 15), {
    startNode: 0,
    startOffset: 5,
    endNode: 1,
    endOffset: 5,
  });
});

test("locateInTextNodes: Infinity reaches the end of the last node", () => {
  assert.deepEqual(locateInTextNodes([10, 4], 0, Infinity), {
    startNode: 0,
    startOffset: 0,
    endNode: 1,
    endOffset: 4,
  });
});

test("locateInTextNodes: zero-length text nodes never win a boundary", () => {
  // node 1 has no characters, so offset 11 belongs to node 2
  assert.deepEqual(locateInTextNodes([10, 0, 5], 11, 13), {
    startNode: 2,
    startOffset: 1,
    endNode: 2,
    endOffset: 3,
  });
  // an end that lands exactly on a node boundary clamps to that node
  assert.deepEqual(locateInTextNodes([10, 0, 5], 0, 10), {
    startNode: 0,
    startOffset: 0,
    endNode: 0,
    endOffset: 10,
  });
});

test("locateInTextNodes: offsets are clamped, and empty ranges are refused", () => {
  // end past the total length clamps to the end rather than failing
  assert.deepEqual(locateInTextNodes([6, 4], 4, 99), {
    startNode: 0,
    startOffset: 4,
    endNode: 1,
    endOffset: 4,
  });
  assert.equal(locateInTextNodes([], 0, 5), null);
  assert.equal(locateInTextNodes([0], 0, Infinity), null);
  assert.equal(locateInTextNodes([5], 5, 9), null);
  assert.equal(locateInTextNodes([5, 5], 3, 3), null);
});