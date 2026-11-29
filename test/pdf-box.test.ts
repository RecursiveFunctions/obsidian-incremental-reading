import { test } from "node:test";
import assert from "node:assert/strict";
import { fractionInBox } from "../src/ir/pdf-box";

const borderBox = { x: 360, y: 48, width: 636, height: 820 };
const contentBox = { x: 364, y: 52, width: 628, height: 812 };

test("fractionInBox returns the fraction of the reference box", () => {
  assert.deepEqual(
    fractionInBox(
      { left: 150, top: 100, width: 100, height: 50 },
      { x: 100, y: 50, width: 400, height: 200 },
    ),
    { left: 0.125, top: 0.25, width: 0.25, height: 0.25 },
  );
});

test("fractionInBox is zero on the box origin and negative outside it", () => {
  assert.deepEqual(
    fractionInBox(
      { left: 100, top: 50, width: 10, height: 10 },
      { x: 100, y: 50, width: 400, height: 200 },
    ),
    { left: 0, top: 0, width: 0.025, height: 0.05 },
  );
  assert.deepEqual(
    fractionInBox(
      { left: 90, top: 40, width: 10, height: 10 },
      { x: 100, y: 50, width: 400, height: 200 },
    ),
    { left: -0.025, top: -0.05, width: 0.025, height: 0.05 },
  );
});

test("a border-box fraction shifts when placed in the content box", () => {
  // Regression: a pdf.js `.page` carries a 4px border with `box-sizing:
  // content-box`, so the overlay layers fill the inner box while the shipped
  // math fractioned the outer one. The highlight then sat about 3px right and
  // below the text. Measured in the harness: dx 3.04, dy 3.31.
  const rect = { left: 436.66, top: 118.98, width: 404, height: 23 };
  const shipped = fractionInBox(rect, borderBox);
  const placed = {
    left: contentBox.x + shipped.left * contentBox.width,
    top: contentBox.y + shipped.top * contentBox.height,
  };
  assert.ok(
    Math.abs(placed.left - rect.left) > 2 && Math.abs(placed.top - rect.top) > 2,
    "shipped math must reproduce the visible offset",
  );
  const fixed = fractionInBox(rect, contentBox);
  assert.equal(contentBox.x + fixed.left * contentBox.width, rect.left);
  assert.equal(contentBox.y + fixed.top * contentBox.height, rect.top);
});