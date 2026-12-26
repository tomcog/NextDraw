import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@tomcoggia/ui";
import styles from "./App.module.css";
import { isSvgFile, useFileDrop } from "../shared/lib/useFileDrop";
import { api, postJSON } from "../shared/lib/api";
import { barrelOffsetMm, BUSY_STATES, DEFAULT_SETTINGS, IDRAW_MODEL, NONE_PEN, PAPER_SIZES, paperSizeIdOf, penWidthOf, PLOTTING_STATES, PRESET_FIELD_NAMES, PRESET_FIELDS, STEPS, STORAGE, longEdgeAcross } from "../shared/lib/constants";
import { cleanNote, fmtLen, listOf, marginsSaid } from "../shared/lib/format";
import { lightness } from "../shared/lib/color";
import { fitsOnBed, fitsOnPaper, footprint, marginsTimes, marginsTurned, minPlacement, turnedFootprint, type Margins } from "../shared/lib/geometry";
import { parsePlotPaths, type PlotPaths } from "../shared/lib/progressPaths";
import { parsePreview, type Preview } from "../shared/lib/preview";
import { load, save } from "../shared/lib/storage";
import type { ColorBlocks, Confirmation, Estimate, Info, Ink, Layer, PenColor, LayerView, Message, Placement, Preset, QueueItem, Settings, SignatureMarks, Status, Plot, TrimMarks } from "../shared/lib/types";
import { inkHex, isPalettePen, isVarnishLayer, joinLayerName, penNameAt, penNameOf, splitLayerName } from "../shared/lib/ink";
import { Hints } from "../shared/components/controls/Hints";
import { useHistory } from "../shared/lib/useHistory";
import { Header } from "./components/Header";
import { Bed, type Zoom } from "../shared/components/Bed";
import { PaletteEditor } from "./components/PaletteEditor";
import { PickTools, type PickTool } from "./components/PickTools";
import { strokesOfArtwork } from "./lib/pickPaths";
import { HistoryToolbar, SetupToolbar, type View } from "../shared/components/PreviewToolbar";
import { ThemeToggle } from "../shared/components/ThemeToggle";
import { CalibrationSection } from "./components/controls/CalibrationSection";
import { calibrationSheet } from "../shared/lib/calibration/sheet";
import { pairsSheet } from "../shared/lib/calibration/pairs";
import { readCalibration, readingProblems, sheetLayout, type SheetLayout } from "../shared/lib/calibration/read";
import { loadFont, type StrokeFont } from "../shared/lib/drawing/font";
import { fitText } from "../shared/lib/drawing/text";
import { buildSvg, cleanFileName } from "../shared/lib/drawing/svg";
import type { Current } from "../shared/lib/drawing/useDrawingFile";
import { drawingSizes, parseDrawing } from "../shared/lib/drawing/parse";
import { goToApp } from "../shared/lib/apps";
import { FileBrowser, type OpenResult } from "../shared/components/FileBrowser";
import { MachinePanel } from "./components/MachinePanel";
import { Settings as SettingsIcon } from "lucide-react";
import { Section } from "../shared/components/controls/Section";
import controls from "../shared/components/controls/controls.module.css";
import { StatusBanner } from "../shared/components/StatusBanner";
import { UnsavedChangesModal } from "../shared/components/UnsavedChangesModal";
import { AppSwitch } from "../shared/components/AppSwitch";
import { ToolbarSeparator } from "../shared/components/ToolbarSeparator";
import { SettingsHud } from "./components/SettingsHud";
import { PlotSummary } from "./components/PlotSummary";
import { PlotProgress } from "./components/PlotProgress";
import { FileSection } from "../shared/components/controls/FileSection";
import { LayersSection } from "./components/controls/LayersSection";
import { PositionSection, TurnButtons } from "./components/controls/PositionSection";
import { PresetSection } from "./components/controls/PresetSection";
import { PaperSection } from "../shared/components/controls/PaperSection";
import { DEFAULT_TRIM, TrimMarksSection } from "./components/controls/TrimMarksSection";
import { BlocksSection, SignatureSection } from "./components/controls/SignatureSection";
import { againstArtwork, blocksStamp, signatureStamp } from "../shared/lib/drawing/plotStamps";
import { SIGNATURE_FONT } from "../shared/lib/drawing/signature";
import type { Page } from "../shared/lib/drawing/shapes";
import { PanelToolbar, panelIcon } from "../shared/components/PanelToolbar";
import { PenSection } from "./components/controls/PenSection";
import { SpeedSection } from "./components/controls/SpeedSection";
import { PlotOptionsSection } from "./components/controls/PlotOptionsSection";
import { PlotterSection } from "./components/controls/PlotterSection";
import { ActionBar } from "./components/controls/ActionBar";
import { QueueSection } from "./components/controls/QueueSection";
import { DropPathsSection } from "../shared/components/controls/DropPathsSection";
import { DROP_DEFAULT, cleanDropPaths, type DropPaths } from "../shared/lib/drawing/dropPaths";

// The words on a calibration sheet, in the font every sheet so far has been made in.
const SHEET_FONT = "EMSOsmotron";

// Settings that change what the NextDraw software's dry run reports.
const ESTIMATE_KEYS: (keyof Settings)[] = [
  "model", "handling", "speed_pendown", "speed_penup", "accel", "pen_pos_down", "pen_pos_up",
  "pen_rate_lower", "pen_rate_raise", "copies", "page_delay", "reordering", "auto_rotate", "hiding", "random_start",
  "join_gap",  // joining paths changes both the pen lifts and the time, so the estimate has to rerun
];

// Pen and Speed settings belong to a future "Create new preset" mode; hidden until that's designed.
// The active drawing-tool preset still supplies these values.
const SHOW_PEN_AND_SPEED = false;

// Only one plotter (a NextDraw 2234), so the model picker is hidden; DEFAULT_SETTINGS.model is set to it.
const SHOW_PLOTTER_MODEL = false;

const isBusy = (s: Status | null) => Boolean(s && BUSY_STATES.includes(s.state));

// The tools are shared by both plotters, but each is set up on one: Plot lists the connected one's only.
const PLOTTER_PRESETS = "/api/presets?plotter=connected";

// The settings and tool every open Plot page shows, as the server keeps them.
type SharedSettings = { settings: Partial<Settings> | null; preset: string | null; version: string | null };

// JSON with its keys in order, so the same settings always read the same however they were put together.
const sortedJSON = (value: unknown): string =>
  JSON.stringify(value, (_key, v) => (v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
    : v));

function loadActivePreset(): string | null {
  const parsed = load<string>(STORAGE.preset);
  if (parsed) return parsed;
  try {
    return localStorage.getItem(STORAGE.preset); // older pages stored the bare name
  } catch {
    return null;
  }
}

