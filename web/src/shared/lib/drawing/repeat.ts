// Repeats: one shape drawn many times from a few numbers, like the curves in parametric.ts. The
// shape itself stays the one you drew and the one you edit; the copies are worked out from it, so
// changing the shape - or its fill, or its angle - changes every copy at once.

import { centerOf, turnPoint, type Shape } from "./shapes";

export type RepeatKind = "line" | "grid" | "ring" | "step";

/** Copies in a row, each `step` inches on from the last, in whatever direction `angle` points. */
export interface LineRepeat {
  kind: "line";
  /** How many shapes stand in the row, the one that was drawn included. */
  count: number;
  step: number;
  angle: number;
}

/** Copies in rows and columns, each `stepX`/`stepY` inches on from the last. */
export interface GridRepeat {
  kind: "grid";
  across: number;
  down: number;
  stepX: number;
  stepY: number;
}

/** Shapes round a circle `radius` inches across, with the shape itself at its top. */
export interface RingRepeat {
  kind: "ring";
  /** How many shapes stand in the ring, the one that was drawn included. */
  count: number;
  radius: number;
  /** Turn each copy to face out of the ring, rather than leaving them all the same way up. */
  facing: boolean;
}

/**
 * Copies made one from another, as a step repeated: each is the one before it moved by `moveX`/`moveY`
 * inches, scaled by `scale` percent and turned `turn` degrees about its own middle. The move is the
 * copy's own, so it shrinks with the scale and swings with the turn - a turn steers the copies round
 * in a curve, and a scale under 100 winds them into a spiral. With neither, they stand in a row.
 */
export interface StepRepeat {
  kind: "step";
  /** How many copies are made, the shape that was drawn not included. */
  copies: number;
  moveX: number;
  moveY: number;
  scale: number;
  turn: number;
}

/** How the colors are walked through, copy to copy. */
export type ColorOrder = "turn" | "bounce" | "random";

/**
 * Copies in more than one color. A color is a layer - one pen - so each copy is drawn and saved on
 * the layer of its color, and plotted with that layer's pen. The shape that was drawn is the first
 * of the shapes and takes its color the same way: the app keeps it on that layer.
 */
export interface RepeatColors {
  /** The layers, in order: ids in Studio, names in the saved drawing. */
  layers: string[];
  order: ColorOrder;
  /** How many shapes in a row share a color before the next one comes. */
  every: number;
  /** For random: the same seed gives the same colors again. */
  seed: number;
  /** In the saved drawing only: each color's ink, to make its layer again if the file has none. */
  inks?: string[];
}

type RepeatLayout = LineRepeat | GridRepeat | RingRepeat | StepRepeat;

export type Repeat = RepeatLayout & {
  colors?: RepeatColors;
  /** The numbers each of the other kinds had when last left, so switching back finds them again. */
  kept?: Partial<Record<RepeatKind, RepeatLayout>>;
};

/** The repeat's own layout: its kind and numbers, without colors or what the other kinds kept. */
function layoutOf(r: Repeat): RepeatLayout {
  const { colors: _c, kept: _k, ...layout } = r;
  return layout as RepeatLayout;
}

/**
 * The repeat as another kind: the numbers that kind had when last left - or a fresh start sized to
 * the shape - with the colors carried over and this kind's numbers kept for coming back to.
 */
export function switchRepeat(r: Repeat, kind: RepeatKind, s: Shape): Repeat {
  if (r.kind === kind) return r;
  const kept = { ...r.kept, [r.kind]: layoutOf(r) };
  const next = kept[kind] ?? defaultRepeat(kind, s);
  delete kept[kind];
  return { ...layoutOf(next as Repeat), ...(r.colors ? { colors: r.colors } : {}), kept };
}

/**
 * One copy's place: how far it is moved, how far it is turned about its own middle, and how much it is
 * scaled about its middle - absent, it is the shape's own size.
 */
export interface Placement {
  /** Which shape of the repeat this is: 0 is the one that was drawn, the copies count on from 1. */
  n?: number;
  dx: number;
  dy: number;
  deg: number;
  k?: number;
}

