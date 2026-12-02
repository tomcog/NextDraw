import { Button, Checkbox, Segment, SegmentedControl } from "@tomcoggia/ui";
import { Shuffle } from "lucide-react";
import { Section } from "./Section";
import { NumberField } from "./NumberField";
import { panelIcon } from "../PanelToolbar";
import { newDropSeed, type DropPaths } from "../../lib/drawing/dropPaths";
import styles from "./controls.module.css";

interface Props {
  /** Whether paths are being dropped. Off, the numbers below are kept for turning it on again. */
  on: boolean;
  rule: DropPaths;
  onChange: (on: boolean, rule: DropPaths) => void;
  /** How many paths go, of how many there are to plot, once worked out; null before. */
  counts: { dropped: number; counted: number } | null;
  disabled?: boolean;
}

/**
 * Drop paths, the same card in Studio and in Plot (Tom, 2026-12-01): some of the drawing's paths left
 * out of the plot, at random or every Nth. The drawing keeps every path; this is a setting saved in it,
 * shown on Studio's canvas and in Plot's preview, and applied when Plot plots (droppaths.py).
 */
export function DropPathsSection({ on, rule, onChange, counts, disabled }: Props) {
  const set = (patch: Partial<DropPaths>) => onChange(on, { ...rule, ...patch });
  return (
    <Section title="Drop paths" icon={panelIcon("drop")} collapsibleKey="drop-paths">
      <Checkbox
        size="md"
        label="Drop paths"
        checked={on}
        disabled={disabled}
        title="Leave some of the paths out of the plot. The drawing keeps them all."
        onChange={(e) => onChange(e.target.checked, rule)}
      />
      {on && (
        <>
          {/* What a path is. Pieces are for a drawing of a few long strokes - an Image effect that draws
            each color as one unbroken line - where dropping strokes would drop whole colors. */}
          <SegmentedControl size="sm" variant="dark" aria-label="What counts as a path">
            <Segment selected={rule.unit === "strokes"} disabled={disabled} title="Each stroke the pen draws without lifting, whole" onClick={() => set({ unit: "strokes" })}>Strokes</Segment>
            <Segment selected={rule.unit === "pieces"} disabled={disabled} title="Each stroke cut into short pieces, so a long line is thinned along its length" onClick={() => set({ unit: "pieces" })}>Pieces</Segment>
          </SegmentedControl>
          {rule.unit === "pieces" && (
            <NumberField label="Segments per piece" min={2} max={1000} step={1} value={rule.piece} disabled={disabled} onChange={(piece) => set({ piece: Math.round(piece) })} />
          )}
          <SegmentedControl size="sm" variant="dark" aria-label="Which paths go">
            <Segment selected={rule.mode === "random"} disabled={disabled} title="A share of the paths, picked at random" onClick={() => set({ mode: "random" })}>Random</Segment>
            <Segment selected={rule.mode === "nth"} disabled={disabled} title="One path in every so many, in the drawing's order" onClick={() => set({ mode: "nth" })}>Every Nth</Segment>
          </SegmentedControl>
          {rule.mode === "random" ? (
            <>
              <NumberField label="Drop" unit="%" min={1} max={99} step={1} value={rule.percent} disabled={disabled} onChange={(percent) => set({ percent: Math.round(percent) })} />
              <Button size="sm" variant="secondary" icon={<Shuffle />} disabled={disabled} title="Pick another set of paths to drop, the same share" onClick={() => set({ seed: newDropSeed() })}>
                Reshuffle
              </Button>
            </>
          ) : (
            <div className={styles.row2}>
              <NumberField label="1 out of every" min={2} max={100} step={1} value={rule.every} disabled={disabled}
                onChange={(v) => { const every = Math.round(v); set({ every, start: Math.min(rule.start, every) }); }} />
              <NumberField label="Starting with" min={1} max={rule.every} step={1} value={rule.start} disabled={disabled} onChange={(start) => set({ start: Math.round(start) })} />
            </div>
          )}
          {counts && counts.counted > 0 && (
            <p className={styles.hint}>
              {`${counts.dropped.toLocaleString()} of ${counts.counted.toLocaleString()} ${rule.unit === "pieces" ? "pieces" : "paths"} dropped.`}
            </p>
          )}
        </>
      )}
    </Section>
  );
}
