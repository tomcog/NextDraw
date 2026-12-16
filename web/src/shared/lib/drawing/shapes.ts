// Studio's drawing model. Everything is in inches from the page's top-left corner, the same way
// Plot measures a drawing's footprint, so what's on the page here is what lands on the paper there.

import { CURVE_LABEL, type Curve, type Point } from "./parametric";
import { catmullNodes, flattenRun, mapNode, type Node } from "./path";

export type { Node } from "./path";
import type { Repeat } from "./repeat";
import type { Photo } from "./photo";

export type ShapeKind = "rect" | "ellipse" | "line" | "curve" | "path" | "text" | "photo";

export interface Shape {
  id: string;
  kind: ShapeKind;
  // For rect and ellipse: the box the shape is drawn in. For a line: its two ends, so x2/y2 may be
  // left of or above x/y - a line has a direction, a box doesn't.
  x: number;
  y: number;
  x2: number;
  y2: number;
  /** Text set in a single-stroke font: what it says, and which font draws it. The box's height is
   *  the size it is set at, and its width follows from the words. */
  text?: string;
  font?: string;
  /** Extra room between letters, as a percent of the size: a wet pen needs more of it. */
  tracking?: number;
  /** Space from one line to the next, as a multiple of the font's own: 1 is what the font says. */
  leading?: number;
  /**
   * A path: the nodes it is drawn through, in inches on the page - each a point, with the handles
   * that bend the way in and out of it where the path curves there. A curve becomes one when it is
   * baked - the numbers behind it are given up, and every point can be dragged instead.
   */
  points?: Node[];
  /**
   * A path drawn in more than one go: several shapes joined into one thing, or one shape that lifts
   * the pen partway. `points` is the whole of it when there is only the one run.
   */
  runs?: Node[][];
  /**
   * What it is called in the list, when it has been given a name. Without one the list says what it
   * is and where it sits - Path 3 - which is enough until a drawing has enough in it that it isn't.
   */
  name?: string;
  /**
   * Whether a path is drawn as a curve through its points rather than as the lines between them.
   * The points stay what they are - each one can still be dragged, and simplifying leaves fewer of
   * them - and the curve is worked out from them every time it is drawn or written out.
   */
  smooth?: boolean;
  /** Drawn more than once: in rows and columns, or round a ring. The shape itself is the one you
   *  edit, and every copy follows it. */
  repeat?: Repeat;
  /** The repeat it had when Duplicate was last unticked: nothing is drawn from it, but ticking
   *  Duplicate again brings it back as it was. */
  repeatOff?: Repeat;
  /**
   * Only these of the repeat's shapes (0 is the drawn one): set on the views of a shape repeated in
   * colors, one per layer (layerViews in repeat.ts), and never on a shape that is kept or saved.
   */
  onlyCopies?: number[];
  /** Degrees clockwise about the middle of the box. The box itself is never turned: keeping it
   *  square is what lets a shape still be resized, hatched and measured after it's been turned. */
  rotation?: number;
  /** Percent of its size, about the middle of the box, as the Scale field reads. Unlike the turn,
   *  the box and points are kept at the scaled size - so everything that draws, hatches or picks a
   *  shape needs nothing from this - and the number is what lets the field stay editable: a new
   *  value rescales by new / old. Absent means 100. */
  scale?: number;
  /**
   * Whether the shape's own outline is plotted. Off, it still lives in the file - any fill on it is
   * regenerated from it - but on a `%`-prefixed layer, which NextDraw skips and which Plot leaves
   * out of the drawing's bounds. Absent means drawn.
   */
  outline?: boolean;
  /**
   * For a curve: the generator and its numbers. The box above is still the shape's footprint, so a
   * curve moves, resizes and fills like anything else; the lines are drawn from these every time.
   */
  curve?: Curve;
  /**
   * For a photo: the photo, and how it is turned into lines. The box is where it sits on the page and
   * how big; the lines are made from the photo every time, never kept as shapes of their own.
   */
  photo?: Photo;
  /**
   * The shape it belongs to, when it is one of several paths kept together as one shape: picked,
   * moved, sized and deleted as one, and written out as a group of its own inside its layer, so
   * Illustrator and Inkscape see the group too. One level only - a group inside a group read from a
   * file joins the outer one. Every path of the shape carries the same id, and the shape's name.
   */
  group?: string;
  groupName?: string;
  /**
   * The layer it sits on, which is what decides the colour it's drawn in. A layer is one pen:
   * everything on it plots in that one colour, because plotting a layer is what a pen change is for.
   * Colour is never a property of a shape.
   */
  layerId: string;
}

