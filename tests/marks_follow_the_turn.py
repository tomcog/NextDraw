#!/usr/bin/env python3
"""
Plot places a print by its artboard's corner, starting the page that far before it - the room the
color blocks, the signature and the trim marks took. The marks are made on the page unturned and the
page is turned after, so on a turned artboard that room can be on any side.

What has to hold, for every quarter turn and wherever the blocks go: the pad Plot is told is where
the artboard's corner really is on the turned page. When it wasn't, moving the blocks on a turned
artboard moved the drawing on the bed instead (Tom, 2026-12-01).

Run it from the repository:   .venv/bin/python tests/marks_follow_the_turn.py
"""
import importlib.util
import re
from pathlib import Path

from lxml import etree

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("srv", ROOT / "server.py")
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)

failures = []


def check(what, ok, detail=""):
    print(f"  {'ok  ' if ok else 'FAIL'}  {what}{'' if ok else '  ' + detail}")
    if not ok:
        failures.append(what)


# An 8 x 10 in artboard, its corner marked by a line from (0, 0) to (8, 10).
DRAWING = '''<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
     width="8in" height="10in" viewBox="0 0 8 10">
  <g inkscape:groupmode="layer" inkscape:label="Black" id="layer-art" fill="none" stroke="#000">
    <polyline id="board" points="0,0 8,10"/>
  </g>
</svg>'''
BLOCKS = {"w": 0.6, "h": 0.2, "items": [{"layer": "layer-art", "d": "M 0 0 L 0.6 0"}]}


def matrix_of(transform):
    """The transform attribute as one affine (a b c d e f), applied rightmost first as SVG does."""
    m = (1, 0, 0, 1, 0, 0)
    for name, args in re.findall(r"(matrix|translate)\(([^)]*)\)", transform or ""):
        v = [float(x) for x in re.split(r"[\s,]+", args.strip())]
        t = v if name == "matrix" else [1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0]
        a, b, c, d, e, f = m
        m = (a * t[0] + c * t[1], b * t[0] + d * t[1], a * t[2] + c * t[3], b * t[2] + d * t[3],
             a * t[4] + c * t[5] + e, b * t[4] + d * t[5] + f)
    return m


def board_corner_mm(root):
    layer = next(g for g in root if g.get("id") == "layer-art")
    a, b, c, d, e, f = matrix_of(layer.get("transform"))
    pts = [(0, 0), (8, 10)]
    xs = [a * x + c * y + e for x, y in pts]
    ys = [b * x + d * y + f for x, y in pts]
    vx, vy = [float(v) for v in root.get("viewBox").split()[:2]]
    return ((min(xs) - vx) * 25.4, (min(ys) - vy) * 25.4)  # the viewBox is in inches here


for anchor in (
    {"x": {"mm": 12.7, "edge": "left", "side": "outside", "from": "artboard"},
     "y": {"mm": 0, "edge": "top", "side": "inside", "from": "artboard"}},
    {"x": {"mm": 0, "edge": "left", "side": "inside", "from": "artboard"},
     "y": {"mm": 25.4, "edge": "top", "side": "outside", "from": "artboard"}},
    {"x": {"mm": 6.35, "edge": "right", "side": "outside", "from": "artboard"},
     "y": {"mm": 19.05, "edge": "bottom", "side": "outside", "from": "artboard"}},
):
    where = f"{anchor['x']['edge']}/{anchor['x']['side']} {anchor['x']['mm']} mm, {anchor['y']['edge']}/{anchor['y']['side']} {anchor['y']['mm']} mm"
    print(f"\nblocks {where}")
    for rotation in (0, 90, 180, 270):
        root = etree.fromstring(DRAWING.encode())
        extras = {"scale": 100, "blocks": server.clean_blocks({**anchor, **BLOCKS}, geometry=True)}
        pad = server.turned_pad(server.add_plot_extras(root, extras), rotation, extras)
        server.rotate_document(root, rotation)
        corner = board_corner_mm(root)
        ok = abs(corner[0] - pad[0]) < 1e-6 and abs(corner[1] - pad[1]) < 1e-6
        check(f"turned {rotation}: the pad is where the artboard's corner is", ok, f"pad {pad}, corner {corner}")

print(f"\n{'all good' if not failures else f'{len(failures)} failed'}")
raise SystemExit(1 if failures else 0)
