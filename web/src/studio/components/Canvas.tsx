import { memo, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type CSSProperties } from "react";
import {
  allPoints, angleFromCenter, boxAround, boxOf, centerOf, clampToPage, dragHandleTurned, handlePoints, insertPoint, isDegenerate,
  drawnNodes, moveBy, newShapeId, pathRuns, removePoint, scaleInto, turnAround, turnAttr, turnGrip, turnPoint, CURSOR, POINT_HANDLE_LIMIT,
  type Handle, type Page, type Shape, type ShapeKind,
} from "../../shared/lib/drawing/shapes";
import { fillRuns, shapeAsOne, type Fill } from "../../shared/lib/drawing/hatch";
import { photoMarks, photoOrigin } from "../../shared/lib/drawing/photo";
import { usePhotoRead } from "../../shared/lib/drawing/usePhotoRead";
import { pathData } from "../../shared/lib/drawing/path";
import { curveStrokes, pointsAttr, DEFAULT_CURVE, type CurveKind } from "../../shared/lib/drawing/parametric";
import { layerViews, placementAttr, placements } from "../../shared/lib/drawing/repeat";
import { textRuns, type StrokeFont } from "../../shared/lib/drawing/text";
import type { Layer } from "../../shared/lib/drawing/shapes";
import type { Margins } from "../../shared/lib/geometry";
import { type BedCanvasHandle, type Box } from "../../shared/components/BedCanvas";
import { NextDrawCanvas } from "../../shared/components/NextDrawCanvas";
import { KnockoutMask, KnockoutShapes } from "../../shared/components/Knockout";
import { isKnockoutLayer, knockoutGapIn, knockoutPaths, knockoutShapes } from "../../shared/lib/drawing/knockout";
import { InkGroup, InkLayer } from "../../shared/components/Ink";
import { isVarnishLayer, VARNISH_LINE_MM } from "../../shared/lib/ink";
import type { PreviewToolbarProps, View } from "../../shared/components/PreviewToolbar";
import { DEFAULT_SETTINGS, UNITS } from "../../shared/lib/constants";
import { drawnBox } from "../../shared/lib/drawing/whole";
import type { PlotterModel } from "../../shared/lib/types";
import { strokeAt, strokesInBox, strokesInLasso, strokesOf } from "../lib/strokePick";
import styles from "./Canvas.module.css";

/** Select picks shapes up; the rest draw. Without the distinction a shape covering the artboard would
 *  be a hole you couldn't draw in, and a drag artboard one would be ambiguous. A parametric curve is
 *  its own tool per generator, since which curve it is can't be told from the drag. A photo is added
 *  from a file, not drawn, so it isn't a tool. */
export type Tool = Exclude<ShapeKind, "curve" | "path" | "photo"> | "select" | CurveKind | StrokeTool;

/** The cleanup tools: they pick single strokes - one run of a path - for Delete, and draw nothing. */
export type StrokeTool = "strokes" | "lasso";
export const isStrokeTool = (tool: Tool): tool is StrokeTool => tool === "strokes" || tool === "lasso";

/** A line of text to start from, so a new one says something rather than being an empty box. */
const NEW_TEXT = "Text";

/** The shape a tool draws, as a box with nothing in it yet. */
// A path is never drawn by hand: it is what a curve becomes when it's baked.
const shapeFor = (tool: Exclude<Tool, "select" | StrokeTool>, layerId: string, x: number, y: number, font: string): Shape => {
  if (tool === "rect" || tool === "ellipse" || tool === "line") {
    return { id: newShapeId(), layerId, kind: tool, x, y, x2: x, y2: y };
  }
  if (tool === "text") {
    return { id: newShapeId(), layerId, kind: "text", text: NEW_TEXT, font, x, y, x2: x, y2: y };
  }
  return { id: newShapeId(), layerId, kind: "curve", curve: DEFAULT_CURVE[tool], x, y, x2: x, y2: y };
};

interface Props {
  /** The shared bar artboard the artboard: how the drawing is drawn, the zooms and the loupe. */
  bar: PreviewToolbarProps;
  /** The artboard: the drawing's own size, which is the artboard it sits on (2026-11-23). */
  artboard: Page;
  /** Its margins in inches, a side each: the live area, drawn as a guide in Outline (2026-11-25). */
  margins: Margins;
  /** The paper's colour, as Plot draws it: the artboard is this colour and the inks blend with it. */
  paperColor: string;
  shapes: Shape[];
  fills: Fill[];
  /** The plotter the drawing is for, so the artboard is shown on the bed it will be drawn on. */
  model: PlotterModel | undefined;
  /** The right end of the width dimension line: the way to Setup. */
  toolbar?: ReactNode;
  /** The layers, which own the colours: everything on a layer draws in its one colour. */
  layers: Layer[];
  /** The layer new shapes are drawn onto. */
  activeLayer: string;
  /** The targeted layers: only their shapes are picked, by a press or a band. */
  targetLayers: Set<string>;
  /** The single-stroke fonts that have been loaded, by name, and the one a new text is set in. */
  fonts: Record<string, StrokeFont>;
  font: string;
  /** The tool's line width in millimetres, drawn at true size so the weight is honest. */
  penWidthMm: number;
  /** How solid this tool's ink is (0-1), whether more of it darkens, and by how much where strokes
   *  cross. The same three numbers Plot's Drawing tool card holds, read from the same preset. */
  inkOpacity: number;
  inkBuilds: boolean;
  /** The ink covers what's under it, paper and other inks alike, rather than blending with them. */
  inkOpaque?: boolean;
  inkBuild: number;
  /** Simulate the ink, or draw each layer flat. Off is also much cheaper on a heavy hatch. */
  /** Outline: every path a thin line in its layer's colour. Preview: the ink, at the pen's width. */
  view: View;
  tool: Tool;
  /** Round what is drawn and dragged to this many inches, or 0 to leave it where the pointer is. */
  snap: number;
  /** Everything picked, in the order it was picked: the last of them is what the cards edit. */
  selected: string[];
  onSelect: (ids: string[]) => void;
  onAdd: (shape: Shape) => void;
  onUpdate: (shape: Shape) => void;
  /** Several shapes at once, for dragging a whole selection - or a whole layer - together. */
  onUpdateMany: (shapes: Shape[]) => void;
  /** A move or reshape is about to start. One call per gesture, before anything changes, so undo
   *  steps back artboard the whole drag rather than artboard each of the hundreds of updates it makes. */
  onEditStart: () => void;
  /** Picking areas: a click anywhere on the artboard is a point to pick at, and nothing is drawn, picked
   *  up or moved. */
  onPick?: (p: { x: number; y: number }) => void;
  /** The strokes picked with Stroke select or the Lasso, by strokeKey, for Delete to take out. */
  strokePick: string[];
  onStrokePick: (keys: string[]) => void;
  /**
   * Drop paths on: what's left of each layer once the dropped paths are left out, by layer id, as the
   * markup Studio writes - drawn in place of the layer's own marks, so the canvas shows what Plot will
   * plot. Null when it's off.
   */
  dropMarks?: Map<string, string> | null;
}

