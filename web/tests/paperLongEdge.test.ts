// The paper goes on the plotter long edge along X, always (docs/plot.md): whichever way round a width
// and height arrive, Plot takes them that way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { longEdgeAcross } from "../src/shared/lib/constants";

test("a tall sheet is turned long edge across", () => {
  assert.deepEqual(longEdgeAcross({ paper_size: "letter", paper_w: 215.9, paper_h: 279.4 }), { paper_size: "letter", paper_w: 279.4, paper_h: 215.9 });
});

test("a wide or square sheet, or one without both numbers, is left as it is", () => {
  const wide = { paper_w: 300, paper_h: 200 };
  assert.equal(longEdgeAcross(wide), wide);
  const square = { paper_w: 300, paper_h: 300 };
  assert.equal(longEdgeAcross(square), square);
  const colorOnly = { paper_color: "#ffffff" };
  assert.equal(longEdgeAcross(colorOnly), colorOnly);
});
