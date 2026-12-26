// Drop paths: some of a drawing's paths left out of the plot, the drawing itself keeping all of them
// (Tom, 2026-12-01). One setting for the whole drawing, kept in Plot's block in the file
// (`drop_paths`), set in Studio or in Plot. Studio shows it on its canvas; Plot shows it in its preview
// and leaves the paths out of what it sends the plotter.
//
// This is droppaths.py on the server, line for line: what counts as a path, the order they're counted
// in, and which ones go. The two must agree exactly, or Studio would show one drawing and Plot plot
// another - change both together.
//
// A path is each stroke the pen makes on its own: every subpath of a <path> (a new one at each M or
// m), and each line, polyline, polygon, rect, circle, ellipse and <use> as one. Counted in the file's
// order across every layer, hidden ones too, but not the unplotted "%" layers, text, defs or metadata.
//
// Or, counting pieces: every stroke cut into runs of `piece` segments (one step of the line each), and
// each run counted as a path - for drawings of a few very long strokes, where dropping strokes would
// drop whole colors. Lines, polylines and polygons are cut like paths; the other shapes stay whole.

export type DropMode = "random" | "nth";

export interface DropPaths {
  mode: DropMode;
  /** Random: the share of paths left out, 1-99. */
  percent: number;
  /** Random: which paths those are. The same seed always drops the same ones; Reshuffle draws another. */
  seed: number;
  /** Every Nth: one path in every this many, 2-100... */
  every: number;
  /** ...starting with this one, 1 to `every`. */
  start: number;
  /** What a path is: each stroke, or each run of `piece` segments of a stroke. */
  unit: DropUnit;
  /** Pieces: how many segments, 2-1000. */
  piece: number;
}

export type DropUnit = "strokes" | "pieces";

export const DROP_DEFAULT: DropPaths = { mode: "random", percent: 30, seed: 1, every: 3, start: 1, unit: "strokes", piece: 20 };

export const newDropSeed = () => Math.floor(Math.random() * 2 ** 31);

const whole = (v: unknown, low: number, high: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(low, Math.min(high, Math.round(n))) : fallback;
};

/** The setting as the file holds it, or null for off. Same bounds as clean_drop_paths. */
export function cleanDropPaths(raw: unknown): DropPaths | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const every = whole(r.every, 2, 100, DROP_DEFAULT.every);
  return {
    mode: r.mode === "nth" ? "nth" : "random",
    percent: whole(r.percent, 1, 99, DROP_DEFAULT.percent),
    seed: whole(r.seed, 0, 2 ** 31 - 1, DROP_DEFAULT.seed),
    every,
    start: Math.max(1, Math.min(every, whole(r.start, 1, 100, DROP_DEFAULT.start))),
    unit: r.unit === "pieces" ? "pieces" : "strokes",
    piece: whole(r.piece, 2, 1000, DROP_DEFAULT.piece),
  };
}

/** A 32-bit number from the seed and a path's place: mix() in droppaths.py. */
export function mix(seed: number, index: number): number {
  let h = (seed ^ Math.imul(index, 0x9e3779b1)) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}

/** Whether the path at this place in the count is left out. */
function isDropped(rule: DropPaths, index: number): boolean {
  if (rule.mode === "nth") return index % rule.every === rule.start - 1;
  return mix(rule.seed, index) % 10000 < rule.percent * 100;
}

type Segment = [string, number[]];

const ARITY: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const COMMAND = /\s*,?\s*([MmZzLlHhVvCcSsQqTtAa])/y;
const NUMBER = /\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/y;
const FLAG = /\s*,?\s*([01])/y;