/**
 * One pen's worth of drawing. The name is also the pen's name, which is the contract with Plot: it
 * colours a layer from the pen whose name it matches, so a drawing arrives already coloured.
 */
export interface Layer {
  id: string;
  name: string;
  color: string;
  hidden?: boolean;
  /** Can't be picked or moved on the page; its pen can still be changed. */
  locked?: boolean;
}

let layerCounter = 0;
export const newLayerId = () => `layer-${++layerCounter}-${Date.now().toString(36)}`;

export interface Page {
  w: number; // inches
  h: number;
}

let counter = 0;
export const newShapeId = () => `shape-${++counter}-${Date.now().toString(36)}`;

let groupCounter = 0;
export const newGroupId = () => `group-${++groupCounter}-${Date.now().toString(36)}`;

/**
 * The paths that make a shape, by group id: only a group of two or more counts, since a shape of one
 * path is just that path.
 */
export function groupsOf(shapes: Shape[]): Map<string, Shape[]> {
  const byGroup = new Map<string, Shape[]>();
  for (const s of shapes) {
    if (!s.group) continue;
    const members = byGroup.get(s.group);
    if (members) members.push(s);
    else byGroup.set(s.group, [s]);
  }
  for (const [id, members] of byGroup) if (members.length < 2) byGroup.delete(id);
  return byGroup;
}

/** These ids, with every other path of any shape one of them belongs to. */
export function withWholeGroups(ids: string[], shapes: Shape[]): string[] {
  if (!ids.length) return ids;
  const groups = groupsOf(shapes);
  if (!groups.size) return ids;
  const byId = new Map(shapes.map((s) => [s.id, s]));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const g = byId.get(id)?.group;
    const members = g ? groups.get(g) : undefined;
    for (const m of members ? members.map((s) => s.id) : [id]) {
      if (!seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
  }
  return out;
}

/** What a shape is called in the list: its name, or Shape and its place among the layer's shapes. */
export const groupLabel = (members: Shape[], index: number) => members[0]?.groupName?.trim() || `Shape ${index + 1}`;

/** The box a shape occupies, normalised so x0/y0 is the top-left whichever way it was drawn. */
/** Every run of a path, the single-run case included: what draws it, and what it is measured by. */
export const pathRuns = (s: Shape): Node[][] => s.runs ?? (s.points ? [s.points] : []);

/**
 * The runs as they are actually drawn, as nodes: the path's own, or the curve through its points
 * for a path that is smoothed - given as handles, so a smoothed path is a curve in the same words
 * as an imported one. What the canvas draws and the file writes.
 */
export const drawnNodes = (s: Shape): Node[][] => (s.smooth && s.kind === "path"
  ? pathRuns(s).map((run) => catmullNodes(run))
  : pathRuns(s));

/**
 * The same, walked out into points: what a hatch clips to, what a box is measured round, what a
 * copy holds. The curve is kept in the nodes and walked out here, in one place, for everything
 * that needs points rather than curves.
 */
export const drawnRuns = (s: Shape): Point[][] => drawnNodes(s).map((run) => flattenRun(run));

/** All of a path's own points in one list, in the order they are drawn - the nodes, not the curves. */
export const allPoints = (s: Shape): Node[] => pathRuns(s).flat();

/**
 * The box a path's own points occupy, which is what its handles and its fill are measured against.
 * A loop rather than Math.min(...points), like boxAround: a path of a hundred thousand points is
 * more arguments than a call can take, and opening the drawing fails with "Maximum call stack size
 * exceeded".
 */
export const pointsBox = (points: Point[]) => {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    if (p.x < box.x0) box.x0 = p.x;
    if (p.y < box.y0) box.y0 = p.y;
    if (p.x > box.x1) box.x1 = p.x;
    if (p.y > box.y1) box.y1 = p.y;
  }
  return box;
};

export const boxOf = (s: Shape) => ({
  x0: Math.min(s.x, s.x2),
  y0: Math.min(s.y, s.y2),
  x1: Math.max(s.x, s.x2),
  y1: Math.max(s.y, s.y2),
});

export const shapeName = (s: Shape, index: number) =>
  s.name?.trim() ||
  `${s.kind === "text" ? (s.text?.trim().split("\n")[0].slice(0, 20) || "Text")
    : s.curve ? CURVE_LABEL[s.curve.kind]
    : { rect: "Rectangle", ellipse: "Ellipse", line: "Line", curve: "Curve", path: "Path", text: "Text", photo: "Image" }[s.kind]} ${s.kind === "text" ? "" : index + 1}`.trim();

