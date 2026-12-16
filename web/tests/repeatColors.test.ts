// A repeat in colors: the copies walk through a list of pens, each copy drawn and saved on its
// color's layer. The orders, the file the copies are written into, and the trip back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "linkedom";
import { buildSvg } from "../src/shared/lib/drawing/svg";
import { parseDrawing } from "../src/shared/lib/drawing/parse";
import { colorIndex, copyLayers, layerViews, placements, type Repeat, type RepeatColors } from "../src/shared/lib/drawing/repeat";
import { bakedCopies } from "../src/studio/lib/shapeEdits";
import type { Layer, Page, Shape } from "../src/shared/lib/drawing/shapes";

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

const page: Page = { w: 11, h: 8.5 };
const layers: Layer[] = [
  { id: "a", name: "Black", color: "#1d1d1f" },
  { id: "b", name: "Red", color: "#d02020" },
  { id: "c", name: "Blue", color: "#2040d0" },
  { id: "d", name: "Yellow", color: "#f0d020" },
];
const known = new Set(layers.map((l) => l.id));
const colors = (patch: Partial<RepeatColors> = {}): RepeatColors => ({ layers: ["a", "b", "c", "d"], order: "turn", every: 1, seed: 7, ...patch });
const spin = (c: RepeatColors): Repeat => ({ kind: "step", copies: 9, moveX: 0, moveY: 0, scale: 98, turn: 2, colors: c });
const square = (c: RepeatColors): Shape => ({ id: "sq", kind: "rect", x: 1, y: 1, x2: 3, y2: 3, layerId: "a", repeat: spin(c) });
const walk = (c: RepeatColors, n: number) => Array.from({ length: n }, (_, i) => c.layers[colorIndex(c, i)]).join("");

test("in turn, back and forth, and so many to a color", () => {
  assert.equal(walk(colors(), 10), "abcdabcdab");
  assert.equal(walk(colors({ order: "bounce" }), 10), "abcdcbabcd");
  assert.equal(walk(colors({ every: 2 }), 10), "aabbccddaa");
  assert.equal(walk(colors({ layers: ["a", "b"], order: "bounce" }), 5), "ababa");
});

test("random is the same for the same seed, uses every color, and keeps runs together", () => {
  const c = colors({ order: "random", every: 3 });
  const a = walk(c, 300);
  assert.equal(a, walk(c, 300));
  assert.notEqual(a, walk({ ...c, seed: 8 }, 300));
  for (const id of c.layers) assert.ok(a.includes(id), `${id} never picked`);
  for (let i = 0; i < 300; i += 3) assert.equal(new Set(a.slice(i, i + 3)).size, 1);
});

test("each layer sees only its own copies, and together they are all of them", () => {
  const s = square(colors());
  assert.deepEqual(copyLayers(s, known), ["a", "b", "c", "d", "a", "b", "c", "d", "a", "b"]);
  const views = layerViews([s], known);
  assert.equal(views.length, 4);
  const seen = views.flatMap((v) => placements(v).map((p) => `${v.layerId}${p.n}`)).sort();
  assert.deepEqual(seen, ["a0", "a4", "a8", "b1", "b5", "b9", "c2", "c6", "d3", "d7"]);
  // A color whose layer is gone falls back to the shape's own.
  assert.deepEqual(copyLayers(s, new Set(["a", "b"])).join(""), "abababab" + "ab");
});

test("the file has each copy on its color's layer, and opens again with the colors", () => {
  const s = square(colors({ order: "bounce", every: 2 }));
  const file = buildSvg([s], [], layers, page, { toolName: "" });
  const doc = new DOMParser().parseFromString(file, "image/svg+xml");
  const on = (name: string) => [...doc.querySelectorAll(`g[inkscape\\:label="${name}"] rect`)].map((r) => r.getAttribute("id"));
  // bounce, two to a color: a a b b c c d d c c
  assert.deepEqual(on("Black"), ["sq", "sq-r2"]);
  assert.deepEqual(on("Red"), ["sq-r3", "sq-r4"]);
  assert.deepEqual(on("Blue"), ["sq-r5", "sq-r6", "sq-r9", "sq-r10"]);
  assert.deepEqual(on("Yellow"), ["sq-r7", "sq-r8"]);
  const back = parseDrawing(file);
  assert.equal(back.shapes.length, 1);
  const got = back.shapes[0];
  const nameOf = new Map(back.layers.map((l) => [l.id, l.name]));
  assert.equal(nameOf.get(got.layerId), "Black");
  assert.deepEqual(got.repeat?.colors?.layers.map((id) => nameOf.get(id)), ["Black", "Red", "Blue", "Yellow"]);
  assert.equal(got.repeat?.colors?.order, "bounce");
  assert.equal(got.repeat?.colors?.every, 2);
  // And it writes out the same again.
  assert.equal(buildSvg(back.shapes, back.fills, back.layers, back.page, { toolName: "" }).replace(/layer-[\w-]+/g, ""), file.replace(/layer-[\w-]+/g, ""));
});

test("baking puts each copy on its color's layer", () => {
  const made = bakedCopies(square(colors()), known);
  assert.equal(made.map((m) => m.layerId).join(""), "abcdabcdab");
  assert.ok(made.every((m) => !m.repeat));
});

test("switching kinds keeps each kind's numbers, colors and all, through a save", async () => {
  const { switchRepeat } = await import("../src/shared/lib/drawing/repeat");
  const s = square(colors());
  const asRing = switchRepeat(s.repeat!, "ring", s);
  assert.equal(asRing.kind, "ring");
  assert.deepEqual(asRing.colors, s.repeat!.colors);
  const tuned = { ...asRing, count: 12 } as Repeat;
  const back = switchRepeat(tuned, "step", s);
  assert.deepEqual({ ...back, kept: undefined }, { ...s.repeat!, kept: undefined });
  assert.equal((back.kept?.ring as { count: number }).count, 12);
  const file = buildSvg([{ ...s, repeat: back }], [], layers, page, { toolName: "" });
  const read = parseDrawing(file).shapes[0].repeat!;
  const ring = switchRepeat(read, "ring", s);
  assert.equal(ring.kind, "ring");
  assert.equal((ring as { count: number }).count, 12);
});

test("a repeat put by when Duplicate is unticked draws nothing and comes back from the file", () => {
  const s = square(colors({ order: "bounce" }));
  const off: Shape = { ...s, repeat: undefined, repeatOff: s.repeat };
  assert.equal(placements(off).length, 1);
  const file = buildSvg([off], [], layers, page, { toolName: "" });
  assert.equal((file.match(/<rect /g) ?? []).length, 1);
  const read = parseDrawing(file);
  const got = read.shapes[0];
  assert.equal(got.repeat, undefined);
  assert.equal(got.repeatOff?.kind, "step");
  assert.equal((got.repeatOff as { copies: number }).copies, 9);
  const nameOf = new Map(read.layers.map((l) => [l.id, l.name]));
  // The empty color layers aren't in the file, so they're made again from their inks.
  assert.deepEqual(got.repeatOff?.colors?.layers.map((id) => nameOf.get(id)), ["Black", "Red", "Blue", "Yellow"]);
  assert.equal(read.layers.find((l) => l.name === "Red")?.color, "#d02020");
  assert.equal(got.repeatOff?.colors?.inks, undefined);
});
