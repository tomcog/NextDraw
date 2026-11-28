import { test } from "node:test";
import assert from "node:assert/strict";
import { photoMarks, readTones, type Photo } from "../src/shared/lib/drawing/photo";

// A made-up photo, read without a browser, its lightness at each pixel from `light(x, y)`, 0 to 1.
const W = 200;
const H = 200;
async function picture(src: string, light: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.round(255 * Math.min(1, Math.max(0, light(x, y))));
    data.set([v, v, v, 255], (y * W + x) * 4);
  }
  const g = globalThis as Record<string, unknown>;
  g.fetch = async () => ({ blob: async () => null });
  g.createImageBitmap = async () => ({ width: W, height: H, close() {} });
  g.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data }) }) }) };
  await readTones(src);
}

const photo = (src: string, more: Partial<Photo> = {}): Photo => ({
  src, width: W, height: H, brightness: 0, contrast: 0, angle: 0, spacingMm: 0.5, levels: 4, style: "recursive", ...more,
});

const runs = (d: string) => d.split("M").filter(Boolean).map((r) => r.split("L").map((p) => p.split(" ").map(Number)));

test("recursive: it wanders only inside its band of tone - a gradient leaves the light half bare", async () => {
  await picture("data:band", (x) => 1 - x / (W - 1));
  const w = 3;
  const marks = photoMarks(photo("data:band", { recursiveFrom: 0.5, recursiveTo: 1, recursiveStepMm: 3 }), w, w)!;
  assert.ok(marks.strokes > 5, `something drawn (${marks.strokes})`);
  const xs = runs(marks.passes[0]).flat().map((p) => p[0]);
  // Darkness is x/(W-1), so half way to black is half way across: nothing to the left of it, bar a step.
  assert.ok(Math.min(...xs) > w / 2 - 3 / 25.4 - 1e-6, `the light half left bare (${Math.min(...xs).toFixed(3)})`);
  assert.ok(Math.max(...xs) > w * 0.9, "and the dark edge reached");
});

test("recursive: a band with a ceiling leaves the darks bare too", async () => {
  await picture("data:shell", (x) => 1 - x / (W - 1));
  const w = 3;
  const marks = photoMarks(photo("data:shell", { recursiveFrom: 0.4, recursiveTo: 0.6, recursiveStepMm: 3 }), w, w)!;
  const xs = runs(marks.passes[0]).flat().map((p) => p[0]);
  assert.ok(xs.length > 4, "a shell of tone drawn");
  assert.ok(Math.min(...xs) > w * 0.4 - 3 / 25.4 - 1e-6, "lighter than the band left bare");
  assert.ok(Math.max(...xs) < w * 0.6 + 3 / 25.4 + 1e-6, "darker than the band left bare");
});

test("recursive: every step is one move on its own grid, and Drift only ever goes down and right", async () => {
  await picture("data:steps", () => 0);
  const stepMm = 4;
  const step = stepMm / 25.4;
  const marks = photoMarks(photo("data:steps", { recursiveStepMm: stepMm, recursiveWander: "drift" }), 3, 3)!;
  for (const pts of runs(marks.passes[0])) {
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      // Points are written to four places, so two of them can differ by that much either way.
      const round = 1e-4;
      assert.ok(Math.abs(dx) <= step + round && Math.abs(dy) <= step + round, `one step (${dx.toFixed(4)}, ${dy.toFixed(4)})`);
      assert.ok(dx > -round && dy > -round, `down and to the right (${dx.toFixed(4)}, ${dy.toFixed(4)})`);
    }
  }
});

test("recursive: Drift draws one line per run, Branch comes back to its junctions", async () => {
  await picture("data:fork", () => 0);
  const settings = { recursiveStepMm: 4, recursiveReachMm: 400 };
  // Every pen-down move in a single-line rule starts a run of its own, so no point is moved to twice.
  const drift = photoMarks(photo("data:fork", { ...settings, recursiveWander: "drift" }), 3, 3)!;
  const starts = runs(drift.passes[0]).map((pts) => pts[0].join(","));
  assert.equal(new Set(starts).size, starts.length, "drift moves to a point once");
  assert.equal(drift.strokes, starts.length, "and every move is a run of its own");

  // Branching comes back up to a point it has already drawn before setting off down the next branch.
  const branch = photoMarks(photo("data:fork", { ...settings, recursiveWander: "branch" }), 3, 3)!;
  const parts = branch.passes[0].split(/(?=[ML])/);
  const drawn = new Set<string>();
  let returns = 0;
  for (const part of parts) {
    const at = part.slice(1);
    if (part[0] === "M" && drawn.has(at)) returns++;
    drawn.add(at);
  }
  assert.ok(returns > 5, `branches come back to their junctions (${returns})`);
  assert.ok(branch.strokes > starts.length, "so it lifts the pen more often than drift does");
});

test("recursive: Reach is how far a run gets from where it started", async () => {
  await picture("data:reach", () => 0);
  const reachMm = 20;
  const stepMm = 2;
  const marks = photoMarks(photo("data:reach", { recursiveStepMm: stepMm, recursiveReachMm: reachMm, recursiveWander: "drift" }), 4, 4)!;
  const steps = Math.round(reachMm / stepMm);
  let longest = 0;
  for (const pts of runs(marks.passes[0])) {
    // A run of its own: a drift run is one line, so its points are its steps.
    assert.ok(pts.length <= steps + 1, `no further than the reach (${pts.length} of ${steps + 1})`);
    longest = Math.max(longest, pts.length);
  }
  assert.equal(longest, steps + 1, "and the longest runs reach it");
});
