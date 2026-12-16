import { paperSizeIdOf } from "../constants";
import { type Margins } from "../geometry";
import { fillRuns, fillTarget, type Fill } from "./hatch";
import { curveStrokes, pointsAttr, type Point } from "./parametric";
import { textRuns, type StrokeFont } from "./text";
import { layerViews, placementAttr, placements, type Repeat } from "./repeat";
import { hasCurves, parsePath, pathData, type Node } from "./path";
import { isKnockoutLayer, KNOCKOUT_FILE_LABEL, knockoutCutter, knockoutShapes, type KnockoutCutter } from "./knockout";
import { boxOf, centerOf, drawnNodes, drawnRuns, groupsOf, pathRuns, pointsBox, turnAttr, turnPoint, type Layer, type Page, type Shape } from "./shapes";
import { photoData, photoMarksNow, photoOrigin } from "./photo";
import type { DropPaths } from "./dropPaths";

// The drawing Studio writes out. Two things matter to Plot at the other end:
//
// - the document is sized in inches with a matching viewBox, so `normalize_size` on the server has
//   nothing to correct and the drawing arrives at the size it was drawn at;
// - each pen becomes an Inkscape layer named after it, because that's what `read_layers` looks for
//   and a layer named after one of a tool's pens takes that pen's color in Plot: the name is the
//   contract between the two apps, and it survives Studio regenerating the geometry underneath it;
// - an <nds:plot> block naming the paper the drawing was made for, so opening it in Plot doesn't land
//   an 11 x 8.5 drawing on whatever paper Plot happened to be set to last.
//
// Shapes are stroked and never filled: the plotter draws lines, and a fill would be ignored on paper
// while making the preview lie about what's going to happen. A hatch fill is written twice over -
// once as the lines the pen will actually draw, and once as the parameters that made them, in an
// <nds:design> block. Plot rewrites its own <nds:plot> block on save and leaves that one alone, so
// the numbers survive a trip through it and the fill can be regenerated for a different pen.

const SVG_NS = "http://www.w3.org/2000/svg";
const INKSCAPE_NS = "http://www.inkscape.org/namespaces/inkscape";
const PLOT_NS = "https://github.com/tomcog/NextDraw";

/** Thin enough to read as a line at any zoom; the plotter draws the path, not the stroke. */
const STROKE_IN = 0.008;

const num = (n: number) => Number(n.toFixed(4)).toString();
const trim = (n: number) => Number(n.toFixed(4));

/** Every copy of a shape, each in its own turn of the page. One copy for a shape that isn't repeated. */
function allCopies(s: Shape, one: (copy: number) => string): string {
  return placements(s)
    .map((p, i) => {
      const at = placementAttr(s, p);
      const body = one(p.n ?? i);
      // A scaled copy is drawn in scaled units, line and all: its stroke is put back to the hairline
      // every copy has, and --pv-scale tells the apps' ink preview to keep it at the pen's width.
      const k = p.k ?? 1;
      const keep = k !== 1 ? ` stroke-width="${num(STROKE_IN / k)}" style="--pv-scale:${Number(k.toFixed(6))}"` : "";
      return at ? `<g transform="${escapeAttr(at)}"${keep}>${body}</g>` : body;
    })
    .join("\n      ");
}

