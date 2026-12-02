import { useEffect, useState, type ReactNode } from "react";
import { api, postJSON } from "../../shared/lib/api";
import { Button, ButtonRound, Card, Checkbox, InputSelect, Segment, SegmentedControl } from "@tomcoggia/ui";
import { ChevronRight, Plus, Stamp, Trash2 } from "lucide-react";
import { Section } from "../../shared/components/controls/Section";
import { SaveAs } from "../../shared/components/controls/SaveAs";
import { panelIcon } from "../../shared/components/PanelToolbar";
import { NumberField } from "../../shared/components/controls/NumberField";
import controls from "../../shared/components/controls/controls.module.css";
import { BLACK_SHARE, CENTER_DEFAULTS, KEY_FROM, mostColorsOf, MOST_LAYERS, MOST_SIDE_LAYERS, MOST_PASSES, paperToneOf, OUTLINE_DEFAULTS, paintDefaultsOf, SILHOUETTE_DEFAULTS, STREAM_DEFAULTS, ONE_LINE_DEFAULTS, ONE_LINE_MOST, SCRIBBLE_DEFAULTS, SKETCH_LINES, sketchLinesOf, type SketchLines, HILBERT_DEFAULTS, RECURSIVE_DEFAULTS, RECURSIVE_REACH_MOST, type RecursiveWander, WAVE_DEFAULTS, ANGLE_PRESETS, centerModeOf, EDGE_DEFAULTS, hatchShortestOf, BUILT_IN_INK_SETS, inkSetOf, inksSaid, type InkSet, SQUIGGLE_DRAW, SQUIGGLE_INKSCAPE, SQUIGGLE_INKSCAPE_RANGES, SQUIGGLE_RANGES, coverSteps, squiggleDrawOf, squiggleInkscapeOf, type AnglePreset, type SquiggleDraw, type SquiggleInkscape, type PlateSet, photoMarks, photoMode, type Photo, type Plate } from "../../shared/lib/drawing/photo";
import type { EdgeGen } from "../../shared/lib/drawing/edgeMask";
import { MaskCard } from "./MaskCard";
import { boxOf, type Shape } from "../../shared/lib/drawing/shapes";
import styles from "../App.module.css";
import { EFFECTS, effectOf } from "./EffectToolbar";
import { INTENTS, usesBpc, type Rendering } from "../../shared/lib/drawing/icc";

/**
 * Add pass and the presets, off the Image card for now (2026-10-15): they made it confusing, and are
 * to be thought about again - where they belong, and what a pass is. A drawing with passes already
 * keeps them, each with its card. True puts both back as they were.
 */
const SHOW_PASSES_AND_PRESETS = false;

/** What the card does to the photo. Each acts on the chosen photo, and on all its layers where it should. */
export interface PhotoActions {
  /** Pick a picture to put in place of the image, keeping every setting. */
  replace: () => void;
  /** Read the photo's file again, where it was opened from NextDraw's file browser and so is known. */
  reload: () => void;
  /** Make the effect's lines into layers of their own, and leave the image waiting for the next effect. */
  bake: (effectLabel: string) => void;
  /** Start cropping the image on the page, or, while cropping, keep the crop or leave it. */
  crop: () => void;
  cropDone: () => void;
  cropCancel: () => void;
  /** Keep how the image is drawn - layers, passes, settings, pens, edge - as a preset; `taken` are the names in use. */
  /** Keep how the image is drawn under this name. True once it is saved. */
  savePreset: (name: string) => Promise<boolean>;
  /** Draw the image as a saved preset says, keeping its picture and place. */
  applyPreset: (name: string) => Promise<void>;
  deletePreset: (name: string) => Promise<void>;
  /** Another effect over the image, on a layer of its own on top: its card asks for the effect, and the toolbar's choice draws it. */
  addPass: () => void;
  /** The chosen pass taken off the image (never the last). */
  removePass: () => void;
  /** Work on another pass: one of its layers' shapes, by id. */
  pickPass: (id: string) => void;
  /** Add a picture to the edge mask library - its black is paper - and lay it over the whole image. */
  addEdgeMask: (file: File, taken: string[]) => Promise<void>;
  /** Lay a mask from the library over the whole image; no name takes it off. */
  chooseEdgeMask: (name: string | undefined) => Promise<void>;
  /** Take a mask out of the library; drawings that use it keep their copy. */
  deleteEdgeMask: (name: string) => Promise<void>;
  /**
   * Ask before doing something, in the band at the top. Not window.confirm, which an embedded
   * browser answers "no" to without showing anything. Naming is the cards' own (SaveAs).
   */
  ask: (q: { text: string; confirmLabel: string; onYes: () => void }) => void;
  /** Lay a made edge over the whole image. */
  setEdgeGen: (gen: EdgeGen) => void;
  /** Keep the made edge in the library as a picture. */
  /** Keep the made edge in the mask library under this name. True once it is saved. */
  saveEdgeGen: (name: string) => Promise<boolean>;
  switchMode: (to: "value" | "colour" | "flat" | "cmyk" | "profile" | "separations") => void;
  /** Split the image by a printer's color profile, by its path, at a rendering intent (0 to 3) and
   *  with or without black point compensation. */
  setProfile: (path: string, rendering: Rendering) => void;
  /** Change settings of the photo - this layer's, or every layer's when "All layers" is on. */
  set: (patch: Partial<Photo>) => void;
  split: (count: number) => void;
  /** Split by colour into the `count` pens that come nearest the photo as they really come out on paper. */
  splitBestFit: (count: number) => void;
  /**
    * Split the image into flat colors again: into this many (absent, as many as the picture has), and
    * in the image's own colors or the palette's nearest pens (absent, however it is split now).
    */
  splitFlat: (count?: number, own?: boolean) => void;
  /** Split by best fit again, with or without two pens hatched across each other. */
  setPairs: (on: boolean) => void;
  setKeyLayer: (on: boolean) => void;
  /** B&W split around the paper: so many layers darker than it and lighter, the tones between left bare. */
  splitAround: (dark: number, light: number) => void;
  /** Which of the picture's tones a photo split around the paper leaves bare, as darkness from and to. */
  setPaperTone: (tone: [number, number]) => void;
  /** With no pen preset: draw the layer in hand - or a CMYK plate's layer - in any color, from the picker. */
  setColor: (color: string, plate?: Plate) => void;
  /** Split into a set of plates: CMYK, or CMYK with more inks. */
  splitCmyk: (set: PlateSet) => void;
  /** Separate the image into a set of inks of your own, picked from the Inks menu. */
  splitOwnInks: (set: InkSet) => void;
  /** Keep the inks the image is separated into now as a named set. */
  /** Keep the inks the image is separated into under this name. True once it is saved. */
  saveInkSet: (name: string, folder?: string) => Promise<boolean>;
  /** Set the layers' angles: a preset newly chosen, or the whole set turned by so many degrees. */
  setAngles: (change: { preset?: AnglePreset; by?: number }) => void;
  /** Pick one of the photo's bands to set, and draw on its layer. */
  pickBand: (id: string, layerId: string) => void;
}

interface Props {
  /** The chosen shape, which is a photo. */
  shape: Shape & { photo: Photo };
  /** The pens have been changed by hand and are no longer the ink set's own. */
  inksChanged: boolean;
  title: string;
  shapes: Shape[];
  busy: boolean;
  /** How many of the photo's layers are targeted in the Layers card - where a layer's settings go -
   *  and how many it has. */
  targeted: number;
  layerCount: number;
  /** The layer whose settings the card shows. */
  shownName: string;
  actions: PhotoActions;
  /** Being cropped on the page: Done and Cancel show under the card's buttons. */
  cropping?: boolean;
  /** Whether the photo's own card - turning, brightness and contrast, its size on the page - is out. */
  infoCard?: boolean;
  /** The pen's line width, in mm: with the spacing, how much paper the lines can cover. */
  penWidthMm?: number;
  /** Whether the effect's cards - its own and Split - are out. */
  effectCards?: boolean;
  /** The Layers card, the app's: under the Image card, above the effect's. */
  layersCard?: ReactNode;
  /** The Adjustments card, when it's out: under the Layers card. */
  adjustCard?: ReactNode;
  /** The Vignette card, when it's out: under the Adjustments card. */
  vignetteCard?: ReactNode;
  /** Whether the Mask card is out: under the Vignette card. */
  maskCard?: boolean;
}

/**
 * The chosen photo's card - in the drawing's rail, and in image conversion's under its own: how it is
 * split into layers, sized to the page, and what each layer's lines are drawn as.
 */