/** A repeat to start from, sized to the shape so the first copies land clear of the original. */
export function defaultRepeat(kind: RepeatKind, s: Shape): Repeat {
  const w = Math.abs(s.x2 - s.x) || 1;
  const h = Math.abs(s.y2 - s.y) || 1;
  if (kind === "line") {
    return { kind: "line", count: 4, step: Number((w * 1.2).toFixed(3)), angle: 0 };
  }
  if (kind === "grid") {
    return { kind: "grid", across: 3, down: 2, stepX: Number((w * 1.2).toFixed(3)), stepY: Number((h * 1.2).toFixed(3)) };
  }
  if (kind === "step") {
    return { kind: "step", copies: 5, moveX: Number((w * 1.2).toFixed(3)), moveY: 0, scale: 90, turn: 15 };
  }
  return { kind: "ring", count: 6, radius: Number((Math.max(w, h) * 1.5).toFixed(3)), facing: true };
}

// `count`: how many, which arrow keys move a whole one at a time; the rest move by tenths (see the card).
export const REPEAT_FIELDS: Record<RepeatKind, { key: string; label: string; min: number; max: number; step: number; unit?: string; count?: true }[]> = {
  line: [
    { key: "count", label: "Shapes", min: 1, max: 500, step: 1, count: true },
    { key: "step", label: "Step", min: 0, max: 50, step: 0.1, unit: "in" },
    { key: "angle", label: "Angle", min: -360, max: 360, step: 15, unit: "°" },
  ],
  grid: [
    { key: "across", label: "Across", min: 1, max: 100, step: 1, count: true },
    { key: "down", label: "Down", min: 1, max: 100, step: 1, count: true },
    { key: "stepX", label: "Step across", min: 0, max: 50, step: 0.1, unit: "in" },
    { key: "stepY", label: "Step down", min: 0, max: 50, step: 0.1, unit: "in" },
  ],
  ring: [
    // "Shapes" rather than "copies": the count takes in the shape that was drawn, not just its copies.
    { key: "count", label: "Shapes", min: 1, max: 200, step: 1, count: true },
    { key: "radius", label: "Radius", min: 0, max: 50, step: 0.1, unit: "in" },
  ],
  step: [
    // "Copies" here, unlike the others: what is asked is how many times the step is taken.
    { key: "copies", label: "Copies", min: 0, max: 500, step: 1, count: true },
    { key: "moveX", label: "Move X", min: -50, max: 50, step: 0.1, unit: "in" },
    { key: "moveY", label: "Move Y", min: -50, max: 50, step: 0.1, unit: "in" },
    { key: "scale", label: "Scale", min: 1, max: 1000, step: 5, unit: "%" },
    { key: "turn", label: "Rotation", min: -360, max: 360, step: 5, unit: "°" },
  ],
};

/**
 * Where each copy of a shape goes, the original included - so a shape with no repeat is one copy
 * that hasn't moved, and everything that draws a shape can draw the list without a special case.
 */
export function placements(s: Shape): Placement[] {
  const all = allPlacements(s).map((p, n) => ({ ...p, n }));
  if (!s.onlyCopies) return all;
  const keep = new Set(s.onlyCopies);
  return all.filter((p) => keep.has(p.n));
}

