import { Segment, SegmentedControl } from "@tomcoggia/ui";
import { LassoSelect, SquareDashedMousePointer } from "lucide-react";
import bar from "../../shared/components/PreviewToolbar.module.css";

export type PickTool = "strokes" | "lasso";

const TOOLS: { kind: PickTool; label: string; hint: string; icon: JSX.Element }[] = [
  { kind: "strokes", label: "Pick paths", hint: "Pick paths: click a path, or drag a box over paths, to plot only those. Shift adds. Escape clears", icon: <SquareDashedMousePointer /> },
  { kind: "lasso", label: "Lasso paths", hint: "Lasso paths: draw round paths to plot only those. Shift adds. Escape clears", icon: <LassoSelect /> },
];

/**
 * Picking the paths to plot, in a bar of its own ahead of the shared one: Studio's Stroke select and
 * Lasso, with their glyphs. While one is pressed a drag picks paths instead of moving the drawing;
 * pressed again it's put away, and the pick with it.
 */
export function PickTools({ tool, onTool, disabled, why }: { tool: PickTool | null; onTool: (tool: PickTool | null) => void; disabled: boolean; why?: string }) {
  return (
    <SegmentedControl size="sm" variant="dark" actions aria-label="Pick paths to plot">
      {TOOLS.map(({ kind, label, hint, icon }) => (
        <Segment
          key={kind}
          aria-pressed={tool === kind}
          className={tool === kind ? bar.on : undefined}
          disabled={disabled}
          onClick={() => onTool(tool === kind ? null : kind)}
          icon={icon}
          title={disabled && why ? `${label}: ${why}` : tool === kind ? "Stop picking, and plot the whole layer" : hint}
          aria-label={label}
        />
      ))}
    </SegmentedControl>
  );
}