export function PhotoCard({ shape, inksChanged, title, shapes, busy, targeted, layerCount, shownName, actions, cropping = false, penWidthMm = 0.5, infoCard = true, effectCards = true, layersCard, adjustCard, vignetteCard, maskCard = false }: Props) {
  // The presets, shared between Macs; and the one last picked here, for Delete.
  const [presets, setPresets] = useState<string[]>([]);
  // Randomize pressed, its new scribble not yet drawn.
  const [scribbling, setScribbling] = useState(false);
  const readPresets = () => api<{ presets: string[] }>("/api/image-presets").then((r) => setPresets(r.presets)).catch(() => {});
  useEffect(() => { readPresets(); }, []);
  const [presetPicked, setPresetPicked] = useState("");
  // The ink sets of your own, shared between Macs: read once, and again after one is saved or dropped.
  const [inkSets, setInkSets] = useState<{ name: string; set: InkSet }[]>([]);
  const [inkSetsFolder, setInkSetsFolder] = useState("");
  const readInkSets = () => api<{ sets: { name: string; set: InkSet }[]; folder: string }>("/api/ink-sets")
    .then((r) => { setInkSets(r.sets); setInkSetsFolder(r.folder ?? ""); })
    .catch(() => {});
  useEffect(() => { readInkSets(); }, []);
  const photo = shape.photo;
  // The set the image is separated into, when it is one of your own rather than a built-in.
  const ownSet = inkSetOf(photo).own ? inkSetOf(photo) : undefined;
  const presetsBlocked = Boolean(photo.separation && !photo.profile);
  // The printer profiles in NextDraw's Color profiles folder: read once Profile is chosen, and again
  // after the folder is opened to add some.
  const [profiles, setProfiles] = useState<{ name: string; file: string; inks: number; names?: string[]; black?: boolean }[]>([]);
  const readProfiles = () => api<{ profiles: typeof profiles }>("/api/color-profiles").then((r) => setProfiles(r.profiles)).catch(() => {});
  useEffect(() => { void readProfiles(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Back from the Finder, having added profiles to the folder: the list again.
  useEffect(() => {
    if (!photo.profile) return;
    const again = () => void readProfiles();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [photo.profile]); // eslint-disable-line react-hooks/exhaustive-deps
  // Profile chosen with no profiles in the folder yet: said here, in the card, with the way to the
  // folder - not at the top of the page, which may be scrolled out of sight. Where the folder is.
  const [noProfiles, setNoProfiles] = useState<string | null>(null);
  useEffect(() => setNoProfiles(null), [shape.id, photo.profile]);
  const chooseProfile = () => {
    api<{ profiles: typeof profiles; folder: string }>("/api/color-profiles").then((r) => {
      setProfiles(r.profiles);
      if (r.profiles.length) actions.switchMode("profile");
      else setNoProfiles(r.folder);
    }).catch(() => actions.switchMode("profile"));
  };
  const showProfiles = () => void postJSON("/api/color-profiles/show").then(() => readProfiles()).catch(() => {});
  // Back from the Finder with profiles added: Profile, as was asked for.
  useEffect(() => {
    if (noProfiles === null) return;
    const again = () => void api<{ profiles: typeof profiles }>("/api/color-profiles").then((r) => {
      if (r.profiles.length) {
        setProfiles(r.profiles);
        actions.switchMode("profile");
      }
    }).catch(() => {});
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [noProfiles]); // eslint-disable-line react-hooks/exhaustive-deps
  // A drawing from before the folder kept the profile's whole path: its file name is what's listed.
  // The last option of the Inks menu: not an ink set but the way to the folder the profiles live in.
  const PROFILES_OPTION = "__profiles__";
  // What the Inks menu shows once the pens have been changed by hand: not a set to choose, a state
  // to report, so it is there only while it applies and can't be picked.
  const MODIFIED_OPTION = "__modified__";
  const profileFile = photo.profile ? photo.profile.slice(photo.profile.lastIndexOf("/") + 1) : "";
  const chosenProfile = profiles.find((p) => p.file === profileFile);
  const rendering: Rendering = { intent: photo.profileIntent ?? 0, bpc: photo.profileBpc };
  // How many inks a photo split by colour is in: its layers, not counting the key.
  const inks = photo.group ? shapes.filter((sh) => sh.photo?.group === photo.group && !sh.photo?.key).length : 1;
  const b = boxOf(shape);
  const marks = photoMarks(photo, b.x1 - b.x0, b.y1 - b.y0);
  const effect = EFFECTS.find((e) => e.key === effectOf(photo))!;
  // Silhouette reads the picture as paint or paper and nothing between, so it has no tones or colours
  // to split by: a photo drawn that way is one layer. Separations stay as they are, a plate each.
  // The image's passes, in the order they were added: each its own effect and layers over one picture.
  const passes = (() => {
    const members = photo.link ? shapes.filter((sh) => sh.photo?.link === photo.link) : [shape];
    const byPass = new Map<string, Shape[]>();
    for (const sh of members) {
      const key = sh.photo!.group ?? sh.id;
      byPass.set(key, [...(byPass.get(key) ?? []), sh]);
    }
    return [...byPass.values()].map((list) => ({
      id: list[0].id,
      effect: EFFECTS.find((e) => e.key === effectOf(list[0].photo!))!,
      idle: Boolean(list[0].photo!.idle),
      layers: list.length,
      mine: list.some((sh) => sh.id === shape.id || (photo.group && sh.photo?.group === photo.group)),
    }));
  })();
  // How traced lines are drawn - Centerlines' and Edges': curves, straight lines, or mixed.
  const lineModes = (() => {
                      const mode = photo.style === "edges" ? photo.centerMode ?? "mixed" : centerModeOf(photo);
                      const corners = (
                        <div title="Where a line turns more than this, it keeps a sharp corner rather than being rounded through it. 0 rounds every turn">
                          <NumberField label="Corners" unit="°" min={0} max={179} step={5} value={photo.centerCornerDeg ?? 0} onChange={(v) => actions.set({ centerCornerDeg: v > 0 ? Math.min(179, v) : undefined })} />
                        </div>
                      );
                      const within = (
                        <div title="How far a straight segment may stray from the traced line: more makes fewer, longer straight lines">
                          <NumberField label="Tolerance" unit="mm" min={0.05} max={5} step={0.05} value={photo.centerStraightMm ?? CENTER_DEFAULTS.straightMm} onChange={(v) => actions.set({ centerStraightMm: Math.max(0.05, v) })} />
                        </div>
                      );
                      return (
                        <>
                          <SegmentedControl size="sm" variant="dark" aria-label="Lines drawn as">
                            <Segment selected={mode === "curves"} title="Lines drawn as smooth curves" onClick={() => actions.set({ centerMode: "curves" })}>Curves</Segment>
                            <Segment selected={mode === "mixed"} title="Straight where a line runs straight, curved where it bends" onClick={() => actions.set({ centerMode: "mixed" })}>Mixed</Segment>
                            <Segment selected={mode === "straight"} title="Lines drawn as straight segments: straight edges dead straight, every corner sharp. A circle is still a circle" onClick={() => actions.set({ centerMode: "straight" })}>Straight</Segment>
                          </SegmentedControl>
                          <div className={`${styles.fillRow} ${styles.oneRow}`}>
                            {mode === "curves" && corners}
                            {mode === "straight" && within}
                            {mode === "mixed" && (
                              <>
                                {within}
                                <div title="A straight stretch at least this long is drawn as a straight line; shorter ones are where the line bends, and are drawn as curves">
                                  <NumberField label="Straight" unit="mm" min={0.5} max={50} step={0.5} value={photo.centerLongMm ?? CENTER_DEFAULTS.longMm} onChange={(v) => actions.set({ centerLongMm: Math.max(0.5, v) })} />
                                </div>
                                {corners}
                              </>
                            )}
                          </div>
                        </>
                      );
                    })();
  // Silhouette, Edges and Centerlines are one layer each: no tones or colors to divide. A centerline
  // is a stroke in the picture drawn once down its middle, so a second layer only traces the same
  // strokes again - and the dark/light pens split never reached it at all (Tom, 2026-11-28).
  const splits = photo.separation || (effect.key !== "silhouette" && effect.key !== "edges" && effect.key !== "centerlines");
  // How the photo is split into pens: B&W, CMYK or Colour, with that mode's own settings. The whole
  // drawing's - in the Color mode card, above every effect's own card.
  // Separations - a Multichannel file's channels, or a folder's plates - can be joined into one picture
  // and split any of the ways a photo is; their own plates come back as Channels.
  const channels = photoMode(photo) === "separations" || Boolean(photo.modes?.separations?.length);
  const modeControl = (
    <SegmentedControl size="sm" variant="dark" aria-label="Color mode">
      {/* A Multichannel file's own channels, a plate each: there to come back to once it's split another way. */}
      {channels && <Segment selected={noProfiles === null && photoMode(photo) === "separations"} title="Channels: the file's own separations, a layer for each of its channels in its ink" onClick={() => { setNoProfiles(null); actions.switchMode("separations"); }}>Channels</Segment>}
      <Segment selected={noProfiles === null && photoMode(photo) === "value"} title="B&W: the image as black and white, in one color or split into tone bands" onClick={() => { setNoProfiles(null); actions.switchMode("value"); }}>B&amp;W</Segment>
      <Segment selected={noProfiles !== null || photoMode(photo) === "cmyk" || photoMode(photo) === "profile"} title="Inks: the image separated into a set of inks, each drawn across the whole image and blended on paper - print's CMYK, CMYK with the extended-gamut inks, a printer's color profile, or a set of your own" onClick={() => { setNoProfiles(null); if (photoMode(photo) !== "profile") actions.switchMode("cmyk"); }}>Inks</Segment>
      {/* The image cut into areas, each drawn in one color - whether those colors are searched for in
        the pen's palette or read from the image itself, which is a choice inside this mode rather
        than a mode of its own: both cut the image up the same way. */}
      <Segment selected={noProfiles === null && (photoMode(photo) === "colour" || photoMode(photo) === "flat")} title="Image: the image cut into areas of color, each drawn in one pen - the colors either searched for in the pen's palette or read from the image itself" onClick={() => { setNoProfiles(null); if (photoMode(photo) !== "flat") actions.switchMode("colour"); }}>Image</Segment>
    </SegmentedControl>
  );
  const colourMode = (
    <>
      {photoMode(photo) === "separations" ? (
        // Separations made elsewhere: each layer is its own picture, split as it is until joined.
        // Which plate each is, and its pen, came from its file's name; its color is its swatch's.
        <>
          {modeControl}
          <p className={styles.empty}>A separation: this layer draws its own grayscale picture, more of its color where it's darker. The Picture view shows every plate in its ink, together; a layer's eye takes it out. Click a layer's name in the Layers card to see its settings; the targeted layers are the ones the settings change. Each plate's brightness and contrast are in the Adjustments card. B&amp;W, Inks, Image or Flat joins the plates into one picture in their inks and splits that; Channels brings the plates back. Replace with a Multichannel file swaps every plate for its own ink's channel; with any other picture, the shown plate alone.</p>
        </>
      ) : (
        <>
          {modeControl}
          {noProfiles !== null ? (
            <>
              <p className={styles.empty}>No color profiles yet. Put printer profiles (.icc) in {noProfiles} - Show folder opens it - and the image is split by the first of them when you come back.</p>
              <Button size="sm" variant="secondary" title="Open NextDraw's Color profiles folder in the Finder, making it the first time" onClick={showProfiles}>
                Show folder
              </Button>
            </>
          ) : photoMode(photo) === "cmyk" || photoMode(photo) === "profile" ? (
            <>
              {/* Which inks the image is separated into. Print's four plates, those with the
                extended-gamut inks, a printer's color profile, or a set of pens of your own: the
                question is the same one - which inks - so they are one menu. What differs is who
                works out how much of each ink goes where. A set of inks is solved here, against the
                pens' own colors as they come out on paper; a profile is solved by the profile. */}
              <div className={styles.menuRow}>
              <InputSelect
                size="md"
                label="Inks"
                value={photo.profile ? `icc:${profileFile}` : inksChanged ? MODIFIED_OPTION : inkSetOf(photo).key}
                title={photo.profile ? (photo.profileName ?? profileFile)
                  : inksChanged ? `The pens have been changed since ${inkSetOf(photo).label} chose them. Save them as a set of your own, or pick a set again to go back to its.`
                  : inkSetOf(photo).about ?? `${inkSetOf(photo).label}: inks of your own`}
                onChange={(e) => {
                  const picked = e.target.value;
                  if (picked === PROFILES_OPTION) return chooseProfile();
                  if (picked.startsWith("icc:")) return actions.setProfile(picked.slice(4), rendering);
                  const built = BUILT_IN_INK_SETS.find((set) => set.key === picked);
                  if (built) return actions.splitCmyk(built.key as PlateSet);
                  const own = inkSets.find((saved) => saved.set.key === picked);
                  if (own) actions.splitOwnInks(own.set);
                }}
              >
                {/* Only while it applies, and never choosable: picking "Modified" would mean nothing,
                  since the pens already are what it describes. */}
                {inksChanged && !photo.profile && (
                  <option value={MODIFIED_OPTION} disabled>{`Modified (was ${inkSetOf(photo).label})`}</option>
                )}
                {BUILT_IN_INK_SETS.map((set) => <option key={set.key} value={set.key}>{set.label}</option>)}
                {/* A set of your own that came with this drawing and isn't one of the saved ones:
                  listed so the menu can show what the image is actually separated into. */}
                {ownSet && !inkSets.some((saved) => saved.set.key === ownSet.key) && (
                  <option value={ownSet.key}>{`${ownSet.label} (this drawing's own)`}</option>
                )}
                {inkSets.length > 0 && (
                  <optgroup label="Your sets">
                    {inkSets.map((saved) => <option key={saved.set.key} value={saved.set.key}>{saved.name}</option>)}
                  </optgroup>
                )}
                {/* A profile this drawing uses that is no longer in the folder: still named, so the
                  menu says what the image is split by rather than showing someone else's set. */}
                {photo.profile && !profiles.some((p) => p.file === profileFile) && (
                  <option value={`icc:${profileFile}`}>{photo.profileName ?? profileFile}</option>
                )}
                {profiles.length > 0 && (
                  <optgroup label="Color profiles">
                    {/* How many inks it separates into: all that fits on the menu's one line, which
                      the control draws without truncating. Which inks they are is said under it,
                      for the profile chosen, where there is room for their names. */}
                    {profiles.map((p) => (
                      <option key={p.file} value={`icc:${p.file}`}>{`${p.name} - ${p.inks} inks`}</option>
                    ))}
                  </optgroup>
                )}
                <option value={PROFILES_OPTION}>Color profiles…</option>
              </InputSelect>
              {/* A profile decides its own ink amounts, so there is no black share to set: what it
                has instead is how its colors are fitted to those inks, which is set below. */}
              {!photo.profile && (
                /* How much of the colors' shared gray the black takes over, taken out of the rest: at
                  100% a gray or a black is black ink alone; at 0% the darks are the other inks laid
                  over each other, black only where they can't get dark enough. */
                <NumberField label="Black" unit="%" min={0} max={100} step={5} value={Math.round((photo.blackShare ?? BLACK_SHARE) * 100)} onChange={(v) => actions.set({ blackShare: v / 100 })} />
              )}
              </div>
              {/* What the chosen profile is for, where the menu has no room to say it: the inks it
                separates into, by name, as its own colorant table has them - CMYK + OGV, written
                out. Nothing for a profile that doesn't name its colorants. */}
              {photo.profile && chosenProfile?.names?.length && (
                <p className={styles.empty}>{`${inksSaid(chosenProfile.names, chosenProfile.inks)}: ${chosenProfile.names.join(", ")}`}</p>
              )}
              {/* How the image's colors are fitted to the profile's inks, on a line of its own:
                the intents are named as print names them, and half a card is not room for
                "Absolute colorimetric" - which this control wraps rather than cuts short. */}
              {photo.profile && (
                <InputSelect
                  size="md"
                  label="Intent"
                  value={String(photo.profileIntent ?? 0)}
                  title="How the photo's colors are fitted to the inks: Perceptual keeps how they relate, Relative colorimetric keeps the ones the inks can make exact, Saturation keeps them vivid"
                  onChange={(e) => actions.setProfile(photo.profile!, { ...rendering, intent: Number(e.target.value) })}
                >
                  {INTENTS.map((name, i) => <option key={name} value={i}>{name}</option>)}
                </InputSelect>
              )}
              {/* Only where it changes anything: Perceptual and Saturation bring the black down in
                their own tables, Absolute keeps the paper's, and a profile that doesn't say where
                its inks' black is (IA ECG B1C X) gives it nothing to work from. */}
              {photo.profile && usesBpc(rendering.intent ?? 0) && profiles.find((p) => p.file === profileFile)?.black !== false && (
                <Checkbox
                  size="md"
                  checked={Boolean(rendering.bpc)}
                  label="Black point compensation"
                  title="The photo's black brought to the darkest the inks make, and the shadows scaled to meet it, rather than every dark tone clipped to the same black"
                  onChange={(e) => actions.setProfile(photo.profile!, { ...rendering, bpc: e.target.checked })}
                />
              )}
              {/* The way to make a set of your own: separate the image any way at all, change each
                layer's pen in the Layers card to the one you want, and keep what you see. A profile's
                inks are the profile's, so there is nothing of yours to keep. */}
              {!photo.profile && (
                <SaveAs
                  label="Save ink set"
                  what="ink set"
                  suggest={ownSet?.label ?? "My inks"}
                  taken={inkSets.map((saved) => saved.name)}
                  title={inkSetsFolder ? `Keep these inks as a named set, in ${inkSetsFolder} - every Mac sees the same ones` : undefined}
                  onSave={(name) => actions.saveInkSet(name, inkSetsFolder).then((saved) => { if (saved) void readInkSets(); return saved; })}
                  beside={ownSet && inkSets.some((saved) => saved.set.key === ownSet.key) ? (
                    <ButtonRound
                      size="sm"
                      icon={<Trash2 />}
                      aria-label={`Delete the ink set ${ownSet.label}`}
                      title={`Delete the ink set ${ownSet.label}. The image stays as it is; only the saved set goes.`}
                      onClick={() => {
                        actions.ask({
                          text: `Delete the ink set ${ownSet.label}? The image stays as it is.`,
                          confirmLabel: "Delete it",
                          onYes: () => void api(`/api/ink-sets/${encodeURIComponent(ownSet.label)}`, { method: "DELETE" }).then(readInkSets),
                        });
                      }}
                    />
                  ) : undefined}
                />
              )}
            </>
          ) : photoMode(photo) === "flat" || photo.ink ? (
            <>
              {/* Both of these cut the image into areas and give each area one color; what differs is
                where the colors come from. Best fit searches the pen's palette for the colors that
                come nearest the image as they really come out on paper, mixing and hatching to get
                there. The image is read for the colors it is actually drawn in, and each one takes
                the nearest pen whole - one pen, one area, nothing mixed. Flatten, in Adjustments,
                is what makes an image worth reading that way. */}
              <SegmentedControl size="sm" variant="dark" aria-label="Colors from">
                <Segment
                  selected={!photo.flat}
                  title="Best fit: the pens that come nearest the image as they come out on paper, hatched to the coverage that matches and crossed where two together come nearer"
                  onClick={() => photo.flat && actions.splitBestFit(inks)}
                >Best fit</Segment>
                <Segment
                  selected={Boolean(photo.flat)}
                  title="The image: the colors the image is drawn in, read from it, each drawn whole in the nearest pen - nothing mixed, nothing approximated"
                  onClick={() => !photo.flat && actions.splitFlat(0)}
                >The image</Segment>
              </SegmentedControl>
              {photo.flat ? (
            <>
              {/* How many colors to flatten to. The picture has a number of its own, which is what it
                is read for; setting one here joins its nearest colors until that many are left, and
                reading them again goes back to the picture's own number. */}
              <div className={styles.fillRow}>
                <NumberField
                  label="Colors"
                  min={1}
                  max={mostColorsOf(photo)}
                  step={1}
                  value={inks}
                  onChange={(count) => actions.splitFlat(count)}
                />
                <Button size="sm" variant="secondary" onClick={() => actions.splitFlat(0)}>As many as it has</Button>
              </div>
              {/* The colors the layers draw in: the palette's nearest pens, or the ones read from the
                picture itself - for inks that aren't a tool's palette, or to see it flattened before
                any pen is chosen. */}
              <div className={styles.fillRow}>
                <Checkbox size="md"
                  checked={Boolean(photo.flatOwn)}
                  label="Image's own colors"
                  title="Each layer keeps the color read from the image, rather than taking the palette's nearest pen"
                  onChange={(e) => actions.splitFlat(undefined, e.target.checked)}
                />
              </div>
              <p className={styles.empty}>
                {`${inks} flat ${inks === 1 ? "color" : "colors"}${photo.flatCount ? "" : " read"} from this image, drawn in ${photo.flatOwn ? `the image's own ${inks === 1 ? "color" : "colors"}` : `the ${inks === 1 ? "pen" : "pens"} nearest ${inks === 1 ? "it" : "them"}`}. Paint draws each as a solid area; the other effects fill it their own way.`}
              </p>
            </>
              ) : (
            <>
              {/* The pens are chosen by best fit: the ones that come nearest the photo as they really come out on paper. */}
              <div className={styles.fillRow}>
                <NumberField
                  label="Colors"
                  min={1}
                  max={mostColorsOf(photo)}
                  step={1}
                  value={inks}
                  onChange={actions.splitBestFit}
                />
                {/* Colour layers overlap where colours blend: a part of the photo is drawn by every
                  layer whose colour is nearly as close as the nearest, within this. */}
                {photo.group && <NumberField label="Bleed" unit="%" min={0} max={25} step={1} value={Math.round((photo.bleed ?? 0) * 100)} onChange={(v) => actions.set({ bleed: v / 100 })} />}
              </div>
              <div className={styles.fillRow}>
                {/* Two pens hatched across each other, for colours neither makes alone - an olive
                  from a yellow under a dark green. Each pen's layer gets its own angle so the lines cross. */}
                <Checkbox size="md"
                  checked={Boolean(photo.fitPairs)}
                  label="Overlay"
                  onChange={(e) => actions.setPairs(e.target.checked)}
                />
                {/* A key ink over the colours, darkening shadows the colour layers can't reach alone.
                  Its pen is the layer's: change it with the layer's dot. */}
                <Checkbox size="md"
                  checked={Boolean(photo.keyInk)}
                  label="Key layer"
                  onChange={(e) => actions.setKeyLayer(e.target.checked)}
                />
              </div>
              {photo.keyInk && (
                // The key's shading over the colours: how dark a part must be before it's shaded, and
                // how heavy the shading gets at black. The colours under it draw as they would without it.
                <div className={styles.fillRow}>
                  <NumberField label="Shading starts at" unit="%" min={0} max={95} step={5} value={Math.round((photo.keyFrom ?? KEY_FROM) * 100)} onChange={(v) => actions.set({ keyFrom: v / 100 })} />
                  <NumberField label="Key strength" unit="%" min={0} max={100} step={5} value={Math.round((photo.keyStrength ?? 1) * 100)} onChange={(v) => actions.set({ keyStrength: v / 100 })} />
                </div>
              )}
            </>
              )}
            </>
          ) : (
            <>
              {/* One pen darker than the paper, in tone layers - or the paper as one of the tones, pens
                darker and lighter than it either side: black and white on gray, the midtones bare. */}
              <SegmentedControl size="sm" variant="dark" aria-label="Pens">
                <Segment selected={!photo.side} title="Dark pen: one pen darker than the paper, in tone layers from light to dark" onClick={() => photo.side && actions.split(1)}>Dark pen</Segment>
                <Segment selected={Boolean(photo.side)} title="Dark + light pens: pens darker than the paper draw the shadows, pens lighter than it the highlights, and the tones between are bare paper" onClick={() => !photo.side && actions.splitAround(1, 1)}>Dark + light pens</Segment>
              </SegmentedControl>
              {photo.side ? (() => {
                const members = photo.group ? shapes.filter((sh) => sh.photo?.group === photo.group) : [shape];
                const dark = members.filter((sh) => sh.photo?.side === "dark").length;
                const light = members.filter((sh) => sh.photo?.side === "light").length;
                const [p0, p1] = paperToneOf(photo);
                return (
                  <>
                    <div className={styles.fillRow}>
                      <NumberField label="Dark layers" min={light ? 0 : 1} max={MOST_SIDE_LAYERS} step={1} value={dark} onChange={(v) => actions.splitAround(v, light)} />
                      <NumberField label="Light layers" min={dark ? 0 : 1} max={MOST_SIDE_LAYERS} step={1} value={light} onChange={(v) => actions.splitAround(dark, v)} />
                    </div>
                    <div className={styles.fillRow}>
                      <NumberField label="Paper from" unit="%" min={0} max={Math.round(p1 * 100)} step={1} value={Math.round(p0 * 100)} onChange={(v) => actions.setPaperTone([v / 100, p1])} />
                      <NumberField label="Paper to" unit="%" min={Math.round(p0 * 100)} max={100} step={1} value={Math.round(p1 * 100)} onChange={(v) => actions.setPaperTone([p0, v / 100])} />
                    </div>
                    <p className={styles.empty}>
                      {`Tones from ${Math.round(p0 * 100)}% to ${Math.round(p1 * 100)}% dark are left as bare paper. Darker ones are drawn in the dark ${dark === 1 ? "pen" : "pens"}, lighter ones in the light ${light === 1 ? "pen" : "pens"}, with more lines the further they are from the paper.`}
                    </p>
                  </>
                );
              })() : (
                <NumberField
                  label="Tone layers"
                  min={1}
                  max={MOST_LAYERS}
                  step={1}
                  value={photo.group ? shapes.filter((sh) => sh.photo?.group === photo.group).length : 1}
                  onChange={actions.split}
                />
              )}
            </>
          )}
        </>
      )}
    </>
  );
  // How far the layers reach into each other where they meet: the whole photo's.
  const bleed = (
    <>
      {photo.band && (() => {
        const [lo, hi] = photo.band;
        const bleed = photo.bleed ?? 0;
        // Split around the paper, a band is a share of its side, from the paper outwards: said as the
        // picture's own darkness.
        const [p0, p1] = paperToneOf(photo);
        const real = (t: number) => (photo.side === "dark" ? p1 + (1 - p1) * t : photo.side === "light" ? p0 * (1 - t) : t);
        const ends = [real(Math.max(0, lo - (lo > 0 ? bleed : 0))), real(Math.min(1, hi + (hi < 1 ? bleed : 0)))];
        const from = Math.round(Math.min(...ends) * 100);
        const to = Math.round(Math.max(...ends) * 100);
        return (
          <>
            {/* How far the bands reach into each other, so their lines overlap where they meet. */}
            <NumberField label="Bleed" unit="%" min={0} max={25} step={1} value={Math.round(bleed * 100)} onChange={(v) => actions.set({ bleed: v / 100 })} />
            <p className={styles.empty}>{`This layer draws the tones from ${from}% to ${to}% dark.`}</p>
          </>
        );
      })()}
    </>
  );
  // The layers' angles, set apart by a preset so no two pens' lines lie the same way: shared by the
  // effects that draw in rows or lines - Hatching and Squiggle.
  const anglePresets = (
    <InputSelect
      size="md"
      label="Angles"
      value={photo.anglePreset ?? "classic"}
      title={ANGLE_PRESETS.find((a) => a.key === (photo.anglePreset ?? "classic"))!.about}
      onChange={(e) => actions.setAngles({ preset: e.target.value as AnglePreset })}
    >
      {ANGLE_PRESETS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
    </InputSelect>
  );
  // This layer's angle. For the whole drawing - or with Uniform, which keeps every layer at one angle -
  // changing it turns every layer with it.
  const angleField = (
    <NumberField label="Angle" unit="°" min={-180} max={180} step={5} value={photo.angle} onChange={(angle) => ((targeted === layerCount || photo.anglePreset === "uniform") && photo.group ? actions.setAngles({ by: angle - photo.angle }) : actions.set({ angle }))} />
  );
  // The preset and this layer's angle on one line.
  const anglesRow = (
    <div className={styles.menuRow}>
      {anglePresets}
      {angleField}
    </div>
  );
  // Squiggle's own angle: every layer level, left to right, unless turned - not hatching's angles by color.
  const squiggleAngleField = (
    <NumberField label="Angle" unit="°" min={-180} max={180} step={5} value={photo.squiggleAngle ?? 0} onChange={(v) => actions.set({ squiggleAngle: v || undefined })} />
  );
  // A SquiggleDraw control: set, it keeps only what differs from the sketch's default.
  const setSquiggle = (change: Partial<SquiggleDraw>) => {
    const next: Partial<SquiggleDraw> = { ...(photo.squiggleDraw ?? {}), ...change };
    for (const key of Object.keys(next) as (keyof SquiggleDraw)[]) if (next[key] === SQUIGGLE_DRAW[key]) delete next[key];
    actions.set({ squiggleDraw: Object.keys(next).length ? next : undefined });
  };
  const squiggleField = (key: keyof typeof SQUIGGLE_RANGES) => {
    const r = SQUIGGLE_RANGES[key];
    return <NumberField label={r.label} min={r.min} max={r.max} step={r.step} value={squiggleDrawOf(photo)[key]} onChange={(v) => setSquiggle({ [key]: v })} />;
  };
  // A Sketch lines setting likewise, over DrawingBot's defaults.
  const setSketch = (change: Partial<SketchLines>) => {
    const next: Partial<SketchLines> = { ...(photo.sketchLines ?? {}), ...change };
    for (const key of Object.keys(next) as (keyof SketchLines)[]) if (next[key] === SKETCH_LINES[key]) delete next[key];
    actions.set({ sketchLines: Object.keys(next).length ? next : undefined });
  };
  // An Inkscape control likewise, over the extension's defaults.
  const setInkscape = (change: Partial<SquiggleInkscape>) => {
    const next: Partial<SquiggleInkscape> = { ...(photo.squiggleInkscape ?? {}), ...change };
    for (const key of Object.keys(next) as (keyof SquiggleInkscape)[]) if (next[key] === SQUIGGLE_INKSCAPE[key]) delete next[key];
    actions.set({ squiggleInkscape: Object.keys(next).length ? next : undefined });
  };
  const inkscapeField = (key: keyof typeof SQUIGGLE_INKSCAPE_RANGES) => {
    const r = SQUIGGLE_INKSCAPE_RANGES[key];
    return <NumberField label={r.label} min={r.min} max={r.max} step={r.step} value={squiggleInkscapeOf(photo)[key]} onChange={(v) => setInkscape({ [key]: v })} />;
  };
  // Where the effect's settings for each layer go: the layers targeted in the Layers card, `which`
  // saying which settings they are. Said only when that isn't every layer.
  const eachLayer = (which: string) => (
    photo.group && targeted < layerCount ? (
      <p className={styles.empty}>
        {targeted
          ? `${which} above go to the ${targeted === 1 ? "layer" : `${targeted} layers`} targeted in the Layers card, and show ${shownName ? `${shownName}'s` : "its"} values.`
          : `No layers are targeted, so ${which.toLowerCase()} above change nothing: target some in the Layers card.`}
      </p>
    ) : null
  );
  return (
    <>
      {infoCard && (
        <Card variant="flat" className={styles.controls}>
          <div className={`${styles.cardBody} ${controls.cardSections}`}>
            <Section
              title="Image"
              icon={panelIcon("image")}
              collapsibleKey="photo"
              // Folded, the row names the photo in place of its buttons, as the Pen card names its pen.
              actionWhenOpen
              closedAction={<span className={controls.toolInTitle} title={title}>{title}</span>}
              action={
                <span className={controls.headerTools}>
                  {/* Read the image's file again, keeping every setting - after editing it elsewhere. Only
                      for one opened from NextDraw's file browser, whose file is known. */}
                  <Button
                    size="sm"
                    variant="secondary"
                    title={photo.source
                      ? `Reload ${photo.source.slice(photo.source.lastIndexOf("/") + 1)} from its file, keeping every setting - after editing it elsewhere`
                      : "Reload the image from its file, keeping every setting. One dragged in or opened from the Mac's own dialog has no file NextDraw knows: Replace puts in the new version"}
                    disabled={busy}
                    onClick={actions.reload}
                  >
                    Reload
                  </Button>
                  {/* The same settings on another picture: picked from NextDraw's file browser, so its
                      file is known and Reload works on it too. */}
                  <Button
                    size="sm"
                    variant="secondary"
                    title={photoMode(photo) === "separations" ? "Put a different picture in for this plate, keeping its settings" : "Put a different image in, keeping every setting"}
                    disabled={busy}
                    onClick={actions.replace}
                  >
                    Replace…
                  </Button>
                  {/* Cut the picture down to part of it, by its edges dragged on the page. */}
                  <Button
                    size="sm"
                    variant="secondary"
                    title="Crop: drag the picture's edges on the page to choose what's kept - Fit and Fill then size that"
                    disabled={busy || cropping}
                    onClick={actions.crop}
                  >
                    Crop
                  </Button>
                </span>
              }
            >
              {/* The photo's name under the card's, small, as the File card says where a drawing is. */}
              <p className={controls.fileWhere} title={title}>{title}</p>
              {cropping && (
                <>
                  <p className={controls.hint}>Drag the edges or corners on the page to choose what's kept, or drag inside to move it. Return keeps it, Esc leaves the picture as it was.</p>
                  <div className={controls.headerTools}>
                    <Button size="sm" disabled={busy} title="Crop the picture to what's kept (Return)" onClick={actions.cropDone}>Done</Button>
                    <Button size="sm" variant="secondary" disabled={busy} title="Leave the picture as it was (Esc)" onClick={actions.cropCancel}>Cancel</Button>
                  </div>
                </>
              )}
              {/* Brightness, contrast and saturation are in the Adjustments card, from its own toolbar. */}
              {SHOW_PASSES_AND_PRESETS && (
              <>
              {/* Passes over the picture: hatching for the shading and edges over it, say - each its own
                effect, settings and layers, the picture and its place shared. Each has a card of its own
                below, where it's taken off again. */}
              <div className={styles.fillRow}>
                <Button size="sm" variant="secondary" disabled={busy} title="Another pass over this picture, on a layer of its own on top: Edges to start with - lines where the tone changes sharply - or any effect" onClick={actions.addPass}>
                  Add pass
                </Button>
              </div>
              {/* Presets: how this image is drawn, kept to use on another picture - every layer and pass,
                their effects, numbers and pens, and the edge. Picking one draws this image that way. */}
              <InputSelect
                size="md"
                label="Preset"
                value={presets.includes(presetPicked) ? presetPicked : ""}
                disabled={busy || presetsBlocked || !presets.length}
                title={presetsBlocked
                  ? "Separations can't use presets: each plate draws a picture of its own"
                  : presets.length ? "Draw this image as a saved preset says: its layers, passes, settings, pens and edge. The picture and its place stay" : "No presets yet: Save… keeps how this image is drawn"}
                onChange={(e) => {
                  const v = e.target.value;
                  setPresetPicked(v);
                  if (v) void actions.applyPreset(v);
                }}
              >
                <option value="">{presets.length ? "Choose a preset" : "No presets yet"}</option>
                {presets.map((name) => <option key={name} value={name}>{name}</option>)}
              </InputSelect>
              <SaveAs
                label="Save preset"
                what="preset"
                suggest={title}
                taken={presets}
                disabled={busy || presetsBlocked}
                title={presetsBlocked ? "Separations can't use presets: each plate draws a picture of its own" : "Keep how this image is drawn - its layers, passes, settings, pens and edge - as a preset, to use on another picture"}
                onSave={(name) => actions.savePreset(name).then((saved) => { if (saved) void readPresets(); return saved; })}
                beside={presets.includes(presetPicked) ? (
                  <ButtonRound
                    size="sm"
                    icon={<Trash2 />}
                    disabled={busy}
                    aria-label={`Delete the preset ${presetPicked}`}
                    title={`Take ${presetPicked} out of the presets. Drawings made with it stay as they are`}
                    onClick={() => actions.ask({
                      text: `Take ${presetPicked} out of the presets? Drawings made with it stay as they are.`,
                      confirmLabel: "Take it out",
                      onYes: () => void actions.deletePreset(presetPicked).then(readPresets),
                    })}
                  />
                ) : undefined}
              />
              </>
              )}
            </Section>
          </div>
        </Card>
      )}
      {layersCard}
      {adjustCard}
      {vignetteCard}
      {maskCard && <MaskCard photo={photo} busy={busy} layerCount={layerCount} actions={actions} />}
      {/* A card for each pass over the picture, in the order they were added: its Color mode, then its
        effect's own numbers. The pass being worked on is open; another, folded, opens when clicked -
        becoming the one the effect toolbar and the Layers card are about. */}
      {effectCards && passes.map((p) => p.mine ? (
        <Card key={p.id} variant="flat" className={styles.controls}>
          <div className={`${styles.cardBody} ${controls.cardSections}`}>
            {/* One card under the effect's name and icon - the toolbar on the left chooses which: first
              the color mode, how the picture is divided into layers and pens, then the effect's own numbers. */}
            <Section
              title={photo.idle ? "Pick an effect" : effect.label}
              icon={photo.idle ? undefined : effect.icon}
              // Bake, and with more than one pass, this one coming off the image with its layers.
              action={(!photo.idle || passes.length > 1) ? (
                <span className={controls.headerTools}>
                  {!photo.idle && (
                    <>
                      <ButtonRound size="sm" icon={<Stamp />} aria-label="Bake" title={`Bake: make ${effect.label}'s lines into layers of their own, then pick another effect to draw the same image again on top`} disabled={busy} onClick={() => actions.bake(effect.label)} />
                      <ButtonRound size="sm" icon={<Plus />} aria-label="New effect" title={`New: another effect over the image, layered on top of ${effect.label}. Both stay live`} disabled={busy} onClick={actions.addPass} />
                    </>
                  )}
                  {passes.length > 1 && (
                    <ButtonRound size="sm" icon={<Trash2 />} aria-label="Remove this pass" title="Take this pass and its layers off the image. The other passes stay" disabled={busy} onClick={actions.removePass} />
                  )}
                </span>
              ) : undefined}
            >
              {/* How many layers the photo is split into by tone, or by colour, or by inks - a layer each,
                with its own lines. Each band layer has its own settings; the photo's picture, brightness
                and contrast are what the bands are cut from. */}
              {splits && colourMode}
              {splits && photo.group && bleed}
              {photo.idle ? (
                <p className={controls.hint}>No effect yet. Pick one from the toolbar to draw the image this way too: its lines go on top of what's there, split into layers as Color mode says.</p>
              ) : photo.style === "silhouette" ? (
                <div className={styles.fillRow}>
                  <NumberField label="Paper lighter than" unit="%" min={1} max={99} step={1} value={Math.round((photo.silhouetteFrom ?? SILHOUETTE_DEFAULTS.from) * 100)} onChange={(v) => actions.set({ silhouetteFrom: v / 100 })} />
                  <NumberField label="Smoothing" unit="mm" min={0} max={5} step={0.05} value={photo.silhouetteSmoothMm ?? SILHOUETTE_DEFAULTS.smoothMm} onChange={(silhouetteSmoothMm) => actions.set({ silhouetteSmoothMm })} />
                  <NumberField label="Smallest" unit="mm" min={0} max={50} step={0.5} value={photo.silhouetteSmallestMm ?? SILHOUETTE_DEFAULTS.smallestMm} onChange={(silhouetteSmallestMm) => actions.set({ silhouetteSmallestMm })} />
                </div>
              ) : photo.style === "edges" ? (
                <>
                  {/* Edges: where the tone changes sharply, traced as Centerlines traces strokes. */}
                  <div className={`${styles.fillRow} ${styles.oneRow}`}>
                    <div title="How sharp a change of tone counts as an edge, against the picture's sharpest: lower finds fainter edges">
                      <NumberField label="Strength" unit="%" min={1} max={100} step={5} value={Math.round((photo.edgeFrom ?? EDGE_DEFAULTS.from) * 100)} onChange={(v) => actions.set({ edgeFrom: Math.max(0.01, v / 100) })} />
                    </div>
                    <div title="How much the picture is smoothed first, so texture and grain aren't taken for edges">
                      <NumberField label="Smoothing" unit="mm" min={0} max={5} step={0.1} value={photo.edgeSmoothMm ?? EDGE_DEFAULTS.smoothMm} onChange={(edgeSmoothMm) => actions.set({ edgeSmoothMm })} />
                    </div>
                    <div title="Edges shorter than this are left out">
                      <NumberField label="Shortest" unit="mm" min={0} max={50} step={0.5} value={photo.edgeShortestMm ?? EDGE_DEFAULTS.shortestMm} onChange={(edgeShortestMm) => actions.set({ edgeShortestMm })} />
                    </div>
                  </div>
                  {lineModes}
                </>
              ) : photo.style === "centerlines" ? (
                <>
                  <div className={styles.fillRow}>
                    <NumberField label="Darker than" unit="%" min={1} max={99} step={5} value={Math.round((photo.centerFrom ?? CENTER_DEFAULTS.from) * 100)} onChange={(v) => actions.set({ centerFrom: v / 100 })} />
                    <NumberField label="Smoothing" unit="mm" min={0} max={5} step={0.05} value={photo.centerSmoothMm ?? CENTER_DEFAULTS.smoothMm} onChange={(centerSmoothMm) => actions.set({ centerSmoothMm })} />
                    <NumberField label="Shortest" unit="mm" min={0} max={20} step={0.25} value={photo.centerShortestMm ?? CENTER_DEFAULTS.shortestMm} onChange={(centerShortestMm) => actions.set({ centerShortestMm })} />
                  </div>
                  {/* Joining, not dropping: Shortest leaves out what is too short to keep, this keeps
                    everything and carries a line on into the next where they nearly meet. */}
                  <div className={styles.fillRow} title="A line that starts within this of where the last one ended carries on from it, pen down: fewer separate lines, nothing left out. 0 joins nothing">
                    <NumberField label="Join within" unit="mm" min={0} max={20} step={0.25} value={photo.centerJoinMm ?? CENTER_DEFAULTS.joinMm} onChange={(centerJoinMm) => actions.set({ centerJoinMm: Math.max(0, centerJoinMm) })} />
                  </div>
                  {lineModes}
                </>
              ) : photo.style === "streamlines" ? (
                <>
                  {/* The layers' angles - which the lines settle to wherever the image has no shape to follow. */}
                  {anglesRow}
                  <div className={`${styles.fillRow} ${styles.oneRow}`}>
                    <NumberField label="Spacing mm" min={0.1} max={5} step={0.05} value={photo.spacingMm} onChange={(spacingMm) => actions.set({ spacingMm })} />
                    <NumberField label="Widest mm" min={0.5} max={20} step={0.25} value={photo.streamWidestMm ?? STREAM_DEFAULTS.widestMm} onChange={(streamWidestMm) => actions.set({ streamWidestMm })} />
                  </div>
                  <div className={styles.fillRow}>
                    {/* How broadly the shapes are read: more, and the lines sweep in long curves; less, and they follow every turn. */}
                    <NumberField label="Flow mm" min={0} max={20} step={0.5} value={photo.streamFlowMm ?? STREAM_DEFAULTS.flowMm} onChange={(streamFlowMm) => actions.set({ streamFlowMm })} />
                    <NumberField label="Passes" min={1} max={3} step={1} value={photo.streamPasses ?? STREAM_DEFAULTS.passes} onChange={(streamPasses) => actions.set({ streamPasses })} />
                  </div>
                  {eachLayer("Angle, spacing, widest, flow and passes")}
                </>
              ) : photo.style === "paint" ? (
                <>
                  {/* Each color filled at its layer's angle: Uniform for one direction, a preset to set the colors apart. */}
                  {anglesRow}
                  <div className={`${styles.fillRow} ${styles.oneRow}`}>
                    <NumberField label="Spacing" min={0.1} max={5} step={0.05} value={photo.spacingMm} onChange={(spacingMm) => actions.set({ spacingMm })} />
                    {/* How rounded the borders between colors are, and how small a region may be: detailed to poster-like. Every color alike. */}
                    <NumberField label="Smoothing" unit="mm" min={0} max={10} step={0.25} value={photo.paintSmoothMm ?? paintDefaultsOf(photo).smoothMm} onChange={(paintSmoothMm) => actions.set({ paintSmoothMm })} />
                    <NumberField label="Smallest" unit="mm" min={0} max={50} step={0.5} value={photo.paintSmallestMm ?? paintDefaultsOf(photo).smallestMm} onChange={(paintSmallestMm) => actions.set({ paintSmallestMm })} />
                  </div>
                  {/* A line round each region, in its own color: crisp edges, like the printed lines showing through. */}
                  <Checkbox size="md"
                    checked={photo.paintOutline ?? paintDefaultsOf(photo).outline}
                    label="Outlines"
                    onChange={(e) => actions.set({ paintOutline: e.target.checked ? undefined : false })}
                  />
                  {eachLayer("Angle, spacing and outlines")}
                </>
              ) : photo.style === "scribble" ? (
                <>
                  {/* No angles: the strokes go where they wander. Spacing is how far apart they'd lie
                      on average where the image is darkest; the tone is built up from there. */}
                  <div className={`${styles.fillRow} ${styles.oneRow}`}>
                    <NumberField label="Spacing" min={0.1} max={5} step={0.05} value={photo.spacingMm} onChange={(spacingMm) => actions.set({ spacingMm })} />
                    {/* Short nervous marks, or long lines - fewer pen lifts, quicker to plot. */}
                    <NumberField label="Min" min={0} max={1000} step={1} value={photo.scribbleMinMm ?? SCRIBBLE_DEFAULTS.minMm} onChange={(scribbleMinMm) => actions.set({ scribbleMinMm })} />
                    <NumberField label="Max" min={2} max={1000} step={5} value={photo.scribbleLengthMm ?? SCRIBBLE_DEFAULTS.lengthMm} onChange={(scribbleLengthMm) => actions.set({ scribbleLengthMm })} />
                    {/* 0, gentle bends; 100, tight curls. */}
                    <NumberField label="Wiggle" unit="%" min={0} max={100} step={5} value={photo.scribbleWiggle ?? SCRIBBLE_DEFAULTS.wiggle} onChange={(scribbleWiggle) => actions.set({ scribbleWiggle })} />
                    {/* How far a stroke runs straight before it turns: 0, smooth curls; more, curls of straight lines with corners. */}
                    <NumberField label="Segment" min={0} max={50} step={1} value={photo.scribbleSegmentMm ?? SCRIBBLE_DEFAULTS.segmentMm} onChange={(v) => actions.set({ scribbleSegmentMm: v > 0 ? v : undefined })} />
                  </div>
                  {/* The same settings, scribbled another way. */}
                  {/* The scribble is worked out on the page, holding it up: the spinner is let paint first,
                      then the new seed is set and the spinner cleared in the same render, so it stays
                      up until the new lines are drawn. */}
                  <Button size="sm" variant="secondary" title="Scribble again: the same settings, a new random scribble" loading={scribbling}
                    onClick={() => {
                      const seed = (photo.scribbleSeed ?? SCRIBBLE_DEFAULTS.seed) + 1;
                      setScribbling(true);
                      requestAnimationFrame(() => setTimeout(() => {
                        actions.set({ scribbleSeed: seed });
                        setScribbling(false);
                      }));
                    }}>
                    Randomize
                  </Button>
                  {eachLayer("Spacing, min, max, wiggle, segment and Randomize")}
                </>
              ) : photo.style === "sketch" ? (
                <>
                  {/* DrawingBotV3's Sketch Lines, cut down to what changes the look; the rest keep DrawingBot's
                      defaults. Lengths are in its pixels: a pixel is Pixel size across, about a pen line. */}
                  <div className={styles.fillRow}>
                    <NumberField label="Pixel size" unit="mm" min={0.05} max={5} step={0.05} value={photo.spacingMm} onChange={(spacingMm) => actions.set({ spacingMm })} />
                    {/* DrawingBot's Line Density: how far toward white the drawing takes the picture. */}
                    <NumberField label="Density" unit="%" min={1} max={100} step={1} value={sketchLinesOf(photo).lineDensity} onChange={(v) => setSketch({ lineDensity: v })} />
                  </div>
                  <div className={styles.fillRow}>
                    {/* Line Max Length: short nervous strokes, or long jagged ones. */}
                    <NumberField label="Line length" unit="px" min={2} max={500} step={1} value={sketchLinesOf(photo).lineMax} onChange={(v) => setSketch({ lineMax: v })} />
                    {/* Squiggle Max Length, in lines: how long the pen stays down - fewer lifts, quicker to plot. */}
                    <NumberField label="Squiggle length" min={1} max={5000} step={10} value={sketchLinesOf(photo).squiggleMax} onChange={(v) => setSketch({ squiggleMax: v })} />
                  </div>
                  <div className={styles.fillRow}>
                    {/* Angle Tests: few, messy and loose; many, each line aimed cleanly at the dark. */}
                    <NumberField label="Aim" min={1} max={360} step={1} value={sketchLinesOf(photo).angleTests} onChange={(v) => setSketch({ angleTests: v })} />
                    {/* Squiggle Max Deviation: low keeps a squiggle in the darks, tracing their shapes; high lets it roam into lighter parts. */}
                    <NumberField label="Wander" unit="%" min={0} max={100} step={1} value={sketchLinesOf(photo).squiggleDeviation} onChange={(v) => setSketch({ squiggleDeviation: v })} />
                  </div>
                  <div className={styles.fillRow}>
                    {/* Ours, not DrawingBot's: where the tone changes sharply is darkened for the lines to find, so they gather along the edges - with a low Wander, tracing them. */}
                    <NumberField label="Edges" unit="%" min={0} max={100} step={5} value={sketchLinesOf(photo).edges} onChange={(v) => setSketch({ edges: v })} />
                  </div>
                  <Checkbox size="md" checked={sketchLinesOf(photo).liftPen} label="Lift the pen between squiggles" onChange={(e) => setSketch({ liftPen: e.target.checked })} />
                  {/* The same settings, sketched another way; the spinner held up until the new lines are drawn, as Scribble's. */}
                  <Button size="sm" variant="secondary" title="Sketch again: the same settings, new random lines" loading={scribbling}
                    onClick={() => {
                      const seed = sketchLinesOf(photo).seed + 1;
                      setScribbling(true);
                      requestAnimationFrame(() => setTimeout(() => {
                        setSketch({ seed });
                        setScribbling(false);
                      }));
                    }}>
                    Randomize
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => actions.set({ sketchLines: undefined })}>Default</Button>
                  {eachLayer("These settings")}
                </>
              ) : photo.style === "oneline" ? (
                <>
                  {/* No angles: the line goes where the dots are. */}
                  <div className={styles.fillRow}>
                    <NumberField label="Dots" min={50} max={ONE_LINE_MOST} step={500} value={photo.lineDots ?? ONE_LINE_DEFAULTS.dots} onChange={(lineDots) => actions.set({ lineDots })} />
                    {/* 0 keeps it one unbroken line; more, and the pen lifts over jumps that long, leaving white as paper. */}
                    <NumberField label="Lift over" unit="mm" min={0} max={100} step={1} value={photo.lineLiftMm ?? 0} onChange={(v) => actions.set({ lineLiftMm: v > 0 ? v : undefined })} />
                  </div>
                  <div className={styles.fillRow}>
                    {/* 0, straight from dot to dot - angular; 100, smooth curves through them; 200, overshooting into loops. */}
                    <NumberField label="Curviness" unit="%" min={0} max={200} step={10} value={Math.round((photo.lineCurve ?? 0) * 100)} onChange={(v) => actions.set({ lineCurve: v > 0 ? v / 100 : undefined })} />
                    {/* 0, the dots spread evenly - a tidy maze; 100, left as scattered - looser, with clumps and gaps. */}
                    <NumberField label="Grain" unit="%" min={0} max={100} step={10} value={Math.round((photo.lineGrain ?? 0) * 100)} onChange={(v) => actions.set({ lineGrain: v > 0 ? v / 100 : undefined })} />
                    {/* Less, more dots in the lights, for detail there; more, crowded into the darks, punchier. */}
                    <NumberField label="Contrast" unit="%" min={0} max={100} step={10} value={Math.round((photo.lineContrast ?? 0.5) * 100)} onChange={(v) => actions.set({ lineContrast: v === 50 ? undefined : v / 100 })} />
                  </div>
                  <div className={styles.fillRow}>
                    {/* Which way the line prefers to run, and how strongly: 0, any way; 100, in streaks that way. */}
                    <NumberField label="Direction" unit="°" min={-180} max={180} step={15} value={photo.lineAngle ?? 0} onChange={(v) => actions.set({ lineAngle: v || undefined })} />
                    <NumberField label="Strength" unit="%" min={0} max={100} step={10} value={Math.round((photo.lineBias ?? 0) * 100)} onChange={(v) => actions.set({ lineBias: v > 0 ? v / 100 : undefined })} />
                  </div>
                  {eachLayer("These settings")}
                </>
              ) : photo.style === "recursive" ? (
                <>
                  {/* No angles: the walk follows the tone, not a direction. */}
                  <div className={styles.fillRow}>
                    {/* How far one step of the walk goes - the grid it wanders over. */}
                    <NumberField label="Step mm" min={0.1} max={10} step={0.1} value={photo.recursiveStepMm ?? RECURSIVE_DEFAULTS.stepMm} onChange={(recursiveStepMm) => actions.set({ recursiveStepMm })} />
                    {/* How far a run may get from where it started before it stops: short, a scatter of tufts; long, roots across the whole picture. */}
                    <NumberField label="Reach mm" min={1} max={RECURSIVE_REACH_MOST} step={5} value={photo.recursiveReachMm ?? RECURSIVE_DEFAULTS.reachMm} onChange={(recursiveReachMm) => actions.set({ recursiveReachMm })} />
                  </div>
                  {/* The band of tone it stays inside, 0 white to 100 black: narrow, one shell of tone; wide, everything from mid-grey down. */}
                  <div className={styles.fillRow}>
                    <NumberField label="From %" min={0} max={100} step={5} value={Math.round((photo.recursiveFrom ?? RECURSIVE_DEFAULTS.from) * 100)} onChange={(v) => actions.set({ recursiveFrom: v / 100 })} />
                    <NumberField label="To %" min={0} max={100} step={5} value={Math.round((photo.recursiveTo ?? RECURSIVE_DEFAULTS.to) * 100)} onChange={(v) => actions.set({ recursiveTo: v / 100 })} />
                  </div>
                  {/* Svgurt's five neighbour rules, kept as they are: the first three branch into a tree, the last two take the first way that works and so draw one wandering line. */}
                  <InputSelect size="md" label="Wandering" value={photo.recursiveWander ?? RECURSIVE_DEFAULTS.wander} onChange={(e) => actions.set({ recursiveWander: e.target.value as RecursiveWander })}>
                    <option value="branch" title="Branches every way at once, into a tree">Branch</option>
                    <option value="right" title="Branches, but only ever rightwards">Right</option>
                    <option value="corner" title="Branches, but only ever up and to the right">Corner</option>
                    <option value="trail" title="One line, going any way it can">Trail</option>
                    <option value="drift" title="One line, going down and to the right">Drift</option>
                  </InputSelect>
                  {eachLayer("These settings")}
                </>
              ) : photo.style === "hilbert" ? (
                <>
                  {/* No angles: the curve runs square to the picture. */}
                  <div className={styles.fillRow}>
                    <NumberField label="Spacing mm" min={0.1} max={5} step={0.05} value={photo.spacingMm} onChange={(spacingMm) => actions.set({ spacingMm })} />
                    {/* How big the curve's squares get in the lightest parts, so they still meander. */}
                    <NumberField label="Coarsest mm" min={0.5} max={50} step={0.5} value={photo.hilbertCoarsestMm ?? HILBERT_DEFAULTS.coarsestMm} onChange={(hilbertCoarsestMm) => actions.set({ hilbertCoarsestMm })} />
                  </div>
                  {/* Which curve: Hilbert's, folding each square in four, or Peano's, in nine - a woven look, with bigger steps of tone that Blend softens. */}
                  <SegmentedControl size="sm" variant="dark" aria-label="Curve">
                    <Segment selected={photo.hilbertCurve !== "peano"} title="Hilbert: each square folds into four - bold steps of tone" onClick={() => actions.set({ hilbertCurve: undefined })}>Hilbert</Segment>
                    <Segment selected={photo.hilbertCurve === "peano"} title="Peano: each square folds into nine - a woven, back-and-forth texture with bigger steps of tone; best with Blend" onClick={() => actions.set({ hilbertCurve: "peano" })}>Peano</Segment>
                  </SegmentedControl>
                  <div className={styles.fillRow}>
                    {/* 0, square corners - a circuit board; 100, every turn a curve - a worm. */}
                    <NumberField label="Rounding" unit="%" min={0} max={100} step={10} value={Math.round((photo.hilbertRound ?? 0) * 100)} onChange={(v) => actions.set({ hilbertRound: v > 0 ? v / 100 : undefined })} />
                    {/* 0, hard steps of tone; 100, neighbouring steps mixed where the tone falls between them. */}
                    <NumberField label="Blend" unit="%" min={0} max={100} step={10} value={Math.round((photo.hilbertBlend ?? 0) * 100)} onChange={(v) => actions.set({ hilbertBlend: v > 0 ? v / 100 : undefined })} />
                    <NumberField label="Angle" unit="°" min={-180} max={180} step={15} value={photo.hilbertAngle ?? 0} onChange={(v) => actions.set({ hilbertAngle: v || undefined })} />
                  </div>
                  <Checkbox size="md" checked={Boolean(photo.hilbertLift)} label="Lift the pen in white areas" onChange={(e) => actions.set({ hilbertLift: e.target.checked || undefined })} />
                  {eachLayer("These settings")}
                </>
              ) : photo.style === "outlines" ? (
                <>
                  {/* No angles: contours follow the photo, not a direction. */}
                  <div className={styles.fillRow}>
                    <NumberField label="Lines" min={1} max={40} step={1} value={photo.contours ?? OUTLINE_DEFAULTS.contours} onChange={(contours) => actions.set({ contours })} />
                    <NumberField label="Smoothing mm" min={0} max={20} step={0.25} value={photo.smoothMm ?? OUTLINE_DEFAULTS.smoothMm} onChange={(smoothMm) => actions.set({ smoothMm })} />
                  </div>
                  {eachLayer("Lines and smoothing")}
                </>
              ) : photo.style === "squiggle" ? (
                <>
                  {/* The rows are level, every layer alike, unless turned here. */}
                  {/* Which SquiggleDraw: the Processing sketch, whose waves tighten in the darks, or the
                    Inkscape extension's grid, whose waves keep their frequency and only grow. */}
                  <SegmentedControl size="sm" variant="dark" aria-label="SquiggleDraw version">
                    <Segment selected={photo.squiggleVersion !== "inkscape"} title="Processing: SquiggleDraw's sketch - waves taller and tighter where it's darker" onClick={() => actions.set({ squiggleVersion: undefined })}>Processing</Segment>
                    <Segment selected={photo.squiggleVersion === "inkscape"} title="Inkscape: SquiggleDraw for Inkscape - a grid of cells, the same number of rounded waves in each, taller where it's darker" onClick={() => actions.set({ squiggleVersion: "inkscape" })}>Inkscape</Segment>
                  </SegmentedControl>
                  {photo.squiggleVersion === "inkscape" ? (
                    <>
                      {/* The extension's own controls, its names, ranges and numbers; the angle and lifting are Photo's. */}
                      <div className={styles.fillRow}>
                        {squiggleAngleField}
                        {inkscapeField("rows")}
                      </div>
                      <div className={styles.fillRow}>
                        {inkscapeField("cols")}
                        {inkscapeField("freq")}
                      </div>
                      <div className={styles.fillRow}>
                        {inkscapeField("amp")}
                        <InputSelect size="md" label="Path direction" value={squiggleInkscapeOf(photo).path} onChange={(e) => setInkscape({ path: e.target.value as SquiggleInkscape["path"] })}>
                          <option value="uni">Left-to-Right</option>
                          <option value="bidi">Back-and-Forth</option>
                          <option value="join">Back-and-Forth with Joined Ends</option>
                        </InputSelect>
                      </div>
                      <Checkbox size="md" checked={squiggleInkscapeOf(photo).invert} label="Invert colors" onChange={(e) => setInkscape({ invert: e.target.checked })} />
                      <Checkbox size="md" checked={Boolean(photo.squiggleLift)} label="Lift the pen in white areas" onChange={(e) => actions.set({ squiggleLift: e.target.checked || undefined })} />
                      <Button size="sm" variant="secondary" onClick={() => actions.set({ squiggleInkscape: undefined })}>Default</Button>
                    </>
                  ) : (
                    <>
                      {/* SquiggleDraw's own controls, its names, ranges and numbers, so a photo comes out as
                        the sketch draws it; the angle, smoothness and lifting are Photo's, over it. */}
                      <div className={styles.fillRow}>
                        {squiggleAngleField}
                        {squiggleField("lines")}
                      </div>
                      <div className={styles.fillRow}>
                        {squiggleField("strength")}
                        {squiggleField("frequency")}
                      </div>
                      <div className={styles.fillRow}>
                        {squiggleField("detail")}
                        {squiggleField("lineWidth")}
                      </div>
                      <div className={styles.fillRow}>
                        {squiggleField("black")}
                        {squiggleField("white")}
                      </div>
                      <div className={styles.fillRow}>
                        {squiggleField("scale")}
                        {/* How round the waves are: 0 a zigzag, 100 as SquiggleDraw draws them, 200 broad round crests. */}
                        <NumberField label="Smoothness" unit="%" min={0} max={200} step={10} value={Math.round((photo.squiggleSmooth ?? 1) * 100)} onChange={(v) => actions.set({ squiggleSmooth: v / 100 })} />
                      </div>
                      <Checkbox size="md" checked={squiggleDrawOf(photo).invert} label="Invert colors" onChange={(e) => setSquiggle({ invert: e.target.checked })} />
                      <Checkbox size="md" checked={Boolean(photo.squiggleJoin)} label="Connect ends" onChange={(e) => actions.set({ squiggleJoin: e.target.checked || undefined })} />
                      <Checkbox size="md" checked={Boolean(photo.squiggleLift)} label="Lift the pen in white areas" onChange={(e) => actions.set({ squiggleLift: e.target.checked || undefined })} />
                      <Button size="sm" variant="secondary" onClick={() => actions.set({ squiggleDraw: undefined, squiggleSmooth: undefined, squiggleJoin: undefined })}>Default</Button>
                    </>
                  )}
                  {eachLayer("These settings")}
                </>
              ) : photo.style === "waves" ? (
                <>
                  {/* The layers' angles first, as Hatching's. */}
                  {anglesRow}
                  <div className={`${styles.fillRow} ${styles.oneRow}`}>
                    <NumberField label="Spacing mm" min={0.2} max={20} step={0.25} value={photo.rowMm ?? WAVE_DEFAULTS.rowMm} onChange={(rowMm) => actions.set({ rowMm })} />
                    <NumberField label="Wavelength mm" min={0.2} max={20} step={0.1} value={photo.waveMm ?? WAVE_DEFAULTS.waveMm} onChange={(waveMm) => actions.set({ waveMm })} />
                  </div>
                  {eachLayer("Angle, spacing and wavelength")}
                </>
              ) : (
                <>
                  {anglesRow}
                  <div className={`${styles.fillRow} ${styles.oneRow}`}>
                    <NumberField label="Spacing mm" min={0.1} max={5} step={0.05} value={photo.spacingMm} onChange={(spacingMm) => actions.set({ spacingMm })} />
                    <NumberField label="Passes" min={1} max={MOST_PASSES} step={1} value={photo.levels} onChange={(levels) => actions.set({ levels })} />
                  </div>
                  {/* When the lines can't cover enough of the paper for colors to reach full strength: by how
                    much, and the spacing that would. */}
                  {(() => {
                    const pen = photo.penMm ?? penWidthMm;
                    const fullest = (spacing: number) => { const steps = coverSteps(pen, spacing, photo.levels); return steps[steps.length - 1]; };
                    const most = fullest(photo.spacingMm);
                    if (most >= 0.7) return null;
                    let enough = photo.spacingMm;
                    while (enough > 0.1 && fullest(enough) < 0.85) enough = Math.round((enough - 0.05) * 100) / 100;
                    return (
                      <p className={styles.empty}>
                        {`${photo.levels} ${photo.levels === 1 ? "pass" : "passes"} of a ${pen} mm line at ${photo.spacingMm} mm spacing cover at most ${Math.round(most * 100)}% of the paper, so colors stay paler than the image's.${enough < photo.spacingMm ? ` About ${enough} mm spacing would let them reach full strength.` : ""}`}
                      </p>
                    );
                  })()}
                  {/* The photo smoothed before it's hatched, so busy patches read as tone rather than dashes. */}
                  <div className={styles.fillRow}>
                    <NumberField label="Smoothing mm" min={0} max={5} step={0.1} value={photo.hatchSmoothMm ?? 0} onChange={(v) => actions.set({ hatchSmoothMm: v > 0 ? v : undefined })} />
                    {/* Strokes shorter than this are left out: dabs, not lines. Until it's set, one and
                      a half line spacings, following the spacing. */}
                    <div title="Leave out strokes shorter than this: a tap of the pen rather than a line. Until set, one and a half line spacings">
                      <NumberField
                        label="Shortest stroke mm"
                        min={0}
                        max={50}
                        step={0.1}
                        value={hatchShortestOf(photo)}
                        onChange={(v) => actions.set({ hatchShortestMm: Math.abs(v - hatchShortestOf({ spacingMm: photo.spacingMm })) < 1e-9 ? undefined : Math.max(0, v) })}
                      />
                    </div>
                  </div>
                  {eachLayer("Angle, spacing, passes, smoothing and shortest stroke")}
                </>
              )}
              {!photo.idle && <p className={styles.empty}>
                {marks
                  ? photo.style === "silhouette"
                    ? `${marks.strokes.toLocaleString()} ${marks.strokes === 1 ? "loop" : "loops"}: the shape's outline${marks.strokes > 1 ? " and the holes in it" : ""}, where the picture meets white paper. Paper lighter than sets what counts as paper; Smallest drops specks and flecks.`
                    : photo.style === "centerlines"
                    ? `${marks.strokes.toLocaleString()} ${marks.strokes === 1 ? "line" : "lines"}${marks.circles ? `, ${marks.circles} of them ${marks.circles === 1 ? "a circle" : "circles"}` : ""}, each drawn once down the middle of a stroke in the picture${marks.widthMm ? ` (they're about ${marks.widthMm.toFixed(1)} mm wide there)` : ""}. Darker than sets what counts as a line; Shortest drops specks and whiskers.`
                    : photo.style === "streamlines"
                    ? `${marks.strokes.toLocaleString()} lines, flowing along the image's shapes. They run from Spacing apart in the blacks to Widest apart, past which it's paper; Flow sets how broadly the shapes are followed${(photo.streamPasses ?? 1) > 2 ? ", a second pass crosses the first in the darker two thirds, and a third runs on the diagonal in the darkest third" : (photo.streamPasses ?? 1) > 1 ? ", and a second pass crosses the first in the darker half" : ""}.`
                    : photo.style === "scribble"
                    ? `${marks.strokes.toLocaleString()} ${marks.strokes === 1 ? "stroke" : "strokes"}`
                    : photo.style === "sketch"
                    ? `${marks.strokes.toLocaleString()} ${marks.strokes === 1 ? "squiggle" : "squiggles"} of short straight lines, each aimed at the darkest part left. Density is how far toward white the drawing takes the picture; Wander, how far a squiggle strays from the darks.`
                    : photo.style === "paint"
                    ? `${marks.strokes.toLocaleString()} ${marks.strokes === 1 ? "stroke" : "strokes"}`
                    : photo.style === "oneline"
                    ? `${marks.strokes === 1 ? "One line" : `${marks.strokes.toLocaleString()} lines`} through ${(marks.dots ?? 0).toLocaleString()} dots, ${((marks.lengthMm ?? 0) / 1000).toFixed(1)} m of drawing. The dots are thicker where the image is darker, so the line winds tighter there.${marks.strokes > 1 ? " The pen lifts over jumps longer than Lift over." : ""}`
                    : photo.style === "hilbert"
                    ? `${marks.strokes === 1 ? "One line" : `${marks.strokes.toLocaleString()} lines`}, ${((marks.lengthMm ?? 0) / 1000).toFixed(1)} m of drawing, folding finer where the image is darker: from Coarsest in the lightest parts down to Spacing in the blacks, ${photo.hilbertCurve === "peano" ? "a third" : "halving"} at each step.${photo.hilbertLift ? " The pen lifts where there's nothing to draw." : ""}`
                    : photo.style === "outlines"
                    ? `${marks.strokes.toLocaleString()} contours, along the image's edges and shapes. More lines follow finer changes of tone; more smoothing, only the big ones.`
                    : photo.style === "recursive"
                    ? `${marks.strokes.toLocaleString()} ${marks.strokes === 1 ? "run" : "runs"}, wandering a step at a time wherever the tone stays between From and To${photo.recursiveWander === "trail" || (photo.recursiveWander ?? RECURSIVE_DEFAULTS.wander) === "drift" ? ", each a single line that takes the first way it can go" : ", branching into a tree wherever there's more than one way on"}. Reach is how far one gets from where it started.`
                    : photo.style === "squiggle"
                    ? `${marks.strokes.toLocaleString()} ${marks.strokes === 1 ? "line" : "lines"}. Each row swings higher and waves tighter where the image is darker${photo.squiggleLift ? ", and lifts off where there's nothing to draw" : ", and runs on flat through white"}. As SquiggleDraw ${photo.squiggleVersion === "inkscape" ? "for Inkscape" : "in Processing"} draws it, with its controls and numbers.`
                    : photo.style === "waves"
                    ? `${marks.strokes.toLocaleString()} strokes. Each row waves harder and tighter where the image is darker; white is left as paper.`
                    : `${marks.strokes.toLocaleString()} strokes. The spacing starts at the pen’s solid-fill spacing; each pass adds lines where the image is darker.`
                  : "Reading the image…"}
              </p>}
            </Section>
          </div>
        </Card>
      ) : (
        <Card key={p.id} variant="flat" className={styles.controls}>
          <div className={`${styles.cardBody} ${controls.cardSections}`}>
            {/* Folded, as a folded card is: the effect and its layers. Clicked anywhere, it's the pass worked on. */}
            <fieldset className={controls.section} data-collapsed="true" onClick={() => !busy && actions.pickPass(p.id)}>
              <legend className={controls.legend}>
                <span className={controls.legendRow}>
                  <button type="button" className={controls.sectionToggle} aria-expanded={false} disabled={busy}>
                    <ChevronRight className={controls.sectionChevron} aria-hidden="true" data-open={false} />
                    <span className={controls.iconTitle}>{p.idle ? "Pick an effect" : <>{p.effect.icon}{p.effect.label}</>}</span>
                  </button>
                  <span className={controls.toolInTitle}>{p.layers === 1 ? "1 layer" : `${p.layers} layers`}</span>
                </span>
              </legend>
            </fieldset>
          </div>
        </Card>
      ))}
    </>
  );
}