/**
 * The outline of a shape that has no points of its own, in the drawing's inches: the corners of a
 * rectangle, the rim of an ellipse, the two ends of a line. What baking turns into a path.
 */
export const outlinePoints = (s: Shape): Point[] => {
  const b = boxOf(s);
  if (s.kind === "line") return [{ x: s.x, y: s.y }, { x: s.x2, y: s.y2 }];
  if (s.kind === "rect") {
    return [
      { x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }, { x: b.x0, y: b.y0 },
    ];
  }
  if (s.kind === "ellipse" && !s.points && !s.runs) {
    // A point every few degrees: fine enough that the pen draws a circle, not a polygon.
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const rx = (b.x1 - b.x0) / 2;
    const ry = (b.y1 - b.y0) / 2;
    const steps = 72;
    const rim = Array.from({ length: steps }, (_, i) => {
      const a = (i / steps) * 2 * Math.PI - Math.PI / 2;
      return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
    });
    return [...rim, rim[0]]; // closed on the point it started from, exactly
  }
  return allPoints(s);
};

/** The box around several shapes: what a group of them is scaled and turned by. */
// A loop rather than Math.min(...boxes): spread into arguments, a layer of a hundred thousand marks
// is more arguments than a call can take.
export const boxAround = (shapes: Shape[]) => {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const s of shapes) {
    const b = boxOf(s);
    if (b.x0 < box.x0) box.x0 = b.x0;
    if (b.y0 < box.y0) box.y0 = b.y0;
    if (b.x1 > box.x1) box.x1 = b.x1;
    if (b.y1 > box.y1) box.y1 = b.y1;
  }
  return box;
};

/**
 * Every shape of a group, scaled from one box into another: each keeps its place and its share of
 * the whole, so the group grows and shrinks as one thing.
 */
export const scaleInto = (shapes: Shape[], from: ReturnType<typeof boxOf>, to: ReturnType<typeof boxOf>): Shape[] => {
  const kx = from.x1 - from.x0 > 1e-9 ? (to.x1 - to.x0) / (from.x1 - from.x0) : 1;
  const ky = from.y1 - from.y0 > 1e-9 ? (to.y1 - to.y0) / (from.y1 - from.y0) : 1;
  return shapes.map((s) => {
    const b = boxOf(s);
    // The middle of each shape is carried to where the group's scaling puts it, and its own size
    // scales to match. Moving the middle rather than the corners is what keeps a turned shape in its
    // place: the middle is what it turns about, while its corners are not where they are drawn.
    const cx = to.x0 + ((b.x0 + b.x1) / 2 - from.x0) * kx;
    const cy = to.y0 + ((b.y0 + b.y1) / 2 - from.y0) * ky;
    const w = (b.x1 - b.x0) * kx;
    const h = (b.y1 - b.y0) * ky;
    return withBox(s, { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 });
  });
};

/** The same shape moved by dx, dy: its box, and a path's points with their handles. */
export const shiftShape = (s: Shape, dx: number, dy: number): Shape => {
  const by = (run: Node[]) => run.map((n) => mapNode(n, (p) => ({ x: p.x + dx, y: p.y + dy })));
  return {
    ...s,
    x: s.x + dx, y: s.y + dy, x2: s.x2 + dx, y2: s.y2 + dy,
    ...(s.runs ? { runs: s.runs.map(by) } : s.points ? { points: by(s.points) } : {}),
  };
};

/**
 * Every shape of a group, turned about one point: each one's own turn takes up the angle, and its
 * box is carried round to where the turn puts it.
 */
export const turnAround = (shapes: Shape[], about: { x: number; y: number }, deg: number): Shape[] =>
  shapes.map((s) => {
    const c = centerOf(s);
    const to = turnPoint(c, about, deg);
    return {
      ...shiftShape(s, to.x - c.x, to.y - c.y),
      rotation: ((((s.rotation ?? 0) + deg) % 360) + 360) % 360 || undefined,
    };
  });

