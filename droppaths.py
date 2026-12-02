"""Drop paths: some of a drawing's paths left out of the plot, the drawing itself keeping all of them
(Tom, 2026-12-01).

One setting for the whole drawing, kept in Plot's block in the file (`drop_paths`) and set in Studio
or in Plot. Studio shows it on its canvas, Plot in its preview, and Plot leaves the paths out of the
copy of the drawing it hands the plotter. Nothing is ever taken out of the file.

What counts as a path is each stroke the pen makes on its own: every subpath of a <path> (a new one
at each M or m), and each line, polyline, polygon, rect, circle, ellipse and <use> as one. They are
counted in the order the file has them, across every layer - the hidden ones too, so plotting one
layer at a time drops the same paths as plotting them all - but not the unplotted layers whose names
start with "%", nor text, nor anything in defs or metadata.

Which ones go:
- random: each path by a number made from the seed and its place in that count, so the same seed
  always drops the same paths and Reshuffle (a new seed) another set of about the same share;
- nth: every Nth path, starting with the one given.

web/src/shared/lib/drawing/dropPaths.ts is this same rule for Studio's canvas. The two must count and
choose exactly alike, or Studio would show one drawing and Plot plot another: change both together.
"""
import re

from svgtree import INKSCAPE_NS

MASK = 0xFFFFFFFF
# Not given by the page: the setting the file holds is used.
FROM_FILE = "from-file"
MODES = ("random", "nth")
DEFAULT = {"mode": "random", "percent": 30, "seed": 1, "every": 3, "start": 1}

# Never counted, nor anything inside them.
SKIPPED = {"defs", "metadata", "title", "desc", "style", "script", "symbol", "clipPath", "mask",
           "pattern", "marker", "text", "foreignObject", "image", "linearGradient", "radialGradient"}
# One stroke each.
SHAPES = {"line", "polyline", "polygon", "rect", "circle", "ellipse", "use"}


def clean_drop_paths(raw):
    """The setting as kept in the file, with sane numbers, or None for off (absent, null or not a dict)."""
    if not isinstance(raw, dict):
        return None

    def whole(key, low, high):
        try:
            return int(max(low, min(high, round(float(raw.get(key, DEFAULT[key]))))))
        except (TypeError, ValueError):
            return DEFAULT[key]

    every = whole("every", 2, 100)
    return {
        "mode": raw.get("mode") if raw.get("mode") in MODES else "random",
        "percent": whole("percent", 1, 99),
        "seed": whole("seed", 0, 2 ** 31 - 1),
        "every": every,
        "start": max(1, min(every, whole("start", 1, 100))),
    }


def drop_request(body):
    """What a request says to drop: its own setting when it sends one (null is off), else FROM_FILE."""
    if not isinstance(body, dict) or "drop_paths" not in body:
        return FROM_FILE
    return clean_drop_paths(body["drop_paths"])


def mix(seed, index):
    """A 32-bit number from the seed and a path's place: the same in Python and in Studio (Math.imul)."""
    h = (seed ^ ((index * 0x9E3779B1) & MASK)) & MASK
    h ^= h >> 16
    h = (h * 0x85EBCA6B) & MASK
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & MASK
    h ^= h >> 16
    return h


def dropped(rule, index):
    """Whether the path at this place in the count is left out."""
    if rule["mode"] == "nth":
        return index % rule["every"] == rule["start"] - 1
    return mix(rule["seed"], index) % 10000 < rule["percent"] * 100


# Path data, read well enough to cut it into subpaths and start each one where it really starts.
TOKEN = re.compile(r"[MmZzLlHhVvCcSsQqTtAa]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")
ARITY = {"m": 2, "l": 2, "h": 1, "v": 1, "c": 6, "s": 4, "q": 4, "t": 2, "a": 7, "z": 0}
FLAGS = re.compile(r"\s*,?\s*([01])")
NUMBER = re.compile(r"\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)")
COMMAND = re.compile(r"\s*,?\s*([MmZzLlHhVvCcSsQqTtAa])")


