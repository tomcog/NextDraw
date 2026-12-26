// Cleaning up a drawing stroke by stroke: the Stroke select and Lasso tools pick single strokes - one
// run of one path - on the targeted layers, wherever they sit in the drawing's paths and groups, and
// Delete takes them out. Nothing else about the layer changes: a path of hundreds of strokes stays one
// path, a group stays a group. A path left with no strokes goes.

import type { Point } from "../../shared/lib/drawing/parametric";
import { flattenRun } from "../../shared/lib/drawing/path";
import { centerOf, drawnRuns, pathRuns, pointsBox, turnPoint, type Shape } from "../../shared/lib/drawing/shapes";
import type { PickStroke } from "../../shared/lib/drawing/strokes";

/** One stroke: run `run` of the path `shapeId`, as it lies on the page (turned with its path). */
export interface Stroke extends PickStroke {
  shapeId: string;
  run: number;
}

export const strokeKey = (shapeId: string, run: number) => `${shapeId}#${run}`;

/** Every stroke of the paths on these layers, where the page shows it. */
export function strokesOf(shapes: Shape[], onLayer: (layerId: string) => boolean): Stroke[] {
  const out: Stroke[] = [];
  for (const sh of shapes) {
    if (!onLayer(sh.layerId) || !pathRuns(sh).length) continue;
    const about = sh.rotation ? centerOf(sh) : null;
    drawnRuns(sh).forEach((run, i) => {
      const points = about ? run.map((p) => turnPoint(p, about, sh.rotation!)) : run;
      if (points.length) out.push({ key: strokeKey(sh.id, i), shapeId: sh.id, run: i, points, box: pointsBox(points) });
    });
  }
  return out;
}

/**
 * The drawing with these strokes taken out. A path keeps whatever strokes it has left - a turned one
 * where they were, though its box (and so the middle it turns about) is now smaller - and a path with
 * none left goes. `gone` lists the paths that went, for their fills and the selection.
 */
export function withoutStrokes(shapes: Shape[], keys: Set<string>): { shapes: Shape[]; gone: string[] } {
  if (!keys.size) return { shapes, gone: [] };
  const gone: string[] = [];
  const next: Shape[] = [];
  for (const sh of shapes) {
    const runs = pathRuns(sh);
    if (!runs.length || !runs.some((_, i) => keys.has(strokeKey(sh.id, i)))) {
      next.push(sh);
      continue;
    }
    const left = runs.filter((_, i) => !keys.has(strokeKey(sh.id, i)));
    if (!left.length) {
      gone.push(sh.id);
      continue;
    }
    next.push(withRunsKept(sh, left));
  }
  return { shapes: next, gone };
}

/** The path with only these runs, its box following them, and a turned one not moving on the page. */
function withRunsKept(sh: Shape, runs: Shape["points"][]): Shape {
  const kept = runs as NonNullable<Shape["points"]>[];
  const boxOfRuns = (rs: typeof kept) => pointsBox(rs.flatMap((run) => flattenRun(run)));
  let b = boxOfRuns(kept);
  let moved = kept;
  if (sh.rotation) {
    // Turned about the middle of its box: with a smaller box the middle moves, and the strokes left
    // would swing with it. Shifting them by (I - R)(c - c') puts them back where they were.
    const c = { x: (Math.min(sh.x, sh.x2) + Math.max(sh.x, sh.x2)) / 2, y: (Math.min(sh.y, sh.y2) + Math.max(sh.y, sh.y2)) / 2 };
    const c2 = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
    const diff = { x: c.x - c2.x, y: c.y - c2.y };
    const turned = turnPoint(diff, { x: 0, y: 0 }, sh.rotation);
    const dx = diff.x - turned.x;
    const dy = diff.y - turned.y;
    if (dx || dy) {
      const shift = <T extends Point>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });
      moved = kept.map((run) => run.map((n) => ({ ...shift(n), ...(n.in ? { in: shift(n.in) } : {}), ...(n.out ? { out: shift(n.out) } : {}) })));
      b = boxOfRuns(moved);
    }
  }
  const { runs: _runs, points: _points, ...rest } = sh;
  return { ...rest, ...(moved.length > 1 ? { runs: moved } : { points: moved[0] }), x: b.x0, y: b.y0, x2: b.x1, y2: b.y1 };
}
