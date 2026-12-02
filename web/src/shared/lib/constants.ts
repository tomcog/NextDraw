import type { Settings } from "./types";

export const UNITS = 100; // preview drawing units per inch
export const MM = UNITS / 25.4; // preview drawing units per mm

/**
 * The line a pen draws, in mm: its own width, or - for a tip not measured yet - one width every app
 * agrees on. Plot, Studio and Image each had a fallback of their own (Plot the last tip's width,
 * Studio 0.7, Image 0.5), so an unmeasured tip looked three ways on the same drawing.
 */
export const PEN_WIDTH_FALLBACK_MM = 0.5;
export const penWidthOf = (tool: { settings?: { pen_width?: number } } | null | undefined): number =>
  tool?.settings?.pen_width && tool.settings.pen_width > 0 ? tool.settings.pen_width : PEN_WIDTH_FALLBACK_MM;


// The second plotter, an iDraw (server.py has the details): the AxiDraw V3/A3 model's travel and no
// automatic homing. Its tools are its own, and until one is chosen it starts from its own software's
// heights - on the iDraw a lower number is a higher pen.
export const IDRAW_MODEL = 2;

// Matched against the NextDraw Inkscape extension plotting the same drawing on the same machine:
// its output was consistently cleaner, and copying its values across closed the gap. Acceleration is
// the one to be careful with - the driver cubes it into jerk, so 75 is 3.4x the jerk of 50.
// The barrel the plotter and paper are lined up for: the EnerGel's, in mm. The clip centers a pen
// across its width, so a fatter barrel puts the tip half the difference further down the page and a
// thinner one half the difference higher. Tools run from 7.7 to 24.5 mm: -1.9 to +6.5 mm.
const REFERENCE_BARREL_MM = 11.44;

/** How far down the page a tool's tip lands, in mm, compared with the reference pen (negative: higher).
 *  A tool with no barrel width saved gets no correction. */
export const barrelOffsetMm = (barrel: number | undefined) =>
  barrel ? (barrel - REFERENCE_BARREL_MM) / 2 : 0;

export const DEFAULT_SETTINGS: Settings = {
  model: 10, // Bantam Tools NextDraw 2234
  handling: 1,
  speed_pendown: 50,
  speed_penup: 75,
  accel: 50,
  pen_pos_down: 30,
  pen_pos_up: 60,
  pen_setup: 60,
  pen_rate_lower: 12,
  pen_rate_raise: 100,
  copies: 1,
  page_delay: 15,
  reordering: 2,
  join_gap: 0.152, // the NextDraw software's own default, 0.006 in
  auto_rotate: false,
  hiding: false,
  random_start: false,
  return_home: true,
  paper_size: "12x18",
  paper_w: 304.8,
  paper_h: 457.2,
  paper_x: 0,
  paper_y: 0,
  paper_color: "#ffffff",
  units: "in",
};

// Settings saved in a pen preset (must match PRESET_NUMERIC in server.py). Paper isn't included.
export const PRESET_FIELDS = [
  "pen_pos_down", "pen_pos_up", "pen_setup", "pen_width", "pen_rate_lower", "pen_rate_raise", "join_gap",
  "speed_pendown", "speed_penup", "accel", "handling",
] as const satisfies readonly (keyof Settings)[];
// What each is called where it's shown, as on the Drawing tool card.
export const PRESET_FIELD_NAMES: Record<(typeof PRESET_FIELDS)[number], string> = {
  pen_pos_down: "pen down", pen_pos_up: "pen up", pen_setup: "setup height", pen_width: "line width",
  pen_rate_lower: "lowering", pen_rate_raise: "raising", join_gap: "join gap", speed_pendown: "drawing speed",
  speed_penup: "travel speed", accel: "acceleration", handling: "motion",
};

/**
 * What a new drawing starts as, in Studio and in Image alike (Tom, 2026-11-24): a foot square, an
 * inch of margin all round, on white.
 *
 * It is stated here rather than left to whatever was open before. Studio used to keep the artboard
 * and the paper of the drawing before it, and Image kept the paper colour - so a new drawing after
 * an hour on kraft came up beige, which is nobody's starting point.
 */
