// Centerlines' Join within: a line that starts near where the last one ended carries on from it, pen
// down - fewer separate lines, nothing left out (Tom, 2026-12-01).
import { test } from "node:test";
import assert from "node:assert/strict";
import { joinNear } from "../src/shared/lib/drawing/effects/centerlines";

const line = (...pts: [number, number][]) => pts.map(([x, y]) => ({ x, y }));
const mm = 1 / 25.4;

test("lines whose ends are within the distance become one, every point kept", () => {
  const a = line([0, 0], [1, 0]);
  const b = line([1 + 0.5 * mm, 0], [2, 0]);   // half a millimetre on
  const c = line([2, 0.5], [3, 0.5]);           // half an inch away
  const out = joinNear([a, b, c], 1 * mm);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], [...a, ...b]);
  assert.deepEqual(out[1], c);
});

test("lines that meet exactly share the point where they meet", () => {
  const out = joinNear([line([0, 0], [1, 0]), line([1, 0], [1, 1])], 1 * mm);
  assert.deepEqual(out, [line([0, 0], [1, 0], [1, 1])]);
});

test("0 joins nothing", () => {
  const lines = [line([0, 0], [1, 0]), line([1, 0], [2, 0])];
  assert.equal(joinNear(lines, 0), lines);
});