/** The path data as one [command, numbers] per segment, implied commands spelled out: segments() in droppaths.py. */
function segments(d: string): Segment[] {
  const out: Segment[] = [];
  let pos = 0;
  let cmd: string | null = null;
  const at = (re: RegExp) => {
    re.lastIndex = pos;
    const m = re.exec(d);
    if (m) pos = re.lastIndex;
    return m;
  };
  while (pos < d.length) {
    const c = at(COMMAND);
    if (c) {
      cmd = c[1];
      if (cmd === "Z" || cmd === "z") {
        out.push([cmd, []]);
        continue;
      }
    } else if (cmd === null || cmd === "Z" || cmd === "z") {
      break;
    } else if (d.slice(pos).replace(/[\s,]/g, "") === "") {
      break;
    }
    const arity = ARITY[cmd.toLowerCase()];
    const args: number[] = [];
    for (let i = 0; i < arity; i++) {
      const m = at((cmd === "A" || cmd === "a") && (i === 3 || i === 4) ? FLAG : NUMBER);
      if (!m) return out;
      args.push(Number(m[1]));
    }
    out.push([cmd, args]);
    if (cmd === "M") cmd = "L";
    else if (cmd === "m") cmd = "l";
  }
  return out;
}

/** The path's strokes, each starting with an absolute M where it really starts: subpaths() in droppaths.py. */
export function subpaths(d: string): Segment[][] {
  const out: Segment[][] = [];
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const [cmd, args] of segments(d)) {
    const lower = cmd.toLowerCase();
    const rel = cmd !== cmd.toUpperCase();
    if (lower === "m") {
      [x, y] = rel ? [x + args[0], y + args[1]] : [args[0], args[1]];
      [sx, sy] = [x, y];
      out.push([["M", [x, y]]]);
      continue;
    }
    if (!out.length) continue;
    out[out.length - 1].push([cmd, args]);
    if (lower === "z") [x, y] = [sx, sy];
    else if (lower === "h") x = rel ? x + args[0] : args[0];
    else if (lower === "v") y = rel ? y + args[0] : args[0];
    else {
      const ex = args[args.length - 2], ey = args[args.length - 1];
      [x, y] = rel ? [x + ex, y + ey] : [ex, ey];
    }
  }
  return out;
}

const num = (v: number) => Number(v.toFixed(6)).toString();
const write = (subs: Segment[][]) =>
  subs.flatMap((sub) => sub.map(([c, args]) => (args.length ? `${c} ${args.map(num).join(" ")}` : c))).join(" ");

/** Each stroke of a path as path data of its own, in the order both sides count them. */
export const strokeData = (d: string): string[] => subpaths(d).map((sub) => write([sub]));

const INKSCAPE_NS = "http://www.inkscape.org/namespaces/inkscape";
const SKIPPED = new Set(["defs", "metadata", "title", "desc", "style", "script", "symbol", "clipPath", "mask",
  "pattern", "marker", "text", "foreignObject", "image", "linearGradient", "radialGradient"]);
const SHAPES = new Set(["line", "polyline", "polygon", "rect", "circle", "ellipse", "use"]);

// By namespace, or by the prefixed name for a parser that doesn't resolve it (linkedom, in the tests).
const inkscape = (el: Element, name: string) => el.getAttributeNS(INKSCAPE_NS, name) ?? el.getAttribute(`inkscape:${name}`);
const unplottedLayer = (el: Element) =>
  inkscape(el, "groupmode") === "layer" && (inkscape(el, "label") ?? "").startsWith("%");

const POINTS = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/** A line, polyline or polygon as the strokes a path would be: strokes_of() in droppaths.py. */
function strokesOf(el: Element, name: string): Segment[][] {
  if (name === "path") return subpaths(el.getAttribute("d") ?? "");
  if (name === "line") {
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((k) => Number(el.getAttribute(k) || 0));
    if ([x1, y1, x2, y2].some((v) => !Number.isFinite(v))) return [];
    return [[["M", [x1, y1]], ["L", [x2, y2]]]];
  }
  const nums = (el.getAttribute("points") ?? "").match(POINTS)?.map(Number) ?? [];
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  if (!pts.length) return [];
  const stroke: Segment[] = [["M", pts[0]], ...pts.slice(1).map((p): Segment => ["L", p])];
  return [name === "polygon" ? [...stroke, ["Z", []]] : stroke];
}

