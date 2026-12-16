import { marginsAll, type Margins } from "../geometry";
import { newFillId, type Fill } from "./hatch";
import { curveFromData } from "./parametric";
import { flattenRun, mapNode, parsePath, type Node } from "./path";
import { apply, axisAligned, multiply, parseTransform, IDENTITY, type Matrix } from "./transform";
import { repeatFromData, type RepeatColors } from "./repeat";
import { newGroupId, newLayerId, newShapeId, pointsBox, type Layer, type Page, type Shape } from "./shapes";
import { FILL_GROUP_PREFIX, GROUP_PREFIX, KNOCKED_GROUP_SUFFIX, KNOCKED_LAYER, KNOCKED_PREFIX, PHOTO_GROUP_PREFIX, SOURCE_GROUP_SUFFIX } from "./svg";
import { KNOCKOUT, KNOCKOUT_FILE_LABEL } from "./knockout";
import { PLATE_OFF, inkAtOf, inkSetOf, onePlate, photoFromData } from "./photo";
import { cleanDropPaths, type DropPaths } from "./dropPaths";

// Reading a drawing back in, so work can be picked up again after it's been handed to Plot.
//
// Studio understands the shapes it writes: rectangles, ellipses and lines. A drawing can hold plenty
// it can't - paths, text, an imported illustration - and those are counted rather than quietly
// dropped, because Studio owns the file it saves and saving would be what destroys them. The count
// goes to the caller so it can say so out loud before anything is overwritten.

export interface Opened {
  /**
   * The drawing's own size - the SVG's width and height - under the name the many call sites still
   * use. The same value as `artboard`, since 2026-11-23: the page a drawing is written at is its
   * artboard, and the sheet it is plotted on is `paper` alone.
   */
  page: Page;
  /**
   * The drawing's own size - the artboard (2026-11-22). This is the SVG's own width and height,
   * which is what the piece measures, as against `paper`, which is the sheet it goes on. They are
   * the same for every drawing made before the two were told apart.
   */
  artboard: Page;
  /** The sheet it was last placed on, from the block Plot reads, or null for a file that doesn't say. */
  paper: Page | null;
  /**
   * The artboard's margins, in inches, which inset it to the live area the artwork is fitted and
   * aligned within. A drawing made before they were kept takes them from the picture it was fitted
   * with, where it had one, and is otherwise flush.
   */
  margins: Margins;
  shapes: Shape[];
  layers: Layer[];
  fills: Fill[];
  /** Drawable elements Studio has no way to represent. Saving over the file would lose them. */
  unsupported: number;
  /** The drawing tool the file was last saved for, by either app ("Paper-Mate Flair Medium"), or null. */
  tool: string | null;
  /** The paper's color from the block Plot reads, or null for a file that doesn't say. */
  paperColor: string | null;
  /** Drop paths from the block Plot reads (dropPaths.ts), or null when it's off. */
  dropPaths: DropPaths | null;
}

const PX_PER_INCH: Record<string, number> = {
  "": 1, px: 1, in: 96, mm: 96 / 25.4, cm: 96 / 2.54, pt: 96 / 72, pc: 16,
};

/** A length like "11in" or "816" in inches, or null when it can't be read. */
function lengthIn(raw: string | null): number | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(-?[\d.]+)\s*([a-z%]*)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  const per = PX_PER_INCH[m[2].toLowerCase()];
  if (!Number.isFinite(n) || per === undefined) return null;
  return (n * per) / 96;
}

const numbers = (raw: string | null) =>
  (raw ?? "").trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));

const attr = (el: Element, name: string) => Number(el.getAttribute(name) ?? "0") || 0;

/**
 * Illustrator marks what it saves as SVG with a "Generator: Adobe Illustrator" comment. Export As
 * leaves the comment out, but still names layers and groups in data-name and styles as .cls-1, .cls-2
 * - and still counts in points. Read as is_illustrator_svg in server.py reads it.
 */
