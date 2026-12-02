import type { DropPaths } from "./drawing/dropPaths";
export type Units = "mm" | "in";

export interface Settings {
  model: number;
  handling: number;
  speed_pendown: number;
  speed_penup: number;
  accel: number;
  pen_pos_down: number;
  pen_pos_up: number;
  pen_setup: number;
  pen_width?: number; // mm; the drawing tool's line width, for the preview (app-only)
  ink_opacity?: number; // app-only: how solid this tool's ink is, so the preview darkens where strokes cross
  ink_builds?: boolean; // app-only: more of the same ink darkens (a brush), or adds nothing (gel)
  ink_opaque?: boolean; // app-only: the ink covers what's under it, paper and other inks alike
  ink_build?: number; // app-only: 0-1, how much a second pass of a building ink adds
  drag_only?: boolean; // app-only: cut and turn the paths so a soft tip is always pulled
  pen_rate_lower: number;
  pen_rate_raise: number;
  copies: number;
  page_delay: number;
  reordering: number;
  join_gap: number; // mm; path ends closer than this are drawn as one stroke (app-side: params.min_gap)
  auto_rotate: boolean;
  hiding: boolean;
  random_start: boolean;
  return_home: boolean;
  paper_size: string;
  paper_w: number; // mm
  paper_h: number; // mm
  paper_x: number; // mm from home
  paper_y: number; // mm from home
  paper_color: string; // #rrggbb, how the paper is drawn on the preview
  units: Units;
}

export interface PlotterModel {
  id: number;
  name: string;
  travel_in: [number, number];
  auto_home: boolean;
}

export interface Handling {
  id: number;
  name: string;
  speed_in_s: number;     // pen-down ceiling, at a drawing speed of 100
  speed_up_in_s: number;  // pen-up ceiling, at a travel speed of 100
  steps_per_in: number;   // motor resolution this mode plots at
}

export interface Info {
  models: PlotterModel[];
  handling: Handling[];
  walk_supported: boolean;
}

export interface Carriage {
  known: boolean;
  x: number; // mm from home
  y: number;
  origin_known: boolean;
  origin_x: number;
  origin_y: number;
  pen_up: boolean | null;
  motors_on: boolean | null;
  verified: boolean;
}

export type JobState =
  | "idle" | "preparing" | "plotting" | "stopping" | "returning"
  | "finished" | "stopped" | "error" | "testing" | "moving";

export interface Status {
  state: JobState;
  message: string;
  done_mm: number;
  total_mm: number;
  estimate_s: number;
  speed_pct: number;
  plot_paths: number | null;
  drawing_stale?: boolean; // the file on disk no longer matches the copy being worked on // the plot in progress has saved paths (changes with each new plot) // the running plot's speed, as a percentage of its tool's speeds
  elapsed_s: number;
  started: boolean;
  log: string[];
  pen?: { tool: string | null; down: number; up: number; rate_lower: number } | null; // what the plotter was given for this plot
  carriage: Carriage;
  plotter_found: boolean;
  plotter?: "nextdraw" | "idraw" | null; // which one, told apart by the name on its board
  plotters?: number; // how many are plugged in; with more than one, nothing is sent to either
  file: string | null;
  file_opened?: string | null; // changes every time a drawing is opened, from any tab or app
  file_edited?: string | null; // changes every time Studio or Image sends the drawing a change, or saves it
  file_dirty?: boolean; // it has changes from Studio or Image not saved to its file yet
  drawing_saved?: string | null; // changes every time a page saves its choices for the drawing
  settings_version?: string | null; // changes every time a page changes the shared settings
  queue_version?: string | null; // changes every time the queue of drawings to plot changes
  file_path: string | null;
  printed_layers: string[]; // ids of layers that finished plotting since the drawing was opened // where the loaded drawing lives; null for an uploaded copy
  file_folder: string | null; // that folder, for display (e.g. "~/Desktop")
  sibling_ai: string | null; // an Illustrator file with the same name next to it
  resume: { done_mm: number; total_mm: number; layer?: string | null; speed_pct?: number } | null; // a stopped plot that can be resumed
}

export interface Estimate {
  estimate_s: number;
  pendown_m: number;
  total_m: number;
  pen_lifts: number;
  doc_in: [number, number];
  rotated: boolean;
  warnings: string[];
  preview_svg: string | null;
  layers: Layer[];
  superseded?: boolean; // a newer estimate was asked for before this one ran
  skipped_tiny?: number; // paths left out by Skip tiny paths
  page_pad_mm?: [number, number]; // how far the page grew before the artboard's corner, in mm on the paper
}