function allPlacements(s: Shape): Placement[] {
  const r = s.repeat;
  const none: Placement[] = [{ dx: 0, dy: 0, deg: 0 }];
  if (!r) return none;
  if (r.kind === "line") {
    // Straight out from the shape, which stays where it was drawn: the first of the row.
    const count = Math.max(1, Math.round(r.count));
    const rad = (r.angle * Math.PI) / 180;
    return Array.from({ length: count }, (_, i) => ({
      dx: i * r.step * Math.cos(rad),
      dy: i * r.step * Math.sin(rad),
      deg: 0,
    }));
  }
  if (r.kind === "grid") {
    const across = Math.max(1, Math.round(r.across));
    const down = Math.max(1, Math.round(r.down));
    const out: Placement[] = [];
    for (let row = 0; row < down; row++) {
      for (let col = 0; col < across; col++) out.push({ dx: col * r.stepX, dy: row * r.stepY, deg: 0 });
    }
    return out.length ? out : none;
  }
  if (r.kind === "step") {
    // Each copy is the last one stepped on: its move turned and scaled as that copy is, so the
    // steps follow the copies round rather than all running one way across the page.
    const copies = Math.max(0, Math.round(r.copies));
    const k = r.scale > 0 ? r.scale / 100 : 1;
    const out: Placement[] = [{ dx: 0, dy: 0, deg: 0 }];
    let x = 0, y = 0, deg = 0, size = 1;
    for (let i = 0; i < copies; i++) {
      const rad = (deg * Math.PI) / 180;
      x += size * (r.moveX * Math.cos(rad) - r.moveY * Math.sin(rad));
      y += size * (r.moveX * Math.sin(rad) + r.moveY * Math.cos(rad));
      deg += r.turn;
      size *= k;
      out.push({ dx: x, dy: y, deg, ...(size !== 1 ? { k: size } : {}) });
    }
    return out;
  }
  const count = Math.max(1, Math.round(r.count));
  // The ring hangs below the shape, so the shape itself is the copy at twelve o'clock and stays
  // exactly where it was drawn. Everything else goes round from there.
  return Array.from({ length: count }, (_, i) => {
    const a = -Math.PI / 2 + (i / count) * 2 * Math.PI;
    return {
      dx: r.radius * Math.cos(a),
      dy: r.radius * Math.sin(a) + r.radius,
      deg: r.facing ? (i / count) * 360 : 0,
    };
  });
}