export default function App() {
  const [info, setInfo] = useState<Info | null>(null);
  const [settings, setSettings] = useState<Settings>(() => longEdgeAcross({ ...DEFAULT_SETTINGS, ...(load<Partial<Settings>>(STORAGE.settings) ?? {}) }));
  const [presets, setPresets] = useState<Preset[]>([]);
  const [activePreset, setActivePreset] = useState<string | null>(loadActivePreset);
  const [fileName, setFileName] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);

  /* ---------- Layers ---------- */

  // Renames and order, by layer id. They're saved into the file automatically (see Auto-save).
  // Layers come with the fast artwork and again with each estimate; whichever arrived last.
  const [drawingLayers, setDrawingLayers] = useState<Layer[] | null>(null);
  const fileLayers = drawingLayers;
  // Which layers Plot is holding back, by id. Plot's own decision about today's plot, kept in its own
  // metadata block - the drawing's layers belong to Studio and Plot never edits them.
  const [hiddenLayers, setHiddenLayers] = useState<string[]>([]);
  // A layer named after one of its tool's pens is SHOWN in that pen's color, so editing a palette
  // updates the preview. Display only: the color in the file stays whatever Studio put there.
  const [penColors, setPenColors] = useState<Record<string, string>>({});
  // The order to plot the layers in, bottom first, when it isn't the drawing's own. Which ink goes
  // down before which is a plotting decision, so it's kept in Plot's block and the file keeps its
  // order - the same bargain as the ink colors below.
  const [plotOrder, setPlotOrder] = useState<string[] | null>(null);
  // The ink a layer is being plotted in today, when the operator has chosen one. Swapping a pen to
  // see how the drawing looks in it is a decision about this plot, so it's kept in Plot's own block
  // and the drawing's colors are left alone - which is what lets "the drawing's own" put it back.
  const [inkColors, setInkColors] = useState<Record<string, Ink>>({});
  // What Plot calls a layer, when that isn't what the drawing calls it. Choosing an ink renames the
  // layer to that ink: the name is how you know which pen to put in the holder, so a layer called
  // "Sky Blue" going down in Marigold is a trap at the moment it matters most. It lives in Plot's own
  // block - the same bargain as the ink and the order above - because the drawing's layer names are
  // Studio's, and <nds:design> maps shapes to layers BY NAME: renaming one in the file would leave
  // Studio unable to find the shapes on it.
  // Layers linked to print together, as groups of ids: layers going down in the same pen, plotted in
  // one pass rather than one after another with the same pen put back in. Plot's decision, kept in its
  // own block like the inks. A link only holds while its layers really are the same pen of the same
  // tool - see `linksOf` - so a stale one is ignored rather than plotting two inks at once.
  const [layerLinks, setLayerLinks] = useState<string[][]>([]);
  // Hatch spacings found while plotting, by layer id, in mm on paper: an ink that wants its Studio
  // fills closer together or further apart than the drawing has them. Plot regenerates the fills at
  // this spacing for the preview and the plot; the drawing's own fills are left as Studio made them.
  const [hatchSpacing, setHatchSpacing] = useState<Record<string, number>>({});
  // Skip tiny paths: leave out of the plot every path whose longest side is under this (mm on paper),
  // marks so small the pen would only dab a dot. Chosen per drawing and saved in it; null when off.
  const [skipTiny, setSkipTiny] = useState<number | null>(null);
  // Drop paths (dropPaths.ts): some of the paths left out of the plot, the drawing keeping them all.
  // Saved into the drawing like the rest of Plot's choices, and set in Studio too. Off, the numbers
  // are kept for turning it on again. The counts are the preview's.
  const [drop, setDrop] = useState<{ on: boolean; rule: DropPaths }>({ on: false, rule: DROP_DEFAULT });
  const dropSent: DropPaths | null = drop.on ? drop.rule : null;
  const [dropCounts, setDropCounts] = useState<{ dropped: number; counted: number } | null>(null);
  // The one layer chosen to print (the green printer in the Layers card). None until the operator picks one.
  const [printLayer, setPrintLayer] = useState<string | null>(null);
  /**
   * Undo. The history itself is built further down, once everything it watches exists; this is how
   * the handlers above and below it ask for a snapshot. A ref because useHistory's `record` is a new
   * function on every render - it closes over the state it would save - and the handlers must not
   * have to be rebuilt with it.
   *
   * Called BEFORE the change, never during one: a drag records once, as it starts.
   */
  const recordRef = useRef<() => void>(() => {});
  const record = () => recordRef.current();
  const clearHistoryRef = useRef<() => void>(() => {});
  // The drawing's layers as they are in the file - name, order and color all Studio's. Plot adds only
  // its own two things: whether it is holding the layer back today, and the pen color to show it in.
  // A tool's pens by name, and the tool a layer is drawn with. The drawing-tool card has richer
  // versions of both further down; these are what the layer views need before it exists.
  const paletteOfTool = useCallback(
    (tool: string) => presets.find((p) => p.name === tool)?.palette ?? [],
    [presets],
  );
  const toolOfLayer = useCallback(
    (_id: string) => activePreset ?? "",
    [activePreset],
  );
  const layerViews: LayerView[] = useMemo(() => {
    if (!fileLayers) return [];
    // A saved order only applies while it's still this drawing's layers; otherwise the file's own
    // order stands, rather than half an order applied to a drawing that has changed underneath it.
    const fits = plotOrder
      && plotOrder.length === fileLayers.length
      && new Set(plotOrder).size === fileLayers.length
      && plotOrder.every((id) => fileLayers.some((l) => l.id === id));
    const ordered = fits ? plotOrder!.map((id) => fileLayers.find((l) => l.id === id)!) : fileLayers;
    const views = ordered.map((layer) => {
      const palette = paletteOfTool(toolOfLayer(layer.id));
      // The colour this layer is going down in: an ink chosen for today, else the pen its name calls
      // for, else the colour the drawing was made in.
      const color = inkHex(inkColors[layer.id], palette, paletteOfTool) || penColors[layer.id] || layer.color;
      // The pen that draws that colour - which is the pen to put in the holder. The drawing's name
      // is Studio's to set and the file keeps it; a layer given another pen here is shown under
      // that pen's name, with the label Studio gave it kept after it, as Studio renames a layer given
      // a pen: "Black - Crop marks" in Red reads "Red - Crop marks", and "13-date" in Turquoise reads
      // "Turquoise". Worked out from the ink chosen rather than stored.
      const pen = penNameAt(color, palette);
      const skipped = layer.name.startsWith("%");
      const tool = toolOfLayer(layer.id);
      const inkPen = penNameOf(inkColors[layer.id], palette);
      const own = splitLayerName(layer.name, palette);
      const name = inkPen ? joinLayerName(inkPen, own.pen ? own.label.trim() : "") : layer.name;
      return {
        ...layer,
        name,
        pen,
        color,
        inkPen,
        // Judged by the name the row shows: that is what you load a pen by.
        inPalette: isPalettePen(name, color, palette),
        penKey: pen && tool && !skipped ? `${tool}/${pen}` : null,
        // What the drawing itself says, so a swapped ink can be told from the planned one and undone.
        ownColor: penColors[layer.id] || layer.color,
        hidden: hiddenLayers.includes(layer.id) || layer.hidden,
        skipped,
      };
    });
    // Two layers given the same pen would read alike: the later ones are numbered on, "Black 2", the
    // way Studio names a second layer in a pen - which still reads as that pen.
    const taken = new Set(views.filter((v) => !v.inkPen).map((v) => v.name));
    for (const v of views) {
      if (!v.inkPen) continue;
      let name = v.name;
      for (let n = 2; taken.has(name); n++) name = `${v.name} ${n}`;
      taken.add(name);
      v.name = name;
    }
    return views;
  }, [fileLayers, hiddenLayers, penColors, inkColors, plotOrder, paletteOfTool, toolOfLayer]);
  // Lightest at the bottom: layer 1 is plotted first and everything darker goes over it, which is how
  // the inks build on paper. Layers whose color can't be read stay at the bottom, under the ones that
  // can; ties keep the order they already had.
  const sortLayersByLightness = () => {
    record();
    const ranked = layerViews.map((l, i) => ({ id: l.id, i, light: lightness(l.color) }));
    ranked.sort((a, b) => {
      if (a.light === null || b.light === null) {
        return a.light === null && b.light === null ? a.i - b.i : a.light === null ? -1 : 1;
      }
      return b.light - a.light || a.i - b.i;
    });
    setPlotOrder(ranked.map((r) => r.id));
  };
  // Picking a pen shows the layer in that ink. Picking "the drawing's own" hands it back.
  //
  // A pen is recorded as the pen it is - its tool and its name - so the layer keeps following it as
  // the palette is edited. Only the system colour picker, which belongs to no pen, records a colour.
  const colorLayer = (id: string, pick: { pen: PenColor } | { hex: string } | null) =>
    setInkColors((all) => {
      if (!pick) {
        const { [id]: _gone, ...rest } = all;
        return rest;
      }
      if (!("pen" in pick)) return { ...all, [id]: pick.hex };
      const tool = active?.name;
      // No tool to name the pen against (presets never loaded): the colour still stands on its own.
      return { ...all, [id]: tool ? { tool, pen: pick.pen.name, hex: pick.pen.color } : pick.pen.color };
    });
  // Choosing an ink changes the drawing itself, so Studio and Image show it too: the layer takes the
  // pen's name - its label kept after it, numbered on when another layer has that name already, as the
  // card shows it - and its color. A color from the system picker belongs to no pen, and changes only
  // the color. "The drawing's own" hands back a layer given an ink in Plot's block, from before inks
  // went into the drawing; the drawing's own colors are the drawing now.
  const colorAndNameLayer = (id: string, pick: { pen: PenColor } | { hex: string } | null) => {
    record();
    const layer = fileLayers?.find((l) => l.id === id);
    if (!pick || !layer) colorLayer(id, pick);
    else {
      let name: string | undefined;
      if ("pen" in pick) {
        const own = splitLayerName(layer.name, paletteOfTool(toolOfLayer(id)));
        const wanted = joinLayerName(pick.pen.name, own.pen ? own.label.trim() : "");
        const taken = new Set(layerViews.filter((l) => l.id !== id).map((l) => l.name));
        name = wanted;
        for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`;
      }
      const color = "pen" in pick ? pick.pen.color : pick.hex;
      void inkLayer({ id, ...(name && name !== layer.name ? { name } : {}), color }).then((res) => {
        if (res) colorLayer(id, null); // the drawing has it now: nothing left for Plot's block to say
      });
    }
    // A new ink is a different pen, so the layer leaves whatever it was linked with. Left in place, the
    // link would come back to life if the ink were ever swapped back, which nobody would expect.
    setLayerLinks((groups) => groups.map((g) => g.filter((i) => i !== id)).filter((g) => g.length > 1));
  };
  // The layers each layer prints together with (itself not included), in plot order. Only the members
  // of its group that go down in the very same pen of the same tool count: a palette edit or a tool
  // change can make two linked layers different inks, and those must never go down in one pass.
  const linksOf = useMemo(() => {
    const byId = new Map(layerViews.map((l) => [l.id, l]));
    const partners = new Map<string, string[]>();
    for (const group of layerLinks) {
      for (const id of group) {
        const key = byId.get(id)?.penKey;
        if (!key) continue;
        const same = layerViews.filter((l) => l.id !== id && l.penKey === key && group.includes(l.id)).map((l) => l.id);
        if (same.length) partners.set(id, same);
      }
    }
    return partners;
  }, [layerViews, layerLinks]);
  // Link a layer with others in its pen, merging whatever any of them is already linked with. Linked
  // layers are one step of the plot, so they're gathered in the order too: the others move to sit
  // directly below this one - the link is made from the uppermost of them - which is also what lets
  // the Layers card draw them as one block.
  const linkLayers = (id: string, others: string[]) => {
    record();
    setLayerLinks((groups) => {
      const members = [id, ...others];
      const joined = groups.filter((g) => g.some((i) => members.includes(i))).flat();
      const rest = groups.filter((g) => !g.some((i) => members.includes(i)));
      return [...rest, [...new Set([...joined, ...members])]];
    });
    const order = layerViews.map((l) => l.id);
    const moving = order.filter((i) => others.includes(i));
    const kept = order.filter((i) => !others.includes(i));
    const at = kept.indexOf(id);
    const next = [...kept.slice(0, at), ...moving, ...kept.slice(at)];
    if (next.join("|") !== order.join("|")) setPlotOrder(next);
  };
  // A hatch spacing for the layers being plotted, found while plotting. Setting it back to the
  // drawing's own spacing drops the override, so the file carries nothing that says nothing.
  const setLayersHatch = (ids: string[], mm: number) => {
    record();
    setHatchSpacing((all) => {
      const next = { ...all };
      for (const id of ids) {
        const own = layerViews.find((l) => l.id === id)?.fill_spacing;
        if (own == null) continue;
        if (Math.abs(mm - own) < 1e-9) delete next[id];
        else next[id] = mm;
      }
      return next;
    });
  };
  // Undo a link: every layer of the group goes back to plotting on its own, where it now stands.
  const unlinkLayers = (id: string) => {
    record();
    setLayerLinks((groups) => groups.filter((g) => !g.includes(id)));
  };
  // Forget which layers have been plotted. The marks are the page's note to itself about what is
  // already on the paper; the paper changes without the app hearing about it.
  const resetPrinted = () => {
    api("/api/printed", { method: "DELETE" })
      .then(() => setStatus((s) => (s ? { ...s, printed_layers: [] } : s)))
      .catch(() => setLocalMessage({ text: "Couldn't clear the printed marks.", tone: "error" }));
  };
  // A hidden layer isn't shown or plotted, so it can't stay the layer chosen to print.
  const setLayerVisible = (id: string, visible: boolean) => {
    record();
    setHiddenLayers((list) => (visible ? list.filter((i) => i !== id) : [...list, id]));
    if (!visible && printLayer === id) setPrintLayer(null);
  };
  // Drawings with more than one layer plot one layer at a time: the one picked in the Layers card.
  const printTarget = layerViews.find((l) => l.id === printLayer && !l.hidden) ?? null;
  // A layer whose name starts with % is never drawn, so it doesn't make this a drawing with a choice
  // to make: a hatch fill with its outline turned off leaves its source shape on one of those, and
  // asking which layer to plot when only one of them can be would be asking about nothing.
  const plottableLayers = layerViews.filter((l) => !l.skipped);
  const needsLayerChoice = plottableLayers.length > 1 && !printTarget;
  // A drawing with one plottable layer plots whole, and a layer hidden here is only hidden in Plot's
  // own metadata - the plotter would still draw it. So with nothing shown there is nothing to plot.
  const nothingShown = plottableLayers.length > 0 && plottableLayers.every((l) => l.hidden);
  const plotLayerId = plottableLayers.length > 1 ? printTarget?.id ?? null : null;
  // Everything that goes down in this plot: the chosen layer and the shown layers linked with it, in
  // plot order. The chosen layer comes first - its tool is the one in the holder.
  const printIds = useMemo(() => {
    if (!printTarget) return [];
    const linked = new Set(linksOf.get(printTarget.id) ?? []);
    return [printTarget.id, ...layerViews.filter((l) => linked.has(l.id) && !l.hidden).map((l) => l.id)];
  }, [printTarget, linksOf, layerViews]);
  const plotLayerIds = plotLayerId ? printIds : null;
  // The number the Layers card shows against a layer: the list runs bottom-last, and layer by layer the
  // hidden ones leave it, so the number is read off the same rows rather than off the drawing.
  const layerNumber = (id: string) =>
    [...layerViews].reverse().filter((l) => layerMode === "preview" || !l.hidden).findIndex((l) => l.id === id) + 1;
  // Whole drawing ("preview" in code): arrange the drawing - every shown layer in its color, show/hide and reorder layers.
  // Layer by layer ("work" in code): only the layer chosen to print is drawn; layers hidden in the whole drawing leave the list.
  // Drawings always open showing the whole drawing.
  const [layerMode, setLayerMode] = useState<"preview" | "work">("preview");
  const layerLooks = useMemo(
    () => (layerViews.length
      ? Object.fromEntries(layerViews.map((l) => [l.id, {
        color: l.color,
        skipped: l.skipped,
        hidden: layerMode === "work" ? !printIds.includes(l.id) : l.hidden,
      }]))
      : null),
    [layerViews, layerMode, printIds],
  );
  // Layer ids bottom-first, so the preview stacks them the way the plot draws them.
  const layerOrder = useMemo(() => layerViews.map((l) => l.id), [layerViews]);
  // The drawing itself, straight from the file (instant), and the plot simulation's picture with pen
  // paths (seconds on a big drawing). The whole drawing shows the drawing; layer by layer and drawings without
  // layers show the simulation once it's ready.
  const [artPreview, setArtPreview] = useState<Preview | null>(null);
  const [simPreview, setSimPreview] = useState<Preview | null>(null);
  const layered = (drawingLayers?.length ?? 0) > 1;
  /**
   * Pick paths (pickPaths.ts): the paths picked on the preview are all the next plot draws. Offered
   * where it's clear which layer is being plotted: layer by layer with one chosen, or a drawing with
   * only one. The pick is this page's alone, never saved, and belongs to the lines it was made on -
   * `scope` is their key from the server and the layers going down, so another drawing, an edit,
   * another hatch spacing or another layer leaves it behind.
   */
  const [pickTool, setPickTool] = useState<PickTool | null>(null);
  const [strokeKey, setStrokeKey] = useState<string | null>(null);
  const [pick, setPick] = useState<{ scope: string; paths: string[] }>({ scope: "", paths: [] });
  const pickLayers = plotLayerIds ?? (layerViews.length ? plottableLayers.filter((l) => !l.hidden).map((l) => l.id) : null);
  const canPick = Boolean(strokeKey && artPreview) && !needsLayerChoice && !nothingShown
    && (plottableLayers.length <= 1 || layerMode === "work");
  const pickScope = canPick && pickTool ? `${strokeKey}|${pickLayers?.join("|") ?? ""}` : "";
  const picked = useMemo(() => (pickScope && pick.scope === pickScope ? pick.paths : []), [pick, pickScope]);
  // Left behind for good, too: coming back to the layer doesn't bring an old pick with it.
  useEffect(() => setPick((was) => (was.paths.length && was.scope !== pickScope ? { scope: "", paths: [] } : was)), [pickScope]);
  const onlyPaths = picked.length ? { key: strokeKey!, paths: picked.map(Number) } : null;
  const pickStrokes = useMemo(
    () => (pickScope && artPreview ? strokesOfArtwork(artPreview.node, artPreview.widthIn, artPreview.heightIn, pickLayers) : []),
    [pickScope, artPreview], // eslint-disable-line react-hooks/exhaustive-deps -- the scope names the layers
  );
  // While picking, the drawing itself: the simulation's pen paths are joined and in plotting order.
  const preview = pickScope || (layered && layerMode === "preview") ? artPreview : simPreview ?? artPreview;
  const setPreview = (p: Preview | null) => {
    setArtPreview(p);
    setSimPreview(p);
    setStrokeKey(null);
  };
  const [placement, setPlacementState] = useState<Placement>({ x: 0, y: 0 });
  const [scale, setScaleState] = useState(100); // percent; per drawing, 100 for every new file
  const [rotation, setRotation] = useState(0); // quarter turns clockwise, in degrees; per drawing
  const [status, setStatus] = useState<Status | null>(null);
  // When the chosen layer finishes plotting, let go of it so its row shows the printed mark. Picking
  // it again (clicking the printed icon) makes it the layer to print once more, to reprint it.
  const printedKey = (status?.printed_layers ?? []).join("|");
  const seenPrinted = useRef<string>(printedKey);
  useEffect(() => {
    const before = new Set(seenPrinted.current.split("|"));
    seenPrinted.current = printedKey;
    if (printLayer && printedKey.split("|").includes(printLayer) && !before.has(printLayer)) setPrintLayer(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printedKey]);

  const [lostContact, setLostContact] = useState(false);
  // Nothing plots without a plotter on the USB, so the Plot button waits for one the same way it
  // waits for a layer to be chosen. Losing the server counts too: the plot would have nowhere to go.
  // Two plotters plugged into one Mac can't be told which is which by the NextDraw software, so then
  // neither is ready.
  const severalPlotters = (status?.plotters ?? 0) > 1;
  const plotterReady = Boolean(status?.plotter_found) && !severalPlotters && !lostContact;
  const [localMessage, setLocalMessage] = useState<Message | null>(null);
  const [machineError, setMachineError] = useState<string | null>(null);
  const [lastAction, setLastAction] = useState<"plot" | "manual" | null>(null);
  const [stepIndex, setStepIndex] = useState(1);
  // The dashed pen-up travel lines on the preview are off unless turned on under Utilities.
  const [showPenUp, setShowPenUp] = useState(() => load<boolean>(STORAGE.penUpMoves) ?? false);
  useEffect(() => save(STORAGE.penUpMoves, showPenUp), [showPenUp]);
  // How the preview draws the drawing: Outline, every path a thin line - what can be afforded whatever
  // the file, so a drawing always opens in it - or Preview, the ink at each tool's width, which is
  // asked for. The same choice Studio offers, from the same bar; Progress is Plot's alone.
  const [view, setView] = useState<View>("outline");
  // The tool's settings over the preview are for setting a tool up, not for plotting with one, so
  // they're hidden until asked for from the Drawing tool card - and stay asked for until put away.
  const [hudOpen, setHudOpen] = useState(() => load<boolean>(STORAGE.hudOpen) ?? false);
  useEffect(() => save(STORAGE.hudOpen, hudOpen), [hudOpen]);
  // Which of the rail's cards are out, from the toolbar at the left, as in Photo and Studio.
  const [fileCard, setFileCard] = useState(() => load<boolean>(STORAGE.fileCard) ?? true);
  useEffect(() => save(STORAGE.fileCard, fileCard), [fileCard]);
  const [artboardCard, setArtboardCard] = useState(() => load<boolean>(STORAGE.artboardCard) ?? true);
  useEffect(() => save(STORAGE.artboardCard, artboardCard), [artboardCard]);
  const [penCard, setPenCard] = useState(() => load<boolean>(STORAGE.penCard) ?? true);
  useEffect(() => save(STORAGE.penCard, penCard), [penCard]);
  const [queueCard, setQueueCard] = useState(() => load<boolean>(STORAGE.queueCard) ?? false);
  useEffect(() => save(STORAGE.queueCard, queueCard), [queueCard]);
  // The trim marks this print is plotted with, kept in Plot's own block in the drawing: two lengths
  // and a pen, never geometry. The server draws them round the artboard in the copy it plots and
  // previews, and reports how far the page grew for them - the marks stand outside the artboard, so
  // the plot starts that much before where the artboard goes.
  const [trimMarks, setTrimMarks] = useState<TrimMarks | null>(null);
  // And the two Plot adds as the last step before plotting: a block of each ink that goes down, and
  // the signature. Where they go is kept here; what they look like is made in the page below.
  const [blocks, setBlocks] = useState<ColorBlocks | null>(null);
  const [signature, setSignature] = useState<SignatureMarks | null>(null);
  const [signatureFont, setSignatureFont] = useState<StrokeFont | null>(null);
  const [padMm, setPadMm] = useState({ x: 0, y: 0 });
  const padOf = (pair?: [number, number]) => ({ x: pair?.[0] ?? 0, y: pair?.[1] ?? 0 });

  /**
   * What Plot is adding to this print, geometry and all: sent with every preview, estimate and plot,
   * the way the scale and the turn are, and never written into the drawing. The blocks are made from
   * the layers as they stand right now - the ones that go down in this print, in the order they go -
   * so they cannot say anything the print doesn't.
   */
  const plotExtras = useMemo(() => {
    const shown = layerViews.filter((l) => !l.hidden && !l.skipped);
    const madeBlocks = blocks && blocksStamp(shown, paletteOfTool(activePreset ?? ""));
    const madeSignature = signature && signatureFont && signatureStamp(new Date().getFullYear(), signatureFont);
    return {
      ...(trimMarks ? { trim: trimMarks } : {}),
      ...(blocks && madeBlocks ? { blocks: { ...blocks, ...madeBlocks } } : {}),
      ...(signature && madeSignature ? { signature: { ...signature, ...madeSignature } } : {}),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimMarks, blocks, signature, signatureFont, layerViews, activePreset, paletteOfTool]);
  // The Plotter’s marks card: Plot's alone - the trim marks, the color blocks and the signature are
  // all added when the drawing is plotted, and none of them is in the file. One card rather than two
  // (Tom, 2026-11-24): they are put on together, they move with the artwork, and they are the three
  // things that grow the box you position on the paper. Someone who had either of the old cards open
  // gets the new one open.
  const [marksCard, setMarksCard] = useState(() =>
    load<boolean>("plot-marks-card") ?? (load<boolean>("plot-trim-card") || load<boolean>("plot-signature-card") || false));
  useEffect(() => save("plot-marks-card", marksCard), [marksCard]);
  const [dropCard, setDropCard] = useState(() => load<boolean>("plot-drop-card") ?? false);
  useEffect(() => save("plot-drop-card", dropCard), [dropCard]);
  // What is set less often - where the drawing sits, how it's plotted, the pen and carriage by hand -
  // a card each, from a toolbar of their own at the foot of the others. Put away until wanted.
  const [optionsCard, setOptionsCard] = useState(() => load<boolean>(STORAGE.optionsCard) ?? false);
  useEffect(() => save(STORAGE.optionsCard, optionsCard), [optionsCard]);
  const [utilitiesCard, setUtilitiesCard] = useState(() => load<boolean>(STORAGE.utilitiesCard) ?? false);
  useEffect(() => save(STORAGE.utilitiesCard, utilitiesCard), [utilitiesCard]);
  // "drawing" was a zoom here until 2026-11-25; a Mac that had it last lands on the artboard.
  const [zoomChoice, setZoomChoice] = useState<Zoom>(() => {
    const kept = load<Zoom>(STORAGE.zoom);
    return kept === "drawing" ? "artboard" : kept ?? "plotter";
  });
  // The loupe over the preview, for a close look at the lines. Put away each time the page opens.
  const [loupe, setLoupe] = useState(false);
  useEffect(() => save(STORAGE.zoom, zoomChoice), [zoomChoice]);

  // Refs let the polling loop see current values without restarting.
  const refs = useRef({ fileName, status, lastAction, settings, scale, presets, plotLayerIds, rotation, hatchSpacing, plotExtras: {} as Record<string, unknown>, readRequested: false, plotSettings: settings, skipTiny: null as number | null, dropPaths: null as DropPaths | null, onlyPaths: null as { key: string; paths: number[] } | null, activePreset, opened: undefined as string | null | undefined, edited: undefined as string | null | undefined,
    // Following the other open pages: the last shared-settings version and drawing save this page has
    // taken up, and whether it has changes of its own not yet sent.
    settingsVersion: undefined as string | null | undefined, settingsUnsent: false,
    drawingSaved: undefined as string | null | undefined, unsaved: false,
    // A tool's edited values are on their way to the presets file (see setToolValues).
    toolSavePending: false,
    // The queue: the version this page shows, and whether it has a change of its own on the way.
    queueVersion: undefined as string | null | undefined, queueUnsent: false });
  refs.current.rotation = rotation;
  refs.current.hatchSpacing = hatchSpacing;
  refs.current.plotExtras = plotExtras;

  refs.current.skipTiny = skipTiny;
  refs.current.dropPaths = dropSent;
  refs.current.onlyPaths = onlyPaths;
  refs.current.plotLayerIds = plotLayerIds;
  refs.current.presets = presets;
  refs.current.activePreset = activePreset;
  refs.current.fileName = fileName;
  refs.current.status = status;
  refs.current.lastAction = lastAction;
  refs.current.settings = settings;
  refs.current.scale = scale;
  const estimateSeq = useRef(0);

  const busy = isBusy(status);
  const plotting = Boolean(status && PLOTTING_STATES.includes(status.state));

  // The iDraw is told apart by the server; its travel is the A3 model's, under its own name.
  const onIdraw = status?.plotter === "idraw";
  const listedModel = info?.models.find((m) => m.id === (onIdraw ? IDRAW_MODEL : settings.model)) ?? info?.models[0];
  const model = onIdraw && listedModel ? { ...listedModel, name: "iDraw" } : listedModel;
  const fp = footprint(preview, settings, placement, padMm);
  // Whether the turn on the sheet was set by hand (turnArtboard), which Plot's own turn never undoes.
  const turnedByHand = useRef(false);
  const onBed = fitsOnBed(fp, model);
  const onPaper = fitsOnPaper(fp, settings);
  /**
   * Plot's own turn (Tom, 2026-11-23, docs/plot.md): a piece that doesn't fit the sheet as it lies,
   * but would fit turned, is turned. Only then - a piece that fits is left as it is, whatever shape
   * the sheet is - and never over a turn set by hand, which stands even when it doesn't fit.
   *
   * It can only turn a drawing that hasn't been turned yet, so it runs once per drawing and settles:
   * the artwork comes back turned, the footprint follows, and the test passes.
   */
  useEffect(() => {
    if (turnedByHand.current || rotation !== 0 || !fp || (onBed && onPaper)) return;
    const turned = turnedFootprint(fp);
    if (fitsOnBed(turned, model) && fitsOnPaper(turned, settings)) setRotation(90);
  }, [fp, onBed, onPaper, rotation, model, settings]);
  // Fall back to the whole plotter when there's no drawing (or paper) to zoom to.
  const zoom: Zoom = zoomChoice === "drawing" && !fp ? "plotter" : zoomChoice === "paper" && !(settings.paper_w > 0 && settings.paper_h > 0) ? "plotter" : zoomChoice;

  /* ---------- Settings ---------- */

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => save(STORAGE.settings, settings), [settings]);
  useEffect(() => save(STORAGE.preset, activePreset), [activePreset]);

  // The settings and the tool are kept on the server, so every open Plot page - odin's own screen and
  // any other device's - shows the same ones: a change on one is sent there, and the others take it up
  // on their next status poll. This browser's own copy above is only what the page starts from when the
  // server has none yet. A page sends only what was changed on it, never everything it holds: a page
  // that has fallen behind (an iPad tab that slept, a tab left open on the other Mac) would otherwise
  // put its old values back over everyone's the moment anything at all changed on it.
  const [sharedReady, setSharedReady] = useState(false);
  const sharedKey = sortedJSON({ settings, preset: activePreset });
  const syncedKey = useRef<string | null>(null); // what the server holds, as far as this page knows
  const synced = useRef<{ settings: Settings; preset: string | null } | null>(null); // the same, as values
  refs.current.settingsUnsent = sharedReady && sharedKey !== syncedKey.current;
  const takeShared = useCallback((shared: SharedSettings) => {
    // Long edge across, whatever another page or an older version left there.
    const next = longEdgeAcross({ ...DEFAULT_SETTINGS, ...shared.settings });
    syncedKey.current = sortedJSON({ settings: next, preset: shared.preset });
    synced.current = { settings: next, preset: shared.preset };
    refs.current.settingsVersion = shared.version;
    refs.current.settings = next;
    refs.current.activePreset = shared.preset;
    setSettings(next);
    setActivePreset(shared.preset);
  }, []);
  useEffect(() => {
    if (!sharedReady || sharedKey === syncedKey.current) return;
    const before = synced.current;
    const changes = Object.fromEntries(Object.entries(settings).filter(([k, v]) => !before || sortedJSON(before.settings[k as keyof Settings]) !== sortedJSON(v)));
    const body = { changes, ...(!before || before.preset !== activePreset ? { preset: activePreset } : {}) };
    const sent = { settings, preset: activePreset };
    const timer = window.setTimeout(() => {
      postJSON<{ version: string }>("/api/plot-settings", body, "PUT")
        .then(() => {
          syncedKey.current = sharedKey;
          synced.current = sent;
          // Not taken as this page's version: the server's settings are now these changes over what
          // the other pages sent, so the next status poll reads them back and the page shows the whole.
        })
        .catch(() => { /* the next change sends them again */ });
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedKey, sharedReady]);

  // The drawing's page may start before home by its empty margin, never so far that its lines would.
  const minPlace = minPlacement(fp);
  const minPlaceRef = useRef(minPlace);
  minPlaceRef.current = minPlace;
  // A drag reports every move with persist false, and once more - true - when the pointer goes up.
  // So the snapshot is taken as the drag STARTS, and the end of it records nothing; anything else
  // (a number typed, the align picker, a reset) is one change of its own.
  const dragging = useRef(false);
  const setPlacement = useCallback((p: Placement, persist = true) => {
    if (!persist) {
      if (!dragging.current) {
        dragging.current = true;
        recordRef.current();
      }
    } else if (dragging.current) dragging.current = false;
    else recordRef.current();
    const min = minPlaceRef.current;
    const next = { x: Math.max(min.x, p.x), y: Math.max(min.y, p.y) };
    setPlacementState(next);
  }, []);

  /**
   * A quarter turn of the artboard on the sheet. Placement only: the drawing is not touched - the
   * turn rides with the plot and with the artwork the server renders for the preview, which comes
   * back turned, so the footprint and the fit checks follow it on their own.
   *
   * A turn set here is the user's and stands: Plot's own turn (below) leaves it alone from then on,
   * even if the piece no longer fits.
   */
  const turnArtboard = (dir: 1 | -1) => {
    record();
    turnedByHand.current = true;
    setRotation((was) => (((was + dir * 90) % 360) + 360) % 360);
  };

  // A layer given another ink, written into the drawing (see colorAndNameLayer).
  const inkLayer = async (change: { id: string; name?: string; color: string }) => {
    if (busy) return null;
    try {
      const res = await postJSON<{ edited?: string }>("/api/current/layer", change);
      if (res.edited) {
        refs.current.edited = res.edited; // our own change: nothing for the poll to catch up on
        setDrawingVersion((v) => v + 1);
      }
      return res;
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
      return null;
    }
  };

  /**
   * Undo and redo over Plot's own choices, the shared history every app uses (useHistory): whole
   * snapshots rather than a list of changes, since there is little to copy and a replayed change
   * cannot go wrong.
   *
   * What a snapshot holds is everything Plot decides about THIS print - where it goes on the sheet,
   * the turn, which layers go down and in what ink and order, the hatch spacing, and the marks, the
   * blocks and the signature. Not the paper, the pen or the plotter settings: those are the machine
   * in front of you rather than this drawing, and are shared with the other pages besides.
   *
   * `inks` is the odd one. Choosing an ink in Plot is written into the DRAWING - the layer takes the
   * pen's name and colour, so Studio and Image show it too - so putting one back is a change to the
   * file, not just to what the card shows. The snapshot keeps each layer's name and colour as the
   * file had them, and restoring sends back only the layers that actually differ.
   */
  const snapshot = useMemo(() => ({
    placement, rotation, inkColors, plotOrder, hiddenLayers, layerLinks, hatchSpacing, skipTiny, drop,
    trimMarks, blocks, signature,
    inks: drawingLayers?.map((l) => ({ id: l.id, name: l.name, color: l.color })) ?? null,
  }), [placement, rotation, inkColors, plotOrder, hiddenLayers, layerLinks, hatchSpacing, skipTiny, drop,
    trimMarks, blocks, signature, drawingLayers]);
  type Snapshot = typeof snapshot;
  // Read inside restore, which is made once: the drawing's layers as they stand, and the call that
  // writes an ink into the file.
  const drawnRef = useRef(drawingLayers);
  drawnRef.current = drawingLayers;
  const inkLayerRef = useRef(inkLayer);
  inkLayerRef.current = inkLayer;
  const restore = useCallback((was: Snapshot) => {
    setPlacementState(was.placement);
    // A turn put back by hand is still a turn by hand: Plot's own turn must not undo the undo.
    turnedByHand.current = true;
    setRotation(was.rotation);
    setInkColors(was.inkColors);
    setPlotOrder(was.plotOrder);
    setHiddenLayers(was.hiddenLayers);
    setLayerLinks(was.layerLinks);
    setHatchSpacing(was.hatchSpacing);
    setSkipTiny(was.skipTiny);
    setDrop(was.drop);
    setTrimMarks(was.trimMarks);
    setBlocks(was.blocks);
    setSignature(was.signature);
    const now = drawnRef.current ?? [];
    for (const layer of was.inks ?? []) {
      const is = now.find((l) => l.id === layer.id);
      if (!is || (is.name === layer.name && is.color === layer.color)) continue;
      // An ink is written as a colour, so a layer the file gave no colour of its own cannot be handed
      // one back: the endpoint takes a hex and nothing else. Rare - a layer with no stroke colour at
      // all - and the alternative would be inventing one.
      if (layer.color === null) continue;
      void inkLayerRef.current({ id: layer.id, name: layer.name, color: layer.color });
    }
  }, []);
  const { record: recordHistory, undo, redo, clear: clearHistory, canUndo, canRedo } = useHistory(snapshot, restore);
  recordRef.current = recordHistory;
  clearHistoryRef.current = clearHistory;

  // Fit, Fill, Scale and the quarter turn have gone from Plot (Tom, 2026-11-23, docs/plot.md): each
  // of them rewrote the drawing - Fill cut the strokes off at the margin - and resizing the artwork
  // or its artboard is Studio's and Image's. Plot places the piece on the sheet at its true size.

  const [loadedFile, setLoadedFile] = useState<string | null>(null);
  const savedKey = useRef<string | null>(null);
  // Bumped whenever choices are taken from the file, so auto-save takes them as its starting point.
  const [choicesTick, setChoicesTick] = useState(0);
  // The choices saved in a drawing: where it goes, how big, its layers, its paper. Used when a drawing
  // is opened, and when another open page (odin's own screen, the laptop) saves its choices.
  const applyChoices = useCallback((plot: Plot | null) => {
    setPlacementState(plot?.placement ?? { x: 0, y: 0 });
    // Plot has no scale of its own any more (Tom, 2026-11-23): a drawing saved with one by an older
    // Plot has it put into the drawing, once, as a change not saved - and its turn with it, since
    // the bake does both. A turn on its own is kept and used as the turn on the sheet.
    turnedByHand.current = false;
    if ((plot?.scale ?? 100) !== 100) {
      postJSON<{ edited?: string }>("/api/current/reshape", { bake: true, settings: refs.current.settings })
        .then((res) => {
          if (res.edited) {
            refs.current.edited = res.edited;
            setDrawingVersion((v) => v + 1);
          }
        })
        .catch((err) => setLocalMessage({ text: (err as Error).message, tone: "error" }));
      plot = { ...plot, scale: 100, rotation: 0 };
    }
    const nextScale = plot?.scale ?? 100;
    refs.current.scale = nextScale;
    setScaleState(nextScale);
    const nextRotation = ((Math.round((plot?.rotation ?? 0) / 90) % 4) + 4) % 4 * 90;
    refs.current.rotation = nextRotation;
    setRotation(nextRotation);
    setHiddenLayers(plot?.hidden_layers ?? []);
    setInkColors(plot?.layer_colors ?? {});
    setPlotOrder(plot?.layer_order ?? null);
    setLayerLinks(plot?.layer_links ?? []);
    setHatchSpacing(plot?.hatch_spacing ?? {});
    setSkipTiny(plot?.skip_tiny ?? null);
    takeDropOf(plot);
    // Trim marks are the same on every print now, so a drawing saved with other numbers takes these.
    setTrimMarks(plot?.trim ? { ...plot.trim, ...DEFAULT_TRIM } : null);
    // Read against the artwork, whatever the drawing stored: that is the one reference now (2026-12-01).
    setBlocks(againstArtwork(plot?.blocks));
    setSignature(againstArtwork(plot?.signature));
    // The drawing tool is deliberately NOT taken from the file. It stands for the pen actually in the
    // holder, and a file can arrive at any moment - saved from Studio, synced from odin - which would
    // otherwise swap the chosen pen, and its pen positions and speeds with it, in the middle of
    // setting up a plot. The tool the page remembers stays chosen until it's changed by hand. Plot
    // still writes `tool` into the file, because Studio reads it to draw in the right ink.
    // The sheet long edge across, however the file has it: Studio and Image write a drawing with no
    // sheet chosen at its own size, which for a tall piece is a tall sheet.
    const patch = longEdgeAcross({ ...(plot?.paper ?? {}) });
    if (Object.keys(patch).length) {
      refs.current.settings = { ...refs.current.settings, ...patch };
      setSettings((prev) => ({ ...prev, ...patch }));
    }
    savedKey.current = null; // the next state seen is what the file holds
    setChoicesTick((t) => t + 1);
    return nextScale;
  }, []);
  // Drop paths as the drawing holds it: on with its numbers, or off keeping the numbers here.
  function takeDropOf(plot: Plot | null) {
    const saved = cleanDropPaths(plot?.drop_paths);
    setDrop((was) => (saved ? { on: true, rule: saved } : { ...was, on: false }));
  }
  // The drawing's paper - size, the way it lies, color - as Studio or Image just changed it. Where it
  // sits on the bed stays as it is here.
  const takePaper = useCallback((plot: Plot) => {
    const { paper_size, paper_w, paper_h, paper_color } = plot.paper ?? {};
    const patch: Partial<Settings> = longEdgeAcross({
      ...(paper_w && paper_h ? { paper_w, paper_h, ...(paper_size ? { paper_size } : {}) } : {}),
      ...(paper_color ? { paper_color } : {}),
    });
    const was = refs.current.settings;
    if (!Object.entries(patch).some(([k, v]) => was[k as keyof Settings] !== v)) return;
    refs.current.settings = { ...was, ...patch };
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);
  // A drawing was loaded: use the choices saved in it (or start at home, full size), then let auto-save
  // watch for changes from there. Returns the scale to estimate at.
  const applyPlot = useCallback((name: string, plot: Plot | null) => {
    const nextScale = applyChoices(plot);
    setPenColors({});
    setPrintLayer(null);
    setLayerMode("preview");
    setLoadedFile(name);
    return nextScale;
  }, [applyChoices]);

  /* ---------- Auto-save ---------- */

  // How the drawing is to be plotted - placement, scale, rotation, tool, paper, which layers are held
  // back - written into Plot's own metadata block shortly after each change, so reopening the file on
  // any machine puts the drawing back exactly where it was. Plot writes nothing else: the geometry and
  // the layers are Studio's. Saves run one at a time, and wait while the plotter is busy.
  const drawingNow: Plot = {
    placement,
    scale,
    rotation,
    tool: activePreset ?? undefined,
    ...(hiddenLayers.length ? { hidden_layers: hiddenLayers } : {}),
    ...(Object.keys(inkColors).length ? { layer_colors: inkColors } : {}),
    ...(plotOrder?.length ? { layer_order: plotOrder } : {}),
    ...(layerLinks.length ? { layer_links: layerLinks } : {}),
    ...(Object.keys(hatchSpacing).length ? { hatch_spacing: hatchSpacing } : {}),
    ...(skipTiny ? { skip_tiny: skipTiny } : {}),
    ...(dropSent ? { drop_paths: dropSent } : {}),
    ...(trimMarks ? { trim: trimMarks } : {}),
    ...(blocks ? { blocks } : {}),
    ...(signature ? { signature } : {}),
    // The sheet's name is written from its width and height, as every app writes it now, so a wrong
    // one read out of an older file isn't put back (Tom, 2026-12-01).
    paper: { paper_size: paperSizeIdOf(settings.paper_w, settings.paper_h), paper_w: settings.paper_w, paper_h: settings.paper_h, paper_x: settings.paper_x, paper_y: settings.paper_y, paper_color: settings.paper_color },
  };
  const saveKey = JSON.stringify(drawingNow);
  refs.current.unsaved = savedKey.current !== null && saveKey !== savedKey.current;
  const saveChain = useRef(Promise.resolve());
  useEffect(() => {
    if (!fileName || loadedFile !== fileName) return;
    if (savedKey.current === null) {
      savedKey.current = saveKey;
      return;
    }
    if (saveKey === savedKey.current || busy) return;
    const key = saveKey;
    const body = { file: fileName, plot: drawingNow };
    const timer = window.setTimeout(() => {
      saveChain.current = saveChain.current.then(async () => {
        if (refs.current.fileName !== fileName) return;
        try {
          const res = await postJSON<{ saved?: string }>("/api/drawing", body);
          if (res.saved) refs.current.drawingSaved = res.saved; // our own save: nothing to follow
          savedKey.current = key;
        } catch (err) {
          savedKey.current = key; // don't retry the same change; the next change tries again
          // Plot's choices didn't reach the drawing: said in the banner, as the File card no longer
          // shows these saves.
          setLocalMessage({ text: (err as Error).message, tone: "error" });
        }
      });
    }, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName, loadedFile, saveKey, busy, choicesTick]);

  /* ---------- Loading ---------- */

  useEffect(() => {
    api<Info>("/api/info")
      .then(setInfo)
      .catch(() => setLocalMessage({ text: "Couldn’t reach NextDraw Plot. Start it with server.py and reload this page.", tone: "error" }));
    (async () => {
      // The settings the other open pages are showing come first: opening a page mustn't change them.
      const shared = await api<SharedSettings>("/api/plot-settings").catch(() => null);
      if (shared?.settings) takeShared(shared);
      try {
        const r = await api<{ presets: Preset[] }>(PLOTTER_PRESETS);
        setPresets(r.presets);
        // Presets are shared (iCloud Drive) and can be edited elsewhere: use the chosen tool's current
        // values rather than the ones remembered from the last time it was picked.
        // With no tool chosen (or the chosen one gone), start with the first in the list.
        const chosen = r.presets.find((p) => p.name === refs.current.activePreset) ?? r.presets[0];
        if (chosen && !(shared?.settings && chosen.name === shared.preset)) {
          setActivePreset(chosen.name);
          setSettings((prev) => ({ ...prev, ...chosen.settings }));
        }
      } catch {
        setPresets([]);
      }
      setSharedReady(true);
    })();
  }, [takeShared]);

  // The presets file is shared - edited from the other Mac, from Studio, or by hand - so it is read
  // again every few seconds for new tools, palettes and the like. But the tools in use are left as they
  // are: a pen is seated and set up for the values the page is showing, and a height that changed under
  // it mid-drawing (from a page on the other Mac, or iCloud bringing back an older copy) would lift it
  // off the paper - or drive it in - between one layer and the next, with nothing touched here. So a
  // change to a tool in use is held, and the banner says what changed until it's taken up by hand.
  // The page's own saves come back the same way and change nothing.
  const presetsSeen = useRef<string | null>(null);
  const [heldPresets, setHeldPresets] = useState<{ presets: Preset[]; changes: string[] } | null>(null);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      try {
        const r = await api<{ presets: Preset[] }>(PLOTTER_PRESETS);
        const text = JSON.stringify(r.presets);
        if (presetsSeen.current === null) {
          presetsSeen.current = text;
          return;
        }
        if (text === presetsSeen.current || refs.current.toolSavePending) return; // ours still on its way: look again after
        presetsSeen.current = text;
        const changes: string[] = [];
        const kept = r.presets.map((p) => {
          if (p.name !== refs.current.activePreset) return p;
          // The tool plots with the page's settings.
          const mine: Partial<Settings> | undefined = refs.current.settings;
          if (!mine) return p;
          const differ = PRESET_FIELDS.filter((k) => p.settings[k] !== undefined && mine[k] !== undefined && Math.abs(Number(p.settings[k]) - Number(mine[k])) > 0.0005);
          if (!differ.length) return p;
          changes.push(`${p.name}: ${differ.map((k) => `${PRESET_FIELD_NAMES[k]} ${mine[k]} → ${p.settings[k]}`).join(", ")}`);
          return { ...p, settings: { ...p.settings, ...Object.fromEntries(differ.map((k) => [k, mine[k]])) } };
        });
        setPresets(kept);
        setHeldPresets(changes.length ? { presets: r.presets, changes } : null);
      } catch {
        /* the next read tries again */
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, []);
  const takeHeldPresets = () => {
    if (!heldPresets) return;
    setPresets(heldPresets.presets);
    const chosen = heldPresets.presets.find((p) => p.name === refs.current.activePreset);
    if (chosen) updateSettings(chosen.settings);
    setHeldPresets(null);
  };
  const heldBanner = useMemo(
    () => (heldPresets
      ? {
        text: "A tool in use was changed somewhere else. Plot is still using the values it had:",
        items: heldPresets.changes,
        brand: true,
        id: heldPresets.changes.join("\n"),
        action: { label: "Use the new values", onClick: takeHeldPresets },
      }
      : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [heldPresets],
  );

  const clearDrawing = useCallback(() => {
    estimateSeq.current++; // ignore any estimate still on its way
    setFileName(null);
    setEstimate(null);
    setPreview(null);
    setDrawingLayers(null);
    setUpdating(false);
    setPlacementState({ x: 0, y: 0 });
    setScaleState(100);
    setRotation(0);
    setHiddenLayers([]);
    setInkColors({});
    setPlotOrder(null);
    setLayerLinks([]);
    setHatchSpacing({});
    setPenColors({});
    setPrintLayer(null);
    setLoadedFile(null);
    setLocalMessage(null);
    clearHistoryRef.current();
  }, []);

  // Poll the server for plot progress, carriage state and plotter connection.
  const reloading = useRef(false); // one reopen at a time, however long the poll takes
  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    let running = false;
    const poll = async () => {
      if (running) return; // a nudge while a poll is under way: that poll carries on the loop
      running = true;
      try {
        const next = await api<Status>("/api/status");
        if (cancelled) return;
        const { fileName: currentFile, status: prev, lastAction: action, opened: openedBefore } = refs.current;
        setLostContact(false);
        if (!next.file && currentFile) clearDrawing(); // cleared in another window
        if (next.file && !currentFile) {
          // The page was reloaded with a drawing loaded: pick up the choices saved in it.
          // If that fetch fails, leave the drawing unloaded and try again on the next poll. Carrying
          // on with `plot: null` would put the page at 100% at home with nothing hidden, and the
          // first thing the operator touched afterwards would save those defaults over the placement
          // the file actually holds - losing it to a blip rather than to a decision.
          const drawing = await api<{ plot: Plot | null }>("/api/drawing").catch(() => null);
          if (cancelled) return;
          if (!drawing) {
            refs.current.fileName = currentFile; // not loaded after all; the next poll tries again
          } else {
            refs.current.fileName = next.file;
            refs.current.opened = next.file_opened;
            // The paper is the drawing's, as Studio and Image show it - so arriving from one of
            // them, or opening a page to watch, shows the drawing on its own paper.
            applyPlot(next.file, drawing.plot);
            setFileName(next.file);
          }
        }
        // Opened again from somewhere else - Studio's "Open in Plot", another tab, the other Mac -
        // even under the same name: this page shows that opening, with the choices saved in it. The
        // name alone can't tell, and a Studio save followed at once by an open leaves nothing on disk
        // for the staleness check below to catch.
        if (next.file && currentFile && next.file_opened && refs.current.opened !== undefined
          && next.file_opened !== refs.current.opened && !reloading.current) {
          const seen = refs.current.opened;
          refs.current.opened = next.file_opened;
          const drawing = await api<{ plot: Plot | null }>("/api/drawing").catch(() => null);
          if (cancelled) return;
          if (!drawing) {
            refs.current.opened = seen; // try again on the next poll
          } else {
            refs.current.fileName = next.file;
            applyPlot(next.file, drawing.plot);
            setFileName(next.file);
            setDrawingVersion((v) => v + 1); // the artwork and its layers, fetched again
          }
        }
        if (refs.current.opened === undefined) refs.current.opened = next.file_opened ?? null;
        // Changed in Studio or Image - a change sent, or saved - on the same opening: the drawing, its
        // layers and its name (renamed there, or saved under a new one) come again. Plot's choices for
        // it stand: the server keeps them through the editors' changes.
        // A new opening is loaded afresh above, edits and all: only edits to the same one count here.
        if (refs.current.edited !== undefined && next.file && currentFile && next.file_edited !== refs.current.edited
          && next.file_opened === openedBefore && !reloading.current) {
          refs.current.fileName = next.file;
          setFileName(next.file);
          setDrawingVersion((v) => v + 1);
          // Except the paper, which is chosen in every app: a new one there is the paper here too.
          const drawing = await api<{ plot: Plot | null }>("/api/drawing").catch(() => null);
          if (cancelled) return;
          if (drawing?.plot) takePaper(drawing.plot);
          // And Drop paths, set in Studio too - unless a change of this page's own is still on its way.
          if (drawing && !refs.current.unsaved) takeDropOf(drawing.plot);
        }
        refs.current.edited = next.file_edited ?? null;
        // Changed on disk since it was opened - saved from Studio, or synced from another Mac.
        // Reopening is the same path as opening it by hand, so the drawing, its layers and the
        // choices saved in it all come back from the file rather than being patched piecemeal.
        if (next.drawing_stale && next.file_path && !reloading.current) {
          reloading.current = true;
          try {
            const res = await postJSON<OpenResult>("/api/open", { path: next.file_path });
            refs.current.opened = res.opened; // this reopen is ours
            if (!cancelled) {
              applyPlot(res.name, res.plot ?? null);
              setFileName(res.name);
              // The name hasn't changed, so nothing else would notice. This is what makes the page
              // fetch the artwork and its layers again - the drawing itself is what moved.
              setDrawingVersion((v) => v + 1);
              // Nothing is said about it: ActionBar's status line is switched off (SHOW_STATUS), so
              // there is nowhere for a passing note to go. The drawing changing in front of you is
              // the whole signal for now.
            }
          } catch {
            /* it will still be stale on the next poll, which tries again */
          } finally {
            reloading.current = false;
          }
        }

        // Another open page changed the settings or the tool: show them here too, unless this page
        // has a change of its own on the way, which the others will take up instead.
        if (next.settings_version && next.settings_version !== refs.current.settingsVersion && !refs.current.settingsUnsent) {
          const shared = await api<SharedSettings>("/api/plot-settings").catch(() => null);
          if (cancelled) return;
          if (shared?.settings && !refs.current.settingsUnsent) takeShared(shared);
        }
        // Another open page changed the queue: show it here too, unless this page has a change on the way.
        if (next.queue_version !== refs.current.queueVersion && !refs.current.queueUnsent) {
          const q = await api<{ items: QueueItem[]; version: string | null }>("/api/queue").catch(() => null);
          if (cancelled) return;
          if (q && !refs.current.queueUnsent) {
            refs.current.queueVersion = q.version;
            setQueue(q.items);
          }
        }
        // Another open page saved its choices for this drawing - moved it, scaled it, hid a layer,
        // chose an ink: take them up here too. Not over changes of this page's own not yet saved.
        if (refs.current.drawingSaved === undefined) {
          refs.current.drawingSaved = next.drawing_saved ?? null;
        } else if (next.file && next.file === refs.current.fileName && next.drawing_saved
          && next.drawing_saved !== refs.current.drawingSaved && !reloading.current && !refs.current.unsaved) {
          const saved = next.drawing_saved;
          const drawing = await api<{ plot: Plot | null }>("/api/drawing").catch(() => null);
          if (cancelled) return;
          if (drawing && !refs.current.unsaved) {
            refs.current.drawingSaved = saved;
            applyChoices(drawing.plot);
          }
        }

        if (isBusy(prev) && !isBusy(next) && action === "plot") setLocalMessage(null);
        setStatus(next);

        // Once per page load, ask a connected plotter where its carriage is. This doesn't move anything.
        if (!refs.current.readRequested && next.plotter_found && !isBusy(next) && !next.carriage?.known) {
          refs.current.readRequested = true;
          setLastAction("manual");
          postJSON("/api/manual", { command: "read", settings: refs.current.settings }).catch(() => {});
        }
      } catch {
        if (!cancelled) setLostContact(true);
      }
      running = false;
      if (!cancelled) timer = window.setTimeout(poll, isBusy(refs.current.status) ? 500 : 2000);
    };
    poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [clearDrawing]);

  /* ---------- Preview and estimate ---------- */

  // Two steps. The drawing itself (sized, scaled, turned) comes back from the server at once and is
  // shown straight away; the plot simulation - pen paths, time, reach - takes seconds on a big
  // drawing and replaces it when done. `updating` covers the gap, and Plot waits for it.
  const [drawingVersion, setDrawingVersion] = useState(0); // bumped when a drawing is (re)loaded
  // The drawing's own size and its margins, for the Artboard card. Read from the file's attributes
  // and its design block alone (drawingSizes), never through its shapes: a separation of fifty
  // thousand strokes should not be parsed to learn two numbers.
  const [sizes, setSizes] = useState<{ artboard: Page; margins: Margins } | null>(null);
  useEffect(() => {
    if (!fileName) {
      setSizes(null);
      return;
    }
    let stale = false;
    api<Current>("/api/current")
      .then((current) => {
        if (stale || current.empty) return;
        const { artboard, margins } = drawingSizes(current.svg);
        setSizes({ artboard, margins });
      })
      .catch(() => !stale && setSizes(null));
    return () => {
      stale = true;
    };
  }, [fileName, drawingVersion]);

  const [updating, setUpdating] = useState(false);
  const artworkKey = useRef("");
  const estimatedSeq = useRef(0); // the last request whose full simulation is on screen
  const estimateKey = ESTIMATE_KEYS.map((k) => settings[k]).join("|");
  // The plot simulation (pen paths, time, distance) never runs just because something changed: the
  // plot time is worked out when Plot is pressed, by the plot itself. The one exception is showing
  // pen-up moves (Utilities), which only the simulation can draw - for what would be plotted.
  const layerCount = drawingLayers ? drawingLayers.length : null;
  const simulate = showPenUp && layerCount !== null && (layerCount <= 1 || Boolean(plotLayerId));
  const [artWarnings, setArtWarnings] = useState<string[]>([]);
  useEffect(() => {
    if (!fileName) return;
    const seq = ++estimateSeq.current;
    const sentScale = refs.current.scale;
    const sentRotation = refs.current.rotation;
    const sentHatch = refs.current.hatchSpacing;
    const sentExtras = refs.current.plotExtras;
    const sentDrop = refs.current.dropPaths;

    const key = [fileName, drawingVersion, sentScale, sentRotation, JSON.stringify(sentHatch), JSON.stringify(sentExtras), JSON.stringify(sentDrop)].join("|");
    if (key !== artworkKey.current) {
      artworkKey.current = key;
      setSimPreview(null); // its pen paths are for the old size or turn
      postJSON<{ svg: string; layers: Layer[]; warnings: string[]; page_pad_mm?: [number, number]; dropped_paths?: number; counted_paths?: number; stroke_key?: string | null }>("/api/artwork", { ...refs.current.plotSettings, scale: sentScale, rotation: sentRotation, hatch_spacing: sentHatch, drop_paths: sentDrop, ...sentExtras })
        .then((art) => {
          if (key !== artworkKey.current) return; // a newer size or turn was asked for
          setArtPreview(parsePreview(art.svg));
          setStrokeKey(art.stroke_key ?? null); // none from a server older than this page: no picking
          setDropCounts(sentDrop ? { dropped: art.dropped_paths ?? 0, counted: art.counted_paths ?? 0 } : null);
          setDrawingLayers(art.layers);
          setPadMm(padOf(art.page_pad_mm));
          setArtWarnings(art.warnings);
        })
        .catch(() => {}); // the estimate reports anything wrong with the file
    }

    if (!simulate) {
      setUpdating(false);
      setEstimate(null); // nothing to plot yet, so no time or distance to show
      return;
    }
    setUpdating(true);

    const timer = window.setTimeout(async () => {
      const sentOnly = refs.current.onlyPaths;
      try {
        const result = await postJSON<Estimate>("/api/estimate", {
          ...refs.current.plotSettings, scale: sentScale, layers: refs.current.plotLayerIds, rotation: sentRotation, hatch_spacing: sentHatch,
          skip_tiny: refs.current.skipTiny, drop_paths: sentDrop, ...(sentOnly ? { only_paths: sentOnly } : {}), ...sentExtras,
        });
        if (seq !== estimateSeq.current || result.superseded) return; // a newer estimate is on its way
        estimatedSeq.current = seq;
        setEstimate(result);
        setSimPreview(parsePreview(result.preview_svg));
        setDrawingLayers(result.layers);
        setPadMm(padOf(result.page_pad_mm));
        setUpdating(false);
        setLocalMessage((m) => (m && (m.text === "Working out the plot…" || m.text.startsWith("Loading ")) ? null : m));
      } catch (err) {
        if (seq === estimateSeq.current) {
          setUpdating(false);
          // With paths picked, the drawing may only have moved on: its new artwork drops the pick and
          // the estimate is asked for again.
          if (!sentOnly) setLocalMessage({ text: (err as Error).message, tone: "error" });
        }
      }
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName, drawingVersion, simulate ? estimateKey : "", scale, simulate ? plotLayerIds?.join("|") : "", rotation, simulate, JSON.stringify(hatchSpacing), skipTiny, JSON.stringify(dropSent), JSON.stringify(plotExtras), simulate ? picked : null]);

  /* ---------- Actions ---------- */

  // A drawing was just loaded (opened, imported or uploaded): start it at home, at full size.
  const startNewDrawing = async (name: string, plot: Plot | null) => {
    clearHistoryRef.current(); // another drawing: there is nothing to undo back to
    estimateSeq.current++;
    setEstimate(null);
    setPreview(null);
    setDrawingLayers(null);
    refs.current.fileName = name;
    applyPlot(name, plot);
    setStatus((s) => (s ? { ...s, resume: null } : s));
    setFileName(name);
    setDrawingVersion((v) => v + 1); // reloading the same name still redraws and re-estimates
    setLocalMessage({ text: "Working out the plot…" });
  };

  // Drag and drop from Finder: the browser only hands over a copy, not the file's location.
  const uploadFile = (file: File | undefined) => {
    if (file && !busy) replacing(() => void uploadNow(file));
  };
  const uploadNow = async (file: File) => {
    if (!/\.svg$/i.test(file.name)) {
      setLocalMessage({ text: "Drop an SVG file. Open Illustrator files with Open… so they can be imported.", tone: "error" });
      return;
    }
    const form = new FormData();
    form.append("file", file);
    setLocalMessage({ text: `Loading ${file.name}…` });
    try {
      const res = await api<{ name: string; plot: Plot | null }>("/api/upload", { method: "POST", body: form });
      await startNewDrawing(res.name, res.plot ?? null);
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  const [browserOpen, setBrowserOpen] = useState(false);
  // Files just stacked whose page isn't the size of the first one's: they may not line up, and Plot
  // doesn't move layers - Studio does. Said for as long as that drawing is the one open.
  const [misfits, setMisfits] = useState<{ drawing: string; path: string; files: string[] } | null>(null);
  const shownMisfits = misfits && misfits.drawing === fileName ? misfits : null;

  // Another drawing in this one's place - opened, dropped, a sheet made - when this one has changes
  // not saved: asked first, as the editors ask. Save, on the File card, keeps them.
  // What would replace the drawing, waiting on the question about changes not saved.
  const [replaceAsk, setReplaceAsk] = useState<{ go: () => void } | null>(null);
  const replacing = (go: () => void) => {
    if (!refs.current.status?.file_dirty) {
      go();
      return;
    }
    setReplaceAsk({ go });
  };

  const openBrowser = () => {
    if (!busy) replacing(() => setBrowserOpen(true));
  };
  const onOpened = (res: OpenResult) => {
    refs.current.opened = res.opened; // this page's own open: nothing for the poll to catch up on
    startNewDrawing(res.name, res.plot ?? null);
  };


  // The File card, as Studio's and Image's: the drawing's name, where it's saved, and Save. Saved as
  // the server holds it - changes from Studio or Image and Plot's own choices for it included - into
  // its own file, or, renamed or never saved, a new one beside it: never over another drawing.
  const fileStem = fileName ? fileName.replace(/\.svg$/i, "") : "";
  const [draftName, setDraftName] = useState(fileStem);
  useEffect(() => setDraftName(fileStem), [fileStem]);
  const renamed = cleanFileName(draftName) !== cleanFileName(fileStem);
  const [saving, setSaving] = useState(false);
  const saveDrawing = async (): Promise<boolean> => {
    if (!fileName || busy || saving) return false;
    setSaving(true);
    try {
      const current = await api<Current>("/api/current");
      if (current.empty) return false;
      const name = cleanFileName(draftName);
      const own = Boolean(current.path) && name === cleanFileName(current.name);
      // Written from what the editors could redraw: over its own file, that would drop the rest.
      if (own && current.dirty && current.foreign > 0) {
        setLocalMessage({ text: `${current.name} has ${current.foreign} ${current.foreign === 1 ? "mark" : "marks"} that can’t be redrawn. Give it another name to save a copy.`, tone: "error" });
        return false;
      }
      const folder = current.path ? current.path.slice(0, current.path.lastIndexOf("/")) : current.save_to;
      const res = await postJSON<{ name: string; folder: string }>("/api/studio/save", {
        name, svg: current.svg, replace: own, current: current.opened, ...(folder ? { folder } : {}),
      });
      const asked = name.replace(/\.svg$/i, "");
      const savedAs = res.name.replace(/\.svg$/i, "");
      setLocalMessage({
        text: savedAs.toLowerCase() === asked.toLowerCase() ? `Saved to ${res.folder}` : `Saved as ${savedAs} in ${res.folder}: there was already a drawing called ${asked}`,
        tone: "ok",
      });
      return true;
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
      return false;
    } finally {
      setSaving(false);
    }
  };

  // New drawing: this one closed - asked first when it has changes not saved - and none in its place,
  // so Studio and Image start a blank one and Plot waits for one to be opened.
  const newDrawing = () => {
    if (!busy) replacing(() => void closeDrawing());
  };
  const closeDrawing = async () => {
    try {
      await api("/api/file", { method: "DELETE" });
      clearDrawing();
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  const resume = !busy ? status?.resume ?? null : null;
  // The header's "No plotter" says the same.
  const plotterConnected = Boolean(status?.plotter_found);

  /* ---------- Queue ---------- */

  // The drawings waiting their turn, kept by the server so every open page shows the same list. A
  // change shows at once and is sent a moment later, so dragging a row isn't a request per slot.
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const queueTimer = useRef<number>();
  const changeQueue = (items: QueueItem[]) => {
    setQueue(items);
    refs.current.queueUnsent = true;
    window.clearTimeout(queueTimer.current);
    queueTimer.current = window.setTimeout(async () => {
      try {
        const res = await postJSON<{ items: QueueItem[]; version: string | null }>("/api/queue", { items: items.map(({ id, path, done }) => ({ id, path, done })) }, "PUT");
        refs.current.queueVersion = res.version;
        setQueue(res.items);
      } catch (err) {
        // Not saved: the list goes back to what the server has, so nothing shows as queued that isn't.
        // A server that can't say has nothing kept - an empty list.
        setLocalMessage({ text: `The queue wasn't saved: ${(err as Error).message}`, tone: "error" });
        const q = await api<{ items: QueueItem[]; version: string | null }>("/api/queue").catch(() => null);
        refs.current.queueVersion = q?.version;
        setQueue(q?.items ?? []);
      } finally {
        refs.current.queueUnsent = false;
      }
    }, 300);
  };
  // An Illustrator or VectorCraft file in the queue opens as the SVG beside it.
  const queuedOpen = (item: QueueItem) => item.path === status?.file_path || item.path.replace(/\.(ai|vectorcraft)$/i, ".svg") === status?.file_path;
  const queueCurrent = queue.find(queuedOpen) ?? null;
  const queueNext = (() => {
    const from = queueCurrent ? queue.indexOf(queueCurrent) + 1 : 0;
    return [...queue.slice(from), ...queue.slice(0, from)].find((i) => !i.done && !i.missing && i !== queueCurrent) ?? null;
  })();
  const addToQueue = (files: { name: string; path: string }[]) => {
    const fresh = files.filter((f) => !queue.some((i) => i.path === f.path));
    if (!fresh.length) return;
    changeQueue([...queue, ...fresh.map((f, n) => ({ id: `new-${Date.now()}-${n}`, path: f.path, name: f.name, folder: "", done: false }))]);
  };
  const moveInQueue = (id: string, to: number) => {
    const item = queue.find((i) => i.id === id);
    if (!item) return;
    const rest = queue.filter((i) => i.id !== id);
    changeQueue([...rest.slice(0, to), item, ...rest.slice(to)]);
  };
  // Opening a queued drawing is opening it by hand: asked first over changes not saved, and an
  // Illustrator file uses the SVG beside it when there is one.
  const openQueued = (item: QueueItem) => {
    if (busy) return;
    replacing(async () => {
      setLocalMessage({ text: `Opening ${item.name}…` });
      try {
        onOpened(await postJSON<OpenResult>("/api/open", { path: item.path, mode: "existing" }));
      } catch (err) {
        setLocalMessage({ text: (err as Error).message, tone: "error" });
      }
    });
  };
  const [queuePicking, setQueuePicking] = useState(false);

  // Confirmations are shown in the page (above the panel), not with window.confirm: embedded
  // browsers, including the in-app Browser pane, block those pop-ups and they answer "no".
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  useEffect(() => {
    if (busy) setConfirmation(null);
  }, [busy]);
  // Nor does one asked about other paths than the ones now picked still stand.
  useEffect(() => setConfirmation(null), [picked]);

  // Escape clears the pick, and with nothing picked puts the tool away.
  useEffect(() => {
    if (!pickScope || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || (e.target as Element | null)?.closest?.("input, textarea, select, dialog, [role=dialog], [role=menu]")) return;
      if (picked.length) setPick({ scope: "", paths: [] });
      else setPickTool(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickScope, busy, picked]);

  const startPlot = () => {
    if (!onBed) return;
    if (!onPaper) {
      setConfirmation({
        message: "Part of this drawing runs off the paper.",
        confirmLabel: "Plot anyway",
        onConfirm: plotNow,
      });
      return;
    }
    plotNow();
  };

  const plotNow = async () => {
    setConfirmation(null);
    setLastAction("plot");
    setLocalMessage(null);
    try {
      // Picked paths have a request of their own: a server that doesn't know them refuses it, where it
      // would take them off a plain one and plot the whole layer.
      await postJSON(onlyPaths ? "/api/plot-picked" : "/api/plot", { ...(onlyPaths ? { only_paths: onlyPaths } : {}), ...settingsFor(plotLayerId), tool: active?.name, start_x: placement.x - padMm.x, start_y: placement.y - padMm.y, tip_offset_x: tipOffsetFor(plotLayerId), tip_offset_y: tipOffsetYFor(plotLayerId), scale, layers: plotLayerIds, rotation, hatch_spacing: hatchSpacing, skip_tiny: skipTiny, drop_paths: dropSent, ...plotExtras });
      setStatus((s) => (s ? { ...s, state: "preparing", message: "", started: false } : s));
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  const resumePlot = async () => {
    setLastAction("plot");
    setLocalMessage(null);
    try {
      // Resume with the settings chosen now (for the stopped layer's tool), so speed changes
      // made while stopped apply to the rest of the plot.
      await postJSON("/api/resume", settingsFor(status?.resume?.layer ?? plotLayerId));
      setStatus((s) => (s ? { ...s, state: "preparing", message: "", started: false } : s));
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  const discardResume = () => {
    setConfirmation({
      message: "Discard the stopped plot and send the carriage home? It can’t be resumed afterward.",
      confirmLabel: "Discard",
      danger: true,
      onConfirm: discardNow,
    });
  };

  const discardNow = async () => {
    setConfirmation(null);
    setLastAction("manual"); // the move home reports in Utilities
    try {
      await api("/api/resume", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      setStatus((s) => (s ? { ...s, resume: null, state: "moving", message: "" } : s));
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  const stopPlot = async () => {
    try {
      await postJSON("/api/stop");
      setStatus((s) => (s ? { ...s, state: "stopping" } : s));
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  // Live speed: the page shows the last speed asked for until the plotter's status catches up, so quick
  // clicks build on each other instead of on a status that's a poll behind.
  const speedAsked = useRef<{ pct: number; at: number } | null>(null);
  const shownSpeed = (serverPct: number) =>
    speedAsked.current && Date.now() - speedAsked.current.at < 3000 ? speedAsked.current.pct : serverPct;
  const setPlotSpeed = async (percent: number) => {
    speedAsked.current = { pct: percent, at: Date.now() };
    setStatus((s) => (s ? { ...s, speed_pct: percent, resume: s.resume ? { ...s.resume, speed_pct: percent } : s.resume } : s));
    try {
      await postJSON("/api/speed", { percent });
      speedAsked.current = { pct: percent, at: Date.now() };
    } catch (err) {
      speedAsked.current = null;
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  const manual = async (command: string, extra: Record<string, unknown> = {}) => {
    if (busy) return;
    const action = "manual"; // every manual command reports in the Utilities panel
    setLastAction(action);
    setLocalMessage(null);
    setMachineError(null);
    try {
      await postJSON("/api/manual", { command, settings, ...extra });
      // Show the busy state right away rather than waiting for the next poll.
      setStatus((s) => (s ? { ...s, state: command === "pen_test" ? "testing" : "moving", message: "" } : s));
    } catch (err) {
      if (action === "manual") setMachineError((err as Error).message);
      else setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  const walk = (axis: "x" | "y", dir: 1 | -1) => {
    const step = STEPS[settings.units][stepIndex];
    manual("walk", { axis, distance_mm: (settings.units === "in" ? step * 25.4 : step) * dir });
  };

  /* ---------- Paper ---------- */

  // What the sheet is called: read from the width and height the preview draws, never from the name
  // saved beside them. The two could disagree - Studio and Image used to write the paper under the
  // ARTBOARD's name - and the card then said one size while the sheet on the bed was another, until
  // another size was picked and this one chosen again (Tom, 2026-12-01). A Custom width and height
  // that are one of the sizes are still shown as that size, as Studio shows them.
  const paperSizeId = useMemo(
    () => paperSizeIdOf(settings.paper_w, settings.paper_h),
    [settings.paper_w, settings.paper_h],
  );

  const pickPaperSize = (id: string) => {
    const size = PAPER_SIZES.find((p) => p.id === id);
    if (size?.w && size.h) {
      // The sheet goes in long edge across the plotter, always (Tom, 2026-11-23): which way it lies
      // is not the user's to choose here, so a size from the list lands that way round.
      updateSettings(longEdgeAcross({ paper_size: id, paper_w: size.w, paper_h: size.h }));
    } else {
      updateSettings({ paper_size: id });
    }
  };

  /* ---------- What's left of the plot in progress ---------- */

  // One of the ways the preview can draw the drawing (see the view below), so it's off unless asked
  // for. The paths are fetched when it's turned on, and again for a new plot.
  const showLeft = view === "progress";
  const [plotPaths, setPlotPaths] = useState<{ version: number; paths: PlotPaths } | null>(null);
  const pathsVersion = status?.plot_paths ?? null;
  useEffect(() => {
    if (!pathsVersion) {
      if (showLeft) setView("outline");
      setPlotPaths(null);
      return;
    }
    if (!showLeft || plotPaths?.version === pathsVersion) return;
    let cancelled = false;
    fetch(`/api/plot-paths?v=${pathsVersion}`)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error("No plot paths"))))
      .then((text) => {
        const paths = parsePlotPaths(text);
        if (!cancelled && paths) setPlotPaths({ version: pathsVersion, paths });
      })
      .catch(() => { if (!cancelled) setView("outline"); });
    return () => { cancelled = true; };
  }, [showLeft, pathsVersion, plotPaths?.version]);
  const shownPlotPaths = showLeft && plotPaths?.version === pathsVersion ? plotPaths.paths : null;
  const liveProgress = status && ["preparing", "plotting", "stopping", "returning", "finished", "stopped", "error"].includes(status.state) && status.started;
  const progressOf = liveProgress ? status : status?.resume;
  const plotFraction = progressOf?.total_mm ? progressOf.done_mm / progressOf.total_mm : 0;

  /* ---------- Presets ---------- */

  const active = presets.find((p) => p.name === activePreset);

  // The signature's font, fetched the first time a print is to have one.
  useEffect(() => {
    if (!signature || signatureFont) return;
    let stale = false;
    loadFont(SIGNATURE_FONT)
      .then((font) => !stale && setSignatureFont(font))
      .catch((err) => !stale && setLocalMessage({ text: `Couldn't load the signature's font: ${(err as Error).message}`, tone: "error" }));
    return () => {
      stale = true;
    };
  }, [signature, signatureFont]);


  // The pen trim marks go down in until it's changed in the Layers card: the darkest in the tool's
  // palette, which is how the marks have always been made - black on white paper.
  const darkestInk = (): Ink | undefined => {
    const pen = [...(active?.palette ?? [])].sort((a, b) => (lightness(a.color) ?? 1) - (lightness(b.color) ?? 1))[0];
    return pen && active ? { tool: active.name, pen: pen.name, hex: pen.color } : undefined;
  };

  // Studio, on this drawing, in this tab. The plotter carries on with anything it's doing; Plot's page
  // picks it up again when come back to.
  const openStudio = () => void goToApp("studio");

  /* ---------- Setup: calibrating the pens ---------- */

  // Setup, from the gear at the foot of the toolbars: what's done to a tool's preset beyond its
  // settings - its calibration sheets, made and read back - and the look of the apps. Moved here
  // from Image on 2026-10-10, as Setup is Plot's.
  const [setupOpen, setSetupOpen] = useState(false);
  // The drawing open here, when it's a calibration sheet: where its patches are, to read a photo of
  // it. Read from the file only while Setup is out - Plot doesn't parse drawings otherwise.
  const [sheetLayoutNow, setSheetLayoutNow] = useState<SheetLayout | null>(null);
  useEffect(() => {
    const path = status?.file_path;
    if (!setupOpen || !path) {
      setSheetLayoutNow(null);
      return;
    }
    let stale = false;
    api<{ svg?: string }>(`/api/studio/read?path=${encodeURIComponent(path)}`)
      .then((res) => !stale && setSheetLayoutNow(res.svg ? sheetLayout(parseDrawing(res.svg).shapes) : null))
      .catch(() => !stale && setSheetLayoutNow(null));
    return () => {
      stale = true;
    };
  }, [setupOpen, status?.file_path, drawingVersion]);
  const sheetPens = useMemo(() => [...new Set(sheetLayoutNow?.patches.map((p) => p.pen) ?? [])], [sheetLayoutNow]);
  const strangers = sheetPens.filter((pen) => !(active?.palette ?? []).some((p) => p.name === pen));
  const sheetIsTool = Boolean(sheetLayoutNow && active && sheetPens.length && !strangers.length);

  // A sheet of the tool's pens - every one at four strengths, or two at a time over each other - on
  // the paper chosen here, saved to the Drawings folder and opened as the drawing to plot.
  const [sheetBusy, setSheetBusy] = useState(false);
  const makeSheet = async (kind: "calibration" | "pairs") => {
    if (!active) return;
    const page = { w: settings.paper_w / 25.4, h: settings.paper_h / 25.4 };
    const made = kind === "calibration" ? calibrationSheet(active, page, SHEET_FONT) : pairsSheet(active, page, SHEET_FONT);
    if ("error" in made) {
      setLocalMessage({ text: made.error, tone: "error" });
      return;
    }
    setSheetBusy(true);
    try {
      const font = await loadFont(SHEET_FONT);
      const shapes = made.shapes.map((sh) => (sh.kind === "text" ? fitText(sh, font) : sh));
      const svg = buildSvg(shapes, made.fills, made.layers, page, { toolName: active.name, fonts: { [SHEET_FONT]: font } });
      const saved = await postJSON<{ name: string; path: string; folder: string }>("/api/studio/save", {
        name: `${active.name} ${kind === "calibration" ? "calibration" : "color pairs"}`,
        svg,
        // One sheet per pen: a fresh one takes the old one's place.
        replace: true,
      });
      onOpened(await postJSON<OpenResult>("/api/open", { path: saved.path }));
      setLocalMessage({ text: `Saved to ${saved.folder} and opened, ready to plot.`, tone: "ok" });
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    } finally {
      setSheetBusy(false);
    }
  };

  // A photo of the plotted sheet, read back into the tool's preset: each pen as it really came out.
  // Only into the tool the sheet is of: one marker's colours read into another would overwrite them.
  const readSheetPhoto = async (photo: File | undefined) => {
    if (!photo || !sheetLayoutNow || !active || !sheetIsTool) return;
    setSheetBusy(true);
    setLocalMessage({ text: `Reading ${photo.name}…`, tone: "ok" });
    try {
      const calibration = await readCalibration(photo, sheetLayoutNow, settings.paper_color);
      const res = await api<{ presets: Preset[] }>(`/api/presets/${encodeURIComponent(active.name)}/calibration`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(calibration),
      });
      setPresets(res.presets);
      const problems = readingProblems(calibration);
      const count = Object.keys(calibration.pens).length;
      setLocalMessage(problems.length ? { text: `Read ${count} colors, but ${problems.join(" ")}`, tone: "error" } : { text: `Read ${count} colors into ${active.name}`, tone: "ok" });
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    } finally {
      setSheetBusy(false);
    }
  };
  const presetChanged = Boolean(
    active && !PRESET_FIELDS.every((k) => !(k in active.settings) || Math.abs(Number(active.settings[k]) - Number(settings[k] ?? active.settings[k])) < 0.05),
  );
  // A tool is always chosen. With none - none picked yet, the chosen one deleted, or the plotter
  // switched (the list holds only the connected plotter's tools) - the page's own heights are whatever
  // was left over, and on the iDraw they can be the wrong way up, so the buttons do the opposite. So
  // the first tool in the list is chosen. Only its values are taken: nothing is sent to the plotter.
  useEffect(() => {
    if (active || !presets.length) return;
    setActivePreset(presets[0].name);
    updateSettings(presets[0].settings);
  }, [active, presets, updateSettings]);

  // Named on the Pen card's row, so the pen shows while the card is folded. One pen covers every layer.
  const toolLabel = active?.name;
  // Angle compensation: on or off per tool, starting from its preset. Only tools set up tilted have it.
  const [tiltChoice, setTiltChoice] = useState<Record<string, boolean>>({});
  // A tool that is only ever used tilted keeps its compensation whatever the page remembers.
  const tiltOn = (tool: Preset | undefined) =>
    Boolean(tool?.tilt && (tool.tilt.fixed || (tiltChoice[tool.name] ?? tool.tilt.on)));
  // One-way strokes: on or off per tool, starting from its preset. Only soft tips have it.
  const [dragChoice, setDragChoice] = useState<Record<string, boolean>>({});
  const dragOn = (tool: Preset | undefined) =>
    Boolean(tool?.drag && (tool.drag.fixed || (dragChoice[tool.name] ?? tool.drag.on)));
  const paletteFor = (_id: string | null) => active?.palette ?? [];

  // A layer named after one of its tool's pens follows that pen: edit a color in the palette and
  // every layer drawn with it catches up in the preview. Nothing is written to the drawing.
  useEffect(() => {
    if (!layerViews.length) return;
    const colors = { ...penColors };
    let changed = false;
    for (const layer of layerViews) {
      if (inkColors[layer.id]) continue; // an ink chosen by hand outranks the layer's name
      const pen = paletteFor(layer.id).find((p) => p.name.trim().toLowerCase() === layer.name.trim().toLowerCase());
      if (pen && layer.ownColor?.toLowerCase() !== pen.color.toLowerCase()) {
        colors[layer.id] = pen.color;
        changed = true;
      }
    }
    if (changed) setPenColors(colors);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presets, layerViews, inkColors]);

  // The ink sliders on the Drawing tool card: the preview follows at once, and the tool keeps the
  // values a moment after the slider stops moving.
  const inkTimer = useRef<number>();
  const setInk = (patch: { ink_opacity?: number; ink_build?: number }) => {
    if (!active) return;
    const name = active.name;
    const merged = { ...active.settings, ...patch };
    setPresets((list) => list.map((p) => (p.name === name ? { ...p, settings: merged } : p)));
    window.clearTimeout(inkTimer.current);
    refs.current.toolSavePending = true;
    inkTimer.current = window.setTimeout(() => {
      api(`/api/presets/${encodeURIComponent(name)}?plotter=connected`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(merged),
      }).catch(() => setLocalMessage({ text: "Couldn't save the ink settings.", tone: "error" }))
        .finally(() => { refs.current.toolSavePending = false; });
    }, 500);
  };

  // The fields on the Drawing tool card (speed, heights, lift and lower rates, tilt offset): the next
  // plot uses a change at once, and the tool keeps it a moment later - the same bargain as the ink
  // sliders above. Every change goes into the tool itself, not just today's plot.
  const toolTimer = useRef<number>();
  const setToolValues = (tool: Preset | undefined, patch: Partial<Settings>, extra: { tiltOffset?: number; barrel?: number } = {}) => {
    // With no tool chosen the HUD shows the page's own settings, so that's where its edits go.
    if (!tool) {
      updateSettings(patch);
      return;
    }
    const name = tool.name;
    const merged = { ...tool.settings, ...patch };
    const tilt = tool.tilt && extra.tiltOffset !== undefined ? { ...tool.tilt, offset_mm: extra.tiltOffset } : tool.tilt;
    const barrel = extra.barrel ?? tool.barrel_mm;
    // The pen's values are the page's settings too.
    if (tool === active) updateSettings(patch);
    setPresets((list) => list.map((p) => (p.name === name ? { ...p, settings: merged, tilt, barrel_mm: barrel } : p)));
    window.clearTimeout(toolTimer.current);
    refs.current.toolSavePending = true;
    toolTimer.current = window.setTimeout(() => {
      api(`/api/presets/${encodeURIComponent(name)}?plotter=connected`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...merged, ...(tilt ? { tilt_offset_mm: tilt.offset_mm } : {}), ...(barrel ? { barrel_mm: barrel } : {}) }),
      }).catch(() => setLocalMessage({ text: `Couldn't save the ${name} settings.`, tone: "error" }))
        .finally(() => { refs.current.toolSavePending = false; });
    }, 500);
  };

  // The palette view stands in for the drawing preview while the tool's colors are being worked on.
  // Edits save a moment after the last keystroke, so typing a name isn't a request per letter.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteSaving, setPaletteSaving] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const paletteTimer = useRef<number>();
  const savePalette = (palette: PenColor[]) => {
    if (!active) return;
    const tool = active.name;
    setPaletteSaving(true);
    setPaletteError(null);
    window.clearTimeout(paletteTimer.current);
    paletteTimer.current = window.setTimeout(async () => {
      try {
        const r = await api<{ presets: Preset[] }>(`/api/presets/${encodeURIComponent(tool)}/palette`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ palette }),
        });
        setPresets(r.presets);
      } catch (err) {
        setPaletteError((err as Error).message);
      } finally {
        setPaletteSaving(false);
      }
    }, 500);
  };

  // The Varnish layer is gone over with the glitter gel, upright in its own holder - not the drawing's
  // pen - so the pen's tilt and barrel offsets aren't the gel's: applied to it, they put the gel a
  // tilt's length (tens of millimetres) away from where the preview shows it.
  const isVarnishId = (id: string | null) => Boolean(id && isVarnishLayer(layerViews.find((l) => l.id === id)?.name ?? ""));
  const tipOffsetFor = (id: string | null) => {
    if (isVarnishId(id)) return 0;
    return tiltOn(active) ? active!.tilt!.offset_mm : 0;
  };
  // A fat barrel puts the tip further down the page than the pen the paper is lined up for.
  const tipOffsetYFor = (id: string | null) => (isVarnishId(id) ? 0 : barrelOffsetMm(active?.barrel_mm));
  const settingsFor = (_id: string | null): Settings => ({ ...settings, drag_only: dragOn(active) });
  // What the next plot will actually be sent: the tool's preset. The readout shows these.
  const plotSettings = settingsFor(plotLayerId);
  refs.current.plotSettings = plotSettings;
  // The Varnish layer: clear glitter gel over the rest, previewed as sparkle.
  const layerVarnish = useMemo(() => Object.fromEntries(layerViews.map((l) => [l.id, isVarnishLayer(l.name)])), [layerViews]);

  const applyPreset = (name: string) => {
    const preset = presets.find((p) => p.name === name);
    setActivePreset(preset ? preset.name : null);
    if (preset) {
      updateSettings(preset.settings);
      // A new tool is about to be seated with the sizing block, which only works from the setup height:
      // wherever the clip was left - down after a pen test, or at the last tool's lifted height - the
      // pen ends up seated too low or too high. So the clip goes to the setup height as the tool is
      // picked, with the new tool's settings (this render's are still the old tool's).
      if (plotterReady && !busy) {
        manual("pen_setup", { settings: { ...settings, ...preset.settings } });
        setLocalMessage({ text: `Using “${preset.name}”. The clip is going to the setup height: seat the pen with your sizing block.`, tone: "ok" });
      } else {
        setLocalMessage({ text: `Using “${preset.name}”. Move to setup height before you seat the pen.`, tone: "ok" });
      }
    }
  };

  /**
   * Save under this name, asking in the band first where it would replace one. Returns whether the
   * name was taken: the editor closes on a save, and must stay open while the question is up.
   */
  const savePresetAsked = async (name: string) => {
    const want = name.trim();
    if (!want) return false;
    if (!presets.some((p) => p.name === want) || want === activePreset) return savePreset(want);
    setConfirmation({
      message: `There is already a preset called “${want}”.`,
      confirmLabel: "Replace it",
      onConfirm: () => { setConfirmation(null); void savePreset(want); },
    });
    return false;
  };

  const savePreset = async (name: string) => {
    name = name.trim();
    if (!name) return false;
    // Replacing one is asked in the band (see `confirmation`), not with window.confirm: this returns
    // true once the save is under way, and the asking that may precede it is savePresetAsked's.
    try {
      const payload = Object.fromEntries(PRESET_FIELDS.map((k) => [k, settings[k]]));
      const res = await api<{ presets: Preset[] }>(`/api/presets/${encodeURIComponent(name)}?plotter=connected`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setPresets(res.presets);
      setActivePreset(name);
      setLocalMessage({ text: `Saved preset “${name}”.`, tone: "ok" });
      return true;
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
      return false;
    }
  };

  /** Asked in the band first - an embedded browser shows no window.confirm - then deleted on a yes. */
  const askToDeletePreset = () => {
    const name = activePreset;
    if (!name) return;
    // None can't be deleted, only put back to EnerGel's settings.
    setConfirmation(name === NONE_PEN
      ? { message: "Put None back to EnerGel’s settings? What’s been changed on it is lost.", confirmLabel: "Put it back", danger: true, onConfirm: () => { setConfirmation(null); void deletePreset(); } }
      : { message: `Delete the preset “${name}”? The first tool in the list will be chosen instead.`, confirmLabel: "Delete it", danger: true, onConfirm: () => { setConfirmation(null); void deletePreset(); } });
  };

  const deletePreset = async () => {
    const name = activePreset;
    if (!name) return;
    try {
      const res = await api<{ presets: Preset[] }>(`/api/presets/${encodeURIComponent(name)}`, { method: "DELETE" });
      setPresets(res.presets);
      setActivePreset(null);
      if (name === NONE_PEN) {
        // Still None, now with EnerGel's values: taken up as a tool picked by hand would be.
        const none = res.presets.find((p) => p.name === NONE_PEN);
        if (none) updateSettings(none.settings);
        setActivePreset(NONE_PEN);
      }
      setLocalMessage({ text: name === NONE_PEN ? "None is back to EnerGel’s settings." : `Deleted preset “${name}”.` });
    } catch (err) {
      setLocalMessage({ text: (err as Error).message, tone: "error" });
    }
  };

  /* ---------- Messages ---------- */

  // Everything advisory goes in the caution callout: placement notes, the NextDraw software's warnings
  // about the drawing, and messages the plotter sent during the last plot or command.
  const plotterLog = status?.log;
  const notes = useMemo(() => {
    const list: string[] = [];
    if (fp) {
      if (!onBed) list.push("At this size and position the drawing goes past the plotter’s reach, so it can’t be plotted. Scale it down or move it closer to home.");
      if (!onPaper) list.push("Part of the drawing runs off the paper. Move the drawing, or check the paper size and where the paper sits.");
      list.push(...(estimate?.warnings ?? artWarnings).map(cleanNote));
    }
    list.push(...(plotterLog || []).map(cleanNote));
    return [...new Set(list)];
  }, [estimate, artWarnings, fp, onBed, onPaper, plotterLog]);

  // The notes in the banner across the top. Closed, they stay closed for this drawing until what they
  // say changes; a note that only appears or goes as the plot time is worked out brings them back.
  const notesKey = notes.join("\n");
  const notesBanner = useMemo(
    () => (notes.length
      ? {
        text: notes.length === 1 ? "A note about this drawing:" : `${notes.length} notes about this drawing:`,
        items: notes,
        caution: true,
        id: `${fileName}\n${notesKey}`,
      }
      : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fileName, notesKey],
  );

  let actionMessage: Message | null = localMessage;
  if (!actionMessage && status) {
    if (status.state === "testing") actionMessage = { text: "Lowering and raising the pen…" };
    else if (status.message && lastAction !== "manual") {
      actionMessage = { text: status.message, tone: status.state === "error" ? "error" : status.state === "finished" ? "ok" : undefined };
    } else if (fileName && !onBed) {
      actionMessage = { text: "At this position the drawing goes past the plotter’s reach. Move it closer to home to plot it.", tone: "error" };
    } else if (fileName && !status.plotter_found) {
      actionMessage = { text: "Connect the plotter by USB and turn it on to plot." };
    }
  }

  let machineMessage: Message | null = machineError ? { text: machineError, tone: "error" } : null;
  if (!machineMessage && status && lastAction === "manual") {
    if (status.state === "moving") machineMessage = { text: status.message || "Moving…" };
    else if (status.state === "testing") machineMessage = { text: "Lowering and raising the pen…" };
    else if (status.message) machineMessage = { text: status.message, tone: status.state === "error" ? "error" : undefined };
  }

  // Drag a file anywhere onto the page.
  const draggingFile = useFileDrop(
    (files) => uploadFile(files.find(isSvgFile) ?? files[0]),
    () => !isBusy(refs.current.status),
  );
  // The Plot button's, and the chosen layer's own button's in the Layers card, Layer by layer.
  const canPlot = !busy && Boolean(fileName) && Boolean(preview) && onBed && plotterReady && !needsLayerChoice && !nothingShown;
  const plotLabel = !plotterReady ? "No plotter connected" : nothingShown ? "Show a layer to plot" : needsLayerChoice ? "Choose a layer to plot" : picked.length ? `Plot ${picked.length.toLocaleString()} ${picked.length === 1 ? "path" : "paths"}` : printTarget && plotLayerId ? `Plot ${layerNumber(printTarget.id)} · ${printTarget.name}${printIds.length > 1 ? ` · ${printIds.length} layers` : ""}` : "Plot";

  return (
    <div className={styles.app}>
      <StatusBanner message={heldBanner} />
      <StatusBanner message={notesBanner} />
      <Hints />
      <UnsavedChangesModal
        open={Boolean(replaceAsk)}
        name={status?.file_path ? fileStem : null}
        onSave={async () => {
          if (!replaceAsk || !(await saveDrawing())) return false;
          setReplaceAsk(null);
          replaceAsk.go();
          return true;
        }}
        onDiscard={() => {
          if (!replaceAsk) return;
          setReplaceAsk(null);
          replaceAsk.go();
        }}
        onCancel={() => setReplaceAsk(null)}
      />
      <FileBrowser
        open={browserOpen}
        onClose={() => setBrowserOpen(false)}
        onOpened={onOpened}
        // Files ticked in the browser open as one drawing, a layer each, or go on top of this one.
        // The server saves the result and opens it, so it arrives like any other opened drawing.
        combine={{
          endpoint: "/api/combine",
          canAdd: Boolean(fileName),
          onCombined: (res) => {
            refs.current.opened = res.opened;
            startNewDrawing(res.name, res.plot ?? null);
            setMisfits(res.mismatched.length && res.path ? { drawing: res.name, path: res.path, files: res.mismatched } : null);
          },
        }}
      />
      <FileBrowser
        open={queuePicking}
        onClose={() => setQueuePicking(false)}
        onOpened={() => {}}
        pick={{
          title: "Add to the queue",
          hint: "Tick the drawings to plot, in the order they're to plot. They go on the end of the queue.",
          label: "Add to queue",
          onPick: addToQueue,
        }}
      />
      <Header plotterFound={Boolean(status?.plotter_found)} severalPlotters={severalPlotters} plotterName={onIdraw ? "iDraw" : undefined} lostContact={lostContact} />

      <main className={styles.layout}>
        <div className={styles.tools}>
          <AppSwitch current="plot" orientation="vertical" />
          <ToolbarSeparator className={styles.toolsSeparator} />
          <PanelToolbar
            cards={[
              { key: "file", on: fileCard, toggle: () => setFileCard((on) => !on) },
              { key: "pen", on: penCard, toggle: () => setPenCard((on) => !on) },
              { key: "layout", on: artboardCard, toggle: () => setArtboardCard((on) => !on), disabled: !sizes, why: "open a drawing first" },
              { key: "queue", on: queueCard, toggle: () => setQueueCard((on) => !on) },
              { key: "drop", on: dropCard, toggle: () => setDropCard((on) => !on), disabled: !fileName, why: "open a drawing first" },
              { key: "marks", on: marksCard, toggle: () => setMarksCard((on) => !on) },
            ]}
          />
          {/* Setup's way in, at the foot of the toolbars, as it was in Studio and Image. */}
          <SetupToolbar open={setupOpen} onToggle={() => setSetupOpen((open) => !open)} orientation="vertical" />
          {/* Last: what is set less often, a card each. */}
          {/* Both drive the plotter itself: switched off, and their cards put away, until there is
            one. Each card's own on or off is kept for when it's back. Where the piece lands on
            paper used to be here too, as "Plot position"; it is the Layout card's second half now,
            beside the artboard it places (Tom, 2026-11-24). */}
          <PanelToolbar
            label="Less often"
            cards={[
              { key: "options", on: optionsCard, toggle: () => setOptionsCard((on) => !on), disabled: !plotterConnected, why: "connect a plotter first" },
              { key: "utilities", on: utilitiesCard, toggle: () => setUtilitiesCard((on) => !on), disabled: !plotterConnected, why: "connect a plotter first" },
            ]}
          />
          {/* Last in the rail, as in Studio and Image: undo and redo over Plot's own choices. */}
          <HistoryToolbar canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo} disabled={busy} />
        </div>
        <section className={styles.stage} aria-label={paletteOpen ? "Pen colors" : "Drawing preview"}>
          <div className={styles.bedArea}>
            {paletteOpen ? (
              <PaletteEditor
                key={active?.name}
                tool={active}
                paper={settings.paper_color}
                disabled={plotting}
                saving={paletteSaving}
                error={paletteError}
                onChange={savePalette}
              />
            ) : (
            <Bed
              model={model}
              settings={settings}
              preview={preview}
              footprint={fp}
              placement={placement}
              onPlacementChange={setPlacement}
              carriage={status?.carriage}
              showPenUp={showPenUp}
              hasFile={Boolean(fileName)}
              // The trim line's size, turned with the piece: what is left when the print is cut.
              artboard={sizes ? (rotation % 180 ? { w: sizes.artboard.h, h: sizes.artboard.w } : sizes.artboard) : null}
              // The drawing's margins, turned with it: shown here, set in Studio.
              margins={sizes ? marginsTurned(sizes.margins, rotation) : null}
              outline={view === "outline"}
              draggingFile={draggingFile}
              canDrag={!busy}
              pick={pickScope ? { lasso: pickTool === "lasso", disabled: busy, strokes: pickStrokes, picked, onPick: (paths) => setPick({ scope: pickScope, paths }) } : null}
              onOpenBrowser={openBrowser}
              layerLooks={layerLooks}
              layerOrder={layerOrder}
              penWidthMm={penWidthOf(active ?? { settings })}
              // The ink is the tool's own, never one left in the page's settings by the tool chosen
              // before it: picking a tool merges its settings over the page's, so a value it doesn't
              // set stays behind - the MATTEHOP's opaque ink made the Flair cover instead of blend. A
              // tool without a value takes the preview's default (solid, building, not opaque).
              inkOpacity={active ? active.settings.ink_opacity : settings.ink_opacity}
              inkBuilds={active ? active.settings.ink_builds : settings.ink_builds}
              inkOpaque={active ? active.settings.ink_opaque : settings.ink_opaque}
              inkBuild={active ? active.settings.ink_build : settings.ink_build}
              inkSim={view === "preview"}
              layerVarnish={layerVarnish}
              plotPaths={shownPlotPaths}
              hairlines={view === "outline" || layerMode === "work"}
              plotFraction={plotFraction}
              // The same bar as Studio's, over the same bed: how the drawing is drawn and how close
              // the view sits, and while a plot has paths to show, how far it has got.
              bar={{
                extras: fileName ? (
                  <PickTools
                    tool={pickScope ? pickTool : null}
                    onTool={(tool) => {
                      setPickTool(tool);
                      if (!tool) setPick({ scope: "", paths: [] });
                    }}
                    disabled={busy || !canPick || view === "progress"}
                    why={view === "progress" ? "not while the plot's progress is shown" : canPick ? undefined : strokeKey ? "choose a layer in Layer by layer first" : "restart NextDraw first"}
                  />
                ) : undefined,
                view,
                onView: setView,
                canProgress: status?.plot_paths ? true : undefined,
                zoom,
                onZoom: setZoomChoice,
                canPaper: settings.paper_w > 0 && settings.paper_h > 0,
                canDrawing: Boolean(fp),
                working: updating && fp ? "Updating plot time…" : undefined,
                loupe,
                onLoupe: setLoupe,
              }}
            />
            )}
            {!paletteOpen && hudOpen && (
              <SettingsHud
                settings={plotSettings}
                handling={info?.handling ?? []}
                tool={activePreset}
                own={settings}
                preset={active}
                units={settings.units}
                disabled={plotting}
                onToolValues={(patch, extra) => setToolValues(active, patch, extra)}
              />
            )}
          </div>

          {/* The plot's summary under the preview. Where the drawing sits, how it's plotted and the pen
            and carriage by hand are cards in the rail, from their own toolbar. */}
          {(!paletteOpen || (preview && estimate)) && (
          <div className={styles.lessOften}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <PlotSummary
                estimate={preview ? estimate : null}
                preview={preview}
                units={settings.units}
                rotated={Boolean(fp?.rotated)}
              />
            </div>
          </div>
          )}
        </section>

        <div className={styles.side}>
          <PlotProgress status={status} />
          <ActionBar
            message={actionMessage}
            plotting={plotting}
            stopping={status?.state === "stopping" || status?.state === "returning"}
            canPlot={canPlot}
            plotLabel={plotLabel}
            preparing={status?.state === "preparing"}
            resume={resume}
            confirmation={confirmation}
            onCancelConfirmation={() => setConfirmation(null)}
            onPlot={startPlot}
            onResume={resumePlot}
            onDiscard={discardResume}
            onStop={stopPlot}
            speedPct={plotting ? shownSpeed(status?.speed_pct ?? 100) : resume ? shownSpeed(resume.speed_pct ?? 100) : null}
            onSpeed={setPlotSpeed}
          />
          {/* The drawing, and what it is plotted on and with: a card each, shown or hidden from the
            toolbar, as in Photo and Studio. */}
          {fileCard && (
          <Card variant="flat" className={`${styles.controls} ${styles.fileCard}`}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <FileSection
                collapsibleKey="plot-file"
                name={draftName}
                onName={setDraftName}
                saved={status?.file_path ? { path: status.file_path, folder: status.file_folder ?? "" } : null}
                dirty={Boolean(status?.file_dirty) || !status?.file_path || renamed}
                hasShapes={Boolean(fileName)}
                busy={busy || saving}
                onSave={() => void saveDrawing()}
                onOpen={openBrowser}
                onNew={newDrawing}
              />
              {shownMisfits && (
                <div className={styles.misfits} role="status">
                  <p>
                    {`${listOf(shownMisfits.files)} ${shownMisfits.files.length === 1 ? "isn’t" : "aren’t"} on a page the size of the first file’s, so ${shownMisfits.files.length === 1 ? "it" : "they"} may not line up.`}
                  </p>
                  <Button size="sm" variant="secondary" onClick={openStudio}>
                    Line up in Studio
                  </Button>
                </div>
              )}
            </div>
          </Card>
          )}
          {/* The same Pen card as Studio's; the units, and its plotting-only rows, are Plot's alone.
              Out with no drawing open too while Setup is, to choose what a sheet is drawn with. */}
          {(fileName || setupOpen) && penCard && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
                <PresetSection
                  label={toolLabel}
                  presets={presets}
                  active={active}
                  tiltOn={tiltOn}
                  onTilt={(name, on) => setTiltChoice((c) => ({ ...c, [name]: on }))}
                  dragOn={dragOn}
                  onDrag={(name, on) => setDragChoice((c) => ({ ...c, [name]: on }))}
                  paletteOpen={paletteOpen}
                  hudOpen={hudOpen}
                  onHud={() => setHudOpen((open) => !open)}
                  onPalette={() => setPaletteOpen((open) => !open)}
                  onInk={setInk}
                  changed={presetChanged}
                  disabled={plotting}
                  onApply={applyPreset}
                  onSave={savePresetAsked}
                  onDelete={askToDeletePreset}
                />
            </div>
          </Card>
          )}
          {/* The Artboard card, as Studio and Image show it: the drawing's own size and the margins
              the artwork sits inside, read from the drawing and written back into it. The surface's
              colour lives here too, in all three apps - it is the ground the art is made on, not a
              fact about the sheet (2026-11-23). Changing the size here does not scale the artwork:
              Plot never scales. */}
          {(fileName || setupOpen) && artboardCard && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <Section title="Layout" icon={panelIcon("layout")} collapsibleKey="plot-layout">
                {/* The artboard said, not offered. It used to be Studio's whole Artboard section
                  with every control disabled - four margin fields and five colour swatches you
                  couldn't press - which looked broken and told you nothing Plot acts on: the
                  margins drive nothing here, and the marks grow the page round the artboard rather
                  than sitting in them. The size is the one fact that matters at the machine, since
                  it is what has to fit the sheet (Tom, 2026-11-24). */}
                {sizes && (
                <div className={controls.statedRow}>
                  <p className={controls.stated}>
                    Artboard
                    <span className={controls.statedValue}>
                      {`${fmtLen(sizes.artboard.w * 25.4, settings.units, false)} × ${fmtLen(sizes.artboard.h * 25.4, settings.units)}`}
                    </span>
                  </p>
                  {/* Beside the size they turn, rather than down with the numbers. */}
                  {fileName && <TurnButtons disabled={plotting} onTurn={turnArtboard} />}
                </div>
                )}
                {/* The margins the piece was laid out with. Said, not offered: they belong to the
                  drawing and are set in Studio, but what Plot adds lands against them, so they have
                  to be visible here (Tom, 2026-11-25). Four different numbers are said top, right,
                  bottom, left, the way a page's margins are always listed. */}
                {sizes && (
                <div className={controls.statedRow}>
                  <p className={controls.stated}>
                    Margins
                    <span className={controls.statedValue}>{marginsSaid(marginsTimes(marginsTurned(sizes.margins, rotation), 25.4), settings.units)}</span>
                  </p>
                </div>
                )}
                {/* The sheet it goes on. It was a card of its own until 2026-11-24, which left the
                  three numbers you think about together - the piece, the sheet, where one sits on
                  the other - split across two cards, and the card it left behind was a dropdown and
                  a line of text. Shown without a drawing too: Setup makes a calibration sheet, and
                  the sheet is the piece then (Tom, 2026-11-24). */}
                <PaperSection
                  w={settings.paper_w}
                  h={settings.paper_h}
                  sizeId={paperSizeId}
                  units={settings.units}
                  disabled={plotting}
                  onSize={pickPaperSize}
                  // Turned or typed, the paper is named by its size: Custom, unless it is one of the list's.
                  onDimensions={(paper_w, paper_h) => updateSettings(longEdgeAcross({ paper_size: "custom", paper_w, paper_h }))}
                />
                {/* Where that artboard lands on the sheet, and which way round - straight into the
                  card, under no heading of its own. Layout is the same question in all three apps -
                  how big the piece is, where it sits, which way it lies, none of it touching the
                  artwork - and in Plot this is the whole of it, so a "Position" heading over one
                  line of fact named a section that was the card (Tom, 2026-11-24). It was a card of
                  its own before that, "Plot position", in the rail's lower group beside the
                  plotter's own controls, away from the two cards it is entirely about. */}
                {fileName && (
                <PositionSection
                  placement={placement}
                  minPlacement={minPlace}
                  // What the marks reach before the artboard: the fields say where the plot starts.
                  pad={padMm}
                  units={settings.units}
                  disabled={plotting}
                  onChange={(p) => setPlacement(p)}
                />
                )}
              </Section>
            </div>
          </Card>
          )}
          {/* After Pen, in the order of the rail's buttons. */}
          {queueCard && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <QueueSection
                items={queue}
                current={queueCurrent}
                next={queueNext}
                canAddOpen={Boolean(status?.file_path) && !queueCurrent}
                disabled={busy}
                onAddOpen={() => status?.file_path && fileName && addToQueue([{ name: fileName, path: status.file_path }])}
                onAddFiles={() => setQueuePicking(true)}
                onOpen={openQueued}
                onDone={(id, done) => changeQueue(queue.map((i) => (i.id === id ? { ...i, done } : i)))}
                onRemove={(id) => changeQueue(queue.filter((i) => i.id !== id))}
                onRemoveDone={() => changeQueue(queue.filter((i) => !i.done))}
                onMove={moveInQueue}
              />
            </div>
          </Card>
          )}
          {/* Drop paths: the same card as Studio's, the setting saved into the drawing. */}
          {fileName && dropCard && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <DropPathsSection on={drop.on} rule={drop.rule} onChange={(on, rule) => setDrop({ on, rule })} counts={dropCounts} disabled={busy} />
            </div>
          </Card>
          )}
          {/* One card for everything Plot adds to the print, under its own heading, with a section
            for each: the three are separate decisions, and each folds on its own (Tom, 2026-11-24). */}
          {marksCard && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <Section title="Plotter&rsquo;s marks" icon={panelIcon("marks")} collapsibleKey="plot-marks">
                <TrimMarksSection
                  marks={trimMarks}
                  busy={busy}
                  refused={fileName ? undefined : "Open a drawing to plot it with trim marks."}
                  // The numbers are the component's, not the drawing's: a file saved with others is
                  // plotted with these (Tom, 2026-11-24). Only the ink is the drawing's own.
                  onChange={(marks) => { record(); setTrimMarks(marks && { ...marks, ...DEFAULT_TRIM, ink: marks.ink ?? darkestInk() }); }}
                />
                <BlocksSection
                  blocks={blocks}
                  units={settings.units}
                  busy={busy}
                  refused={fileName ? undefined : "Open a drawing to give it color blocks."}
                  onBlocks={(next) => { record(); setBlocks(next); }}
                />
                <SignatureSection
                  signature={signature}
                  units={settings.units}
                  busy={busy}
                  refused={fileName ? undefined : "Open a drawing to sign it."}
                  onSignature={(next) => { record(); setSignature(next && { ...next, ink: next.ink ?? darkestInk() }); }}
                />
              </Section>
            </div>
          </Card>
          )}
          {setupOpen && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <Section title="Setup" icon={<SettingsIcon />}>
                <p className={controls.hint}>Getting the pens ready, for the pen and paper chosen above. The gear puts this away.</p>
              </Section>
              <CalibrationSection
                tool={active ?? null}
                busy={busy || sheetBusy}
                sheetOpen={Boolean(sheetLayoutNow)}
                sheetIsTool={sheetIsTool}
                strangers={strangers}
                onNewSheet={() => replacing(() => void makeSheet("calibration"))}
                onNewPairs={() => replacing(() => void makeSheet("pairs"))}
                onReadPhoto={readSheetPhoto}
              />
              <Section title="Appearance" action={<ThemeToggle />}>
                <p className={controls.hint}>Light or dark. Studio and Image follow the same choice.</p>
              </Section>
            </div>
          </Card>
          )}
          {fileName && layerViews.length > 0 && (
            <Card variant="flat" className={styles.controls}>
              <div className={`${styles.cardBody} ${controls.cardSections}`}>
                <LayersSection
                  mode={layerMode}
                  onMode={setLayerMode}
                  layers={layerViews}
                  target={printLayer}
                  linksOf={(id) => linksOf.get(id) ?? []}
                  onLink={linkLayers}
                  onUnlink={unlinkLayers}
                  // What the next plot draws: the chosen layer and its links, or - in a drawing with only
                  // one layer to plot, where nothing has to be chosen - that layer.
                  printing={printIds.length ? printIds : plottableLayers.length === 1 ? [plottableLayers[0].id] : []}
                  hatchSpacing={hatchSpacing}
                  onHatch={setLayersHatch}
                  printed={status?.printed_layers ?? []}
                  onTarget={setPrintLayer}
                  onPlot={canPlot ? startPlot : null}
                  plotLabel={plotLabel}
                  onVisible={setLayerVisible}
                  paletteFor={paletteFor}
                  toolFor={() => active?.name ?? "this pen"}
                  onColor={colorAndNameLayer}
                  onSort={sortLayersByLightness}
                  onResetPrinted={resetPrinted}
                  disabled={plotting}
                />
              </div>
            </Card>
          )}
          {(SHOW_PEN_AND_SPEED || SHOW_PLOTTER_MODEL) && (
            <Card variant="flat" className={styles.controls}>
              <form className={styles.controlsForm} onSubmit={(e) => e.preventDefault()} autoComplete="off">
                {SHOW_PEN_AND_SPEED && (
                  <>
                    <PenSection
                      settings={settings}
                      disabled={plotting}
                      busy={busy}
                      onChange={updateSettings}
                      onSetupHeight={() => manual("pen_setup")}
                      onTest={() => manual("pen_test")}
                    />
                    <SpeedSection settings={settings} handling={info?.handling ?? []} disabled={plotting} onChange={updateSettings} />
                  </>
                )}
                {SHOW_PLOTTER_MODEL && (
                  <PlotterSection settings={settings} models={info?.models ?? []} disabled={plotting} onChange={updateSettings} />
                )}
              </form>
            </Card>
          )}
          {/* Last in the rail, always: what is set less often, from its own toolbar. Where it goes and
            how it's plotted only mean something once there's a drawing. */}

          {plotterConnected && fileName && optionsCard && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <Section title="Plot options" icon={panelIcon("options")} collapsibleKey="plot-options-card">
                <PlotOptionsSection
                  settings={settings}
                  disabled={plotting}
                  onChange={updateSettings}
                  handling={info?.handling ?? []}
                  skipTiny={skipTiny}
                  onSkipTiny={(mm) => { record(); setSkipTiny(mm); }}
                  skipped={estimate?.skipped_tiny ?? null}
                />
              </Section>
            </div>
          </Card>
          )}
          {plotterConnected && utilitiesCard && (
          <Card variant="flat" className={styles.controls}>
            <div className={`${styles.cardBody} ${controls.cardSections}`}>
              <MachinePanel
                model={model}
                units={settings.units}
                carriage={status?.carriage}
                stepIndex={stepIndex}
                onStepIndex={setStepIndex}
                busy={busy}
                walkSupported={info?.walk_supported ?? true}
                message={machineMessage}
                onWalk={walk}
                onHome={() => manual("home")}
                onRaise={() => manual("raise_pen")}
                onLower={() => manual("lower_pen")}
                onRelease={() => manual("release")}
                onSetupHeight={() => manual("pen_setup")}
                onTestPen={() => manual("pen_test")}
                showPenUp={showPenUp}
                onShowPenUp={setShowPenUp}
              />
            </div>
          </Card>
          )}
        </div>
      </main>
    </div>
  );
}
