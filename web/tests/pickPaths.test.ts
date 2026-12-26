// Pick paths: where the numbered strokes of the server's artwork lie, for Plot's pointer to catch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "linkedom";
import { strokesOfArtwork } from "../src/plot/lib/pickPaths";
import { pickedBy } from "../src/shared/lib/drawing/strokes";
import { UNITS } from "../src/shared/lib/constants";

const root = new DOMParser().parseFromString(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
    <defs><g id="sym"><path d="M 0 0 L 1 0"/><path d="M 0 1 L 1 1"/></g></defs>
    <g class="pv-layer" id="a" display="none" transform="translate(10 0)">
      <path data-stroke="0" d="m 0 0 l 10 0 m 0 10 l -10 0 z"/>
      <circle data-stroke="2" cx="5" cy="25" r="2"/>
      <use data-stroke="3" href="#sym" x="0" y="35"/>
      <path d="M 0 0 L 9 9"/>
      <g class="pv-build"><path data-stroke="0" d="M 0 0 L 10 0"/></g>
    </g>
    <g class="pv-layer" id="b"><line data-stroke="4" x1="0" y1="0" x2="1" y2="1"/></g>
  </svg>`, "image/svg+xml").documentElement as unknown as Element;
const on = (layers: string[] | null) => strokesOfArtwork(root, 4, 4, layers);
const U = UNITS / 10; // a file unit is a tenth of an inch

test("each numbered stroke is where the page shows it, on the layers asked for", () => {
  const strokes = on(["a"]);
  assert.deepEqual([...new Set(strokes.map((s) => s.key))], ["0", "1", "2", "3"], "no build pass, no unnumbered marks");
  const box = strokes.find((s) => s.key === "1")!.box;
  assert.deepEqual([box.x0, box.x1, box.y0].map((v) => Math.round(v / U)), [10, 20, 10]);
  assert.equal(strokes.filter((s) => s.key === "3").length, 2, "a use is one path of two lines");
  assert.deepEqual([...new Set(on(null).map((s) => s.key))], ["0", "1", "2", "3", "4"]);
});

test("a press picks one, Shift adds it or takes it off, and a box catches each path once", () => {
  const strokes = on(["a"]);
  const press = (x: number, y: number, held: string[] | null) => pickedBy(strokes, [{ x: x * U, y: y * U }, { x: x * U, y: y * U }], false, held, 1);
  assert.deepEqual(press(15, 0, null), ["0"]);
  assert.deepEqual(press(15, 10, ["0"]), ["0", "1"]);
  assert.deepEqual(press(15, 10, ["0", "1"]), ["0"]);
  assert.deepEqual(press(38, 38, null), [], "a press on nothing clears");
  assert.deepEqual(press(38, 38, ["0"]), ["0"], "but not with Shift");
  assert.deepEqual(pickedBy(strokes, [{ x: 0, y: 30 * U }, { x: 40 * U, y: 40 * U }], false, null, 1), ["3"]);
});