// One drag at a time, and what it means depends on where it started: on the artboard it draws a new
// shape, on a shape it moves that shape, on a selected shape's handle it reshapes it. A shape being
// reshaped is updated as the pointer goes, so the artboard and the size in the list stay truthful
// mid-drag. One being moved is only drawn moved until it's let go: its size doesn't change, and a
// whole layer rewritten on every pointer move is what made a big drawing crawl.
type Drag =
  | { mode: "new"; shape: Shape }
  // Carried, not rewritten: what's being moved is drawn shifted by `by` while the pointer goes, and
  // the shapes themselves are moved once, when it's let go. Rewriting a whole layer of marks on every
  // pointer move is what made dragging a big drawing crawl. `box` is round all of it, for the page's
  // edges, and `ids` says what's being carried without searching the list for it.
  | { mode: "move"; from: { x: number; y: number }; origins: Shape[]; ids: Set<string>; box: ReturnType<typeof boxOf>; by: { x: number; y: number } }
  // Rubber band: drawn on the empty artboard to gather up everything it touches.
  | { mode: "marquee"; from: { x: number; y: number }; to: { x: number; y: number }; add: string[] }
  // Stroke select: a press on a stroke, or a band round strokes; the Lasso: a loop drawn round them.
  // `add` is the pick kept (Shift), `px` an inch in screen pixels, for how near a press must be.
  | { mode: "strokeBand"; from: { x: number; y: number }; to: { x: number; y: number }; add: string[]; toggle: boolean; px: number }
  | { mode: "lasso"; loop: { x: number; y: number }[]; add: string[]; toggle: boolean; px: number }
  // A whole selection at once: scaled by a corner of the box round it, or turned about its middle.
  | { mode: "groupScale"; handle: Handle; origins: Shape[]; box: ReturnType<typeof boxOf> }
  | { mode: "groupTurn"; origins: Shape[]; about: { x: number; y: number }; from: number }
  | { mode: "handle"; id: string; handle: Handle; origin: Shape }
  // Turning: the angle the pointer started at, so the shape turns by how far the pointer has gone
  // round rather than jumping to wherever it was grabbed.
  | { mode: "turn"; id: string; origin: Shape; from: number };

/**
 * A corner held to the shape's own proportions: the pointer is taken as far as it has gone in the
 * direction that has moved most, and the other side follows from the ratio. `anchor` is the corner
 * that stays put.
 */
function keepProportions(anchor: { x: number; y: number }, p: { x: number; y: number }, ratio: number) {
  const dx = p.x - anchor.x;
  const dy = p.y - anchor.y;
  if (!Number.isFinite(ratio) || ratio <= 0) return p;
  const sx = dx < 0 ? -1 : 1;
  const sy = dy < 0 ? -1 : 1;
  return Math.abs(dx) / ratio > Math.abs(dy)
    ? { x: p.x, y: anchor.y + (sy * Math.abs(dx)) / ratio }
    : { x: anchor.x + sx * Math.abs(dy) * ratio, y: p.y };
}

/** The nearest eighth of a turn from where a line started: flat, upright, or at 45 degrees. */
function straighten(x: number, y: number, toX: number, toY: number) {
  const dx = toX - x;
  const dy = toY - y;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  // As long as the pointer has travelled, measured along the direction it is being held to.
  const along = dx * Math.cos(angle) + dy * Math.sin(angle);
  return { x: x + along * Math.cos(angle), y: y + along * Math.sin(angle) };
}

/**
 * Past this many marks, a layer gets no grip for each of them: a separation of fifty thousand strokes
 * would be fifty thousand more elements on the artboard, for picking out strokes nobody picks one at a
 * time. Its marks are picked up together - Select all on layer, or a band dragged round them - and
 * moved by the box round the selection.
 */
const GRIP_LIMIT = 2000;

const sameItems = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

type LayerLists = Map<string, { shapes: Shape[]; fills: Fill[] }>;

/** The Photo view: whether it's on, and the one shape of each photo that draws it. */

/**
 * The shapes and fills on each layer, keeping last time's list for a layer where nothing on it
 * changed. An edit replaces one shape and leaves the rest as they were, so every layer it didn't
 * touch comes back as the very same list - and a layer drawn from the same list isn't drawn again.
 */
function listsByLayer(shapes: Shape[], fills: Fill[], was: LayerLists): LayerLists {
  const onLayer = new Map<string, Shape[]>();
  for (const sh of shapes) {
    const list = onLayer.get(sh.layerId);
    if (list) list.push(sh);
    else onLayer.set(sh.layerId, [sh]);
  }
  const fillsOf = new Map<string, Fill[]>();
  for (const f of fills) {
    const list = fillsOf.get(f.shapeId);
    if (list) list.push(f);
    else fillsOf.set(f.shapeId, [f]);
  }
  const next: LayerLists = new Map();
  for (const [id, list] of onLayer) {
    // A shape made of several paths has its own fills too, by its group's id.
    const groupIds = [...new Set(list.flatMap((sh) => (sh.group ? [sh.group] : [])))];
    const own = [...list.flatMap((sh) => fillsOf.get(sh.id) ?? []), ...groupIds.flatMap((g) => fillsOf.get(g) ?? [])];
    const before = was.get(id);
    next.set(id, {
      shapes: before && sameItems(before.shapes, list) ? before.shapes : list,
      fills: before && sameItems(before.fills, own) ? before.fills : own,
    });
  }
  return next;
}

// One shape as an SVG element. The caller says what it's for; nothing here decides how it looks.
// Ink is painted by the shared preview rules (see lib/ink.ts), and the interface pieces by
// Canvas.module.css, so a mark and the thing you grab to move it are drawn separately even though
// they're the same rectangle.
/**
 * A photo's hatching, drawn once the photo has been read - which takes a moment the first time, so
 * this redraws itself when it's done rather than waiting on the rest of the artboard to. One path per
 * pass of lines: tens of thousands of strokes, and four things on the artboard.
 */
function PhotoInk({ shape, asPhoto }: { shape: Shape; asPhoto?: boolean }) {
  const photo = shape.photo!;
  const b = boxOf(shape);
  // The photo itself, cropped and placed as its lines are: what they're compared against.
  if (asPhoto) {
    const [c0, c1, c2, c3] = photo.crop ?? [0, 0, 1, 1];
    const W = photo.width;
    const H = photo.height;
    return (
      <g transform={turnAttr(shape)}>
        <svg x={b.x0} y={b.y0} width={b.x1 - b.x0} height={b.y1 - b.y0} viewBox={`${c0 * W} ${c1 * H} ${(c2 - c0) * W} ${(c3 - c1) * H}`} preserveAspectRatio="none">
          <image data-photo-view href={photo.src} width={W} height={H} preserveAspectRatio="none" />
        </svg>
      </g>
    );
  }
  return <PhotoLines shape={shape} />;
}

