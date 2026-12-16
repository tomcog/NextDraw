import { useState, type ReactNode } from "react";
import { Button, ButtonRound, Card, Checkbox, Segment, SegmentedControl, Toolbar } from "@tomcoggia/ui";
import { ArrowDownLeft, ArrowDownRight, ArrowDownToLine, ArrowUpLeft, ArrowUpRight, Ellipsis, FlameKindling, Grid2x2, Layers2, Minus, Orbit, Plus, Shuffle, PaintBucket, PaintRoller, Pipette, RotateCw, Scaling, Shell, Spline, SquareStack } from "lucide-react";
import { Section } from "../../../shared/components/controls/Section";
import { NumberField } from "../../../shared/components/controls/NumberField";
import controls from "../../../shared/components/controls/controls.module.css";
import { canFill } from "../../../shared/lib/drawing/hatch";
import { closingTurns, CURVE_FIELDS, type Corner, type Curve } from "../../../shared/lib/drawing/parametric";
import { defaultRepeat, placements, switchRepeat, REPEAT_FIELDS, type ColorOrder, type Repeat, type RepeatColors, type RepeatKind } from "../../../shared/lib/drawing/repeat";
import { pathRuns, POINT_HANDLE_LIMIT, type Layer, type Shape } from "../../../shared/lib/drawing/shapes";
import { PaletteMenu } from "../../../shared/components/controls/PaletteMenu";
import type { PenColor } from "../../../shared/lib/types";
import styles from "../../App.module.css";
import { ToolbarIcons } from "../../../shared/components/ToolbarIcons";

/** Which of the shape's settings are on show, if any: one at a time. */
export type ShapePanel = "simplify" | "fill" | "rotate" | "scale" | "repeat" | null;

// How a shape repeats, as the row of round buttons in the Repeat card: one of them is always on.
const REPEATS: { kind: RepeatKind; label: string; hint: string; icon: JSX.Element }[] = [
  { kind: "line", label: "Row", hint: "Repeat it in a row, in whatever direction you point it", icon: <Ellipsis /> },
  { kind: "grid", label: "Grid", hint: "Repeat it in rows and columns", icon: <Grid2x2 /> },
  { kind: "ring", label: "Ring", hint: "Repeat it round a circle, with this shape at the top", icon: <Orbit /> },
  { kind: "step", label: "Step", hint: "Repeat it as a step: each copy is the one before moved, scaled and turned by the same amounts - a turn curves them round, a scale under 100% winds them in", icon: <Shell /> },
];

/**
 * Whether a shape still has numbers to give up. Points drawn as the lines between them are already
 * what flattening would leave; a turn and a set of copies are not given up by it, so neither counts.
 */
export const canFlatten = (s: Shape) => !(s.kind === "path" && !s.smooth);

/** Whether the shape card has anything to show for a shape. */
// A line has no inside to fill, but turns, scales and repeats like anything else.
export const hasShapeCard = (s: Shape) => Boolean(s.curve) || canFill(s) || s.kind === "path" || s.kind === "line";

export interface ShapeActions {
  flatten: (id: string) => void;
  setCurve: (curve: Curve) => void;
  split: (id: string) => void;
  simplify: (id: string) => void;
  copyFill: () => void;
  pasteFill: () => void;
  setRotation: (deg: number) => void;
  /** Set the shape's scale, in percent of the size it was drawn at, about the middle of its box. */
  setScale: (percent: number) => void;
  setRepeat: (repeat: Repeat | undefined) => void;
  /** A pen for one of the repeat's colors, in place of the one at `at` or added after them (null). */
  pickRepeatColor: (at: number | null, pen: PenColor) => void;
  bake: (id: string) => void;
  spread: (id: string) => void;
  /** A varnish mask: a point halfway along its longest edge, to drag where it's wanted. */
  addPoint?: () => void;
}

interface Props {
  shape: Shape;
  title: string;
  /** The glyph of the tool that draws this kind of shape, before its name. */
  icon?: ReactNode;
  busy: boolean;
  /** Whether the shape has a fill to copy, and whether there is a copied one to paste. */
  hasFill: boolean;
  canPaste: boolean;
  panel: ShapePanel;
  onPanel: (which: Exclude<ShapePanel, null>) => void;
  /** The fill's settings, shown under the Hatch button while it's open. */
  fillPanel: ReactNode;
  simplifyMm: number;
  onSimplifyMm: (mm: number) => void;
  /** Simplify takes out the points the curves can do without and reshapes the rest's handles (see refitted). */
  simplifyRefit: boolean;
  onSimplifyRefit: (refit: boolean) => void;
  actions: ShapeActions;
  /** The drawing's layers and the pen's colors, for coloring a repeat's copies. */
  layers: Layer[];
  palette: PenColor[];
  /** A shape on the Varnish layer: only ever filled, so the card is its fill and nothing else. */
  varnish?: boolean;
}