/** The same shape in a new box, with a path's points carried across so they keep their places in it. */
const withBox = (s: Shape, box: { x0: number; y0: number; x1: number; y1: number }): Shape => {
  const next = { ...s, x: box.x0, y: box.y0, x2: box.x1, y2: box.y1 };
  const runs = pathRuns(s);
  if (!runs.length) return next;
  const from = boxOf(s);
  const kx = from.x1 - from.x0 > 1e-9 ? (box.x1 - box.x0) / (from.x1 - from.x0) : 1;
  const ky = from.y1 - from.y0 > 1e-9 ? (box.y1 - box.y0) / (from.y1 - from.y0) : 1;
  const moved = runs.map((run) => run.map((n) => mapNode(n, (p) => ({ x: box.x0 + (p.x - from.x0) * kx, y: box.y0 + (p.y - from.y0) * ky }))));
  return { ...next, ...(s.runs ? { runs: moved } : { points: moved[0] }) };
};

/** A shape too small to have been meant - a click rather than a drag. */
export const isDegenerate = (s: Shape) => {
  const b = boxOf(s);
  const across = b.x1 - b.x0;
  const down = b.y1 - b.y0;
  return s.kind === "line" ? Math.hypot(across, down) < 0.02 : across < 0.02 || down < 0.02;
};

/** Keep a shape on the page, so nothing is drawn where the pen can't reach. */
export const clampToPage = (s: Shape, page: Page): Shape => {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return {
    ...s,
    x: clamp(s.x, page.w),
    y: clamp(s.y, page.h),
    x2: clamp(s.x2, page.w),
    y2: clamp(s.y2, page.h),
  };
};

/** The same shape with x/y as its top-left corner, so a handle always means the same corner. */
const normalized = (s: Shape): Shape => {
  if (s.kind === "line") return s; // a line's ends are its own; normalising would flip it
  const b = boxOf(s);
  return { ...s, x: b.x0, y: b.y0, x2: b.x1, y2: b.y1 };
};

/**
 * Shift a shape, keeping its size and keeping it on the page. The move is limited as a whole rather
 * than corner by corner: clamping each point on its own would squash the shape against the edge.
 */
export const moveBy = (s: Shape, dx: number, dy: number, page: Page): Shape => {
  const b = boxOf(s);
  const byX = Math.max(-b.x0, Math.min(page.w - b.x1, dx));
  const byY = Math.max(-b.y0, Math.min(page.h - b.y1, dy));
  const shift = (run: Node[]) => run.map((n) => mapNode(n, (p) => ({ x: p.x + byX, y: p.y + byY })));
  return {
    ...s,
    x: s.x + byX, y: s.y + byY, x2: s.x2 + byX, y2: s.y2 + byY,
    ...(s.runs ? { runs: s.runs.map(shift) } : s.points ? { points: shift(s.points) } : {}),
  };
};

/** The middle of a shape's box, which is what it turns about. */
export const centerOf = (s: Shape) => {
  const b = boxOf(s);
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
};

/** A point turned about another by `deg` degrees clockwise. */
export const turnPoint = (p: { x: number; y: number }, about: { x: number; y: number }, deg: number) => {
  const a = (deg * Math.PI) / 180;
  const dx = p.x - about.x;
  const dy = p.y - about.y;
  return {
    x: about.x + dx * Math.cos(a) - dy * Math.sin(a),
    y: about.y + dx * Math.sin(a) + dy * Math.cos(a),
  };
};

/** How a turned shape is drawn: the same geometry, turned about its middle. Nothing when it isn't
 *  turned, so an untouched drawing carries no transforms at all. */
export const turnAttr = (s: Shape): string | undefined => {
  if (!s.rotation) return undefined;
  const c = centerOf(s);
  return `rotate(${Number(s.rotation.toFixed(3))} ${Number(c.x.toFixed(4))} ${Number(c.y.toFixed(4))})`;
};

/**
 * The same shape at a given width and height, in inches, held by its top-left corner - or, for a
 * line, by the end it was drawn from, since a line's direction is its own.
 */
export const resizeTo = (s: Shape, w: number, h: number): Shape => {
  if (s.kind === "line") {
    return { ...s, x2: s.x + Math.sign(s.x2 - s.x || 1) * w, y2: s.y + Math.sign(s.y2 - s.y || 1) * h };
  }
  const b = boxOf(s);
  return { ...s, x: b.x0, y: b.y0, x2: b.x0 + w, y2: b.y0 + h };
};

/** The corners a selected shape can be dragged by: a box has four, a line has its two ends. */
export type Handle = "nw" | "ne" | "sw" | "se" | "a" | "b" | `p${number}`;

/** A path with more points than this is dragged by its corners: a thousand grips is not an edit. */
export const POINT_HANDLE_LIMIT = 120;