function shapeMarkup(s: Shape, fonts: Record<string, StrokeFont> = {}, cutter?: KnockoutCutter | null): string {
  const b = boxOf(s);
  // Copies carry the shape's id with a number after it, which is how reading the drawing back knows
  // they are copies rather than shapes of their own. Copies before the turn: each copy is turned
  // about its own middle, inside its own placement, as Studio draws it and as a fill is written.
  // The other way round the turn wraps the whole set and swings every copy's offset with it, so
  // Plot drew the outlines somewhere the fills and Studio were not.
  if (s.repeat) return allCopies(s, (i) => shapeMarkup({ ...s, repeat: undefined, id: i ? `${s.id}-r${i + 1}` : s.id }, fonts, cutter));
  // A turned shape is written as its own geometry inside one turn, which every SVG reader applies -
  // and Studio reads the angle back from the design block rather than from the transform.
  const turn = turnAttr(s);
  if (turn && s.kind === "photo" && cutter) return `<g transform="${escapeAttr(turn)}">${shapeMarkup({ ...s, rotation: 0 }, fonts, turnedCutter(cutter, s))}</g>`;
  if (turn) return `<g transform="${escapeAttr(turn)}">${shapeMarkup({ ...s, rotation: 0 }, fonts, cutter)}</g>`;
  if (s.kind === "photo" && s.photo) {
    // The hatching, one path per pass of lines, in the photo's own corner moved to where it sits.
    // In a group named after the photo, so reading the drawing back leaves the lines to be made
    // again from the photo rather than listing tens of thousands of them as shapes.
    // Now, whatever the wait: a separation still being worked out off the page mustn't save as nothing.
    const marks = photoMarksNow(s.photo, b.x1 - b.x0, b.y1 - b.y0);
    const at = photoOrigin(s.photo, b.x0, b.y0);
    // Under a knockout, each pass cut where it lies on the page and written back in the photo's corner.
    const passes = (marks?.passes ?? []).filter(Boolean).map((d) => {
      if (!cutter) return d;
      const cut = cutter.local(parsePath(d), (p) => ({ x: p.x + at.x, y: p.y + at.y }), (p) => ({ x: p.x - at.x, y: p.y - at.y }));
      return cut ? pathData(cut) : d;
    }).filter(Boolean);
    const paths = passes.map((d) => `<path d="${escapeAttr(d)}"/>`).join("");
    return `<g id="${PHOTO_GROUP_PREFIX}${escapeAttr(s.id)}" transform="translate(${num(at.x)} ${num(at.y)})">${paths}</g>`;
  }
  if (s.kind === "path") {
    // A path that curves is written as the curves themselves - the same `C`s, to the same numbers,
    // that it was read from, or the handles a smoothed path is drawn by - so a drawing that came in
    // goes out unchanged, and one of Studio's own goes out as the curve it is rather than the lines
    // it would be walked out into. Plot walks it out itself when it needs points: to regenerate a
    // fill, it reads path data the way Studio does (flatten_path_data in server.py).
    if (hasCurves(drawnNodes(s))) return `<path id="${escapeAttr(s.id)}" d="${escapeAttr(pathData(drawnNodes(s)))}"/>`;
    const runs = drawnRuns(s);
    if (runs.length === 1) return `<polyline id="${escapeAttr(s.id)}" points="${pointsAttr(runs[0])}"/>`;
    // Several runs in one element: a path with a move at the start of each, which is what makes the
    // whole of it one shape again when the drawing is opened.
    const d = runs
      .map((run) => `M ${run.map((p) => `${trim(p.x)} ${trim(p.y)}`).join(" L ")}`)
      .join(" ");
    return `<path id="${escapeAttr(s.id)}" d="${escapeAttr(d)}"/>`;
  }
  if (s.kind === "text") {
    // One path per letter, drawn where it is set. The words themselves are in the design block, so
    // reopening the drawing gives back something that can still be typed into.
    const runs = textRuns(s, fonts[s.font ?? ""]);
    return runs
      .map((r, i) => `<path id="${escapeAttr(s.id)}${i ? `-g${i + 1}` : ""}" d="${escapeAttr(r.d)}"/>`)
      .join("\n      ");
  }
  if (s.kind === "curve") {
    // Drawn out as the lines the pen makes, so Plot needs to know nothing about the numbers behind
    // them; they travel in the design block below and Studio redraws the curve from those.
    return curveStrokes(s)
      .map((run, i) => `<polyline id="${escapeAttr(s.id)}${i ? `-${i + 1}` : ""}" points="${pointsAttr(run)}"/>`)
      .join("\n      ");
  }
  if (s.kind === "line") {
    return `<line id="${escapeAttr(s.id)}" x1="${num(s.x)}" y1="${num(s.y)}" x2="${num(s.x2)}" y2="${num(s.y2)}"/>`;
  }
  if (s.kind === "ellipse") {
    const rx = (b.x1 - b.x0) / 2;
    const ry = (b.y1 - b.y0) / 2;
    return `<ellipse id="${escapeAttr(s.id)}" cx="${num(b.x0 + rx)}" cy="${num(b.y0 + ry)}" rx="${num(rx)}" ry="${num(ry)}"/>`;
  }
  return `<rect id="${escapeAttr(s.id)}" x="${num(b.x0)}" y="${num(b.y0)}" width="${num(b.x1 - b.x0)}" height="${num(b.y1 - b.y0)}"/>`;
}