/**
 * What the shape itself is made of: the numbers that draw it, and what can be done to it - simplified,
 * hatched, turned, repeated. Named after the shape it is about.
 */
export function ShapeCard({ shape, title, icon, busy, hasFill, canPaste, panel, onPanel, fillPanel, simplifyMm, onSimplifyMm, simplifyRefit, onSimplifyRefit, actions, layers, palette, varnish }: Props) {
  // On the Varnish layer a shape is a mask the glitter gel fills, or lines it goes over again: its
  // fill is all there is to set. Turning, repeating, simplifying and the rest don't apply - its
  // points are shaped by dragging them on the page.
  if (varnish) {
    return (
      <Card variant="flat" className={styles.controls}>
        <div className={`${styles.cardBody} ${controls.cardSections}`}>
          <Section title={title} icon={icon} collapsibleKey="shape">
            {canFill(shape)
              ? fillPanel
              : <p className={styles.empty}>Only a closed shape can be filled. This one is gone over as it is.</p>}
            {shape.kind === "path" && actions.addPoint && (
              <Button size="md" variant="secondary" disabled={busy} title="Add a point halfway along the longest edge, then drag it where it's wanted" onClick={actions.addPoint}>
                Add point
              </Button>
            )}
            <p className={styles.empty}>Drag its points on the page to shape it. Add point puts one on the longest edge - or double-click right on the outline to add one there. Click a point and press Delete to take it out.</p>
          </Section>
        </div>
      </Card>
    );
  }
  const simplifying = panel === "simplify";
  const filling = panel === "fill";
  const repeating = panel === "repeat";
  const rotating = panel === "rotate";
  const scaling = panel === "scale";
  return (
    <Card variant="flat" className={styles.controls}>
      <div className={`${styles.cardBody} ${controls.cardSections}`}>
        {/* Named after the shape it is about, which is what the card is: the chosen shape,
          and what can be done to it. The fold is remembered under one key all the same. */}
        <Section
          title={title}
          icon={icon}
          collapsibleKey="shape"
          // Beside the shape's name rather than in the row below it: every button in that
          // row opens something to adjust, and this one is done the moment it is pressed.
          // Anything still made of numbers can be flattened, so the button stands here for
          // every kind of shape rather than being repeated inside each one's settings.
          action={canFlatten(shape) ? (
            <ButtonRound
              size="sm"
              icon={<ArrowDownToLine />}
              aria-label="Flatten path"
              title="Flatten: the numbers behind this path are given up and it becomes points to drag. Its turn and its copies are left as they are."
              onClick={() => actions.flatten(shape.id)}
            />
          ) : undefined}
        >
          {/* No flatten of its own: giving up these numbers is what Flatten does, and the
            card says that once, beside the shape's name, for every kind of shape. */}
          {shape.curve && (
            <Section title="Curve" collapsibleKey="curve">
              <div className={styles.fillRow}>
                {CURVE_FIELDS[shape.curve.kind].map((f) => (
                  <NumberField
                    key={f.key}
                    label={f.label}
                    min={f.min}
                    max={f.max}
                    step={f.step}
                    unit={f.unit}
                    value={Number((shape.curve as unknown as Record<string, number>)[f.key])}
                    onChange={(v) => actions.setCurve({ ...(shape.curve as Curve), [f.key]: v } as Curve)}
                  />
                ))}
              </div>
              {shape.curve.kind === "parabolic" && (() => {
                // Which corners the strings are drawn from: any of the four, set out as they sit on the
                // box. Each toggles on its own; the last one on can't be turned off, or there'd be nothing.
                const curve = shape.curve;
                const corner = (k: Corner, icon: JSX.Element, name: string) => {
                  const on = curve.corners.includes(k);
                  return (
                    <ButtonRound
                      size="sm"
                      icon={icon}
                      className={on ? controls.roundActive : undefined}
                      aria-label={name}
                      aria-pressed={on}
                      title={on ? `${name}: drawn from this corner` : `${name}: draw from this corner too`}
                      disabled={busy || (on && curve.corners.length === 1)}
                      onClick={() => actions.setCurve({ ...curve, corners: on ? curve.corners.filter((c) => c !== k) : [...curve.corners, k] })}
                    />
                  );
                };
                return (
                  <div className={styles.cornerPick}>
                    <span className={styles.cornerLabel}>Corners</span>
                    <div className={styles.cornerGrid} role="group" aria-label="Corners to draw from">
                      {corner("tl", <ArrowUpLeft />, "Top left")}
                      {corner("tr", <ArrowUpRight />, "Top right")}
                      {corner("bl", <ArrowDownLeft />, "Bottom left")}
                      {corner("br", <ArrowDownRight />, "Bottom right")}
                    </div>
                  </div>
                );
              })()}
              {shape.curve.kind === "hypotrochoid" && (() => {
                // Past this it retraces itself, and a retraced line is a line the pen draws twice. With the
                // offset changing, each pass lands apart from the last, so it's how long one pass takes.
                const closes = closingTurns(shape.curve);
                const drifting = Boolean(shape.curve.drift);
                return (
                  <p className={styles.empty}>
                    {closes == null
                      ? "Doesn’t close within 1,000 turns"
                      : drifting
                        ? `One pass every ${closes} ${closes === 1 ? "turn" : "turns"} - the changing offset keeps them apart`
                        : `Closes after ${closes} ${closes === 1 ? "turn" : "turns"}`}
                  </p>
                );
              })()}
            </Section>
          )}

          {(shape.runs?.length ?? 0) > 1 && (
            <Button size="md" variant="secondary" onClick={() => actions.split(shape.id)}>
              {`Split into ${shape.runs?.length} paths`}
            </Button>
          )}
          {/* What is done to the shape, one setting open at a time: a toolbar of its own (the library's,
            as the left-hand ones are). Its fill's Copy and Paste sit apart at the card's right edge. */}
          <div className={styles.shapeTools}>
            <ToolbarIcons><Toolbar aria-label="What is done to this shape">
              {/* Three groups in the one bar: what fills the shape, what moves and repeats it, and
                what thins its points. Still one setting open at a time - the panel decides that, not
                the groups. Simplify comes last, with the Simplifier's own icon, since it is the same
                work done to this path alone. */}
              {/* Only a shape with an inside can be hatched. */}
              {canFill(shape) && (
                <SegmentedControl size="sm" variant="dark" aria-label="Fill">
                  <Segment selected={filling} icon={<PaintBucket />} hideLabel title="Hatch: fill this path with lines, and set how they run" onClick={() => onPanel("fill")}>
                    Hatch
                  </Segment>
                </SegmentedControl>
              )}
              <SegmentedControl size="sm" variant="dark" aria-label="Place">
                <Segment selected={rotating} icon={<RotateCw />} hideLabel title="Rotate: turn this path about the middle of its box" onClick={() => onPanel("rotate")}>
                  Rotate
                </Segment>
                <Segment selected={scaling} icon={<Scaling />} hideLabel title="Scale: make this path bigger or smaller, about the middle of its box" onClick={() => onPanel("scale")}>
                  Scale
                </Segment>
                <Segment selected={repeating} icon={<SquareStack />} hideLabel title="Repeat: draw this path more than once, in a row, a grid, a ring or a step of moves, scales and turns" onClick={() => onPanel("repeat")}>
                  Repeat
                </Segment>
              </SegmentedControl>
              {/* Simplify keeps its place here rather than in a menu: it opens a tolerance to type,
                and you come back to it until the points are where you want them. */}
              {shape.kind === "path" && (
                <SegmentedControl size="sm" variant="dark" aria-label="Points">
                  <Segment selected={simplifying} icon={<Spline />} hideLabel title="Simplify: take out the points the path can do without" onClick={() => onPanel("simplify")}>
                    Simplify
                  </Segment>
                </SegmentedControl>
              )}
            </Toolbar></ToolbarIcons>
            {(hasFill || (canFill(shape) && canPaste)) && (
              <div className={styles.shapeToolsEnd}>
                {/* Copy a shape's fill, then paste it onto another: a fill set up once, used again. */}
                {hasFill && (
                  <ButtonRound
                    size="sm"
                    icon={<Pipette />}
                    aria-label="Copy fill"
                    title="Copy fill: pick up this path's fill, to paste onto another path"
                    disabled={busy}
                    onClick={actions.copyFill}
                  />
                )}
                {canFill(shape) && canPaste && (
                  <ButtonRound
                    size="sm"
                    icon={<PaintRoller />}
                    aria-label="Paste fill"
                    title="Paste fill: give this path the fill you copied, in place of its own"
                    disabled={busy}
                    onClick={actions.pasteFill}
                  />
                )}
              </div>
            )}
          </div>

          {shape.kind === "path" && simplifying && (() => {
            const points = pathRuns(shape).reduce((n, r) => n + r.length, 0);
            const plural = (n: number) => `${n} point${n === 1 ? "" : "s"}`;
            return (
              <>
                <Checkbox size="md"
                  checked={simplifyRefit}
                  label="Remove redundant points"
                  title="Take out the points the curves can do without and reshape the handles of the rest to keep their shape, within the distance set. Corners stay sharp. Unticked, Simplify thins the points and draws a smooth curve through what's left"
                  onChange={(e) => onSimplifyRefit(e.target.checked)}
                />
                <div className={styles.fillRow}>
                  <Button size="md" variant="secondary" onClick={() => actions.simplify(shape.id)}>
                    Simplify
                  </Button>
                  <NumberField
                    label="Within"
                    unit="mm"
                    min={0.01}
                    max={10}
                    step={0.05}
                    value={simplifyMm}
                    onChange={onSimplifyMm}
                  />
                </div>
                <p className={styles.empty}>
                  {`${plural(points)}${points > POINT_HANDLE_LIMIT ? " - too many to drag one by one" : ""}`}
                </p>
              </>
            );
          })()}

          {canFill(shape) && filling && fillPanel}
          {rotating && (
            <NumberField
              label="Rotation"
              unit="°"
              step={5}
              value={shape.rotation ?? 0}
              onChange={actions.setRotation}
            />
          )}

          {scaling && (
            <NumberField
              label="Scale"
              unit="%"
              min={1}
              max={1000}
              step={5}
              value={shape.scale ?? 100}
              onChange={actions.setScale}
            />
          )}

          {repeating && (
            <>
              {/* Whether there is more than one of it, then how they are laid out - the same two
                questions in the same order as a fill, which asks whether the shape is filled
                before it asks what the filling is made of. A row is the plainest of the three,
                so that is what ticking the box gives you to adjust. */}
              <Checkbox size="md"
                checked={!!shape.repeat}
                label="Duplicate"
                onChange={(e) => actions.setRepeat(e.target.checked ? shape.repeatOff ?? defaultRepeat("line", shape) : undefined)}
              />
              {shape.repeat && (
                <div className={styles.toolRow} role="group" aria-label="How this shape repeats">
                  {REPEATS.map((r) => {
                    const on = shape.repeat?.kind === r.kind;
                    return (
                      <ButtonRound
                        key={r.label}
                        size="sm"
                        icon={r.icon}
                        className={on ? controls.roundActive : undefined}
                        aria-label={r.label}
                        aria-pressed={on}
                        title={r.hint}
                        onClick={() => actions.setRepeat(switchRepeat(shape.repeat!, r.kind, shape))}
                      />
                    );
                  })}
                  {/* At the end of the row that made the copies: the one thing that gives them up
                    and leaves each as a shape of its own. */}
                  <ButtonRound
                    size="sm"
                    icon={<FlameKindling />}
                    aria-label="Bake the copies"
                    title={`Bake: all ${placements(shape).length} copies become paths of their own, each still made of its own numbers`}
                    onClick={() => actions.bake(shape.id)}
                  />
                  <ButtonRound
                    size="sm"
                    icon={<Layers2 />}
                    aria-label="Spread duplicates across layers"
                    title={`Spread duplicates across layers: bake the ${placements(shape).length} copies, the first on this layer and each after it on a layer of its own with the same pen`}
                    onClick={() => actions.spread(shape.id)}
                  />
                </div>
              )}
              {shape.repeat && (
                <div className={styles.fillRow}>
                  {REPEAT_FIELDS[shape.repeat.kind].map((f) => (
                    <NumberField
                      key={f.key}
                      label={f.label}
                      min={f.min}
                      max={f.max}
                      step={f.step}
                      unit={f.unit}
                      // A tenth of the usual arrow step: a whole inch, degree or percent a press was
                      // too far a jump between copies. Counts still go up one at a time.
                      fine={f.count ? undefined : 0.1}
                      value={Number((shape.repeat as unknown as Record<string, number>)[f.key])}
                      onChange={(v) => actions.setRepeat({ ...(shape.repeat as Repeat), [f.key]: v } as Repeat)}
                    />
                  ))}
                </div>
              )}
              {shape.repeat?.kind === "ring" && (
                <Checkbox size="md"
                  checked={shape.repeat.facing}
                  label="Turn each copy to face out"
                  onChange={(e) => actions.setRepeat({ ...(shape.repeat as Repeat), facing: e.target.checked } as Repeat)}
                />
              )}
              {shape.repeat && (
                <RepeatColorsSection shape={shape} repeat={shape.repeat} layers={layers} palette={palette} busy={busy} actions={actions} />
              )}
            </>
          )}
        </Section>
      </div>
    </Card>
  );
}

