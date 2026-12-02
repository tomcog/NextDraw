// Drop paths: Studio's canvas must leave out exactly the paths Plot will. The numbers below are what
// droppaths.py gives for the same drawing and the same settings: if either side changes how it counts
// or chooses, this fails - change both together.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "linkedom";
import { cleanDropPaths, dropPathsIn, mix, subpaths, type DropPaths } from "../src/shared/lib/drawing/dropPaths";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"><metadata><path d="M0 0 L1 1"/></metadata>
<g inkscape:groupmode="layer" inkscape:label="Black" id="Black"><path d="M0 0 L1 0 m0 1 l1 0 M3 3 L4 4"/><line x1="0" y1="0" x2="1" y2="1"/><g><polyline points="0,0 1,1"/><rect x="0" y="0" width="1" height="1"/></g><text>hi</text></g>
<g inkscape:groupmode="layer" inkscape:label="%sources" id="s"><path d="M0 0 L9 9"/></g>
<g inkscape:groupmode="layer" inkscape:label="Red" id="Red"><circle r="1"/><path d="m1 1 2 2 3 3 z m1 1 l1 1"/><ellipse rx="1" ry="1"/></g></svg>`;

const run = (rule: Partial<DropPaths>) => {
  const doc = new DOMParser().parseFromString(SVG, "image/svg+xml") as unknown as Document;
  const root = doc.documentElement;
  const counts = dropPathsIn(root, cleanDropPaths(rule)!);
  const ds = [...root.getElementsByTagName("path")].map((p) => p.getAttribute("d"));
  return { ...counts, ds };
};

test("the mix is the server's, number for number", () => {
  assert.deepEqual([0, 1, 2].map((i) => mix(1, i)), [1364076727, 2980047484, 232174035]);
  assert.deepEqual([...Array(10).keys()].map((i) => mix(12345, i) % 10000), [2156, 8182, 6954, 8500, 3603, 3096, 2388, 6682, 83, 8298]);
});

test("every other path, from the first", () => {
  assert.deepEqual(run({ mode: "nth", every: 2, start: 1 }), {
    dropped: 5, counted: 10, ds: ["M0 0 L1 1", "M 1 1 l 1 0", "M0 0 L9 9", "M 1 1 l 2 2 l 3 3 z"],
  });
});

test("every third path, from the second", () => {
  assert.deepEqual(run({ mode: "nth", every: 3, start: 2 }), {
    dropped: 3, counted: 10, ds: ["M0 0 L1 1", "M 0 0 L 1 0 M 3 3 L 4 4", "M0 0 L9 9", "M 2 2 l 1 1"],
  });
});

test("half at random, as the server picks them", () => {
  assert.deepEqual(run({ mode: "random", percent: 50, seed: 12345 }), {
    dropped: 5, counted: 10, ds: ["M0 0 L1 1", "M 1 1 l 1 0 M 3 3 L 4 4", "M0 0 L9 9", "M 1 1 l 2 2 l 3 3 z"],
  });
});

test("a relative move after a close starts where the closed stroke began", () => {
  const subs = subpaths("m1 1 l2 0 m3 3 l1 1z m1 0 h2");
  assert.deepEqual(subs.map((s) => s[0]), [["M", [1, 1]], ["M", [6, 4]], ["M", [7, 4]]]);
});

test("arc flags written together are read one at a time", () => {
  const subs = subpaths("M0 0 L1 1 M5 5 a1 1 0 01 2 3");
  assert.deepEqual(subs[1], [["M", [5, 5]], ["a", [1, 1, 0, 0, 1, 2, 3]]]);
});

test("off is null, and numbers are kept in range", () => {
  assert.equal(cleanDropPaths(null), null);
  assert.deepEqual(cleanDropPaths({ mode: "nth", every: 1, start: 9, percent: 200 }), { mode: "nth", percent: 99, seed: 1, every: 2, start: 2, unit: "strokes", piece: 20 });
  assert.deepEqual(cleanDropPaths({ unit: "pieces", piece: 1 })?.piece, 2);
});

// Counting pieces: each stroke cut into runs of `piece` segments. The numbers are droppaths.py's.
const LONG = `<svg xmlns="http://www.w3.org/2000/svg"><g><path d="M0 0 L1 0 L2 0 L3 0 L4 0 L5 0 L6 0 Z"/><polyline points="0,0 1,1 2,2 3,3 4,4"/><line x1="0" y1="0" x2="1" y2="1"/><rect width="1" height="1"/></g></svg>`;
const inPieces = (rule: Partial<DropPaths>) => {
  const doc = new DOMParser().parseFromString(LONG, "image/svg+xml") as unknown as Document;
  const root = doc.documentElement;
  const counts = dropPathsIn(root, cleanDropPaths({ ...rule, unit: "pieces", piece: 2 })!);
  const left = [...root.getElementsByTagName("g")[0].children].map((el) => `${el.localName} ${el.getAttribute("d") ?? ""}`.trim());
  return { ...counts, left };
};

test("pieces: every other run of two segments, from the first", () => {
  assert.deepEqual(inPieces({ mode: "nth", every: 2, start: 1 }), {
    dropped: 4, counted: 8, left: ["path M 2 0 L 3 0 L 4 0 M 6 0 L 0 0", "path M 2 2 L 3 3 L 4 4", "rect"],
  });
});

test("pieces: every other run, from the second - runs kept side by side stay one stroke", () => {
  assert.deepEqual(inPieces({ mode: "nth", every: 2, start: 2 }), {
    dropped: 4, counted: 8, left: ["path M 0 0 L 1 0 L 2 0 M 4 0 L 5 0 L 6 0", "path M 0 0 L 1 1 L 2 2", "line"],
  });
});