const isIllustrator = (text: string) =>
  /Adobe Illustrator/.test(text) || /\sdata-name=/.test(text) || /\.cls-\d+\s*\{/.test(text);

/**
 * A drawing's sizes alone - its artboard, the sheet it is for, and its margins - read from the
 * attributes and the two metadata blocks without touching a single shape (2026-11-23). Plot wants
 * these to show the artboard, and reading a separation of fifty thousand strokes into shapes to
 * learn two numbers is a cost nobody should pay.
 */
export function drawingSizes(text: string): { artboard: Page; paper: Page | null; margins: Margins } {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = doc.documentElement;
  if (doc.querySelector("parsererror") || svg.nodeName.toLowerCase() !== "svg") {
    throw new Error("That file isn't an SVG this can read.");
  }
  const box = numbers(svg.getAttribute("viewBox"));
  const hasBox = box.length === 4 && box[2] > 0 && box[3] > 0;
  const perUnit = isIllustrator(text) ? 72 : 96;
  const artboard: Page = {
    w: lengthIn(svg.getAttribute("width")) ?? (hasBox ? box[2] / perUnit : 11),
    h: lengthIn(svg.getAttribute("height")) ?? (hasBox ? box[3] / perUnit : 8.5),
  };
  let paper: Page | null = null;
  try {
    const plot = JSON.parse(svg.getElementsByTagName("nds:plot")[0]?.textContent || "null");
    const p = plot?.paper;
    if (!plot?.original_page && p?.paper_w > 0 && p?.paper_h > 0) paper = { w: p.paper_w / 25.4, h: p.paper_h / 25.4 };
  } catch { /* an unreadable block: the drawing still has its own size */ }
  let margins = marginsAll(0);
  try {
    const design = JSON.parse(svg.getElementsByTagName("nds:design")[0]?.textContent || "null");
    const kept = design?.margins;
    if (kept && typeof kept === "object") {
      const side = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
      margins = { top: side(kept.top), right: side(kept.right), bottom: side(kept.bottom), left: side(kept.left) };
    }
  } catch { /* as above: flush */ }
  return { artboard, paper, margins };
}

export function parseDrawing(text: string): Opened {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = doc.documentElement;
  if (doc.querySelector("parsererror") || svg.nodeName.toLowerCase() !== "svg") {
    throw new Error("That file isn't an SVG this can read.");
  }

  const box = numbers(svg.getAttribute("viewBox"));
  const hasBox = box.length === 4 && box[2] > 0 && box[3] > 0;
  // A file saved without a page size is sized from its viewBox, which counts in units rather than
  // inches: 72 to the inch for Illustrator's exports, 96 for everyone else's - the same reading
  // Plot's normalize_size makes, so the two apps agree on how big a drawing is.
  const illustrator = isIllustrator(text);
  const perUnit = illustrator ? 72 : 96;
  // The page in inches, and how many of the drawing's own units make one inch. A drawing Studio wrote
  // has a viewBox in inches, so the scale is 1; anything else is converted on the way in.
  const page: Page = {
    w: lengthIn(svg.getAttribute("width")) ?? (hasBox ? box[2] / perUnit : 11),
    h: lengthIn(svg.getAttribute("height")) ?? (hasBox ? box[3] / perUnit : 8.5),
  };
  // With no viewBox, the file's own units are the standard's: 96 to the inch (Illustrator's 72), the
  // way the plotter reads it - not inches, which put a 24-inch drawing 96 times too big, off the page.
  const perInchX = hasBox ? box[2] / page.w : perUnit;
  const perInchY = hasBox ? box[3] / page.h : perUnit;
  const originX = hasBox ? box[0] : 0;
  const originY = hasBox ? box[1] : 0;
  const toX = (v: number) => (v - originX) / perInchX;
  const toY = (v: number) => (v - originY) / perInchY;

  // Every transform above an element, composed: a drawing program scales, moves and turns whole
  // groups this way, and Studio has no transforms to keep, so each one is baked into the
  // coordinates it governs on the way in. Cached per element, since a layer of thousands of marks
  // shares its group's matrix.
  const ctms = new Map<Element, Matrix>();
  const ctmOf = (el: Element): Matrix => {
    const known = ctms.get(el);
    if (known) return known;
    const parent = el.parentElement;
    const above = parent && parent !== svg ? ctmOf(parent) : IDENTITY;
    // The turn Studio wraps round a shape it turned is left out: the shape is read as its square box,
    // and the angle comes back from the design block. Baking it in as well would turn it twice.
    const m = studioTurn(el) ? above : multiply(above, parseTransform(el.getAttribute("transform")));
    ctms.set(el, m);
    return m;
  };
  // A point of an element, on the page in inches: through its transforms, then out of the file's units.
  const placer = (el: Element) => {
    const m = ctmOf(el);
    return (p: { x: number; y: number }) => {
      const q = apply(m, p);
      return { x: toX(q.x), y: toY(q.y) };
    };
  };
  // A box that has been turned or skewed is no longer a box: it is read as a path through its corners.
  const asPath = (id: string, points: Node[]): Shape => {
    const b = pointsBox(flattenRun(points));
    return { id, layerId: "", kind: "path", points, x: b.x0, y: b.y0, x2: b.x1, y2: b.y1 };
  };

  const shapes: Shape[] = [];
  let unsupported = 0;

  // Read Studio's own parameters first: they say which polylines are a parametric curve's lines,
  // so those aren't counted as marks this can't edit.
  const designEl = svg.getElementsByTagName("nds:design")[0] ?? svg.querySelector("design");
  let design: {
    fills?: unknown; on?: Record<string, string>; curves?: unknown; photos?: unknown;
    turned?: Record<string, unknown>; scaled?: Record<string, unknown>; repeats?: Record<string, unknown>; repeatsOff?: Record<string, unknown>; smoothed?: Record<string, unknown>;
    names?: Record<string, unknown>; locked?: unknown; margins?: unknown;
    texts?: Record<string, { text?: unknown; font?: unknown; box?: unknown; tracking?: unknown; leading?: unknown }>;
  } = {};
  try {
    design = designEl?.textContent ? JSON.parse(designEl.textContent) : {};
  } catch {
    design = {}; // unreadable parameters: the drawing still opens, just without them
  }
  // Whether a group is the turn Studio wrapped round a shape it turned: rotate() by the very angle the
  // design block gives a shape inside it. The copies of a repeated shape sit inside the same turn.
  const turnedIds = Object.entries(design.turned ?? {}).filter(([, deg]) => Number.isFinite(Number(deg)) && Number(deg));
  const studioTurn = (el: Element) => {
    if (!turnedIds.length || el.nodeName.toLowerCase() !== "g") return false;
    const turn = /^\s*rotate\(\s*(-?[\d.e+-]+)/.exec(el.getAttribute("transform") ?? "");
    if (!turn) return false;
    const inside = new Set(Array.from(el.querySelectorAll("*"), (c) => c.getAttribute("id")));
    return turnedIds.some(([id, deg]) => inside.has(id) && Math.abs(Number(turn[1]) - Number(deg)) < 1e-3);
  };
  // Trim marks were a curve once. They are Plot's now, generated round the artboard when the drawing
  // is plotted, so a drawing that carries a set is read as what is actually in the file - the lines
  // themselves, on their own layer, to move or throw away like any other art. Nothing is lost; they
  // simply stop being a shape with numbers behind them.
  const savedCurves = (Array.isArray(design.curves) ? design.curves : [])
    .filter((c) => (c as Record<string, unknown>).kind !== "trim") as Record<string, unknown>[];
  const curveIds = new Set(savedCurves.map((c) => String(c.shape)));
  const fromCurve = (id: string) => curveIds.has(id) || [...curveIds].some((c) => id.startsWith(`${c}-`));
  // A text's letters are in the file as paths; the words come from the design block instead.
  const textIds = Object.keys(design.texts ?? {});
  const fromText = (id: string) => textIds.some((base) => id === base || id.startsWith(`${base}-`));
  // A repeated shape's copies are drawn from the shape itself, so only the first of them is read.
  const repeatIds = Object.keys(design.repeats ?? {});
  const isCopy = (id: string) => repeatIds.some((base) => /^-r\d+$/.test(id.slice(base.length)) && id.startsWith(base));

  // A fill's lines are regenerated from its parameters, so reading them back as hundreds of separate
  // line shapes would both double the drawing and cut it loose from the fill that made it. Only when
  // those parameters came along, though: a drawing that has been through Illustrator keeps the
  // groups' ids but loses the design block, and then the lines are all there is to read.
  const savedPhotos = new Set(
    (Array.isArray(design.photos) ? design.photos : []).map((p) => String((p as Record<string, unknown>).shape)),
  );
  const savedFills = new Set(
    (Array.isArray(design.fills) ? design.fills : []).map((f) => String((f as Record<string, unknown>).id)),
  );
  const generated = (el: Element) => {
    // Lines a knockout cut: the shapes they were cut from are read whole from KNOCKED_LAYER instead.
    if (el.closest(`[id^="${KNOCKED_PREFIX}"]`)) return true;
    const group = el.closest(`[id^="${FILL_GROUP_PREFIX}"], [id^="${PHOTO_GROUP_PREFIX}"]`);
    if (!group) return false;
    const id = group.getAttribute("id")!;
    return id.startsWith(PHOTO_GROUP_PREFIX)
      ? savedPhotos.has(id.slice(PHOTO_GROUP_PREFIX.length))
      : savedFills.has(id.slice(FILL_GROUP_PREFIX.length).replace(/-r\d+$/, ""));
  };
  const idOf = (el: Element) => el.getAttribute("id") || newShapeId();

  // What a layer is called. Its label, where the file has one. Otherwise its id, which is how
  // Illustrator writes a layer's name: with the characters an id can't hold escaped (_x31_ is "1"),
  // a long number on the end where a name was used twice, and spaces as underscores. Read the way
  // Plot reads them (layer_name in server.py), so both apps call the same layer the same thing.
  // By the attribute's own name, not by its prefix: a file that never declared xmlns:inkscape has
  // these written under whatever prefix its writer invented - lxml calls it ns1 - and reading the
  // literal "inkscape:label" found none of them (Tom, 2026-11-24). Nothing else in a drawing calls
  // an attribute "label" or "groupmode", so the local name alone is enough.
  const inkscapeAttr = (g: Element, name: string) => {
    const found = Array.from(g.attributes).find((a) => a.localName === name || a.name === name || a.name.endsWith(`:${name}`));
    return found?.value;
  };
  const labelOf = (g: Element) => inkscapeAttr(g, "label")?.trim() || undefined;
  const nameOf = (g: Element) => {
    const label = labelOf(g) ?? g.getAttribute("data-name")?.trim();
    if (label) return label;
    let name = g.getAttribute("id") ?? "";
    if (illustrator) {
      name = name
        .replace(/_\d{8,}_$/, "")
        .replace(/_x([0-9A-Fa-f]{2,4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/_/g, " ");
    }
    return name.trim();
  };

  // Which shapes are on a layer NextDraw skips. Read from the file rather than from the parameters,
  // because the layer is what actually decides whether a shape reaches the paper.
  const sources = new Set<string>();
  // The knockout's own layer, and the shapes it cut kept whole, are skipped by NextDraw too, but what's
  // on them is drawn as it is: neither is %sources.
  const ownSkipped = (name: string) => name === KNOCKOUT_FILE_LABEL || name === KNOCKED_LAYER;
  const onSkippedLayer = (el: Element) => {
    for (let up = el.parentElement; up; up = up.parentElement) {
      const name = nameOf(up);
      if (ownSkipped(name)) return false;
      if (name.startsWith("%")) return true;
    }
    return false;
  };

  // The paint a mark is drawn in: its own attribute, its own style, or a class in the file's
  // stylesheet - the three ways a drawing program writes it.
  const classPaint = (prop: string) => {
    const found = new Map<string, string>();
    for (const sheet of Array.from(svg.querySelectorAll("style"))) {
      for (const m of (sheet.textContent ?? "").matchAll(new RegExp(`\\.([\\w-]+)\\s*\\{[^}]*?${prop}\\s*:\\s*([^;}]+)`, "g"))) {
        found.set(m[1], m[2].trim());
      }
    }
    return found;
  };
  const classStrokes = classPaint("stroke");
  const classFills = classPaint("fill");
  const ownPaint = (el: Element, prop: string, byClass: Map<string, string>): string | null => {
    const attr = el.getAttribute(prop);
    if (attr) return attr;
    const styled = el.getAttribute("style")?.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`))?.[1]?.trim();
    if (styled) return styled;
    for (const cls of (el.getAttribute("class") ?? "").split(/\s+/)) {
      const found = byClass.get(cls);
      if (found) return found;
    }
    return null;
  };
  const ownStroke = (el: Element) => ownPaint(el, "stroke", classStrokes);
  // A flat illustration carries no strokes at all - every shape is a fill - so a mark with no stroke
  // of its own is drawn in the colour it is painted with (Tom, 2026-11-24). The plotter draws its
  // outline either way; what the file says is which pen.
  const ownFill = (el: Element) => ownPaint(el, "fill", classFills);

  // The layer a shape sits in names the pen that draws it - that's the whole point of naming layers
  // after pens, and it means the file says which pen without depending on Studio's own parameters.
  // A layer's colour comes off the group that holds it, since that's where buildSvg puts it.
  const strokeOf = (el: Element) => {
    for (const paint of [ownStroke, ownFill]) {
      for (let up: Element | null = el; up; up = up.parentElement) {
        const color = paint(up);
        if (color && color !== "none") return color;
      }
    }
    return null;
  };

  const ART = "path, line, polyline, polygon, rect, ellipse, circle";
  // A layer's colour: the stroke on the group where Studio put one, else the stroke most of its
  // marks are drawn in - which is where Illustrator puts it, on each mark rather than the group.
  const colorOf = (g: Element) => {
    if (g.getAttribute("stroke")) return g.getAttribute("stroke")!;
    const counts = new Map<string, number>();
    for (const mark of Array.from(g.querySelectorAll(ART))) {
      let stroke: string | null = null;
      for (const paint of [ownStroke, ownFill]) {
        for (let up: Element | null = mark; up && up !== g.parentElement && !stroke; up = up.parentElement) stroke = paint(up);
        if (stroke && stroke !== "none") break;
        stroke = null;
      }
      if (stroke && stroke !== "none") counts.set(stroke.toLowerCase(), (counts.get(stroke.toLowerCase()) ?? 0) + 1);
    }
    const most = Array.from(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    return most || strokeOf(g) || "#262626";
  };

  // Layers come from the groups themselves, in the order the file stacks them - not from the shapes
  // inside them. A layer holding nothing but a hatch fill has no shapes to be found by, and those
  // are skipped on the way past, so building layers from shapes would lose it entirely.
  // The top-level groups marked as layers where the file has any - Studio's own files and
  // Inkscape's - and otherwise the top-level groups that hold something to draw, which is how
  // Illustrator writes its layers. The same choice Plot makes (layer_groups in server.py), so both
  // apps see the same layers. Only the top level: a labelled group inside a layer - an exporter's
  // "Mono" inside each of a stack of separations - is part of that layer, not one of its own.
  const top = Array.from(svg.children).filter((g) => g.nodeName.toLowerCase() === "g");
  const marked = top.filter((g) => inkscapeAttr(g, "groupmode") === "layer");
  const groups = marked.length ? marked : top.filter((g) => g.querySelector(ART));
  const layers: Layer[] = [];
  const lockedNames = new Set(Array.isArray(design.locked) ? design.locked.map(String) : []);
  const byGroup = new Map<Element, string>();
  groups.forEach((g, i) => {
    let name = nameOf(g) || `Layer ${i + 1}`;
    const knockout = name === KNOCKOUT_FILE_LABEL;
    if (knockout) name = KNOCKOUT;
    else if (name.startsWith("%")) return;
    const id = newLayerId();
    byGroup.set(g, id);
    layers.push({
      id, name, color: colorOf(g),
      ...(lockedNames.has(name) ? { locked: true } : {}),
      ...(knockout && g.getAttribute("nds:hidden") === "true" ? { hidden: true } : {}),
    });
  });
  const layerOf = new Map<string, string>(); // shape id -> layer id
  const layerFor = (el: Element) => {
    for (let up = el.parentElement; up; up = up.parentElement) {
      const id = byGroup.get(up);
      if (id) return id;
    }
    return null;
  };
  // The shape a path belongs to: the outermost group around it inside its layer, so a group inside a
  // group joins the outer one - Studio keeps shapes one level deep. Studio's own groups keep their id,
  // which is what puts a shape's outlined and unoutlined paths back together; anyone else's is given
  // one. A group of just one path - a turn or a move wrapped round a single mark - is no shape at all,
  // and is let go once everything has been read.
  const groupOfShape = new Map<string, string>(); // shape id -> group id
  const groupName = new Map<string, string>(); // group id -> what it is called
  const groupIdOf = new Map<Element, string>();
  const noteGroup = (el: Element, shapeId: string) => {
    let outer: Element | null = null;
    for (let up = el.parentElement; up && up.parentElement && up.parentElement !== svg; up = up.parentElement) {
      if (up.nodeName.toLowerCase() !== "g") continue;
      const gid = up.getAttribute("id") ?? "";
      if (gid.startsWith(FILL_GROUP_PREFIX) || gid.startsWith(PHOTO_GROUP_PREFIX) || gid.startsWith(KNOCKED_PREFIX)) return;
      outer = up;
    }
    if (!outer) return;
    let id = groupIdOf.get(outer);
    if (!id) {
      const own = outer.getAttribute("id") ?? "";
      id = own.startsWith(GROUP_PREFIX)
        ? own.slice(GROUP_PREFIX.length).replace(new RegExp(`(${SOURCE_GROUP_SUFFIX}|${KNOCKED_GROUP_SUFFIX})$`), "")
        : newGroupId();
      groupIdOf.set(outer, id);
      // Named by its label, or by its id where that is how Illustrator writes a name; an id an
      // editor made up for itself (Inkscape's g1234) is no name.
      const name = labelOf(outer) ?? outer.getAttribute("data-name")?.trim() ?? (illustrator ? nameOf(outer) : "");
      if (name && !groupName.has(id)) groupName.set(id, name);
    }
    groupOfShape.set(shapeId, id);
  };
  const noteSource = (el: Element) => {
    const id = idOf(el);
    if (onSkippedLayer(el)) sources.add(id);
    const layer = layerFor(el);
    if (layer) layerOf.set(id, layer);
    noteGroup(el, id);
    return id;
  };
  // Applied once every shape is read, since the flag belongs to the shape rather than to its fills.
  const markOutlines = () =>
    shapes.forEach((s) => {
      if (sources.has(s.id)) s.outline = false;
      const layer = layerOf.get(s.id);
      if (layer) s.layerId = layer;
    });

  // Shapes inside these are never drawn where they stand: a clip or mask outline, a symbol or a
  // pattern tile is only used through something else, placed by that element's transforms. Read as
  // marks, an Inkscape-converted file's tens of thousands of clip rectangles pile up at the corner.
  const UNDRAWN = "defs, clipPath, mask, symbol, pattern, marker";

  for (const el of Array.from(svg.querySelectorAll("*"))) {
    if (generated(el) || isCopy(el.getAttribute("id") || "") || el.closest(UNDRAWN)) continue;
    switch (el.nodeName.toLowerCase()) {
      case "rect": {
        const x = attr(el, "x");
        const y = attr(el, "y");
        const w = attr(el, "width");
        const h = attr(el, "height");
        const place = placer(el);
        if (!axisAligned(ctmOf(el))) {
          const corners = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }];
          shapes.push(asPath(noteSource(el), corners.map(place)));
          break;
        }
        const a = place({ x, y });
        const b = place({ x: x + w, y: y + h });
        shapes.push({ id: noteSource(el), layerId: "", kind: "rect", x: a.x, y: a.y, x2: b.x, y2: b.y });
        break;
      }
      case "ellipse":
      case "circle": {
        const cx = attr(el, "cx");
        const cy = attr(el, "cy");
        const rx = el.nodeName.toLowerCase() === "circle" ? attr(el, "r") : attr(el, "rx");
        const ry = el.nodeName.toLowerCase() === "circle" ? attr(el, "r") : attr(el, "ry");
        const place = placer(el);
        if (!axisAligned(ctmOf(el))) {
          // A point every five degrees round the rim, which is how Studio draws an ellipse anyway.
          const steps = 72;
          const rim = Array.from({ length: steps + 1 }, (_, i) => {
            const a = ((i % steps) / steps) * 2 * Math.PI - Math.PI / 2;
            return place({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
          });
          shapes.push(asPath(noteSource(el), rim));
          break;
        }
        const a = place({ x: cx - rx, y: cy - ry });
        const b = place({ x: cx + rx, y: cy + ry });
        shapes.push({ id: noteSource(el), layerId: "", kind: "ellipse", x: a.x, y: a.y, x2: b.x, y2: b.y });
        break;
      }
      case "line": {
        const place = placer(el);
        const a = place({ x: attr(el, "x1"), y: attr(el, "y1") });
        const b = place({ x: attr(el, "x2"), y: attr(el, "y2") });
        shapes.push({ id: noteSource(el), layerId: "", kind: "line", x: a.x, y: a.y, x2: b.x, y2: b.y });
        break;
      }
      case "polyline":
      case "polygon": {
        // A curve's own lines: rebuilt from the design block below, like a fill's. A curve drawn in
        // several passes numbers them after its own id, so the later ones are matched by their start.
        if (fromCurve(el.getAttribute("id") || "")) break;
        // Anything else drawn through points is a path: every point of it can be dragged.
        const nums = numbers(el.getAttribute("points"));
        const place = placer(el);
        const points = nums.slice(0, nums.length - (nums.length % 2))
          .reduce<{ x: number; y: number }[]>((acc, v, i) => {
            if (i % 2) acc.push(place({ x: nums[i - 1], y: v }));
            return acc;
          }, []);
        if (points.length < 2) {
          unsupported++;
          break;
        }
        if (el.nodeName.toLowerCase() === "polygon") points.push(points[0]); // a polygon closes itself
        const pb = pointsBox(points);
        shapes.push({
          id: noteSource(el), layerId: "", kind: "path", points,
          x: pb.x0, y: pb.y0, x2: pb.x1, y2: pb.y1,
        });
        break;
      }
      case "path": {
        if (fromText(el.getAttribute("id") || "")) break;
        // Moves, lines and curves become runs of nodes: a shape that can be edited here, rather
        // than a mark that can only be counted, with every curve kept as the handles the file drew
        // it with - so what is read is what was written, point for point. Only an arc is walked
        // out, at a hundredth of an inch measured in whatever units this file counts in.
        const m = ctmOf(el);
        // An arc is walked out in the file's units, so the step allows for how much the transform
        // will then grow or shrink it.
        const grow = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
        const place = placer(el);
        const runs = parsePath(el.getAttribute("d") || "", (0.01 * Math.max(perInchX, perInchY)) / grow)
          .map((run) => run.map((n) => mapNode(n, place)))
          .filter((run) => run.length > 1);
        if (!runs.length) {
          unsupported++;
          break;
        }
        // The box round what is drawn, curves included: a curve can bulge past its nodes.
        const box = pointsBox(runs.flatMap((run) => flattenRun(run)));
        shapes.push({
          id: noteSource(el), layerId: "", kind: "path",
          ...(runs.length > 1 ? { runs } : { points: runs[0] }),
          x: box.x0, y: box.y0, x2: box.x1, y2: box.y1,
        });
        break;
      }
      case "text":
      case "image":
      case "use":
        unsupported++;
        break;
      default:
        break; // svg, g, metadata, defs and the rest draw nothing by themselves
    }
  }

  // A shape read from the design block - a text, a curve, a photo - is placed by the box saved there,
  // not by its lines. Plot's Turn and Fit change the drawing by a transform on each layer, so that
  // box is carried through its layer's: about its middle, scaled, and turned by whole quarters.
  const layerMatrix = (el: Element | null): Matrix => {
    let top = el;
    while (top && top.parentElement && top.parentElement !== svg) top = top.parentElement;
    return top && top !== svg ? ctmOf(top) : IDENTITY;
  };
  const placedBox = (el: Element | null, box: number[], rotation?: number) => {
    const m = layerMatrix(el);
    const [x, y, x2, y2] = box;
    if (m.every((v, i) => v === IDENTITY[i])) return { x, y, x2, y2, ...(rotation ? { rotation } : {}) };
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    const turn = Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI / 90) * 90;
    const c = apply(m, { x: (x + x2) / 2, y: (y + y2) / 2 });
    const mid = { x: toX(c.x), y: toY(c.y) };
    const w = ((x2 - x) * k) / 2, h = ((y2 - y) * k) / 2;
    const deg = (((rotation ?? 0) + turn) % 360 + 360) % 360;
    return { x: mid.x - w, y: mid.y - h, x2: mid.x + w, y2: mid.y + h, ...(deg ? { rotation: deg } : {}) };
  };

  // Each saved text becomes one shape again: the words, the font, and the box they were set in.
  for (const [id, saved] of Object.entries(design.texts ?? {})) {
    const box = Array.isArray(saved?.box) ? (saved.box as unknown[]).map(Number) : [];
    if (box.length !== 4 || box.some((v) => !Number.isFinite(v))) continue;
    const el = svg.querySelector(`[id="${CSS.escape(id)}"]`);
    shapes.push({
      id: el ? noteSource(el) : id, layerId: "", kind: "text",
      text: typeof saved.text === "string" ? saved.text : "",
      font: typeof saved.font === "string" ? saved.font : "",
      ...(Number.isFinite(Number(saved.tracking)) ? { tracking: Number(saved.tracking) } : {}),
      ...(Number.isFinite(Number(saved.leading)) ? { leading: Number(saved.leading) } : {}),
      ...placedBox(el, box),
    });
  }

  // Each saved curve becomes one shape again, in the box it was drawn in.
  for (const saved of savedCurves) {
    const curve = curveFromData(saved);
    const box = Array.isArray(saved.box) ? (saved.box as unknown[]).map(Number) : [];
    if (!curve || box.length !== 4 || box.some((v) => !Number.isFinite(v))) continue;
    const el = svg.querySelector(`[id="${CSS.escape(String(saved.shape))}"]`);
    shapes.push({
      id: el ? noteSource(el) : String(saved.shape),
      layerId: "", kind: "curve", curve,
      ...placedBox(el, box),
    });
  }

  // Each photo becomes one shape again, in the box it sits in, on the layer its lines are on. The
  // lines themselves were skipped above: they are made again from the photo.
  for (const saved of (Array.isArray(design.photos) ? design.photos : []) as Record<string, unknown>[]) {
    const photo = photoFromData(saved);
    const box = Array.isArray(saved.box) ? (saved.box as unknown[]).map(Number) : [];
    if (!photo || box.length !== 4 || box.some((v) => !Number.isFinite(v))) continue;
    const id = String(saved.shape);
    const el = svg.querySelector(`[id="${CSS.escape(PHOTO_GROUP_PREFIX + id)}"]`);
    const layer = el ? layerFor(el) : null;
    if (layer) layerOf.set(id, layer);
    // Scaled, turned or fitted from Plot, it's placed where Plot put it: no longer sized to the page,
    // or the editor holding it would size it to the page again - by its own margin - and undo Plot's.
    const moved = !layerMatrix(el).every((v, i) => v === IDENTITY[i]);
    shapes.push({ id, layerId: "", kind: "photo", photo: moved && photo.fit ? { ...photo, fit: undefined } : photo, ...placedBox(el, box) });
  }

  // A repeat's colors are kept by layer name: back to the layers they name. One the file has no layer
  // for - empty, so not written - is made again from its ink, at the top; without an ink it's left out.
  const colorLayers = (c: RepeatColors): RepeatColors => {
    const ids = c.layers.flatMap((name, i) => {
      const found = layers.find((l) => l.name === name);
      if (found) return [found.id];
      const ink = c.inks?.[i];
      if (!ink || !/^#[0-9a-f]{3,8}$/i.test(ink)) return [];
      const made = { id: newLayerId(), name, color: ink };
      layers.push(made);
      return [made.id];
    });
    const { inks: _inks, ...rest } = c;
    return { ...rest, layers: ids };
  };

  // How each repeated shape repeats, put back on the one shape its copies were drawn from.
  for (const s of shapes) {
    const repeat = repeatFromData(design.repeats?.[s.id]);
    if (repeat?.colors) repeat.colors = colorLayers(repeat.colors);
    if (repeat) s.repeat = repeat;
    const off = repeat ? null : repeatFromData(design.repeatsOff?.[s.id]);
    if (off?.colors) off.colors = colorLayers(off.colors);
    if (off) s.repeatOff = off;
  }

  // What each shape has been called, for the ones that were given a name.
  for (const s of shapes) {
    const name = design.names?.[s.id];
    if (typeof name === "string" && name.trim()) s.name = name.trim();
  }

  // The points behind each smoothed path. What's in the file is the curve walked out into segments;
  // these are the few points it was drawn through, which are what there is to edit.
  for (const s of shapes) {
    const saved = design.smoothed?.[s.id];
    if (!Array.isArray(saved)) continue;
    const runs = (saved as unknown[])
      .map((run) => (Array.isArray(run)
        ? run
          .map((pt) => (Array.isArray(pt) ? { x: Number(pt[0]), y: Number(pt[1]) } : null))
          .filter((pt): pt is { x: number; y: number } => !!pt && Number.isFinite(pt.x) && Number.isFinite(pt.y))
        : []))
      .filter((run) => run.length > 1);
    if (!runs.length) continue;
    s.kind = "path";
    s.smooth = true;
    s.runs = runs.length > 1 ? runs : undefined;
    s.points = runs.length > 1 ? undefined : runs[0];
  }

  // A path from somewhere else is drawn as the points it came with, and nothing is guessed about
  // them. Its curves were walked out into those points on the way in, exactly as the file drew
  // them; a curve fitted back through the samples would be a second, different curve, and on a
  // drawing of many short strokes it costs more than everything else the preview does. Only what
  // Studio makes itself is smoothed - a baked curve, a simplified path - where the points are sparse
  // and the curve is the intent.

  // The angle each turned shape was drawn at. The geometry in the file is already turned, so this
  // is what puts the shape back the way Studio holds it: a square box plus an angle - added to any
  // quarter turn Plot gave its layer since (placedBox).
  for (const s of shapes) {
    const deg = Number(design.turned?.[s.id]);
    if (Number.isFinite(deg) && deg) s.rotation = (((s.rotation ?? 0) + deg) % 360 + 360) % 360 || undefined;
  }

  // The percent each scaled shape is at. Its geometry is already that size; this is the number the
  // Scale field goes on from.
  for (const s of shapes) {
    const pct = Number(design.scaled?.[s.id]);
    if (Number.isFinite(pct) && pct > 0 && pct !== 100) s.scale = pct;
  }

  markOutlines();

  {
    const count = new Map<string, number>();
    for (const g of groupOfShape.values()) count.set(g, (count.get(g) ?? 0) + 1);
    for (const s of shapes) {
      const g = groupOfShape.get(s.id);
      if (!g || (count.get(g) ?? 0) < 2) continue;
      s.group = g;
      const name = groupName.get(g);
      if (name) s.groupName = name;
    }
  }

  // Studio's own parameters, if the drawing was made here. A fill whose shape has gone is dropped.
  // A fill is on a path, or on a shape made of several - by the group's id.
  const ids = new Set([...shapes.map((s) => s.id), ...shapes.flatMap((s) => (s.group ? [s.group] : []))]);
  let fills: Fill[] = [];
  {
    {
      const raw = design;
      // A shape on %sources has no layer of its own to belong to, so the block names the one it is
      // on. Names survive the trip; Studio's internal ids don't.
      if (raw.on) {
        shapes.forEach((s) => {
          if (s.layerId) return;
          s.layerId = layers.find((l) => l.name === raw.on?.[s.id])?.id ?? "";
        });
      }
      if (Array.isArray(raw.fills)) {
        fills = raw.fills
          .map((f) => f as Record<string, unknown>)
          .filter((f) => typeof f.shape === "string" && ids.has(f.shape as string))
          .map((f) => ({
            id: typeof f.id === "string" ? f.id : newFillId(),
            shapeId: f.shape as string,
            angle: Number(f.angle) || 0,
            spacingMm: Number(f.spacing_mm) || 1.5,
            scale: Number(f.scale) || 100,
            connected: f.connected === true,
            custom: f.custom === true,
            ...(typeof f.kind === "string" ? { kind: f.kind as Fill["kind"] } : {}),
            ...(Number.isFinite(Number(f.wave_mm)) ? { waveMm: Number(f.wave_mm) } : {}),
            ...(Number.isFinite(Number(f.swing_mm)) ? { swingMm: Number(f.swing_mm) } : {}),
            ...(Number.isFinite(Number(f.dash_mm)) ? { dashMm: Number(f.dash_mm) } : {}),
            ...(Number.isFinite(Number(f.gap_mm)) ? { gapMm: Number(f.gap_mm) } : {}),
          }));
      }
    }
  }

  // A drawing with nothing Studio recognises still needs somewhere to draw.
  if (!layers.length) layers.push({ id: newLayerId(), name: "Black", color: "#262626" });
  shapes.forEach((s) => {
    if (!s.layerId) s.layerId = layers[0].id;
  });

  // A photo split by colour draws in its layers' pens, each worked out alongside the rest: told here,
  // as it's read, what the app would otherwise work out once it's open - which would count as a
  // change, and leave a drawing that was only just opened looking unsaved.
  const colourOf = (sh: Shape) => layers.find((l) => l.id === sh.layerId)?.color ?? sh.photo!.ink!;
  for (const sh of shapes) {
    if (!sh.photo?.ink) continue;
    const members = sh.photo.group ? shapes.filter((m) => m.photo?.group === sh.photo!.group) : [sh];
    const keyMember = members.find((m) => m.photo?.key);
    sh.photo = {
      ...sh.photo,
      ink: colourOf(sh),
      regionInks: (sh.photo.regions ?? []).map((_, r) => {
        const m = members.find((x) => x.photo?.region === r && !x.photo?.key);
        return m ? colourOf(m) : null;
      }),
      keyInk: keyMember ? colourOf(keyMember) : undefined,
      // Every ink of its set - CMYK's four, the extended sets' six to eight, or a set of your own -
      // each in its layer's colour.
      ...(onePlate(sh.photo) ? { plates: inkSetOf(sh.photo).inks.map((_, i) => { const m = members.find((x) => x.photo && inkAtOf(x.photo) === i); return sh.photo!.plates?.[i] === PLATE_OFF ? PLATE_OFF : m ? colourOf(m) : sh.photo!.plates?.[i] ?? "#000000"; }) } : {}),
    };
  }

  // The tool and the paper, from the block Plot reads - the one all three apps write them into. The
  // paper is the sheet the drawing is for, and nothing else: it no longer stands in for the page,
  // which is the artboard (2026-11-23).
  let tool: string | null = null;
  let paperColor: string | null = null;
  let paperPage: Page | null = null;
  // Drop paths, set in Studio or in Plot (dropPaths.ts): null when off.
  let dropPaths: DropPaths | null = null;
  try {
    const plotEl = svg.getElementsByTagName("nds:plot")[0];
    const plot = plotEl?.textContent ? JSON.parse(plotEl.textContent) : null;
    dropPaths = cleanDropPaths(plot?.drop_paths);
    const named = plot?.tool;
    tool = typeof named === "string" && named.trim() ? named : null;
    const paper = plot?.paper;
    if (typeof paper?.paper_color === "string" && /^#[0-9a-f]{6}$/i.test(paper.paper_color)) paperColor = paper.paper_color.toLowerCase();
    if (!plot?.original_page && paper?.paper_w > 0 && paper?.paper_h > 0) paperPage = { w: paper.paper_w / 25.4, h: paper.paper_h / 25.4 };
  } catch {
    tool = null; // an unreadable block: the drawing still opens, in whatever tool is chosen
  }
  // Margins as the drawing kept them; failing that, as the picture was last fitted - photo.margin
  // and photo.marginBottom are where they lived when they belonged to each photo rather than to the
  // drawing. Failing both, flush.
  const kept = design.margins as Partial<Margins> | undefined;
  const side = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback);
  const fitted = shapes.find((sh) => sh.photo?.margin !== undefined)?.photo;
  const was = fitted ? marginsAll(fitted.margin ?? 0) : marginsAll(0);
  if (fitted?.marginBottom !== undefined) was.bottom = fitted.marginBottom;
  const margins: Margins = kept && typeof kept === "object"
    ? { top: side(kept.top, was.top), right: side(kept.right, was.right), bottom: side(kept.bottom, was.bottom), left: side(kept.left, was.left) }
    : was;
  return { page, artboard: page, paper: paperPage, margins, shapes, layers, fills, unsupported, tool, paperColor, dropPaths };
}
