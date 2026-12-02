// Plot's marks are placed against the artwork - the box round the lines that are drawn - since
// 2026-12-01 (Tom): new ones start there, and a drawing that stored the margins or the artboard is
// read as the artwork, its distances kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { againstArtwork, DEFAULT_BLOCKS, DEFAULT_SIGNATURE } from "../src/shared/lib/drawing/plotStamps";

test("new blocks and signatures are placed from the artwork", () => {
  for (const a of [DEFAULT_BLOCKS, DEFAULT_SIGNATURE]) assert.deepEqual([a.x.from, a.y.from], ["artwork", "artwork"]);
});

test("a drawing saved against the margins is read against the artwork, its distances kept", () => {
  const saved = {
    x: { mm: 6, edge: "left" as const, side: "inside" as const, from: "margins" as const },
    y: { mm: 9, edge: "bottom" as const, side: "outside" as const, from: "artboard" as const },
  };
  const read = againstArtwork(saved)!;
  assert.deepEqual(read.x, { ...saved.x, from: "artwork" });
  assert.deepEqual(read.y, { ...saved.y, from: "artwork" });
});