// A layer as found in the drawing file, in file order.
export interface Layer {
  index: number;
  id: string;
  name: string;
  color: string | null; // the most common stroke color on the layer
  colors: string[];
  shapes: number;
  skipped: boolean; // name starts with %, so NextDraw won't plot it
  hidden: boolean; // hidden in the file (display:none); not shown or plotted
  fill_spacing?: number | null; // mm: the spacing Studio gave the hatch fills on this layer, if it has any
}

// A layer as shown in the Layers card. Plot adds nothing to the drawing's own layers but whether it
// is holding this one back today and the pen color to show it in - both Plot's, neither the file's.
export interface LayerView extends Layer {
  /** The color the drawing itself gives this layer, before any ink the operator chose for today. */
  ownColor: string | null;
  /** The pen of its tool that draws the colour it goes down in, by name; null when no pen does. */
  pen: string | null;
  /**
   * The pen it's being plotted in, when that isn't the colour the drawing gives it. Null when the
   * layer is in its own colour, or in one picked with the colour picker, which is no pen.
   */
  inkPen: string | null;
  /**
   * Whether this layer is one of the tool's pens: named after one, in its colour (isPalettePen). False means
   * the row doesn't tell you which pen to put in the holder - usually the drawing's own colour or
   * name, made with another tool. Null when the tool has no palette at all, where the question
   * doesn't arise.
   */
  inPalette: boolean | null;
  /**
   * The pen of its tool this layer goes down in, as "tool/pen", or null when no pen of the tool draws
   * its colour. Layers with the same pen can be linked to print together.
   */
  penKey: string | null;
}

// The page's choices saved inside a drawing file, restored when it's opened again.
export interface Plot {
  placement?: Placement;
  scale?: number;
  rotation?: number; // quarter turns clockwise, in degrees
  tool?: string;
  second_tool?: string; // a second drawing tool, for drawings that mix pens
  second_tool_layers?: string[]; // ids of the layers that use it; every other layer uses `tool`
  hidden_layers?: string[]; // ids of the layers Plot is holding back; not a change to the drawing
  layer_colors?: Record<string, Ink>; // ids to the ink each is being plotted in, when not the drawing's own
  layer_names?: Record<string, string>; // ids to what Plot calls each: the ink it's going down in
  layer_order?: string[]; // layer ids bottom-first: the order to plot them in, not the file's order
  layer_links?: string[][]; // groups of layer ids in the same pen, plotted together in one pass
  hatch_spacing?: Record<string, number>; // layer ids to the hatch spacing (mm) Plot fills them at, when not Studio's
  skip_tiny?: number; // paths whose longest side is under this (mm on paper) are left out of the plot; absent when off
  drop_paths?: DropPaths; // Drop paths (dropPaths.ts): some paths left out of the plot, the drawing keeping them; absent when off
  paper?: Partial<Pick<Settings, "paper_size" | "paper_w" | "paper_h" | "paper_x" | "paper_y" | "paper_color">>;
  trim?: TrimMarks; // the trim marks this print is plotted with; absent when there are none
  signature?: SignatureMarks; // where this print's signature goes; absent when it gets none
  blocks?: ColorBlocks; // where this print's color blocks go; absent when it gets none
}

/**
 * Trim marks, as Plot keeps them: two lengths and the ink, never any geometry. They are drawn round
 * the artboard when the drawing is plotted (server.py, add_trim_marks), so one drawing can go on any
 * sheet with the marks that suit it. Here rather than in the drawing's own block because what a print
 * is cut to is a decision about this print, like the paper and the placement.
 */
/**
 * Where something Plot adds to the print goes on one axis, as the note has always read it: so far
 * `mm` inside or outside the named edge of the artwork or the artboard. The distance is measured to
 * the nearest edges of the two, so 12.7 outside the bottom edge is a half-inch gap, and it is a
 * distance on paper - positive, with the direction a word rather than a sign.
 */
export interface Anchor {
  mm: number;
  edge: "left" | "right" | "top" | "bottom";
  side: "inside" | "outside";
  from: "artwork" | "artboard" | "margins";
}

/** The signature Plot adds: where it goes, and the pen it goes down in. */
export interface SignatureMarks {
  x: Anchor;
  y: Anchor;
  ink?: Ink;
}

