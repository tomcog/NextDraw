#!/usr/bin/env python3
"""
Drop paths: some of a drawing's paths left out of the plot, the drawing keeping all of them (Tom,
2026-12-01). Set in Studio or in Plot, kept in Plot's block in the file.

What has to hold:
- the copy Plot plots and previews leaves the dropped paths out, counted stroke by stroke, and the
  page can say how many;
- the drawing itself, loaded copy and file alike, keeps every path;
- the page's own setting wins over the file's, and null is off;
- Plot saving the setting writes it into the file and tells the editors;
- an editor sending the drawing back keeps Plot's setting unless it sends one of its own.

Runs on its own, against a temporary folder:   python3 tests/plot_drops_paths.py
"""

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

failures = []


def check(what, got, want):
    if got == want:
        print(f"  ok    {what}")
    else:
        failures.append(what)
        print(f"  FAIL  {what}\n          wanted {want!r}\n          got    {got!r}")


# Ten strokes on Black: a path of four, and six lines. The % layer is never plotted, so never counted.
DRAWING = (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" '
    'width="4in" height="4in" viewBox="0 0 4 4">'
    '<g id="Black" inkscape:label="Black" inkscape:groupmode="layer" fill="none" stroke="#000" stroke-width="0.01">'
    '<path d="M 0 0 L 1 0 M 0 1 L 1 1 M 0 2 L 1 2 M 0 3 L 1 3"/>'
    + "".join(f'<line x1="2" y1="{i * 0.5}" x2="3" y2="{i * 0.5}"/>' for i in range(6))
    + '</g><g id="s" inkscape:label="%sources" inkscape:groupmode="layer"><path d="M 0 0 L 4 4"/></g></svg>'
)


def strokes(svg_text):
    from lxml import etree
    root = etree.fromstring(svg_text.encode() if isinstance(svg_text, str) else svg_text)
    layer = next(g for g in root.iter(server.SVG_NS + "g") if g.get("id") == "Black")
    paths = [el for el in layer.iter(server.SVG_NS + "path")]
    subs = sum(len(server.flatten_path_data(p.get("d"))) for p in paths)
    return subs + len(list(layer.iter(server.SVG_NS + "line")))


def main():
    folder = Path(tempfile.mkdtemp())
    jobs = folder / "jobs"
    jobs.mkdir()
    server.places.DRAWINGS_FOLDER = folder
    server.places.allowed_folders = lambda: [folder]
    server.places.JOBS = jobs
    for name, file in (("CURRENT_SVG", "current.svg"), ("CURRENT_MTIME", "current.mtime"),
                       ("CURRENT_OPENED", "current.opened"), ("CURRENT_HASH", "current.hash"),
                       ("CURRENT_PATH", "current.path"), ("CURRENT_STATE", "current.json"),
                       ("RESUME_SVG", "resume.svg"), ("RESUME_META", "resume.json"),
                       ("PLOT_PATHS", "plot-paths.svg"), ("PRINTED_FILE", "printed-layers.json")):
        setattr(server.places, name, jobs / file)
    client = server.app.test_client()
    file = folder / "lines.svg"
    file.write_text(DRAWING)
    client.post("/api/open?svg=1", json={"path": str(file)})

    print("\nnothing set: every path plots")
    res = client.post("/api/artwork", json={}).get_json()
    check("ten strokes, none dropped, none counted", (strokes(res["svg"]), res["dropped_paths"], res["counted_paths"]), (10, 0, 0))

    print("\nthe page's setting: every other one, from the first")
    nth = {"mode": "nth", "every": 2, "start": 1}
    res = client.post("/api/artwork", json={"drop_paths": nth}).get_json()
    check("five go, of ten", (res["dropped_paths"], res["counted_paths"]), (5, 10))
    check("five strokes are left to plot", strokes(res["svg"]), 5)
    check("the % layer is still there, never counted", "M 0 0 L 4 4" in res["svg"], True)
    check("the loaded drawing keeps them all", strokes(server.places.CURRENT_SVG.read_bytes()), 10)
    est = client.post("/api/estimate", json={"drop_paths": nth}).get_json()
    check("the estimate drops the same", (est.get("dropped_paths"), est.get("counted_paths")), (5, 10))

    print("\na share at random: the same seed, the same paths")
    rand = {"mode": "random", "percent": 50, "seed": 12345}
    one = client.post("/api/artwork", json={"drop_paths": rand}).get_json()
    two = client.post("/api/artwork", json={"drop_paths": rand}).get_json()
    check("the same both times", one["svg"], two["svg"])
    other = client.post("/api/artwork", json={"drop_paths": {**rand, "seed": 99}}).get_json()
    check("another seed, another set", one["svg"] != other["svg"], True)

    print("\nPlot saves it into the file")
    edited = client.get("/api/status").get_json().get("file_edited")
    res = client.post("/api/drawing", json={"file": "lines.svg", "plot": {"drop_paths": nth}})
    check("saved", res.status_code, 200)
    check("the file holds the setting", server.read_plot(server.parse_svg(file).getroot()).get("drop_paths"),
          {"mode": "nth", "percent": 30, "seed": 1, "every": 2, "start": 1, "unit": "strokes", "piece": 20})
    check("and every path", strokes(file.read_bytes()), 10)
    check("the editors are told", client.get("/api/status").get_json().get("file_edited") != edited, True)
    res = client.post("/api/artwork", json={}).get_json()
    check("the page sending none: the file's is used", res["dropped_paths"], 5)
    res = client.post("/api/artwork", json={"drop_paths": None}).get_json()
    check("the page saying off: none dropped", res["dropped_paths"], 0)

    print("\nan editor sends the drawing back")
    source = server.parse_svg(server.places.CURRENT_SVG).getroot()
    block = lambda plot: DRAWING.replace(">", f'><metadata><nds:plot xmlns:nds="{server.PLOT_NS}">{json.dumps(plot)}</nds:plot></metadata>', 1)  # noqa: E731
    from lxml import etree
    carried = lambda svg: server.read_plot(etree.fromstring(server.carry_plot_block(svg, source).encode()))  # noqa: E731
    check("one that doesn't say keeps Plot's", carried(block({"tool": "Flair"})).get("drop_paths", {}).get("every"), 2)
    check("one that says off turns it off", "drop_paths" in carried(block({"tool": "Flair", "drop_paths": None})), False)
    check("one with its own: theirs", carried(block({"drop_paths": {"mode": "random", "percent": 20, "seed": 5}}))["drop_paths"],
          {"mode": "random", "percent": 20, "seed": 5, "every": 3, "start": 1, "unit": "strokes", "piece": 20})

    print(f"\n{'all good' if not failures else f'{len(failures)} failed'}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