function PhotoLines({ shape }: { shape: Shape }) {
  const photo = shape.photo!;
  usePhotoRead(photo.src);
  const b = boxOf(shape);
  const marks = photoMarks(photo, b.x1 - b.x0, b.y1 - b.y0);
  const at = photoOrigin(photo, b.x0, b.y0);
  return (
    <g transform={turnAttr(shape)}>
      <g transform={`translate(${at.x} ${at.y})`}>
        {marks?.passes.map((d, i) => (d ? <path key={i} d={d} fill="none" /> : null))}
      </g>
    </g>
  );
}

function shapeElement(s: Shape, key: string, props: Record<string, unknown>, fonts: Record<string, StrokeFont>) {
  // A photo's ink is its lines, and here that is all it ever is: the picture belongs to Image, where
  // the conversion is made and judged; in Studio what sits on the artboard is the object's lines
  // (Tom, 2026-11-23). What you grab it by is the box it sits in, as for a rectangle.
  if (s.kind === "photo" && s.photo && props.className !== styles.grab) {
    return <PhotoInk key={key} shape={s} />;
  }
  const b = boxOf(s);
  // A turned shape is drawn turned about the middle of its box; the box itself stays square.
  const common = { ...props, ...(turnAttr(s) ? { transform: turnAttr(s) } : {}) };
  if (s.kind === "text") {
    // The glyphs, in the size the box says, with a transparent box behind them so the whole thing
    // can be picked up rather than only the strokes of the letters. The caller's props go on each
    // letter rather than on the group: vector-effect doesn't inherit in SVG, so a class on the
    // group would leave the interface's screen-width lines measured in inches instead.
    const runs = textRuns(s, fonts[s.font ?? ""]);
    return (
      <g key={key} transform={turnAttr(s)}>
        {props.className === styles.grab && (
          <rect {...props} x={b.x0} y={b.y0} width={b.x1 - b.x0} height={b.y1 - b.y0} fill="transparent" />
        )}
        {runs.map((run, i) => <path key={i} {...props} d={run.d} fill="none" />)}
      </g>
    );
  }
  if (s.kind === "path") {
    // One element for the whole path, every run a subpath of it: the browser draws its curves as
    // curves, from the same handles the file gave them, and a joined shape is one thing to grab.
    return <path key={key} {...common} fill="none" d={pathData(drawnNodes(s))} />;
  }
  if (s.kind === "curve") {
    // Several strokes where the curve lifts the pen (a parabolic's corners), so what's on screen
    // is what goes on the paper, pen lifts and all. The caller's props go on each stroke rather
    // than on the group around them: vector-effect doesn't inherit in SVG, so a class on the group
    // would leave the interface's screen-width lines measured in inches instead.
    const runs = curveStrokes(s);
    return (
      <g key={key} transform={turnAttr(s)}>
        {runs.map((run, i) => <polyline key={i} {...props} fill="none" points={pointsAttr(run)} />)}
      </g>
    );
  }
  if (s.kind === "line") return <line key={key} {...common} x1={s.x} y1={s.y} x2={s.x2} y2={s.y2} />;
  if (s.kind === "ellipse") {
    return (
      <ellipse
        key={key}
        {...common}
        cx={(b.x0 + b.x1) / 2}
        cy={(b.y0 + b.y1) / 2}
        rx={(b.x1 - b.x0) / 2}
        ry={(b.y1 - b.y0) / 2}
      />
    );
  }
  return <rect key={key} {...common} x={b.x0} y={b.y0} width={b.x1 - b.x0} height={b.y1 - b.y0} />;
}

/**
 * Everything some of one layer's shapes will actually put on the paper: the outlines they draw, and
 * the hatch lines their fills generate. A shape whose outline isn't plotted contributes only its
 * hatching - the shape itself is a guide, and guides are interface, drawn by the canvas.
 *
 * Kept apart and memoised so a layer is only drawn again when its own list changes: moving a shape
 * on one layer leaves every other layer's thousands of marks exactly where they were on screen.
 */
/** The most copies of one repeat that can be grabbed: past that, a press on the shape itself. */
const COPY_GRIP_LIMIT = 500;

const LayerMarks = memo(function LayerMarks({ shapes, fills, fonts }: { shapes: Shape[]; fills: Fill[]; fonts: Record<string, StrokeFont> }) {
  const byId = new Map(shapes.map((sh) => [sh.id, sh]));
  // A fill on a shape made of several paths is drawn from all of them as one.
  const membersOf = new Map<string, Shape[]>();
  for (const sh of shapes) {
    if (!sh.group) continue;
    const list = membersOf.get(sh.group);
    if (list) list.push(sh);
    else membersOf.set(sh.group, [sh]);
  }
  // A repeated shape is drawn once per copy. The copies are marks and nothing else: what you grab,
  // and what the handles belong to, is always the shape itself.
  // A shape that isn't repeated is drawn as itself, with no group round it: in a separation of fifty
  // thousand strokes, a group each would double what the browser has to draw.
  const copies = (sh: Shape, what: (key: string) => ReactNode) =>
    sh.repeat
      ? placements(sh).map((p, i) => (
          // A scaled copy keeps the pen's width: the ink rules divide it by --pv-scale (index.css).
          <g key={`${sh.id}-copy-${i}`} transform={placementAttr(sh, p)} style={p.k && p.k !== 1 ? ({ "--pv-scale": String(p.k) } as CSSProperties) : undefined}>{what(`${sh.id}-${i}`)}</g>
        ))
      : what(`${sh.id}-0`);
  return (
    <>
      {shapes.filter((sh) => sh.outline !== false).map((sh) => copies(sh, (key) => shapeElement(sh, key, {}, fonts)))}
      {fills.map((fill) => {
        const members = membersOf.get(fill.shapeId);
        const shape = byId.get(fill.shapeId) ?? (members && members.length > 1 ? shapeAsOne(members, fill.shapeId) : undefined);
        if (!shape) return null;
        return copies(shape, (key) => (
          // The fill turns with the shape it fills, since it is that shape's own hatching.
          <g key={`${key}-fill-${fill.id}`} transform={turnAttr(shape)}>
            {fillRuns(shape, fill).map((run, i) => (
              <polyline key={i} fill="none" points={run.map((p) => `${p.x},${p.y}`).join(" ")} />
            ))}
          </g>
        ));
      })}
    </>
  );
});