const handlesOf = (s: Shape): { id: Handle; x: number; y: number; point?: true }[] => {
  // A path has both: the corners of its box, which scale the whole of it, and - while there are few
  // enough of them to pick one out - a grip on every point, which moves that point alone. The points
  // are counted straight through the runs, so one number names a point however many runs there are.
  const points = allPoints(s);
  if (points.length && points.length <= POINT_HANDLE_LIMIT) {
    const b = boxOf(s);
    return [
      { id: "nw" as Handle, x: b.x0, y: b.y0 },
      { id: "ne" as Handle, x: b.x1, y: b.y0 },
      { id: "sw" as Handle, x: b.x0, y: b.y1 },
      { id: "se" as Handle, x: b.x1, y: b.y1 },
      ...points.map((p, i) => ({ id: `p${i}` as Handle, x: p.x, y: p.y, point: true as const })),
    ];
  }
  if (s.kind === "line") {
    return [
      { id: "a", x: s.x, y: s.y },
      { id: "b", x: s.x2, y: s.y2 },
    ];
  }
  const b = boxOf(s);
  return [
    { id: "nw", x: b.x0, y: b.y0 },
    { id: "ne", x: b.x1, y: b.y0 },
    { id: "sw", x: b.x0, y: b.y1 },
    { id: "se", x: b.x1, y: b.y1 },
  ];
};

/** Whether a run ends where it began - the same point written twice - and so is a closed outline. */
const isShut = (run: Node[]) => run.length > 2
  && Math.abs(run[0].x - run[run.length - 1].x) < 1e-9
  && Math.abs(run[0].y - run[run.length - 1].y) < 1e-9;

/** A path with these runs, its box following them. */
const withRuns = (s: Shape, runs: Node[][]): Shape => {
  const b = pointsBox(runs.flatMap((run) => flattenRun(run)));
  return { ...s, ...(s.runs ? { runs } : { points: runs[0] }), x: b.x0, y: b.y0, x2: b.x1, y2: b.y1 };
};

/**
 * A point added to a path where it's nearest to (x, y): on the segment between two of its points
 * that passes closest, so the outline keeps its shape and gains a point to drag. The segment is
 * taken as straight between its points; on a curve the new point sits on the chord.
 */
