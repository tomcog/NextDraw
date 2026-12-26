// Picking single strokes off the canvas: by a press, a box, or a lasso drawn round them. Studio's
// Stroke select and Lasso pick strokes to delete with it, and Plot's Pick paths the ones to plot, so a
// drag catches the same lines in both.

import type { Point } from "./parametric";
import { pointsBox } from "./shapes";

/** One stroke as it lies on the page. Several may share a key, when what's picked is all of them at once. */
export interface PickStroke {
  key: string;
  points: Point[];
  box: { x0: number; y0: number; x1: number; y1: number };
}

/** How far a point is from the segment a-b. */
function toSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The stroke nearest the point, if any comes within `within` of it (the page's inches). */
export function strokeAt<S extends PickStroke>(strokes: S[], p: Point, within: number): S | null {
  let best: S | null = null;
  let bestD = within;
  for (const s of strokes) {
    const { x0, y0, x1, y1 } = s.box;
    if (p.x < x0 - bestD || p.x > x1 + bestD || p.y < y0 - bestD || p.y > y1 + bestD) continue;
    const pts = s.points;
    const d = pts.length === 1
      ? Math.hypot(p.x - pts[0].x, p.y - pts[0].y)
      : pts.slice(1).reduce((m, b, i) => Math.min(m, toSegment(p, pts[i], b)), Infinity);
    if (d <= bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

/** The strokes with any point inside the box. */
export function strokesInBox<S extends PickStroke>(strokes: S[], box: PickStroke["box"]): S[] {
  return strokes.filter((s) => s.box.x0 <= box.x1 && s.box.x1 >= box.x0 && s.box.y0 <= box.y1 && s.box.y1 >= box.y0
    && s.points.some((p) => p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1));
}

/** Whether a point is inside a closed loop (even-odd). */
function inLoop(p: Point, loop: Point[]) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i];
    const b = loop[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The strokes with any point inside a lasso drawn round them. */
export function strokesInLasso<S extends PickStroke>(strokes: S[], loop: Point[]): S[] {
  if (loop.length < 3) return [];
  const box = pointsBox(loop);
  return strokesInBox(strokes, box).filter((s) => s.points.some((p) => inLoop(p, loop)));
}

/**
 * What a finished drag picks, as keys. `trail` is the lasso's loop, or a box's two corners; one that
 * hardly moved is a press, which picks the stroke within a few pixels of it, or nothing. With Shift
 * (`held`, what was picked before it) a press adds a stroke or takes it off, and a box or lasso adds.
 * `px` is how many screen pixels the page's unit covers.
 */
export function pickedBy(strokes: PickStroke[], trail: Point[], lasso: boolean, held: string[] | null, px: number): string[] {
  const before = held ?? [];
  const band = pointsBox(trail);
  if (Math.max(band.x1 - band.x0, band.y1 - band.y0) * px < 4) {
    const hit = strokeAt(strokes, trail[0], 6 / px);
    if (!hit) return before;
    return before.includes(hit.key) ? before.filter((k) => k !== hit.key) : [...before, hit.key];
  }
  const caught = lasso ? strokesInLasso(strokes, trail) : strokesInBox(strokes, band);
  return [...new Set([...before, ...caught.map((s) => s.key)])];
}