const ORDERS: { order: ColorOrder; label: string; hint: string }[] = [
  { order: "turn", label: "In turn", hint: "The colors one after another, then round again from the first" },
  { order: "bounce", label: "Back and forth", hint: "The colors one after another, then back the other way, and so on" },
  { order: "random", label: "Random", hint: "Any of the colors each time, picked at random - Randomizer for another pick" },
];

const newSeed = () => Math.floor(Math.random() * 2 ** 31);

/**
 * A repeat's colors: the copies take the pens in this list as the order says, so many shapes to a
 * color at a time. Each color is a layer - the pen's own, made if the drawing hasn't one - which is
 * where its copies are drawn and plotted. The shape that was drawn is the first of them.
 */
function RepeatColorsSection({ shape, repeat, layers, palette, busy, actions }: { shape: Shape; repeat: Repeat; layers: Layer[]; palette: PenColor[]; busy: boolean; actions: ShapeActions }) {
  const [menu, setMenu] = useState<{ at: number | null; anchor: HTMLElement } | null>(null);
  const colors = repeat.colors;
  const set = (patch: Partial<RepeatColors> | null) =>
    actions.setRepeat({ ...repeat, colors: patch === null ? undefined : { ...colors!, ...patch } } as Repeat);
  const byId = new Map(layers.map((l) => [l.id, l]));
  const shown = colors?.layers.filter((id) => byId.has(id)) ?? [];
  return (
    <>
      <Checkbox size="md"
        checked={!!colors}
        label="Colors"
        title="Give the copies different colors, each plotted on its own color's layer"
        onChange={(e) => (e.target.checked
          ? actions.setRepeat({ ...repeat, colors: { layers: [shape.layerId], order: "turn", every: 1, seed: newSeed() } })
          : set(null))}
      />
      {colors && (
        <>
          <div className={controls.paperColors} role="group" aria-label="The copies' colors, in order">
            {colors.layers.map((id, i) => {
              const layer = byId.get(id);
              if (!layer) return null; // its layer was deleted: the copies go on the shape's own
              return (
                <button
                  key={`${id}-${i}`}
                  type="button"
                  className={controls.paperSwatch}
                  style={{ background: layer.color }}
                  aria-label={`Color ${i + 1}: ${layer.name}`}
                  aria-haspopup="menu"
                  aria-expanded={menu?.at === i}
                  title={`${layer.name} - give this layer another pen`}
                  disabled={busy}
                  onClick={(e) => setMenu({ at: i, anchor: e.currentTarget })}
                />
              );
            })}
            <button
              type="button"
              className={controls.paperSwatch}
              data-custom
              aria-label="Add a color"
              aria-haspopup="menu"
              aria-expanded={menu?.at === null}
              title="Add a color after these"
              disabled={busy}
              onClick={(e) => setMenu({ at: null, anchor: e.currentTarget })}
            >
              <Plus aria-hidden />
            </button>
            {shown.length > 1 && (
              <ButtonRound
                size="sm"
                icon={<Minus />}
                aria-label="Take out the last color"
                title="Take out the last color"
                disabled={busy}
                onClick={() => set({ layers: colors.layers.slice(0, colors.layers.lastIndexOf(shown[shown.length - 1])) })}
              />
            )}
          </div>
          <SegmentedControl size="sm" variant="dark" aria-label="The order the colors go in">
            {ORDERS.map((o) => (
              <Segment key={o.order} selected={colors.order === o.order} title={o.hint} onClick={() => set({ order: o.order })}>{o.label}</Segment>
            ))}
          </SegmentedControl>
          <NumberField
            label="Shapes per color"
            min={1}
            max={500}
            step={1}
            value={colors.every}
            onChange={(v) => set({ every: Math.max(1, Math.round(v)) })}
          />
          {colors.order === "random" && (
            <Button size="sm" variant="secondary" icon={<Shuffle />} title="Pick the colors again at random" onClick={() => set({ seed: newSeed() })}>
              Randomizer
            </Button>
          )}
          {menu && (
            <PaletteMenu
              anchor={menu.anchor}
              palette={palette}
              current={menu.at === null ? null : byId.get(colors.layers[menu.at])?.color ?? null}
              onPick={(pen) => {
                actions.pickRepeatColor(menu.at, pen);
                setMenu(null);
              }}
              onClose={() => setMenu(null)}
            />
          )}
        </>
      )}
    </>
  );
}