export const insertPoint = (s: Shape, x: number, y: number): Shape => {
  const runs = pathRuns(s);
  let best = { run: -1, at: 0, d: Infinity, x, y };
  runs.forEach((run, r) => {
    for (let i = 0; i < run.length - 1; i++) {
      const a = run[i];
      const b = run[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = dx || dy ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
      const px = a.x + t * dx;
      const py = a.y + t * dy;
      const d = Math.hypot(x - px, y - py);
      if (d < best.d) best = { run: r, at: i + 1, d, x: px, y: py };
    }
  });
  if (best.run < 0) return s;
  return withRuns(s, runs.map((run, r) => (r === best.run ? [...run.slice(0, best.at), { x: best.x, y: best.y }, ...run.slice(best.at)] : run)));
};

/**
 * A point added halfway along a path's longest segment: the place a new point is most often wanted
 * on a mask, and somewhere to drag it from - for a button, where a double-click would need aim.
 */
export const addPointOnLongest = (s: Shape): Shape => {
  let best = { d: -1, x: 0, y: 0 };
  for (const run of pathRuns(s)) {
    for (let i = 0; i < run.length - 1; i++) {
      const d = Math.hypot(run[i + 1].x - run[i].x, run[i + 1].y - run[i].y);
      if (d > best.d) best = { d, x: (run[i].x + run[i + 1].x) / 2, y: (run[i].y + run[i + 1].y) / 2 };
    }
  }
  return best.d > 0 ? insertPoint(s, best.x, best.y) : s;
};

/**
 * One point of a path taken out, counted straight through the runs as the grips are. A closed
 * outline's first point is also its last, so taking it out closes the outline on the next one. A run
 * is never left too short to draw: two points for a line, three corners for an outline.
 */
export const removePoint = (s: Shape, wanted: number): Shape => {
  let seen = 0;
  let changed = false;
  const runs = pathRuns(s).map((run) => {
    const i = wanted - seen;
    seen += run.length;
    if (i < 0 || i >= run.length) return run;
    const shut = isShut(run);
    if (run.length <= (shut ? 4 : 2)) return run;
    changed = true;
    if (shut && (i === 0 || i === run.length - 1)) {
      const rest = run.slice(1, -1);
      return [...rest, { ...rest[0] }];
    }
    return run.filter((_, k) => k !== i);
  });
  return changed ? withRuns(s, runs) : s;
};

/** Put one corner (or one end of a line) where the pointer is. */
export const dragHandle = (s: Shape, handle: Handle, x: number, y: number): Shape => {
  // One point of a path: the point moves, and the box follows it rather than the other way round.
  if (handle.startsWith("p") && pathRuns(s).length) {
    const wanted = Number(handle.slice(1));
    let seen = 0;
    const runs = pathRuns(s).map((run) => {
      const i = wanted - seen;
      seen += run.length;
      if (i < 0 || i >= run.length) return run;
      const last = run.length - 1;
      // A run that ends where it began is closed - the same point written twice - so dragging
      // either end takes the other with it, rather than leaving the outline open.
      const shut = last > 1
        && Math.abs(run[0].x - run[last].x) < 1e-9
        && Math.abs(run[0].y - run[last].y) < 1e-9;
      const ends = shut && (i === 0 || i === last);
      // The node goes where the pointer is and its handles go with it, so a curve keeps its shape
      // through the node rather than being flattened by the move.
      return run.map((n, k) => ((k === i || (ends && (k === 0 || k === last)))
        ? mapNode(n, (p) => ({ x: p.x + (x - n.x), y: p.y + (y - n.y) }))
        : n));
    });
    const b = pointsBox(runs.flatMap((run) => flattenRun(run)));
    return { ...s, ...(s.runs ? { runs } : { points: runs[0] }), x: b.x0, y: b.y0, x2: b.x1, y2: b.y1 };
  }
  const n = normalized(s);
  switch (handle) {
    case "a": return { ...n, x, y };
    case "b": return { ...n, x2: x, y2: y };
    case "nw": return withBox(n, { ...boxOf(n), x0: x, y0: y });
    case "ne": return withBox(n, { ...boxOf(n), x1: x, y0: y });
    case "sw": return withBox(n, { ...boxOf(n), x0: x, y1: y });
    case "se": return withBox(n, { ...boxOf(n), x1: x, y1: y });
    default: return n;
  }
};

/** Where a handle sits on screen, which for a turned shape is not where it sits in the box. */
export const handlePoints = (s: Shape) => {
  const c = centerOf(s);
  return handlesOf(s).map((h) => ({ ...h, ...(s.rotation ? turnPoint(h, c, s.rotation) : { x: h.x, y: h.y }) }));
};

/** Where the turn grip sits: above the middle of the box's top edge, `out` inches clear of it, and
 *  turned with the shape so it always stands off the same edge. */
export const turnGrip = (s: Shape, out: number) => {
  const b = boxOf(s);
  const c = centerOf(s);
  const p = { x: (b.x0 + b.x1) / 2, y: b.y0 - out };
  return s.rotation ? turnPoint(p, c, s.rotation) : p;
};

/** The angle from a shape's middle to a point, in degrees clockwise from straight up - the same way
 *  the rotation field reads, so dragging the grip to the right of the shape says 90. */
export const angleFromCenter = (s: Shape, x: number, y: number) => {
  const c = centerOf(s);
  return (Math.atan2(x - c.x, c.y - y) * 180) / Math.PI;
};

const OPPOSITE: Record<string, Handle> = { nw: "se", se: "nw", ne: "sw", sw: "ne", a: "b", b: "a" };

/**
 * Drag a handle of a turned shape. The pointer is turned back into the box's own frame, the corner
 * is moved there, and the shape is then shifted so the corner opposite the one being dragged stays
 * where it is on screen - otherwise resizing a turned shape slides it sideways.
 */
export const dragHandleTurned = (s: Shape, handle: Handle, x: number, y: number): Shape => {
  const deg = s.rotation ?? 0;
  if (!deg) return dragHandle(s, handle, x, y);
  const before = handlePoints(s).find((h) => h.id === OPPOSITE[handle]);
  const local = turnPoint({ x, y }, centerOf(s), -deg);
  const next = dragHandle(s, handle, local.x, local.y);
  const after = handlePoints(next).find((h) => h.id === OPPOSITE[handle]);
  if (!before || !after) return next;
  const dx = before.x - after.x;
  const dy = before.y - after.y;
  return { ...next, x: next.x + dx, y: next.y + dy, x2: next.x2 + dx, y2: next.y2 + dy };
};

const CURSORS: Record<string, string> = {
  nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", a: "move", b: "move",
};

export const CURSOR = new Proxy({} as Record<Handle, string>, {
  get: (_t, key: string) => CURSORS[key] ?? "move", // a path's points are all "move"
});