/** Where a segment leaves the pen: end_of() in droppaths.py. */
function endOf(cmd: string, args: number[], x: number, y: number, sx: number, sy: number): [number, number] {
  const lower = cmd.toLowerCase(), rel = cmd !== cmd.toUpperCase();
  if (lower === "z") return [sx, sy];
  if (lower === "h") return [rel ? x + args[0] : args[0], y];
  if (lower === "v") return [x, rel ? y + args[0] : args[0]];
  return rel ? [x + args[args.length - 2], y + args[args.length - 1]] : [args[args.length - 2], args[args.length - 1]];
}

/** What is left of a stroke keeping only some of its segments: cut() in droppaths.py. */
function cut(stroke: Segment[], keep: (i: number) => boolean): Segment[][] {
  const out: Segment[][] = [];
  let [x, y] = stroke[0][1];
  const [sx, sy] = [x, y];
  let pen = false;
  stroke.slice(1).forEach(([cmd, args], i) => {
    if (keep(i)) {
      if (!pen) {
        out.push([["M", [x, y]]]);
        pen = true;
      }
      out[out.length - 1].push(cmd === "Z" || cmd === "z" ? ["L", [sx, sy]] : [cmd, args]);
    } else pen = false;
    [x, y] = endOf(cmd, args, x, y, sx, sy);
  });
  return out;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Leave the dropped paths out of a parsed drawing, in place: drop_paths() in droppaths.py. Returns how
 * many strokes - or pieces - went, of how many there are to plot.
 */
export function dropPathsIn(root: Element, rule: DropPaths): { dropped: number; counted: number } {
  const pieces = rule.unit === "pieces", size = rule.piece;
  let count = 0, gone = 0;
  const doomed: Element[] = [];
  const one = () => {
    const out = isDropped(rule, count);
    count++;
    if (out) gone++;
    return out;
  };
  const walk = (el: Element) => {
    const name = el.localName;
    if (SKIPPED.has(name) || (name === "g" && unplottedLayer(el))) return;
    if (name === "path" || (pieces && (name === "line" || name === "polyline" || name === "polygon"))) {
      const kept: Segment[][] = [];
      let changed = false;
      for (const stroke of strokesOf(el, name)) {
        const steps = stroke.length - 1;
        if (!pieces || steps <= size) {
          if (one()) changed = true;
          else kept.push(stroke);
          continue;
        }
        const goneHere = Array.from({ length: Math.ceil(steps / size) }, one);
        if (goneHere.some(Boolean)) {
          changed = true;
          kept.push(...cut(stroke, (i) => !goneHere[Math.floor(i / size)]));
        } else kept.push(stroke);
      }
      if (changed) {
        if (!kept.length) doomed.push(el);
        else if (name === "path") el.setAttribute("d", write(kept));
        else {
          // A line or polyline cut into pieces is a path now.
          const path = el.ownerDocument.createElementNS(el.namespaceURI ?? SVG_NS, "path");
          for (const a of [...el.attributes]) if (!["x1", "y1", "x2", "y2", "points"].includes(a.name)) path.setAttribute(a.name, a.value);
          path.setAttribute("d", write(kept));
          el.replaceWith(path);
        }
      }
      return;
    }
    if (SHAPES.has(name)) {
      if (one()) doomed.push(el);
      return;
    }
    for (const child of [...el.children]) walk(child);
  };
  walk(root);
  for (const el of doomed) el.remove();
  return { dropped: gone, counted: count };
}

/**
 * A drawing as Studio writes it, with the dropped paths left out: what's left on each layer, by the
 * layer's id in the file, as markup to draw in its place - and the count.
 */
export function droppedDrawing(svg: string, rule: DropPaths): { layers: Map<string, string>; dropped: number; counted: number } {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  const layers = new Map<string, string>();
  if (!root || root.localName !== "svg") return { layers, dropped: 0, counted: 0 };
  const result = dropPathsIn(root, rule);
  const xml = new XMLSerializer();
  for (const g of root.children) {
    if (g.localName !== "g" || !g.id) continue;
    layers.set(g.id, [...g.childNodes].map((n) => xml.serializeToString(n)).join(""));
  }
  return { layers, ...result };
}