/** The color blocks Plot adds: where the row goes. Each block is in its own layer's ink. */
export interface ColorBlocks {
  x: Anchor;
  y: Anchor;
}

/** The signature's own geometry, at its size on paper: made in the page, sent with each request. */
export interface SignatureStamp {
  w: number; // inches
  h: number;
  d: string[]; // paths, the stamp's top-left at 0,0
}

/** The blocks' geometry: the row at its size on paper, each block named by the layer it belongs to. */
export interface BlocksStamp {
  w: number; // inches
  h: number;
  items: { layer: string; d: string }[];
}

export interface TrimMarks {
  length: number; // mm, each mark's length
  offset: number; // mm, the gap between the artboard's corner and where each mark starts
  ink?: Ink; // the pen they go down in; the darkest in the tool's palette unless it's changed
}

/**
 * The ink a layer is being plotted in, when it isn't the colour the drawing gives it.
 *
 * A pen is recorded as WHICH PEN it is, not as the colour it happened to be at the time: a palette is
 * edited, and a hex frozen into the file would go on showing a colour the tool no longer has - the
 * Layers card and the preview drifting away from the palette with no way to tell. `hex` is only a
 * fallback for reading the file somewhere the tool isn't set up.
 *
 * A bare string is a colour picked with the system colour picker, which belongs to no pen - and it is
 * also what every file written before pens were recorded holds, so those keep working unchanged.
 */
export type Ink = string | { tool: string; pen: string; hex?: string };

export interface Preset {
  name: string;
  settings: Partial<Settings>;
  palette?: PenColor[]; // the drawing tool's colors, set up by hand in presets.json
  tilt?: Tilt; // angle compensation, measured when the tool was set up
  drag?: Drag; // a soft tip that may only be pulled, never pushed
  hatch?: { angle?: number; spacing_mm?: number }; // measured by hand; what a fill starts from
  barrel_mm?: number; // the barrel's width where the clip holds it; a fat one moves the tip down the page
  plotter?: "idraw"; // the plotter it was set up on; absent for the NextDraw's
  /**
   * Its pens as they really come out on paper, read off a plotted calibration sheet: for each pen,
   * the colour at each share of the paper its lines cover ("100", "50", "25", "12.5").
   */
  calibration?: Calibration;
  /**
   * Which marker this is a tip of, and which tip. A marker that comes with more than one - two ends
   * of the same pen, or the same ink in a second barrel - is one preset in the file and one of
   * these per tip, resolved by the server. `name` is still the whole of it, "Betem Acrylic Fine",
   * which is what a drawing names and what the menu used to list; these two are for grouping it.
   * Absent on a marker that has no tips of its own.
   */
  family?: string;
  variant?: string;
}

// A brush or other soft tip splays when it is pushed, so it only travels away from home along the
// width. Paths that turn back are cut and each piece is plotted the safe way, costing pen lifts.
export interface Drag {
  on: boolean; // limiting is on unless turned off for this tool
  fixed?: boolean; // a tool that may never be pushed: no switch, limiting always on
}

// A tilted clip puts the tool's tip offset_mm toward home from the carriage, along the width.
export interface Tilt {
  angle: number; // degrees to set the clip to
  offset_mm: number;
  on: boolean; // compensation is on unless turned off for this tool
  fixed?: boolean; // a tool that is only ever used tilted: no switch, compensation always on
}

export interface Calibration {
  measured: string; // when, as an ISO date
  paper: string; // the paper colour the pens were measured against
  // Each pen's colour at each share covered ("100", "50", "25", "12.5"), and "line": the colour of the
  // line itself, off the cores of the solid patch's lines.
  pens: Record<string, Record<string, string>>;
}

export interface PenColor {
  name: string;
  color: string; // #rrggbb
}

export interface Placement {
  x: number; // mm from home
  y: number;
}

export type Tone = "error" | "ok" | undefined;

// A question shown in the page before a consequential action.
export interface Confirmation {
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  extraLabel?: string; // a third button, e.g. "Move to setup height"; it doesn't close the confirmation
  onExtra?: () => void;
}

export interface Message {
  text: string;
  tone?: Tone;
}

/** A drawing waiting its turn on the plotter, in Plot's queue (kept by the server). */
export interface QueueItem {
  id: string;
  path: string;
  name: string;
  folder: string; // where it is, for display (e.g. "iCloud Drive/NextDraw Studio/Drawings")
  done: boolean; // every layer to plot has plotted, or ticked by hand
  missing?: boolean; // the file is no longer where it was added from
}