/** Which of the colors the shape at `i` takes (0 is the shape that was drawn). */
export function colorIndex(c: RepeatColors, i: number): number {
  const count = c.layers.length;
  if (count < 2) return 0;
  const run = Math.floor(i / Math.max(1, Math.round(c.every)));
  if (c.order === "bounce") {
    const period = 2 * count - 2;
    const m = run % period;
    return m < count ? m : period - m;
  }
  if (c.order === "random") {
    // Its own number for each run, from the seed and the run alone, so changing the count of copies
    // leaves the colors of the ones already there as they were.
    let t = (Math.imul((c.seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(run + 1, 0xc2b2ae35)) >>> 0;
    t = Math.imul(t ^ (t >>> 16), 0x7feb352d);
    t = Math.imul(t ^ (t >>> 15), 0x846ca68b);
    t = (t ^ (t >>> 16)) >>> 0;
    return t % count;
  }
  return run % count;
}

/**
 * The layer each shape of a repeat is drawn on, the drawn one first. Without colors, all of them are
 * on the shape's own; a color whose layer is gone (not in `known`) falls back to it too.
 */
export function copyLayers(s: Shape, known?: Set<string>): string[] {
  const count = allPlacements(s).length;
  const c = s.repeat?.colors;
  const live = c ? c.layers.filter((id) => !known || known.has(id)) : [];
  if (!c || !live.length) return Array(count).fill(s.layerId);
  const walk = { ...c, layers: live };
  return Array.from({ length: count }, (_, i) => (i === 0 ? s.layerId : live[colorIndex(walk, i)]));
}

/** The layer the shape that was drawn belongs on for these colors: the first in their order. */
export function homeLayer(c: RepeatColors | undefined, fallback: string): string {
  return c?.layers.length ? c.layers[colorIndex(c, 0)] : fallback;
}

const viewCache = new WeakMap<Shape, { key: string; views: Shape[] }>();

/**
 * The shapes as each layer sees them. A shape repeated in colors is there once on every layer that
 * has some of its copies, with only those copies; everything else is itself. What is written to the
 * file and drawn on the page per layer - never what is picked, moved or saved in the design block.
 * The same shape gives back the same views, so a layer that didn't change isn't drawn again.
 */
export function layerViews(shapes: Shape[], known: Set<string>): Shape[] {
  const key = [...known].join(",");
  return shapes.flatMap((s) => {
    if (!s.repeat?.colors?.layers.length) return [s];
    const was = viewCache.get(s);
    if (was && was.key === key) return was.views;
    const on = copyLayers(s, known);
    const by = new Map<string, number[]>();
    on.forEach((layer, n) => {
      const list = by.get(layer);
      if (list) list.push(n);
      else by.set(layer, [n]);
    });
    // A shape's group lives on its own layer; the copies on other layers are written loose.
    const views = [...by].map(([layerId, onlyCopies]) => ({
      ...s, layerId, onlyCopies, ...(layerId === s.layerId ? {} : { group: undefined, groupName: undefined }),
    }));
    viewCache.set(s, { key, views });
    return views;
  });
}

/** One copy's move, turn and scale, as an SVG transform - nothing at all for a copy that stays put. */
export function placementAttr(s: Shape, p: Placement): string | undefined {
  const k = p.k ?? 1;
  if (!p.dx && !p.dy && !p.deg && k === 1) return undefined;
  const n = (v: number) => Number(v.toFixed(4));
  const nk = (v: number) => Number(v.toFixed(6));
  const c = centerOf(s);
  const move = p.dx || p.dy ? `translate(${n(p.dx)} ${n(p.dy)})` : "";
  const turn = p.deg ? `rotate(${n(p.deg)} ${n(c.x)} ${n(c.y)})` : "";
  const size = k !== 1 ? `translate(${n(c.x)} ${n(c.y)}) scale(${nk(k)}) translate(${n(-c.x)} ${n(-c.y)})` : "";
  return [move, turn, size].filter(Boolean).join(" ");
}

/** Where a point of the shape (already in its own turn) lands in one copy: scaled, turned, then moved. */
export function placePoint(c: { x: number; y: number }, p: Placement, pt: { x: number; y: number }) {
  const k = p.k ?? 1;
  const sized = k === 1 ? pt : { x: c.x + (pt.x - c.x) * k, y: c.y + (pt.y - c.y) * k };
  const turned = p.deg ? turnPoint(sized, c, p.deg) : sized;
  return { x: turned.x + p.dx, y: turned.y + p.dy };
}

/** A repeat read back from a saved drawing: only numbers are kept, so check them on the way in. */
export function repeatFromData(raw: unknown): Repeat | null {
  const base = repeatShapeFromData(raw);
  if (!base) return null;
  // What the other kinds were left at, each checked as a repeat of its own.
  const rawKept = (raw as { kept?: Record<string, unknown> }).kept;
  const kept: Partial<Record<RepeatKind, RepeatLayout>> = {};
  if (rawKept && typeof rawKept === "object") {
    for (const [kind, value] of Object.entries(rawKept)) {
      const one = repeatShapeFromData({ ...(value as object), kind });
      if (one && one.kind !== base.kind) kept[one.kind] = one as RepeatLayout;
    }
  }
  if (Object.keys(kept).length) base.kept = kept;
  const c = (raw as { colors?: Record<string, unknown> }).colors;
  if (!c || typeof c !== "object" || !Array.isArray(c.layers)) return base;
  const order: ColorOrder = c.order === "bounce" || c.order === "random" ? c.order : "turn";
  const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const inks = Array.isArray(c.inks) ? c.inks.map(String) : undefined;
  return { ...base, colors: { layers: c.layers.map(String), order, every: Math.max(1, num(c.every, 1)), seed: num(c.seed, 1), ...(inks ? { inks } : {}) } };
}

function repeatShapeFromData(raw: unknown): Repeat | null {
  const d = raw as Record<string, unknown> | null;
  if (!d || typeof d !== "object") return null;
  const n = (key: string, fallback: number) => (Number.isFinite(Number(d[key])) ? Number(d[key]) : fallback);
  if (d.kind === "line") return { kind: "line", count: n("count", 4), step: n("step", 1), angle: n("angle", 0) };
  if (d.kind === "grid") {
    return { kind: "grid", across: n("across", 1), down: n("down", 1), stepX: n("stepX", 1), stepY: n("stepY", 1) };
  }
  if (d.kind === "ring") {
    return { kind: "ring", count: n("count", 6), radius: n("radius", 1), facing: d.facing !== false };
  }
  if (d.kind === "step") {
    return { kind: "step", copies: n("copies", 5), moveX: n("moveX", 1), moveY: n("moveY", 0), scale: n("scale", 100), turn: n("turn", 0) };
  }
  return null;
}
