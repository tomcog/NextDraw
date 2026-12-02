import { Segment, SegmentedControl, Toolbar } from "@tomcoggia/ui";
import { AudioWaveform, FingerprintPattern, Frame, HandleBottomRight, Hash, LineSquiggle, Paintbrush, PencilLine, Route, Grid2x2, SquareAxisDashedVertical, Squircle, Wind, ZodiacAquarius } from "lucide-react";
import type { ReactNode } from "react";
import type { Photo } from "../../shared/lib/drawing/photo";
import { ToolbarIcons } from "../../shared/components/ToolbarIcons";

export type Effect = NonNullable<Photo["style"]>;

/**
 * Every way Photo turns a picture into lines, in the order the toolbar stacks them: the tonal ones
 * first, then the ones that trace. Each has its name, its glyph and what it does, for the toolbar's
 * tooltips and the heading of its settings card. A retired effect still draws, and still has its
 * card, for drawings saved with it, but has no button unless the photo is drawn that way.
 */
export const EFFECTS: { key: Effect; label: string; icon: ReactNode; about: string; retired?: boolean }[] = [
  { key: "hatch", label: "Hatching", icon: <Hash />, about: "Lines that cross and fill in as the image darkens" },
  { key: "waves", label: "Tone lines", icon: <AudioWaveform />, about: "One line along each row, waving harder and tighter where it's darker", retired: true }, // Squiggle, lifting in white, does it
  { key: "squiggle", label: "Squiggle", icon: <ZodiacAquarius />, about: "SquiggleDraw's smooth waves, unbroken through white, the rows joinable into one line" },
  { key: "streamlines", label: "Streamlines", icon: <Wind />, about: "Lines that flow along the image's shapes, evenly apart and closer where it's darker, like an engraving" },
  { key: "scribble", label: "Scribble", icon: <LineSquiggle />, about: "Strokes that wander and curl at random, overlapping, building up ink where the image is darker - like scribbling by hand" },
  { key: "sketch", label: "Sketch lines", icon: <PencilLine />, about: "DrawingBotV3's Sketch Lines: short straight lines chained into squiggles, each one aimed at the darkest part left, lightening it as it goes - with DrawingBot's own settings" },
  { key: "oneline", label: "One line", icon: <Route />, about: "The whole image as a single line, winding tightly where it's dark - the pen goes down once" },
  { key: "recursive", label: "Recursive", icon: <HandleBottomRight />, about: "Svgurt's recursive walk: a line that steps from point to point while the tone stays in its band, branching wherever it can - roots spreading through the darks" },
  { key: "paint", label: "Paint", icon: <Paintbrush />, about: "The image as flat regions of color, each filled solid in its pen, like a finished painting by numbers" },
  { key: "hilbert", label: "Hilbert curve", icon: <Grid2x2 />, about: "One line folding into itself, square within square, finer where it's darker - a mechanical halftone", retired: true }, // put away (Tom, 2026-11-23)
  { key: "outlines", label: "Outlines", icon: <FingerprintPattern />, about: "The image traced as contour lines, following its edges and shapes" },
  { key: "centerlines", label: "Centerlines", icon: <SquareAxisDashedVertical />, about: "Each dark stroke of a line drawing drawn once, down its middle, so a ring is one circle" },
  { key: "edges", label: "Edges", icon: <Frame />, about: "Lines where the image's tone changes sharply - a wall against a ceiling, round a window - straight, curved or both. A pass to lay over shading" },
  { key: "silhouette", label: "Silhouette", icon: <Squircle />, about: "The line round a shape on white paper - its outline, and each hole in it" },
];

export const effectOf = (photo: Photo): Effect => photo.style ?? "hatch";

/**
 * Photo's left-hand toolbar: one button for each effect, the photo's own pressed. Choosing one draws
 * the whole photo - every layer - that way, and the rail shows that effect's cards; clicking the
 * pressed one again puts its cards away, or brings them back, so the canvas can take their room. Glyphs only, as
 * a vertical Toolbar draws them; the names are in the tooltips and read out.
 */
export function EffectToolbar({ effect, onEffect, onAgain, disabled }: { effect?: Effect; onEffect: (effect: Effect) => void; onAgain: () => void; disabled?: boolean }) {
  return (
    <ToolbarIcons><Toolbar tone="white" orientation="vertical" aria-label="Effects">
      <SegmentedControl size="sm" aria-label="Effect">
        {EFFECTS.filter((e) => !e.retired || e.key === effect).map((e) => (
          <Segment
            key={e.key}
            selected={e.key === effect}
            icon={e.icon}
            title={e.key === effect ? `${e.label}: ${e.about}. Click again to show or hide its cards` : `${e.label}: ${e.about}`}
            disabled={disabled}
            onClick={() => (e.key === effect ? onAgain() : onEffect(e.key))}
          >
            {e.label}
          </Segment>
        ))}
      </SegmentedControl>
    </Toolbar></ToolbarIcons>
  );
}