// A photo's lines go in a group named after the photo, for the same reason as a fill's below.
export const PHOTO_GROUP_PREFIX = "studio-photo-";

// Under a knockout: a shape's lines as they plot, cut, in a group named after the shape - the shape
// itself is kept whole on the KNOCKED_LAYER, which is never plotted, and read back from there. A
// fill's cut lines are in a group named after the fill, not a FILL_GROUP_PREFIX one, so Plot doesn't
// make them again whole at another spacing.
export const KNOCKED_PREFIX = "studio-knocked-";
const KNOCKED_FILL_PREFIX = "studio-knocked-fill-";
export const KNOCKED_LAYER = "%knocked out";
export const KNOCKED_GROUP_SUFFIX = "--knocked";
const KNOCKOUT_LAYER_ID = "studio-knockout";

/** A cutter for a turned photo's lines: they are written inside the turn, so cut where the turn puts them. */
function turnedCutter(cutter: KnockoutCutter, s: Shape): KnockoutCutter {
  const c = centerOf(s), deg = s.rotation ?? 0;
  return {
    ...cutter,
    local: (runs, toPage, fromPage) => cutter.local(runs, (p) => turnPoint(toPage(p), c, deg), (p) => fromPage(turnPoint(p, c, -deg))),
  };
}

/** Cut runs as one path, in inches on the page. */
const knockedPath = (runs: Node[][]) => (runs.length ? `<path d="${escapeAttr(pathData(runs))}"/>` : "");

// A shape made of several paths is a group of its own inside its layer, so other programs see it as
// one thing too, and reading the drawing back puts it together again. Its paths on the unplotted
// layer, if some of them aren't outlined, are in a second group whose id ends SOURCE_GROUP_SUFFIX.
export const GROUP_PREFIX = "studio-group-";
export const SOURCE_GROUP_SUFFIX = "--sources";

/** The paths of a layer, each shape's paths together in a group where the first of them stood. */
function withGroups(list: Shape[], all: Shape[], markup: (s: Shape) => string, suffix = ""): string {
  const groups = groupsOf(all);
  const written = new Set<string>();
  const lines: string[] = [];
  for (const sh of list) {
    const members = sh.group ? groups.get(sh.group) : undefined;
    if (!members) {
      lines.push(`      ${markup(sh)}`);
      continue;
    }
    if (written.has(sh.group!)) continue;
    written.add(sh.group!);
    const here = list.filter((m) => m.group === sh.group);
    const name = members[0].groupName?.trim();
    lines.push(`      <g id="${escapeAttr(GROUP_PREFIX + sh.group + suffix)}"${name ? ` inkscape:label="${escapeAttr(name)}"` : ""}>`);
    lines.push(...here.map((m) => `        ${markup(m)}`));
    lines.push("      </g>");
  }
  return lines.join("\n");
}

// Fill lines go in a group named after the shape they fill, so reading the drawing back can tell
// them apart from shapes that were drawn by hand and regenerate them instead of listing them.
export const FILL_GROUP_PREFIX = "studio-fill-";

// A shape whose outline isn't wanted still has to be in the file, because its fill is regenerated
// from it. It goes on a layer whose name starts with "%", which NextDraw skips: Plot hides those
// from the preview, never plots them, and leaves them out of the drawing's bounds (tested - see
// docs/studio.md). So the shape survives to be edited without ever reaching the paper.
const SOURCE_LAYER = "%sources";