def segments(d):
    """
    The path data as (command, numbers) pairs, one pair per segment, with the command repeated where
    the data left it implied. An m's later pairs are line-tos, as SVG has them. Arc flags may be
    written run together ("a1 1 0 01 2 3"), so arcs are read a field at a time.
    """
    out, pos, cmd = [], 0, None
    text = d or ""
    while pos < len(text):
        m = COMMAND.match(text, pos)
        if m:
            cmd, pos = m.group(1), m.end()
            if cmd in "Zz":
                out.append((cmd, []))
                continue
        elif cmd is None or cmd in "Zz":
            break  # numbers with no command to belong to: the rest is unreadable
        elif text[pos:].strip(" \t\r\n,") == "":
            break
        arity = ARITY[cmd.lower()]
        args = []
        for i in range(arity):
            m = (FLAGS if cmd in "Aa" and i in (3, 4) else NUMBER).match(text, pos)
            if not m:
                return out  # cut short: what was read stands
            args.append(float(m.group(1)))
            pos = m.end()
        out.append((cmd, args))
        if cmd == "M":
            cmd = "L"
        elif cmd == "m":
            cmd = "l"
    return out


def subpaths(d):
    """
    The path's strokes, each as a list of segments whose first is an absolute M at the point the
    stroke really starts - so any of them can be written out without the ones before it.
    """
    out = []
    x = y = sx = sy = 0.0
    for cmd, args in segments(d):
        lower = cmd.lower()
        rel = cmd != cmd.upper()
        if lower == "m":
            x, y = (x + args[0], y + args[1]) if rel else (args[0], args[1])
            sx, sy = x, y
            out.append([("M", [x, y])])
            continue
        if not out:
            continue  # drawing before any move: not valid path data, so not drawn
        out[-1].append((cmd, args))
        if lower == "z":
            x, y = sx, sy
        elif lower == "h":
            x = x + args[0] if rel else args[0]
        elif lower == "v":
            y = y + args[0] if rel else args[0]
        else:
            ex, ey = args[-2], args[-1]
            x, y = (x + ex, y + ey) if rel else (ex, ey)
    return out


def num(v):
    return f"{v:.6f}".rstrip("0").rstrip(".") if v != int(v) else str(int(v))


def write(subpath_list):
    parts = []
    for sub in subpath_list:
        for cmd, args in sub:
            parts.append(cmd + (" " + " ".join(num(a) for a in args) if args else ""))
    return " ".join(parts)


def local(el):
    return el.tag.split("}")[-1] if isinstance(el.tag, str) else ""


def unplotted_layer(el):
    return (el.get(INKSCAPE_NS + "groupmode") == "layer"
            and (el.get(INKSCAPE_NS + "label") or "").startswith("%"))


def drop_paths(root, rule):
    """
    Leave out of this copy of the drawing the paths the rule drops. Returns (dropped, counted): how
    many strokes went, of how many there are to plot.
    """
    rule = clean_drop_paths(rule)
    if rule is None:
        return 0, 0
    count = gone = 0
    doomed = []

    def walk(el):
        nonlocal count, gone
        name = local(el)
        if not name or name in SKIPPED or (name == "g" and unplotted_layer(el)):
            return
        if name == "path":
            strokes = subpaths(el.get("d"))
            kept = []
            for sub in strokes:
                if dropped(rule, count):
                    gone += 1
                else:
                    kept.append(sub)
                count += 1
            if len(kept) < len(strokes):
                if kept:
                    el.set("d", write(kept))
                else:
                    doomed.append(el)
            return
        if name in SHAPES:
            if dropped(rule, count):
                gone += 1
                doomed.append(el)
            count += 1
            return
        for child in el:
            walk(child)

    walk(root)
    for el in doomed:
        el.getparent().remove(el)
    return gone, count

