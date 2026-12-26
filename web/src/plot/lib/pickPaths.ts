// Pick paths: only the paths picked on the preview go down in the next plot (Tom, 2026-12-25). The
// server marks every element of the artwork it sends with the number of its first stroke and does the
// counting (pickpaths.py); this finds where each numbered stroke lies, for the pointer to catch.

import { UNITS } from "../../shared/lib/constants";
import { strokeData } from "../../shared/lib/drawing/dropPaths";
import { flattenPath } from "../../shared/lib/drawing/path";
import type { Point } from "../../shared/lib/drawing/parametric";
import { pointsBox } from "../../shared/lib/drawing/shapes";
import type { PickStroke } from "../../shared/lib/drawing/strokes";
import { apply, IDENTITY, multiply, parseTransform, type Matrix } from "../../shared/lib/drawing/transform";

/** A stroke that can be picked. Its key is its number; its points are in bed units from the page's corner. */
export interface ArtStroke extends PickStroke {
  layer: string | null;
}

const STEP = 0.02 * UNITS; // how finely a curve is walked out: a fiftieth of an inch on the paper
const ROUND = 48; // points round a circle

const num = (el: Element, name: string) => parseFloat(el.getAttribute(name) ?? "") || 0;

function round(cx: number, cy: number, rx: number, ry: number): Point[] {
  return Array.from({ length: ROUND + 1 }, (_, i) => {
    const a = (i / ROUND) * 2 * Math.PI;
    return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  });
}

/** The strokes an element draws, in its own units, each as the lines it is made of. */
function linesOf(el: Element, step: number): Point[][][] {
  switch (el.localName) {
    case "path":
      return strokeData(el.getAttribute("d") ?? "").map((d) => flattenPath(d, step));
    case "line":
      return [[[{ x: num(el, "x1"), y: num(el, "y1") }, { x: num(el, "x2"), y: num(el, "y2") }]]];
    case "polyline":
    case "polygon": {
      const n = (el.getAttribute("points") ?? "").match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
      const pts: Point[] = [];
      for (let i = 0; i + 1 < n.length; i += 2) pts.push({ x: n[i], y: n[i + 1] });
      if (el.localName === "polygon" && pts.length) pts.push(pts[0]);
      return [[pts]];
    }
    case "rect": {
      const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => num(el, k));
      return [[[{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }]]];
    }
    case "circle":
      return [[round(num(el, "cx"), num(el, "cy"), num(el, "r"), num(el, "r"))]];
    case "ellipse":
      return [[round(num(el, "cx"), num(el, "cy"), num(el, "rx"), num(el, "ry"))]];
    default:
      return [];
  }
}

/** Everything a <use> draws, as the one path it counts as. */
function usedLines(el: Element, m: Matrix, step: number, root: Element, depth = 0): Point[][] {
  const grown = (at: Matrix) => step / (Math.sqrt(Math.abs(at[0] * at[3] - at[1] * at[2])) || 1);
  if (el.localName === "use") {
    const id = (el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? "").replace(/^#/, "");
    const what = id && depth < 5 ? [...root.querySelectorAll("[id]")].find((e) => e.id === id) : null;
    if (!what) return [];
    const at = multiply(m, [1, 0, 0, 1, num(el, "x"), num(el, "y")]);
    return usedLines(what, multiply(at, parseTransform(what.getAttribute("transform"))), step, root, depth + 1);
  }
  const own = linesOf(el, grown(m)).flat().map((run) => run.map((p) => apply(m, p)));
  return [...own, ...[...el.children].flatMap((c) => usedLines(c, multiply(m, parseTransform(c.getAttribute("transform"))), step, root, depth))];
}

/**
 * The strokes of the artwork that can be picked: those on `layers`, or all of them for a drawing with
 * no layers (null). `widthIn` and `heightIn` are the page's size on paper.
 */
export function strokesOfArtwork(root: Element, widthIn: number, heightIn: number, layers: string[] | null): ArtStroke[] {
  const vb = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const [vx, vy, vw, vh] = vb.length === 4 && vb[2] > 0 && vb[3] > 0 ? vb : [0, 0, widthIn * 96, heightIn * 96];
  const page: Matrix = [(widthIn * UNITS) / vw, 0, 0, (heightIn * UNITS) / vh, (-vx * widthIn * UNITS) / vw, (-vy * heightIn * UNITS) / vh];

  // Each group's place on the page, its layer and whether it's shown, worked out once for all it holds.
  const known = new Map<Element, { m: Matrix; layer: string | null; shown: boolean }>();
  const placeOf = (el: Element): { m: Matrix; layer: string | null; shown: boolean } => {
    if (el === root) return { m: page, layer: null, shown: true };
    let at = known.get(el);
    if (!at) {
      const up = el.parentElement ? placeOf(el.parentElement) : { m: IDENTITY, layer: null, shown: false };
      const isLayer = el.classList.contains("pv-layer");
      at = {
        m: multiply(up.m, parseTransform(el.getAttribute("transform"))),
        layer: isLayer ? el.getAttribute("data-layer") ?? el.id : up.layer,
        // The build pass is a copy of the lines (Bed), numbers and all: the lines themselves are enough.
        // A layer's own hidden mark is the file's; which layers are shown is `layers`' to say.
        shown: up.shown && !el.classList.contains("pv-build")
          && (isLayer || (el.getAttribute("display") !== "none" && !/display\s*:\s*none/.test(el.getAttribute("style") ?? ""))),
      };
      known.set(el, at);
    }
    return at;
  };

  const out: ArtStroke[] = [];
  for (const el of root.querySelectorAll("[data-stroke]")) {
    const { m, layer, shown } = placeOf(el);
    if (!shown || (layers && !(layer && layers.includes(layer)))) continue;
    const first = Number(el.getAttribute("data-stroke"));
    const step = STEP / (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1);
    const strokes = el.localName === "use"
      ? [usedLines(el, m, STEP, root)]
      : linesOf(el, step).map((runs) => runs.map((run) => run.map((p) => apply(m, p))));
    strokes.forEach((runs, i) => {
      for (const points of runs) {
        if (points.length) out.push({ key: String(first + i), layer, points, box: pointsBox(points) });
      }
    });
  }
  return out;
}