// The artboard at true proportions, with a one-inch grid. It keeps the page's own proportions and is
// sized to them (--canvas-aspect), so the drawing gets as large as the space allows - the same way
// Plot's preview fills its column.
export function Canvas({ bar, artboard, margins, paperColor, shapes, fills, layers, activeLayer, targetLayers, model, toolbar, fonts, font, snap, penWidthMm, inkOpacity, inkBuilds, inkOpaque = false, inkBuild, view, tool, selected, onSelect, onAdd, onUpdate, onUpdateMany, onEditStart, onPick, strokePick, onStrokePick, dropMarks = null }: Props) {
  const bed = useRef<BedCanvasHandle>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const pointer = useRef<number | null>(null);

  // The artboard is the paper, sitting at the plotter's home corner - the same place Plot puts it.
  const settings = {
    ...DEFAULT_SETTINGS,
    paper_w: artboard.w * 25.4,
    paper_h: artboard.h * 25.4,
    paper_x: 0,
    paper_y: 0,
    paper_color: paperColor,
  };
  // Worked out when the drawing changes, not on every render: a render happens on every pointer move.
  const drawingBox: Box | null = useMemo(() => {
    if (!shapes.length) return null;
    const b = boxAround(shapes);
    return [b.x0 * UNITS, b.y0 * UNITS, b.x1 * UNITS, b.y1 * UNITS];
  }, [shapes]);

  // Where a pointer is on the artboard, in inches from its top-left corner.
  // The pen's real width in inches, so the line on screen is the line on paper.
  const penIn = penWidthMm / 25.4;
  const inkSim = view === "preview";
  const hiddenLayers = new Set(layers.filter((l) => l.hidden).map((l) => l.id));
  // Nothing on a locked layer is picked, banded, cleaned up or dragged.
  const lockedLayers = new Set(layers.filter((l) => l.locked).map((l) => l.id));
  const shown = useMemo(() => shapes.filter((sh) => !hiddenLayers.has(sh.layerId)), [shapes, layers]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = useMemo(() => new Set(selected), [selected]);

  // What's being carried, drawn apart from the rest so the rest can stay as it is while it moves.
  const carrying = drag?.mode === "move" ? drag : null;
  const carriedIds = carrying?.ids ?? null;
  // A layer carried whole - Select all on layer, then drag - is shifted where it already is, not
  // taken apart into what stays and what moves: taking a layer of tens of thousands of marks out of
  // its place and putting it back would draw every one of them again, twice.
  const carriedWhole = useMemo(() => {
    if (!carriedIds) return null;
    const left = new Map<string, number>();
    for (const sh of shapes) if (!carriedIds.has(sh.id)) left.set(sh.layerId, (left.get(sh.layerId) ?? 0) + 1);
    return new Set(carrying!.origins.map((sh) => sh.layerId).filter((id) => !left.get(id)));
  }, [shapes, carriedIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const layerKey = layers.map((l) => l.id).join(",");
  const layerIdSet = useMemo(() => new Set(layers.map((l) => l.id)), [layerKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const listsCache = useRef<LayerLists>(new Map());
  const still = useMemo(() => {
    // A shape repeated in colors is carried apart even with its whole layer: its copies on other layers move too.
    const kept = carriedIds ? shapes.filter((sh) => !carriedIds.has(sh.id) || (carriedWhole!.has(sh.layerId) && !sh.repeat?.colors)) : shapes;
    // A shape repeated in colors is drawn on each of its colors' layers, with that color's copies.
    const lists = listsByLayer(layerViews(kept, layerIdSet), fills, listsCache.current);
    listsCache.current = lists;
    return lists;
  }, [shapes, fills, carriedIds, carriedWhole, layerIdSet]);
  const carried = useMemo(
    () => (carrying ? listsByLayer(layerViews(carrying.origins.filter((sh) => !carriedWhole!.has(sh.layerId) || sh.repeat?.colors), layerIdSet), fills, new Map()) : null),
    [carriedIds, carriedWhole, fills], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const shift = carrying ? `translate(${carrying.by.x} ${carrying.by.y})` : undefined;
  // The Knockout layer: what every other layer is cut by when the drawing is written out, shown by
  // hiding the lines under it the same way, and its shapes drawn as a guide rather than as ink.
  const knockout = useMemo(() => knockoutShapes(shapes, layers), [shapes, layers]);
  const knockoutD = useMemo(() => knockoutPaths(knockout, fonts), [knockout, fonts]);
  const knockoutIds = useMemo(() => new Set(knockout.map((sh) => sh.id)), [knockout]);
  const knockoutMoving = Boolean(carriedIds && knockout.some((sh) => carriedIds.has(sh.id)));
  const knockoutAt = knockoutMoving ? shift : undefined;
  const knockoutId = `knockout-${useId().replace(/[^\w-]/g, "")}`;
  // Layers too big for a grip on each mark (GRIP_LIMIT), counted artboard the whole drawing.
  const bigLayers = useMemo(() => {
    const count = new Map<string, number>();
    for (const sh of shapes) count.set(sh.layerId, (count.get(sh.layerId) ?? 0) + 1);
    return new Set([...count].filter(([, n]) => n > GRIP_LIMIT).map(([id]) => id));
  }, [shapes]);

  // The cleanup tools' strokes: every run of every path on the targeted layers, as the artboard shows it.
  // Worked out only while one of them is in hand.
  const cleaning = isStrokeTool(tool);
  const strokes = useMemo(() => (cleaning ? strokesOf(shown, (id) => targetLayers.has(id) && !lockedLayers.has(id)) : []), [cleaning, shown, targetLayers]);
  const strokePicked = useMemo(() => new Set(strokePick), [strokePick]);
  const shapeById = useMemo(() => new Map(shapes.map((sh) => [sh.id, sh])), [shapes]);
  /** Screen pixels to the page's inch where the pointer is, for how near a press must come to a stroke. */
  const pxPerInch = (e: ReactPointerEvent) => {
    const a = bed.current?.at(e.clientX, e.clientY);
    const b = bed.current?.at(e.clientX + 100, e.clientY);
    return a && b && b.x !== a.x ? (100 * UNITS) / (b.x - a.x) : 96;
  };

  const pointAt = (e: ReactPointerEvent): { x: number; y: number } | null => {
    const at = bed.current?.at(e.clientX, e.clientY);
    return at ? { x: at.x / UNITS, y: at.y / UNITS } : null; // bed units to the page's inches
  };

  /** A measurement rounded to the grid, when there is one to snap to. */
  const grid = (v: number) => (snap > 0 ? Math.round(v / snap) * snap : v);
  const gridPoint = (p: { x: number; y: number }) => ({ x: grid(p.x), y: grid(p.y) });

  const begin = (e: ReactPointerEvent, next: Drag) => {
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      // not a live pointer (synthetic events); the drag still works while the pointer is artboard the artboard
    }
    pointer.current = e.pointerId;
    setDrag(next);
  };

  // Started on the artboard itself: draw a new shape, or in select mode drag a band round what you want.
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const p = pointAt(e);
    if (!p) return;
    if (onPick) {
      onPick(p);
      return;
    }
    if (isStrokeTool(tool)) {
      // A press picks the stroke under it; a drag gathers every stroke it takes in - a band with
      // Stroke select, a loop with the Lasso. Shift adds to what's picked (a press takes one back out).
      const add = e.shiftKey ? strokePick : [];
      const px = pxPerInch(e);
      begin(e, tool === "lasso"
        ? { mode: "lasso", loop: [p], add, toggle: e.shiftKey, px }
        : { mode: "strokeBand", from: p, to: p, add, toggle: e.shiftKey, px });
      return;
    }
    if (tool === "select") {
      // Shift keeps what's already picked, so a band can gather more onto it.
      if (!e.shiftKey) onSelect([]);
      begin(e, { mode: "marquee", from: p, to: p, add: e.shiftKey ? selected : [] });
      return;
    }
    onSelect([]);
    const start = gridPoint(p);
    begin(e, {
      mode: "new",
      shape: clampToPage(shapeFor(tool, activeLayer, start.x, start.y, font), artboard),
    });
  };

  // Started on a shape: pick it and move it. A press that doesn't move is just a selection. Only in
  // select mode - while a drawing tool is chosen the shapes let the drag through to the artboard.
  const onShapeDown = (e: ReactPointerEvent, shape: Shape) => {
    if (e.button !== 0 || tool !== "select") return;
    e.stopPropagation();
    const p = pointAt(e);
    if (!p) return;
    // Shift adds a shape to the selection, or takes it out again. Otherwise: a shape already in the
    // selection keeps the whole of it, so dragging any one of them moves the lot; anything else
    // becomes the selection on its own. A path of a shape made of several is taken out with the rest
    // of them, since it is never picked alone.
    const inSelection = selected.includes(shape.id);
    const sameShape = (id: string) => id === shape.id || (!!shape.group && shapes.find((s) => s.id === id)?.group === shape.group);
    const next = e.shiftKey
      ? (inSelection ? selected.filter((id) => !sameShape(id)) : [...selected, shape.id])
      : (inSelection ? selected : [shape.id]);
    onSelect(next);
    if (e.shiftKey && !next.includes(shape.id)) return; // just taken out: nothing to drag
    onEditStart();
    carry(e, p, next);
  };

  const carry = (e: ReactPointerEvent, p: { x: number; y: number }, ids: string[]) => {
    const set = new Set(ids);
    // A photo's tone bands are one photo on the artboard: carrying one carries them all.
    const groups = new Set(shapes.filter((s) => set.has(s.id) && s.photo?.group).map((s) => s.photo!.group));
    for (const s of shapes) if (s.photo?.group && groups.has(s.photo.group)) set.add(s.id);
    // And a path of a shape made of several carries the rest of them.
    const made = new Set(shapes.filter((s) => set.has(s.id) && s.group).map((s) => s.group));
    for (const s of shapes) if (s.group && made.has(s.group)) set.add(s.id);
    const origins = shapes.filter((s) => set.has(s.id));
    if (!origins.length) return;
    begin(e, { mode: "move", from: p, origins, ids: set, box: boxAround(origins), by: { x: 0, y: 0 } });
  };

  // Started inside the box round several shapes: move them all. The way a selection with no grips of
  // its own - a whole big layer - is carried, and a larger target than any one of its marks.
  const onBoxDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || tool !== "select") return;
    e.stopPropagation();
    const p = pointAt(e);
    if (!p) return;
    onEditStart();
    carry(e, p, selected);
  };

  // Started on the turn grip: turn the shape about the middle of its box. Shift snaps to 15°, the
  // angles a drawing is usually squared up to.
  const onTurnDown = (e: ReactPointerEvent, shape: Shape) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = pointAt(e);
    if (!p) return;
    onEditStart();
    begin(e, { mode: "turn", id: shape.id, origin: shape, from: angleFromCenter(shape, p.x, p.y) });
  };

  // Started on a grip of a group: scale everything picked, or turn it, as one thing.
  const onGroupDown = (e: ReactPointerEvent, handle: Handle | "turn") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = pointAt(e);
    if (!p) return;
    onEditStart();
    const box = boxAround(group);
    const about = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
    begin(e, handle === "turn"
      ? { mode: "groupTurn", origins: group, about, from: (Math.atan2(p.x - about.x, about.y - p.y) * 180) / Math.PI }
      : { mode: "groupScale", handle, origins: group, box });
  };

  // Started on a handle: reshape. A path's point is picked as well, for Delete to take out.
  const onHandleDown = (e: ReactPointerEvent, shape: Shape, handle: Handle) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setPointPick(handle.startsWith("p") ? Number(handle.slice(1)) : null);
    onEditStart();
    begin(e, { mode: "handle", id: shape.id, handle, origin: shape });
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag || pointer.current !== e.pointerId) return;
    const p = pointAt(e);
    if (!p) return;
    if (drag.mode === "new") {
      // Shift holds a line to the square and diagonal directions, the way a set square would, and
      // squares off anything else: an ellipse drawn with it held comes out a circle.
      const to = drag.shape.kind === "line" && e.shiftKey
        ? straighten(drag.shape.x, drag.shape.y, p.x, p.y)
        : gridPoint(p);
      const end = e.shiftKey && drag.shape.kind !== "line"
        ? keepProportions({ x: drag.shape.x, y: drag.shape.y }, to, 1)
        : to;
      setDrag({ ...drag, shape: clampToPage({ ...drag.shape, x2: end.x, y2: end.y }, artboard) });
    } else if (drag.mode === "marquee" || drag.mode === "strokeBand") {
      setDrag({ ...drag, to: p });
    } else if (drag.mode === "lasso") {
      // A point every couple of screen pixels is loop enough.
      const last = drag.loop[drag.loop.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) * drag.px >= 2) setDrag({ ...drag, loop: [...drag.loop, p] });
    } else if (drag.mode === "move") {
      // The whole selection moves as one, from the box round all of it.
      const { x0, y0 } = drag.box;
      // Snapping moves the corner of what's being carried onto the grid, not the pointer: the shape
      // lands on a line, wherever it was picked up.
      const dx = snap > 0 ? grid(x0 + p.x - drag.from.x) - x0 : p.x - drag.from.x;
      const dy = snap > 0 ? grid(y0 + p.y - drag.from.y) - y0 : p.y - drag.from.y;
      // Free of the artboard: artwork may hang past the artboard - that is a bleed - and nothing clips it.
      const by = { x: dx, y: dy };
      if (by.x !== drag.by.x || by.y !== drag.by.y) setDrag({ ...drag, by });
    } else if (drag.mode === "groupScale") {
      // The corner opposite the one being dragged stays where it is, as it does for one shape.
      const b = drag.box;
      // The artboard holds the box round the whole group, not each shape on its own: clamping them one
      // by one would squash whichever reached the edge first and the group would come apart.
      // Shift keeps the group's proportions, measured from the corner that stays put.
      const anchor = {
        x: drag.handle === "nw" || drag.handle === "sw" ? b.x1 : b.x0,
        y: drag.handle === "nw" || drag.handle === "ne" ? b.y1 : b.y0,
      };
      const held = e.shiftKey ? keepProportions(anchor, p, (b.x1 - b.x0) / (b.y1 - b.y0)) : p;
      const g = gridPoint(held);
      const to = {
        x0: drag.handle === "nw" || drag.handle === "sw" ? Math.max(0, Math.min(g.x, b.x1 - 0.02)) : b.x0,
        y0: drag.handle === "nw" || drag.handle === "ne" ? Math.max(0, Math.min(g.y, b.y1 - 0.02)) : b.y0,
        x1: drag.handle === "ne" || drag.handle === "se" ? Math.max(g.x, b.x0 + 0.02) : b.x1,
        y1: drag.handle === "sw" || drag.handle === "se" ? Math.max(g.y, b.y0 + 0.02) : b.y1,
      };
      onUpdateMany(scaleInto(drag.origins, b, to));
    } else if (drag.mode === "groupTurn") {
      const now = (Math.atan2(p.x - drag.about.x, drag.about.y - p.y) * 180) / Math.PI;
      const raw = now - drag.from;
      const by = e.shiftKey ? Math.round(raw / 15) * 15 : Math.round(raw);
      onUpdateMany(turnAround(drag.origins, drag.about, by));
    } else if (drag.mode === "turn") {
      const by = angleFromCenter(drag.origin, p.x, p.y) - drag.from;
      const raw = (drag.origin.rotation ?? 0) + by;
      const turn = e.shiftKey ? Math.round(raw / 15) * 15 : Math.round(raw);
      onUpdate({ ...drag.origin, rotation: ((turn % 360) + 360) % 360 || undefined });
    } else {
      const b = boxOf(drag.origin);
      // Shift holds a corner to the shape's proportions, and a line's end to the square and diagonal
      // directions - the same rule the line was drawn under.
      const corner = ["nw", "ne", "sw", "se"].includes(drag.handle);
      const anchor = {
        x: drag.handle === "nw" || drag.handle === "sw" ? b.x1 : b.x0,
        y: drag.handle === "nw" || drag.handle === "ne" ? b.y1 : b.y0,
      };
      const held = !e.shiftKey ? p
        : corner ? keepProportions(anchor, p, (b.x1 - b.x0) / (b.y1 - b.y0))
        : drag.origin.kind === "line"
          ? (drag.handle === "b"
              ? straighten(drag.origin.x, drag.origin.y, p.x, p.y)
              : straighten(drag.origin.x2, drag.origin.y2, p.x, p.y))
          : p;
      const g = gridPoint(held);
      onUpdate(clampToPage(dragHandleTurned(drag.origin, drag.handle, g.x, g.y), artboard));
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    if (drag?.mode === "new" && !isDegenerate(drag.shape)) onAdd(drag.shape);
    // Put down where it was carried to: the one time the shapes themselves move.
    if (drag?.mode === "move" && (drag.by.x || drag.by.y)) {
      onUpdateMany(drag.origins.map((s) => moveBy(s, drag.by.x, drag.by.y, artboard)));
    }
    if (drag?.mode === "strokeBand" || drag?.mode === "lasso") {
      const ends = drag.mode === "lasso" ? drag.loop : [drag.from, drag.to];
      const band = {
        x0: Math.min(...ends.map((q) => q.x)), y0: Math.min(...ends.map((q) => q.y)),
        x1: Math.max(...ends.map((q) => q.x)), y1: Math.max(...ends.map((q) => q.y)),
      };
      const pressed = Math.max(band.x1 - band.x0, band.y1 - band.y0) * drag.px < 4;
      if (pressed) {
        // A press: the stroke within a few pixels of it, or nothing - which clears the pick.
        const hit = strokeAt(strokes, ends[0], 6 / drag.px);
        if (!hit) {
          if (!drag.toggle) onStrokePick([]);
        } else if (drag.toggle) {
          onStrokePick(drag.add.includes(hit.key) ? drag.add.filter((k) => k !== hit.key) : [...drag.add, hit.key]);
        } else {
          onStrokePick([hit.key]);
        }
      } else {
        const caught = (drag.mode === "lasso" ? strokesInLasso(strokes, drag.loop) : strokesInBox(strokes, band)).map((s) => s.key);
        onStrokePick([...drag.add, ...caught.filter((k) => !drag.add.includes(k))]);
      }
    }
    if (drag?.mode === "marquee") {
      const band = {
        x0: Math.min(drag.from.x, drag.to.x), y0: Math.min(drag.from.y, drag.to.y),
        x1: Math.max(drag.from.x, drag.to.x), y1: Math.max(drag.from.y, drag.to.y),
      };
      // Anything the band touches, so a shape doesn't have to be swallowed whole to be caught - on the
      // target layer only, as a press picks.
      const caught = shown.filter((sh) => {
        if (!targetLayers.has(sh.layerId) || lockedLayers.has(sh.layerId)) return false;
        const b = boxOf(sh);
        return b.x0 <= band.x1 && b.x1 >= band.x0 && b.y0 <= band.y1 && b.y1 >= band.y0;
      });
      if (band.x1 - band.x0 > 0.02 || band.y1 - band.y0 > 0.02) {
        onSelect([...drag.add, ...caught.map((sh) => sh.id).filter((id) => !drag.add.includes(id))]);
      }
    }
    setDrag(null);
  };

  const element = (s: Shape, key: string, props: Record<string, unknown>) => shapeElement(s, key, props, fonts);

  // The cards edit the last shape picked; its handles are shown while it is the only one.
  const chosen = selected.length === 1 ? shapes.find((s) => s.id === selected[0]) ?? null : null;

  // Editing a path's points: its grips move them (dragHandle), a double-click on its line adds one
  // there, and Delete takes out the one last picked - before the app's own Delete, which would throw
  // the whole path away. The pick goes when the path does.
  const [pointPick, setPointPick] = useState<number | null>(null);
  const editable = chosen && pathRuns(chosen).length && allPoints(chosen).length <= POINT_HANDLE_LIMIT ? chosen : null;
  useEffect(() => setPointPick(null), [chosen?.id]);
  const editRef = useRef({ editable, pointPick, onEditStart, onUpdate });
  editRef.current = { editable, pointPick, onEditStart, onUpdate };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { editable: path, pointPick: at, onEditStart: start, onUpdate: update } = editRef.current;
      if ((e.key !== "Delete" && e.key !== "Backspace") || !path || at === null) return;
      // Not while typing - a row's switch or a button keeping the focus doesn't count.
      const el = document.activeElement;
      const typing = (el instanceof HTMLInputElement && !["radio", "checkbox", "button"].includes(el.type))
        || el instanceof HTMLTextAreaElement || (el as HTMLElement)?.isContentEditable;
      if (typing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const next = removePoint(path, at);
      if (next !== path) {
        start();
        update(next);
      }
      setPointPick(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const onPathDoubleClick = (e: ReactMouseEvent) => {
    if (!editable || tool !== "select") return;
    const at = bed.current?.at(e.clientX, e.clientY);
    if (!at) return;
    e.stopPropagation();
    // A turned path's points are kept unturned: the pointer is turned back into their frame.
    const p = { x: at.x / UNITS, y: at.y / UNITS };
    const own = editable.rotation ? turnPoint(p, centerOf(editable), -editable.rotation) : p;
    onEditStart();
    onUpdate(insertPoint(editable, own.x, own.y));
  };
  const group = useMemo(() => (selected.length > 1 ? shapes.filter((s) => picked.has(s.id)) : []), [shapes, selected, picked]);
  const groupBox = useMemo(() => (group.length ? boxAround(group) : null), [group]);
  // A selection holding marks with no grips of their own is picked up by its box instead.
  const boxCarries = group.some((sh) => bigLayers.has(sh.layerId));
  const showHandles = chosen && drag?.mode !== "new" && drag?.mode !== "move";
  // A shape on the Varnish layer is only ever filled: it's moved and its points dragged, but it has no
  // turn grip and no corners to scale it by. Nor does a selection with one in it.
  const onVarnish = (sh: Shape) => isVarnishLayer(layers.find((l) => l.id === sh.layerId)?.name ?? "");
  const chosenVarnish = chosen ? onVarnish(chosen) : false;
  const groupVarnish = group.some(onVarnish);
  // Far enough off the edge that the grip never sits on a corner handle, in the page's inches.

  return (
    <NextDrawCanvas
      bar={bar}
      model={model}
      settings={settings}
      drawingBox={drawingBox}
      artboard={artboard}
      // The guides go in Outline and nowhere else: in Preview the page shows what the pen will draw
      // and nothing else, which is what it is for (Tom, 2026-11-24).
      guides={view === "outline" ? { margin: margins, artwork: drawnBox(shapes) } : null}
      // Studio draws the artboard alone: what the plotter can reach, and what sheet it ends up on,
      // are Plot's business and only matter at plot time.
      ground="artboard"
      handle={bed}
      toolbar={toolbar}
      wrapClassName={styles.wrap}
      wrapData={{ "data-tool": onPick ? "pick" : tool, "data-drag": drag?.mode }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      overlay={
        shapes.length === 0 && !drag ? (
          <div className={styles.hint} aria-hidden="true">
            <strong>{tool === "select" ? "Pick a drawing tool, then drag on the page" : "Drag on the artboard to draw"}</strong>
          </div>
        ) : undefined
      }
    >
      {({ mark }) => {
        // Everything below is in the page's inches; the bed counts in UNITS per inch.
        const handleR = (mark * 0.28) / UNITS;
        return (
          <g transform={`scale(${UNITS})`}>
            {/* The grid a drag lands on, under everything else and in the faintest line there is.
                Only while snapping is on, and only while the lines are far enough apart to read as
                a grid rather than as a wash. */}
            {snap > 0 && artboard.w / snap + artboard.h / snap <= 400 && (
              <g className={styles.grid}>
                {Array.from({ length: Math.floor(artboard.w / snap) }, (_, i) => (i + 1) * snap).map((x) => (
                  <line key={`v${x}`} x1={x} y1={0} x2={x} y2={artboard.h} />
                ))}
                {Array.from({ length: Math.floor(artboard.h / snap) }, (_, i) => (i + 1) * snap).map((y) => (
                  <line key={`h${y}`} x1={0} y1={y} x2={artboard.w} y2={y} />
                ))}
              </g>
            )}
            {/* The ink, shared with Photo (Ink.tsx). Nothing in here is clickable - what you grab is
                below, so how a mark is painted never changes what you can do to it. */}
            {knockoutD.length > 0 && <KnockoutMask id={knockoutId} paths={knockoutD} gap={knockoutGapIn()} transform={knockoutAt} />}
            <g mask={knockoutD.length ? `url(#${knockoutId})` : undefined}>
            <InkGroup sim={inkSim} penIn={penIn} build={inkBuild} className={styles.ink}>
              {layers.filter((layer) => !isKnockoutLayer(layer.name)).map((layer) => {
                const here = still.get(layer.id);
                const moving = carried?.get(layer.id);
                // Drop paths: the layer as it will plot. Not mid-drag, where what's carried is drawn
                // as it moves and the rest as it stands.
                const kept = dropMarks && !carried ? dropMarks.get(layer.id) : undefined;
                const marks = kept !== undefined ? <g dangerouslySetInnerHTML={{ __html: kept }} /> : (
                  <>
                    {/* Always inside this group, shifted or not, so picking a whole layer up doesn't
                        move its marks to another place in the artboard and draw them all again. */}
                    <g transform={carriedWhole?.has(layer.id) ? shift : undefined}>
                      {here && <LayerMarks shapes={here.shapes} fills={here.fills} fonts={fonts} />}
                    </g>
                    {moving && (
                      <g transform={shift}>
                        <LayerMarks shapes={moving.shapes} fills={moving.fills} fonts={fonts} />
                      </g>
                    )}
                  </>
                );
                return (
                  <InkLayer
                    key={layer.id}
                    id={layer.id}
                    color={layer.color}
                    sim={inkSim}
                    opacity={inkOpacity}
                    build={inkBuild}
                    builds={inkBuilds}
                    opaque={inkOpaque}
                    varnish={isVarnishLayer(layer.name)}
                    varnishPen={VARNISH_LINE_MM / 25.4}
                    hidden={layer.hidden}
                    skipped={layer.name.startsWith("%")}
                  >
                    {marks}
                  </InkLayer>
                );
              })}
            </InkGroup>
            </g>
            {/* Its guide: in Preview only while it's the layer being worked on - otherwise the paper
                showing through is all there is to see, as it will print. */}
            {knockoutD.length > 0 && (!inkSim || isKnockoutLayer(layers.find((l) => l.id === activeLayer)?.name ?? "")) && (
              <KnockoutShapes paths={knockoutD} transform={knockoutAt} />
            )}
            {/* Interface: what you can see and grab that the pen will never draw. Outside the ink
                group on purpose - the preview rules paint everything under them as ink, so a dashed
                guide or a transparent grip would come out as a stroke the plotter appears to make. */}
            <g className={styles.chrome}>
              {shown.map((sh) => {
                // Only the targeted layers' shapes can be picked: a press on another layer's goes
                // through to the artboard, as if it weren't there. A big layer's are picked up with
                // the rest of their layer.
                const grabbable = (layerId: string) => targetLayers.has(layerId) && !lockedLayers.has(layerId) && !bigLayers.has(layerId);
                // A repeat's copies are grips too, each picking the shape itself - the copies are
                // most of what you see. Copies in colors are all the one shape, so they can be grabbed
                // wherever the shape can - or, on their own, where their color's layer is targeted.
                const copyGrips = sh.repeat
                  ? layerViews([sh], layerIdSet)
                    .filter((v) => grabbable(sh.layerId) || grabbable(v.layerId))
                    .flatMap((v) => placements(v).filter((p) => p.n !== 0))
                    .slice(0, COPY_GRIP_LIMIT)
                    .map((p) => (
                      <g key={`${sh.id}-grab-${p.n}`} transform={placementAttr(sh, p)}>
                        {element(sh, `${sh.id}-grab-${p.n}`, {
                          className: styles.grab,
                          onPointerDown: (e: ReactPointerEvent) => onShapeDown(e, sh),
                        })}
                      </g>
                    ))
                  : [];
                if (!grabbable(sh.layerId)) {
                  return copyGrips.length ? <g key={sh.id} transform={carriedIds?.has(sh.id) ? shift : undefined}>{copyGrips}</g> : null;
                }
                // Not in Preview, which shows only what the pen will draw: there the hatch is the shape.
                const guide = sh.outline === false && !inkSim;
                return (
                  <g key={sh.id} transform={carriedIds?.has(sh.id) ? shift : undefined}>
                    {copyGrips}
                    {/* Filled but not outlined: shown thin and dashed, so it reads as a guide rather
                        than as a line the pen will make. You still have to see what the hatch came from. */}
                    {guide && element(sh, `${sh.id}-guide`, { className: styles.guide })}
                    {knockoutIds.has(sh.id) && (
                      <path
                        className={styles.grabArea}
                        fillRule="evenodd"
                        d={knockoutPaths([sh], fonts)[0] ?? ""}
                        onPointerDown={(e) => onShapeDown(e, sh)}
                      />
                    )}
                    {/* The grip. Transparent and generous, so grabbing a shape doesn't depend on
                        hitting a stroke that may be a fraction of a millimetre wide. */}
                    {element(sh, `${sh.id}-grab`, {
                      className: styles.grab,
                      "data-selected": picked.has(sh.id) ? "true" : undefined,
                      onPointerDown: (e: ReactPointerEvent) => onShapeDown(e, sh),
                      // The path being edited: a double-click on its line adds a point there.
                      ...(editable?.id === sh.id ? { onDoubleClick: onPathDoubleClick } : {}),
                    })}
                  </g>
                );
              })}

              {drag?.mode === "new" && element(drag.shape, "draft", { className: styles.draft })}

              {/* The band, and the box round a group of shapes picked with it. */}
              {drag?.mode === "marquee" && (
                <rect
                  className={styles.draft}
                  x={Math.min(drag.from.x, drag.to.x)}
                  y={Math.min(drag.from.y, drag.to.y)}
                  width={Math.abs(drag.to.x - drag.from.x)}
                  height={Math.abs(drag.to.y - drag.from.y)}
                />
              )}
              {/* The cleanup tools: the band or loop being drawn, and the strokes picked - drawn artboard
                  in the action color, with their points marked. */}
              {drag?.mode === "strokeBand" && (
                <rect
                  className={styles.draft}
                  x={Math.min(drag.from.x, drag.to.x)}
                  y={Math.min(drag.from.y, drag.to.y)}
                  width={Math.abs(drag.to.x - drag.from.x)}
                  height={Math.abs(drag.to.y - drag.from.y)}
                />
              )}
              {drag?.mode === "lasso" && (
                <polygon className={styles.draft} points={drag.loop.map((q) => `${q.x},${q.y}`).join(" ")} />
              )}
              {cleaning && strokePicked.size > 0 && (() => {
                const picked = strokes.filter((s) => strokePicked.has(s.key));
                const lines = picked.map((s) => `M${s.points.map((q) => `${q.x} ${q.y}`).join("L")}`).join("");
                const nodes = picked.map((s) => {
                  const sh = shapeById.get(s.shapeId);
                  const run = sh ? pathRuns(sh)[s.run] ?? [] : [];
                  const about = sh?.rotation ? centerOf(sh) : null;
                  return run.map((n) => (about ? turnPoint(n, about, sh!.rotation!) : n)).map((q) => `M${q.x} ${q.y}h0`).join("");
                }).join("");
                return (
                  <>
                    <path className={styles.strokePicked} d={lines} />
                    <path className={styles.strokeNode} d={nodes} />
                  </>
                );
              })()}
              {/* A group is moved, scaled and turned as one: the box round it, its four corners and
                  a grip on a stalk, the same as one shape has. */}
              {groupBox && drag?.mode !== "marquee" && (() => {
                const b = groupBox;
                const grip = { x: (b.x0 + b.x1) / 2, y: b.y0 - handleR * 4 };
                const corners: { id: Handle; x: number; y: number }[] = [
                  { id: "nw", x: b.x0, y: b.y0 }, { id: "ne", x: b.x1, y: b.y0 },
                  { id: "sw", x: b.x0, y: b.y1 }, { id: "se", x: b.x1, y: b.y1 },
                ];
                return (
                  <>
                    <rect
                      className={boxCarries ? `${styles.draft} ${styles.carryBox}` : styles.draft}
                      x={b.x0}
                      y={b.y0}
                      width={b.x1 - b.x0}
                      height={b.y1 - b.y0}
                      transform={shift}
                      onPointerDown={boxCarries ? onBoxDown : undefined}
                    />
                    {drag?.mode !== "move" && !groupVarnish && (
                      <g className={styles.handles}>
                        <line className={styles.stalk} x1={grip.x} y1={b.y0} x2={grip.x} y2={grip.y} />
                        <circle
                          cx={grip.x}
                          cy={grip.y}
                          r={handleR}
                          className={styles.turn}
                          style={{ cursor: "grab" }}
                          onPointerDown={(e) => onGroupDown(e, "turn")}
                        />
                        {corners.map((c) => (
                          <circle
                            key={c.id}
                            cx={c.x}
                            cy={c.y}
                            r={handleR}
                            style={{ cursor: CURSOR[c.id] }}
                            onPointerDown={(e) => onGroupDown(e, c.id)}
                          />
                        ))}
                      </g>
                    )}
                  </>
                );
              })()}

              {showHandles && (
                <g className={styles.handles}>
                  {/* The turn grip, on a stalk from the top edge so it reads as turning rather than
                      as another corner to drag. */}
                  {!chosenVarnish && (() => {
                    const grip = turnGrip(chosen, handleR * 4);
                    const top = turnGrip(chosen, 0);
                    return (
                      <>
                        <line className={styles.stalk} x1={top.x} y1={top.y} x2={grip.x} y2={grip.y} />
                        <circle
                          cx={grip.x}
                          cy={grip.y}
                          r={handleR}
                          className={styles.turn}
                          style={{ cursor: "grab" }}
                          onPointerDown={(e) => onTurnDown(e, chosen)}
                        />
                      </>
                    );
                  })()}
                  {/* Two kinds of grip on a path: the corners of its box, which scale the whole of
                      it, and a smaller one on each point. A path's own points often sit exactly on
                      those corners, so the corners stand a little outside the box to stay reachable. */}
                  {handlePoints(chosen).filter((h) => !chosenVarnish || h.point).map((h) => {
                    const out = chosen.points?.length && !h.point ? handleR * 1.1 : 0;
                    const b = boxOf(chosen);
                    const x = out ? h.x + (h.x <= (b.x0 + b.x1) / 2 ? -out : out) : h.x;
                    const y = out ? h.y + (h.y <= (b.y0 + b.y1) / 2 ? -out : out) : h.y;
                    return (
                      <circle
                        key={h.id}
                        className={h.point ? styles.point : undefined}
                        data-picked={h.point && pointPick === Number(h.id.slice(1)) ? "true" : undefined}
                        cx={x}
                        cy={y}
                        r={h.point ? handleR * 0.7 : handleR}
                        style={{ cursor: CURSOR[h.id] }}
                        onPointerDown={(e) => onHandleDown(e, chosen, h.id)}
                      />
                    );
                  })}
                </g>
              )}
            </g>
          </g>
        );
      }}
    </NextDrawCanvas>
  );
}