function fillMarkup(shapes: Shape[], fills: Fill[], cutter?: KnockoutCutter | null): string {
  return fills
    .map((fill) => {
      // A fill on a shape made of several paths is made from all of them as one.
      const shape = fillTarget(shapes, fill.shapeId);
      if (!shape) return "";
      const cut = cutter?.fill(shape, fill);
      if (cut) return `      <g id="${KNOCKED_FILL_PREFIX}${escapeAttr(fill.id)}">${knockedPath(cut)}</g>`;
      const runs = fillRuns(shape, fill);
      if (!runs.length) return "";
      // A run of two points is a line, which says plainly what the pen does; anything longer is a
      // polyline, as a wave or a ring of a concentric fill has to be.
      const body = runs
        .map((run) => (run.length === 2
          ? `        <line x1="${num(run[0].x)}" y1="${num(run[0].y)}" x2="${num(run[1].x)}" y2="${num(run[1].y)}"/>`
          : `        <polyline points="${run.map((p) => `${num(p.x)},${num(p.y)}`).join(" ")}"/>`))
        .join("\n");
      const turn = turnAttr(shape);
      const group = (n: number) =>
        `      <g id="${FILL_GROUP_PREFIX}${escapeAttr(fill.id)}${n ? `-r${n + 1}` : ""}"${turn ? ` transform="${escapeAttr(turn)}"` : ""}>\n${body}\n      </g>`;
      return allCopies(shape, group);
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * A few runs of points as a file of their own, in inches, sized to what they cover: what goes on the
 * system clipboard when a shape is copied, so it can be pasted into a drawing program. No layers, no
 * design block, nothing of Studio's - just the lines, at the size they were drawn.
 */
export function svgForMarks(runs: Point[][], strokeIn = STROKE_IN): string {
  const points = runs.flat();
  if (points.length < 2) return "";
  const { x0, y0, x1, y1 } = pointsBox(points);
  // A hairline still has width; half of it sits outside the line, so the box grows by that much or
  // the outermost stroke is cut in half by the edge of the file.
  const pad = strokeIn / 2;
  const w = x1 - x0 + strokeIn;
  const h = y1 - y0 + strokeIn;
  const body = runs
    .map((run) => `  <polyline points="${run.map((p) => `${trim(p.x - x0 + pad)},${trim(p.y - y0 + pad)}`).join(" ")}"/>`)
    .join("\n");
  return [
    `<svg xmlns="${SVG_NS}" width="${num(w)}in" height="${num(h)}in" viewBox="0 0 ${num(w)} ${num(h)}">`,
    `  <g fill="none" stroke="#000000" stroke-width="${num(strokeIn)}" stroke-linecap="round" stroke-linejoin="round">`,
    body,
    "  </g>",
    "</svg>",
  ].join("\n");
}

/** What Plot reads out of a drawing: the paper it was made for, at home, at full size. */
function plotBlock(artboard: Page, opts: SaveOptions): string {
  // The sheet, which is the drawing's own size until someone chooses otherwise.
  const paper = opts.paper ?? artboard;
  // What that sheet is called, read from the sheet itself. It used to be passed in, and Studio and
  // Image passed the ARTBOARD's size: a drawing on a sheet of its own was written with the paper's
  // width and height under the artboard's name, and Plot's Layout card - which showed the name -
  // then said one size while the preview drew another (Tom, 2026-12-01).
  const sizeId = paperSizeIdOf(paper.w * 25.4, paper.h * 25.4);
  const settings = {
    placement: { x: 0, y: 0 },
    scale: 100,
    rotation: 0,
    tool: opts.toolName,
    paper: {
      paper_w: Number((paper.w * 25.4).toFixed(2)),
      paper_h: Number((paper.h * 25.4).toFixed(2)),
      paper_x: 0,
      paper_y: 0,
      paper_size: sizeId,
      ...(opts.paperColor ? { paper_color: opts.paperColor } : {}),
    },
    // Drop paths, when the app sets it: null is off, said out loud so turning it off here turns it
    // off in Plot too. Left out by an app that doesn't set it (Image), which leaves Plot's be.
    ...(opts.dropPaths !== undefined ? { drop_paths: opts.dropPaths } : {}),
  };
  return `  <metadata id="nextdraw-plot"><nds:plot>${escapeText(JSON.stringify(settings))}</nds:plot></metadata>`;
}

/**
 * Studio's own parameters. Plot never reads or rewrites this, so it round-trips untouched.
 *
 * Pens are recorded here as well as being the layer names, because a shape whose outline isn't drawn
 * sits on %sources, and that layer can't be named after a pen - it has to keep the name NextDraw
 * skips. The layer still wins when there is one; this is what covers the shapes that have no layer
 * of their own to be named by.
 */
/** A repeat as the design block keeps it: its colors by layer name, since ids don't outlive the page. */
function savedRepeat(r: Repeat, nameOf: Map<string, string>, colorOf: Map<string, string>): Repeat {
  if (!r.colors) return r;
  const live = r.colors.layers.filter((id) => nameOf.has(id));
  // Each color's ink too: a layer with nothing on it isn't written, and an unticked repeat's colors
  // may be just that - so opening the drawing can make the layer again.
  return { ...r, colors: { ...r.colors, layers: live.map((id) => nameOf.get(id)!), inks: live.map((id) => colorOf.get(id)!) } };
}

function designBlock(fills: Fill[], shapes: Shape[], layers: Layer[], margins?: Margins): string {
  // Which layer each shape belongs to, by NAME. The SVG layer it sits in says this already, except
  // for the ones on %sources - that layer has to keep the name NextDraw skips, so it can't be the
  // pen's. Names, not Studio's internal ids: the ids mean nothing once the file is reopened, and
  // matching them up by position gets it wrong the moment shapes and layers are in different orders.
  const nameOf = new Map(layers.map((l) => [l.id, l.name]));
  const colorOf = new Map(layers.map((l) => [l.id, l.color]));
  const curves = shapes.filter((s) => s.curve);
  const photos = shapes.filter((s) => s.kind === "photo" && s.photo);
  const texts = shapes.filter((s) => s.kind === "text");
  const turned = shapes.filter((s) => s.rotation);
  const scaled = shapes.filter((s) => s.scale && s.scale !== 100);
  const repeated = shapes.filter((s) => s.repeat);
  const smoothed = shapes.filter((s) => s.smooth && s.kind === "path");
  const named = shapes.filter((s) => s.name?.trim());
  const locked = layers.filter((l) => l.locked);
  const data = {
    on: Object.fromEntries(shapes.map((s) => [s.id, nameOf.get(s.layerId) ?? ""])),
    // The artboard's margins. Here rather than in the block Plot reads because they are the
    // drawing's own - what the artwork is fitted and aligned inside - not anything about the sheet.
    ...(margins && (margins.top || margins.right || margins.bottom || margins.left)
      ? { margins: { top: trim(margins.top), right: trim(margins.right), bottom: trim(margins.bottom), left: trim(margins.left) } }
      : {}),
    // How far each turned shape is turned. The file already draws it turned; this is what lets it be
    // picked up again as a square box with an angle, rather than as geometry nobody can resize.
    ...(turned.length ? { turned: Object.fromEntries(turned.map((s) => [s.id, s.rotation])) } : {}),
    // The percent each scaled shape is at. The file draws it at that size already; this is only what
    // lets the Scale field read it back, and go on changing it, when the drawing is opened again.
    ...(scaled.length ? { scaled: Object.fromEntries(scaled.map((s) => [s.id, s.scale])) } : {}),
    // How each repeated shape repeats. The copies are all in the file for Plot to draw; this is what
    // lets Studio pick them up again as one shape drawn many times.
    ...(repeated.length ? { repeats: Object.fromEntries(repeated.map((s) => [s.id, savedRepeat(s.repeat!, nameOf, colorOf)])) } : {}),
    // A repeat put by when Duplicate was unticked, kept for ticking it again.
    ...(shapes.some((s) => s.repeatOff && !s.repeat)
      ? { repeatsOff: Object.fromEntries(shapes.filter((s) => s.repeatOff && !s.repeat).map((s) => [s.id, savedRepeat(s.repeatOff!, nameOf, colorOf)])) }
      : {}),
    // What shapes have been called. Only the ones given a name: the rest are named after what they
    // are, and that is worked out again every time the drawing is opened.
    // The locked layers, by name: kept locked when the drawing is opened again.
    ...(locked.length ? { locked: locked.map((l) => l.name) } : {}),
    ...(named.length
      ? { names: Object.fromEntries(named.map((s) => [s.id, s.name?.trim()])) }
      : {}),
    // The points a smoothed path was drawn through. The file holds the curve itself, as the lines
    // the pen makes; these are what lets it be picked up again as a few points to drag rather than
    // as the hundreds they were walked out into.
    ...(smoothed.length
      ? { smoothed: Object.fromEntries(smoothed.map((s) => [
          s.id,
          pathRuns(s).map((run) => run.map((pt) => [trim(pt.x), trim(pt.y)])),
        ])) }
      : {}),
    // What each text says and which font sets it: the letters are in the file as paths already, and
    // this is what lets them be typed into again.
    ...(texts.length
      ? { texts: Object.fromEntries(texts.map((s) => [s.id, {
          text: s.text ?? "", font: s.font ?? "", box: [s.x, s.y, s.x2, s.y2],
          ...(s.tracking ? { tracking: s.tracking } : {}),
          ...(s.leading && s.leading !== 1 ? { leading: s.leading } : {}),
        }])) }
      : {}),
    // The numbers behind each parametric shape, and the box it was drawn in, so reopening the
    // drawing gets the curve back rather than a heap of line segments.
    ...(curves.length
      ? { curves: curves.map((s) => ({ shape: s.id, box: [s.x, s.y, s.x2, s.y2], ...s.curve })) }
      : {}),
    // Each photo, its working copy included, and the numbers that turn it into lines. The lines are in
    // the file for Plot; this is what lets Studio make them again - for another pen, at another size.
    ...(photos.length
      ? { photos: photos.map((s) => ({ shape: s.id, box: [s.x, s.y, s.x2, s.y2], ...photoData(s.photo!) })) }
      : {}),
    fills: fills.map((f) => ({
      id: f.id,
      shape: f.shapeId,
      angle: f.angle,
      spacing_mm: f.spacingMm,
      scale: f.scale,
      ...(f.kind && f.kind !== "hatch" ? { kind: f.kind } : {}),
      ...(f.waveMm !== undefined ? { wave_mm: f.waveMm } : {}),
      ...(f.swingMm !== undefined ? { swing_mm: f.swingMm } : {}),
      ...(f.dashMm !== undefined ? { dash_mm: f.dashMm } : {}),
      ...(f.gapMm !== undefined ? { gap_mm: f.gapMm } : {}),
      ...(f.connected ? { connected: true } : {}),
      ...(f.custom ? { custom: true } : {}),
    })),
  };
  return `  <metadata id="nextdraw-studio"><nds:design>${escapeText(JSON.stringify(data))}</nds:design></metadata>`;
}

export interface SaveOptions {
  /**
   * The sheet the drawing is for, in inches, written into the block Plot reads (2026-11-23). Left
   * out, the artboard is written as the paper too - a drawing nobody has chosen a sheet for is
   * taken to be for a sheet its own size, which is what every drawing was before the two parted.
   */
  paper?: Page;
  /** The fonts in use, so text can be written out as the paths the pen will draw. */
  fonts?: Record<string, StrokeFont>;
  /** The drawing tool, so Plot opens the drawing with the same one chosen. */
  toolName: string;
  /** The paper's color, so every app shows the drawing on the same paper. */
  paperColor?: string;
  /** Drop paths (dropPaths.ts): the setting, null for off, or left out by an app that doesn't set it. */
  dropPaths?: DropPaths | null;
  /**
   * The artboard's margins, in inches (2026-11-22). Written only when one of them is set, so a
   * drawing with none is written exactly as it was before they existed.
   */
  margins?: Margins;
}

/**
 * Each layer's id, from its name - "Lime Green" is Lime_Green, "neon yellow (024)" neon_yellow_024 -
 * as an id may hold: no spaces or brackets, not starting with a digit. Two layers of one name are
 * told apart by a number after it (Black, Black_2).
 */
export function layerIds(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name, i) => {
    let id = name.trim().replace(/\s+/g, "_").replace(/[^A-Za-z0-9_.-]/g, "").replace(/_+/g, "_").replace(/^_|_$/g, "");
    if (!id) id = `layer_${i + 1}`;
    if (/^[0-9.-]/.test(id)) id = `layer_${id}`;
    let unique = id;
    for (let n = 2; used.has(unique); n++) unique = `${id}_${n}`;
    used.add(unique);
    return unique;
  });
}

export function buildSvg(
  shapes: Shape[],
  fills: Fill[],
  layers: Layer[],
  /**
   * The ARTBOARD - the drawing's own size, which is what the SVG is written at (2026-11-23). The
   * sheet it will be plotted on is `opts.paper`, in the block Plot reads: the two were one number
   * until now, which is why a drawing could not be a different size from its paper.
   */
  page: Page,
  opts: SaveOptions,
): string {
  // One SVG layer per Studio layer, in the order they're stacked. A layer is one pen, so everything
  // on it - outlines and hatching alike - carries that one colour. Its id is its name too: Inkscape,
  // Plot and the driver name a layer by its label, but Illustrator names it by its id.
  const ids = layerIds(layers.map((l) => l.name));
  // A knockout, if the drawing has one showing: every other layer is cut by it as it's written.
  const cutter = knockoutCutter(knockoutShapes(shapes, layers), opts.fonts ?? {});
  // The shapes it cut, kept whole for reading back.
  const knocked: Shape[] = [];
  const markup = (sh: Shape) => {
    if (!cutter) return shapeMarkup(sh, opts.fonts);
    if (sh.kind === "photo") return shapeMarkup(sh, opts.fonts, cutter);
    const cut = cutter.shape(sh);
    if (!cut) return shapeMarkup(sh, opts.fonts);
    knocked.push(sh);
    return `<g id="${KNOCKED_PREFIX}${escapeAttr(sh.id)}">${knockedPath(cut)}</g>`;
  };
  // A shape repeated in colors is written on each of its colors' layers, with the copies of that color.
  const views = layerViews(shapes, new Set(layers.map((l) => l.id)));
  const body = layers
    .map((layer, i) => {
      const mine = views.filter((sh) => sh.layerId === layer.id);
      const drawn = mine.filter((sh) => sh.outline !== false);
      const myFills = fills.filter((f) => mine.some((sh) => sh.id === f.shapeId || sh.group === f.shapeId));
      // The knockout itself: kept, never plotted, never cut.
      if (isKnockoutLayer(layer.name)) {
        const own = withGroups(drawn, shapes, (sh) => shapeMarkup(sh, opts.fonts));
        if (!own) return "";
        return `  <g inkscape:groupmode="layer" inkscape:label="${escapeAttr(KNOCKOUT_FILE_LABEL)}" id="${KNOCKOUT_LAYER_ID}"
     fill="none" stroke="${escapeAttr(layer.color)}" stroke-width="${STROKE_IN}"${layer.hidden ? ' nds:hidden="true"' : ""}>
${own}
  </g>
`;
      }
      const inner = [
        withGroups(drawn, shapes, markup),
        // Fills are made from the shape as this layer sees it: only the copies in this layer's color.
        fillMarkup(shapes.map((sh) => mine.find((v) => v.id === sh.id && v.onlyCopies) ?? sh), myFills, cutter),
      ].filter(Boolean).join("\n");
      if (!inner) return "";
      return `  <g inkscape:groupmode="layer" inkscape:label="${escapeAttr(layer.name)}" id="${escapeAttr(ids[i])}"
     fill="none" stroke="${escapeAttr(layer.color)}" stroke-width="${STROKE_IN}">
${inner}
  </g>
`;
    })
    .filter(Boolean)
    .join("");

  const sources = shapes.filter((sh) => sh.outline === false);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="${SVG_NS}" xmlns:inkscape="${INKSCAPE_NS}" xmlns:nds="${PLOT_NS}"
     width="${num(page.w)}in" height="${num(page.h)}in"
     viewBox="0 0 ${num(page.w)} ${num(page.h)}">
${plotBlock(page, opts)}
${designBlock(fills, shapes, layers, opts.margins)}
${body}${sourceLayer(sources, opts.fonts ?? {}, shapes)}${knockedLayer(knocked, opts.fonts ?? {}, shapes)}</svg>
`;
}

/** The unplotted layer holding shapes that are filled but not outlined. Left out when it's empty. */
function sourceLayer(sources: Shape[], fonts: Record<string, StrokeFont>, all: Shape[]): string {
  if (!sources.length) return "";
  const body = withGroups(sources, all, (s) => shapeMarkup(s, fonts), SOURCE_GROUP_SUFFIX);
  return `  <g inkscape:groupmode="layer" inkscape:label="${escapeAttr(SOURCE_LAYER)}" id="studio-sources"
     fill="none" stroke="#000000" stroke-width="${STROKE_IN}">
${body}
  </g>
`;
}

/** The shapes a knockout cut, whole, on a layer that is never plotted: what the apps read back. */
function knockedLayer(knocked: Shape[], fonts: Record<string, StrokeFont>, all: Shape[]): string {
  if (!knocked.length) return "";
  const body = withGroups(knocked, all, (s) => shapeMarkup(s, fonts), KNOCKED_GROUP_SUFFIX);
  return `  <g inkscape:groupmode="layer" inkscape:label="${escapeAttr(KNOCKED_LAYER)}" id="studio-knocked"
     fill="none" stroke="#000000" stroke-width="${STROKE_IN}">
${body}
  </g>
`;
}

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const escapeAttr = (text: string) => escapeText(text).replace(/"/g, "&quot;");

/** A file name that's safe to write and obviously a drawing. */
export function cleanFileName(raw: string): string {
  const base = raw.trim().replace(/\.svg$/i, "").replace(/[/\\:]/g, "-").slice(0, 60).trim();
  return `${base || "Untitled"}.svg`;
}