export const NEW_ARTBOARD = { w: 12, h: 12 };
// No margin to begin with: a margin is set when one is wanted, and until then the artwork has
// the whole artboard to sit in (Tom, 2026-11-25).
export const NEW_MARGIN_IN = 0;
export const NEW_PAPER_COLOR = "#ffffff";

// Width × height in mm, portrait. Shown landscape by default to suit the plotter.
export const PAPER_SIZES: { id: string; name: string; w: number; h: number }[] = [
  { id: "8x10", name: "8 × 10 in", w: 203.2, h: 254 },
  { id: "letter", name: "8.5 × 11 in", w: 215.9, h: 279.4 },
  { id: "9x12", name: "9 × 12 in", w: 228.6, h: 304.8 },
  { id: "11x14", name: "11 × 14 in", w: 279.4, h: 355.6 },
  { id: "11x17", name: "11 × 17 in", w: 279.4, h: 431.8 },
  { id: "12x18", name: "12 × 18 in", w: 304.8, h: 457.2 },
  { id: "14x17", name: "14 × 17 in", w: 355.6, h: 431.8 },
  { id: "18x24", name: "18 × 24 in", w: 457.2, h: 609.6 },
  { id: "24x36", name: "24 × 36 in", w: 609.6, h: 914.4 },
];

/**
 * Which of PAPER_SIZES a width and height in mm are, whichever way round they lie, or "custom" for
 * none of them. The one answer for all three apps: a size's name is only ever a name for these two
 * numbers, worked out from them wherever it is wanted, so what a card says and what is drawn on the
 * canvas cannot disagree (Tom, 2026-12-01). Each app used to keep its own copy of this, and a name
 * that had come from somewhere else - Studio and Image named the paper after the ARTBOARD - was
 * taken at its word by Plot's Layout card while the preview drew the width and height.
 *
 * Loose by a twentieth of a millimetre, so a size written to a file in inches and read back is still
 * itself; no two of the list are within a millimetre of each other.
 */
export function paperSizeIdOf(w: number, h: number): string {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
  const match = PAPER_SIZES.find((p) => (near(p.w, w) && near(p.h, h)) || (near(p.h, w) && near(p.w, h)));
  return match?.id ?? "custom";
}

/**
 * The paper as it goes on the plotter: long edge along X, always (docs/plot.md, Tom, 2026-11-23).
 * Which way the sheet lies isn't offered in Plot, so a width and height from anywhere - the drawing's
 * file, Studio or Image, another Plot page, a typed size - is put that way round. Anything without
 * both numbers is left as it is.
 */
export function longEdgeAcross<T extends { paper_w?: number; paper_h?: number }>(paper: T): T {
  const { paper_w: w, paper_h: h } = paper;
  return w && h && w < h ? { ...paper, paper_w: h, paper_h: w } : paper;
}

// Carriage step sizes per unit, in that unit.
export const STEPS = { mm: [1, 10, 50], in: [0.05, 0.5, 2] } as const;

export const PLOTTING_STATES = ["preparing", "plotting", "stopping", "returning"];
export const BUSY_STATES = [...PLOTTING_STATES, "testing", "moving"];

export const STORAGE = {
  settings: "nextdraw-studio-settings",
  preset: "nextdraw-studio-preset",
  placement: "nextdraw-studio-placement",
  scale: "nextdraw-studio-scale",
  zoom: "nextdraw-studio-zoom",
  layers: "nextdraw-studio-layers",
  penUpMoves: "nextdraw-studio-pen-up-moves",
  hudOffset: "nextdraw-plot-hud-offset",
  hudOpen: "nextdraw-plot-hud-open",
  fileCard: "nextdraw-plot-file-card",
  artboardCard: "nextdraw-plot-artboard-card",
  paperCard: "nextdraw-plot-paper-card",
  penCard: "nextdraw-plot-pen-card",
  queueCard: "nextdraw-plot-queue-card",
  positionCard: "nextdraw-plot-position-card",
  optionsCard: "nextdraw-plot-options-card",
  utilitiesCard: "nextdraw-plot-utilities-card",
};

// The pen for a new or one-off tool, first in every app's Pen menu: the server's, per plotter, with
// EnerGel's settings until they're changed in Plot's HUD (server.py, none_tool).
export const NONE_PEN = "None";
