"""Pick paths: only the paths picked on Plot's preview go down in this plot (Tom, 2026-12-25).

The other way round from Drop paths (droppaths.py), and never kept in the drawing: a pick belongs to
one plot. A path is the same thing in both - each stroke the pen makes on its own - counted in the
file's order across every layer but the unplotted "%" ones, after Drop paths has taken its own out.

The page never counts for itself where it matters: the artwork it is sent has every counted element
marked with the number of its first stroke (`data-stroke`), and what it sends back is those numbers
with the key of the drawing they were read from. A drawing whose lines have changed since - edited in
Studio, another hatch spacing - has another key, and the plot is refused rather than given the wrong
lines.

The numbers go on before Plot adds its marks, so the trim marks, the color blocks and the signature
have none: they are left out of a plot of picked paths, while the page keeps the room they take, so
the paths land where they do in the whole plot.
"""
import hashlib

from droppaths import SHAPES, SKIPPED, local, subpaths, unplotted_layer, write

STROKE = "data-stroke"
# What says where an element's lines are. Its color and the rest can change without moving a line.
GEOMETRY = ("d", "points", "x1", "y1", "x2", "y2", "x", "y", "width", "height", "cx", "cy", "r", "rx", "ry",
            "transform", "href", "{http://www.w3.org/1999/xlink}href")
CHANGED = "The drawing has changed since these paths were picked. Pick them again."


def clean_only_paths(raw):
    """The paths a request picks, as {"key", "paths"}, or None when it doesn't pick any."""
    only = raw.get("only_paths") if isinstance(raw, dict) else None
    if not isinstance(only, dict) or not isinstance(only.get("paths"), list):
        return None
    paths = sorted({p for p in only["paths"] if isinstance(p, int) and not isinstance(p, bool) and p >= 0})
    return {"key": str(only.get("key") or "")[:64], "paths": paths} if paths else None


def number_strokes(root):
    """Mark each element the pen draws with the number of its first stroke. Returns the key of these lines."""
    seen = hashlib.sha1()
    count = 0

    def walk(el):
        nonlocal count
        name = local(el)
        if not name or name in SKIPPED or (name == "g" and unplotted_layer(el)):
            return
        seen.update(repr((name, [(k, el.get(k)) for k in GEOMETRY if el.get(k) is not None])).encode())
        if name == "path" or name in SHAPES:
            el.set(STROKE, str(count))
            # A stroke starts at each move. Counted by letter, since reading the path for it would add a
            # second to every preview of a big drawing; path data cut short only leaves numbers unused.
            d = el.get("d") or ""
            count += d.count("M") + d.count("m") if name == "path" else 1
            return
        for child in el:
            walk(child)

    walk(root)
    return seen.hexdigest()


def keep_picked(root, paths):
    """Take every stroke but the picked ones out of this copy of a drawing number_strokes has marked."""
    picked = set(paths)
    doomed = []

    def walk(el):
        name = local(el)
        if not name or name in SKIPPED or (name == "g" and unplotted_layer(el)):
            return
        if name == "path" or name in SHAPES:
            first = el.get(STROKE)
            if first is None:
                doomed.append(el)  # one of Plot's own marks
            elif name == "path":
                strokes = subpaths(el.get("d"))
                kept = [s for i, s in enumerate(strokes, int(first)) if i in picked]
                if not kept:
                    doomed.append(el)
                elif len(kept) < len(strokes):
                    el.set("d", write(kept))
            elif int(first) not in picked:
                doomed.append(el)
            return
        for child in el:
            walk(child)

    walk(root)
    for el in doomed:
        el.getparent().remove(el)
