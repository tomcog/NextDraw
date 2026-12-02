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

Or, counting pieces (unit "pieces", added the same day): every stroke cut into runs of `piece`
segments - a segment being one step of the line, point to point or one curve - and each run counted
as a path. That is for drawings made of a few very long strokes, like an Image effect that draws each
color as one unbroken line: there are only as many strokes as layers, so dropping strokes drops whole
colors, while dropping pieces thins the line along its length. Lines, polylines and polygons are cut
the same way as paths; rects, circles, ellipses and <use> stay one piece each. Pieces that are kept
next to one another stay one stroke, so a gap costs one pen lift, not two.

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
UNITS = ("strokes", "pieces")
DEFAULT = {"mode": "random", "percent": 30, "seed": 1, "every": 3, "start": 1, "unit": "strokes", "piece": 20}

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
        "unit": raw.get("unit") if raw.get("unit") in UNITS else "strokes",
        "piece": whole("piece", 2, 1000),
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


POINTS = re.compile(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")


def strokes_of(el, name):
    """A line, polyline or polygon as the strokes a path would be, so it can be cut into pieces."""
    if name == "path":
        return subpaths(el.get("d"))
    if name == "line":
        try:
            x1, y1, x2, y2 = (float(el.get(k) or 0) for k in ("x1", "y1", "x2", "y2"))
        except ValueError:
            return []
        return [[("M", [x1, y1]), ("L", [x2, y2])]]
    nums = [float(v) for v in POINTS.findall(el.get("points") or "")]
    pts = list(zip(nums[0::2], nums[1::2]))
    if not pts:
        return []
    sub = [("M", list(pts[0]))] + [("L", list(p)) for p in pts[1:]]
    return [sub + [("Z", [])]] if name == "polygon" else [sub]


def end_of(cmd, args, x, y, sx, sy):
    """Where a segment leaves the pen."""
    lower, rel = cmd.lower(), cmd != cmd.upper()
    if lower == "z":
        return sx, sy
    if lower == "h":
        return (x + args[0] if rel else args[0]), y
    if lower == "v":
        return x, (y + args[0] if rel else args[0])
    return (x + args[-2], y + args[-1]) if rel else (args[-2], args[-1])


def cut(sub, keep):
    """
    What is left of a stroke when only the segments `keep` says are kept: each run of kept segments a
    stroke of its own, starting with an absolute M where it really starts. A close becomes a line back
    to where the stroke began, since in a run of its own it would close to the run's start instead.
    (A smooth curve, S or T, starting a run loses the bend it took from the curve before it.)
    """
    out = []
    x, y = sub[0][1]
    sx, sy = x, y
    pen = False
    for i, (cmd, args) in enumerate(sub[1:]):
        if keep(i):
            if not pen:
                out.append([("M", [x, y])])
                pen = True
            out[-1].append(("L", [sx, sy]) if cmd in "Zz" else (cmd, args))
        else:
            pen = False
        x, y = end_of(cmd, args, x, y, sx, sy)
    return out


def drop_paths(root, rule):
    """
    Leave out of this copy of the drawing the paths the rule drops. Returns (dropped, counted): how
    many strokes - or pieces - went, of how many there are to plot.
    """
    from lxml import etree
    rule = clean_drop_paths(rule)
    if rule is None:
        return 0, 0
    pieces, size = rule["unit"] == "pieces", rule["piece"]
    count = gone = 0
    doomed = []

    def one():
        """The next path in the count: whether it goes."""
        nonlocal count, gone
        out = dropped(rule, count)
        count += 1
        gone += out
        return out

    def walk(el):
        name = local(el)
        if not name or name in SKIPPED or (name == "g" and unplotted_layer(el)):
            return
        if name == "path" or (pieces and name in ("line", "polyline", "polygon")):
            strokes = strokes_of(el, name)
            kept, changed = [], False
            for sub in strokes:
                steps = len(sub) - 1
                if not pieces or steps <= size:
                    # A stroke counted whole: by stroke, or a stroke no longer than a piece.
                    if one():
                        changed = True
                    else:
                        kept.append(sub)
                    continue
                gone_here = [one() for _ in range(-(-steps // size))]
                if any(gone_here):
                    changed = True
                    kept.extend(cut(sub, lambda i: not gone_here[i // size]))
                else:
                    kept.append(sub)
            if changed:
                if not kept:
                    doomed.append(el)
                elif name == "path":
                    el.set("d", write(kept))
                else:
                    # A line or polyline cut into pieces is a path now.
                    for attr in ("x1", "y1", "x2", "y2", "points"):
                        el.attrib.pop(attr, None)
                    el.tag = etree.QName(el.tag).namespace and "{%s}path" % etree.QName(el.tag).namespace or "path"
                    el.set("d", write(kept))
            return
        if name in SHAPES:
            if one():
                doomed.append(el)
            return
        for child in el:
            walk(child)

    walk(root)
    for el in doomed:
        el.getparent().remove(el)
    return gone, count
