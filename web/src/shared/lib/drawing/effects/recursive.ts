// Recursive: a walk that steps from one point to the next while the tone stays inside a band, and
// branches at every step it can - so a region fills with a wandering, root-like line. Taken from
// Svgurt's RECURSIVE renderer (github.com/Anemy/svgurt, MIT, Copyright (c) 2018 svgurt), whose
// five neighbour rules are kept as the five ways of wandering below. Svgurt counts in pixels and
// reads a colour range; here the step is millimetres on the page and the range is a band of tone,
// so it sits with the other effects (Tom, 2026-11-28).

import type { Photo, PhotoMarks, RecursiveWander, Tones } from "../photoTypes";
import { RECURSIVE_DEFAULTS, RECURSIVE_REACH_MOST } from "../photoDefaults";
import { toneSampler } from "../photoSample";

/**
 * The eight neighbours, in the order Svgurt tries them: left to right, and within each column top
 * to bottom. The order is what gives the walk its grain, so it is kept as it was.
 */
const DIRS: [number, number][] = [];
for (let i = -1; i < 2; i++) for (let k = -1; k < 2; k++) if (i !== 0 || k !== 0) DIRS.push([i, k]);

/**
 * How a step chooses where to go next. Svgurt's five rules: `branch` tries all eight neighbours and
 * keeps every one that takes; `right` and `corner` fold the directions with Math.abs, so a run can
 * only ever travel one way across the paper and branches as it goes; `trail` and `drift` stop at the
 * first neighbour that takes, which makes one wandering line rather than a tree. Folding a direction
 * means two of the eight land on the same neighbour, so those rules reach fewer ways than their name
 * suggests - that is the look, and it is Svgurt's.
 */
const STEP_OF: Record<RecursiveWander, (i: number, k: number) => [number, number]> = {
  branch: (i, k) => [i, k],
  right: (i, k) => [Math.abs(i), -k],
  corner: (i, k) => [Math.abs(i), -Math.abs(k)],
  trail: (i, k) => [i, k],
  drift: (i, k) => [Math.abs(i), Math.abs(k)],
};

/** The rules that take the first neighbour that works and stop there, so a run is a single line. */
const SINGLE: Record<RecursiveWander, boolean> = { branch: false, right: false, corner: false, trail: true, drift: true };

export function recursive(tones: Tones, photo: Photo, w: number, h: number): PhotoMarks {
  const step = Math.max(0.05, photo.recursiveStepMm ?? RECURSIVE_DEFAULTS.stepMm) / 25.4;
  const from = Math.max(0, Math.min(1, photo.recursiveFrom ?? RECURSIVE_DEFAULTS.from));
  const to = Math.max(from, Math.min(1, photo.recursiveTo ?? RECURSIVE_DEFAULTS.to));
  const wander = photo.recursiveWander ?? RECURSIVE_DEFAULTS.wander;
  const move = STEP_OF[wander] ?? STEP_OF.drift;
  const single = SINGLE[wander] ?? true;
  // How far a run may wander from where it started, as a count of steps. Capped so the walk, which
  // recurses once per step, cannot run the stack out on a large sheet at a fine step.
  const reachMm = Math.max(step * 25.4, Math.min(RECURSIVE_REACH_MOST, photo.recursiveReachMm ?? RECURSIVE_DEFAULTS.reachMm));
  const deepest = Math.max(1, Math.min(3000, Math.round(reachMm / 25.4 / step)));

  const gw = Math.max(2, Math.floor(w / step) + 1);
  const gh = Math.max(2, Math.floor(h / step) + 1);
  const { toneAt } = toneSampler(tones, photo, w, h);

  // The band, read once per grid point rather than at every step: a point is open to the walk when
  // its tone falls inside it. toneAt gives -1 where the photo's own band or crop says nothing is
  // wanted, which is outside any band here too.
  const open = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const tone = toneAt(gx * step, gy * step);
      if (tone >= from && tone <= to) open[gy * gw + gx] = 1;
    }
  }

  const seen = new Uint8Array(gw * gh);
  const n = (val: number) => Number(val.toFixed(4));
  const parts: string[] = [];
  let strokes = 0;

  const free = (gx: number, gy: number) =>
    gx >= 0 && gy >= 0 && gx < gw && gy < gh && !seen[gy * gw + gx] && open[gy * gw + gx] === 1;

  // `lead` is the point a run starts on, which the pen moves to rather than draws to. Svgurt writes
  // that point twice, once as the move and again as the first line; here it is written once.
  const walk = (gx: number, gy: number, depth: number, lead: boolean) => {
    seen[gy * gw + gx] = 1;
    const here = `${n(gx * step)} ${n(gy * step)}`;
    parts.push(`${lead ? "M" : "L"}${here}`);
    if (depth >= deepest) return;
    let branched = false;
    for (const [i, k] of DIRS) {
      const [dx, dy] = move(i, k);
      const nx = gx + dx;
      const ny = gy + dy;
      if (!free(nx, ny)) continue;
      // The pen comes back up to the branching point before setting off again, so the second branch
      // and every one after it starts where the first left this point.
      if (branched) {
        parts.push(`M${here}`);
        strokes++;
      } else branched = true;
      walk(nx, ny, depth + 1, false);
      if (single) return;
    }
  };

  // Started column by column, as Svgurt starts them: the grain of the walk follows the order the
  // starting points are found in as much as the order the neighbours are tried in.
  for (let gx = 0; gx < gw; gx++) {
    for (let gy = 0; gy < gh; gy++) {
      if (!free(gx, gy)) continue;
      strokes++;
      walk(gx, gy, 0, true);
    }
  }

  return { passes: [parts.join("")], strokes };
}
