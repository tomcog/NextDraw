#!/usr/bin/env python3
"""
Pick paths: only the paths picked on Plot's preview go down (Tom, 2026-12-25).

What has to hold:
- the artwork numbers every stroke that can plot, and says which lines it numbered;
- the plotter's copy holds the picked strokes and nothing else - none of Plot's own marks - on the
  same page, so they land where the whole plot puts them;
- dropped paths can't be picked, and picks made on lines that have changed are refused;
- a request of its own, which never plots a whole layer for want of a pick;
- a finished plot of some paths doesn't mark the layer printed;
- the drawing itself is never touched.

Runs on its own, against a temporary folder:   python3 tests/plot_only_picked_paths.py
"""

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import plotting  # noqa: E402
import server  # noqa: E402
from lxml import etree  # noqa: E402

failures = []


def check(what, got, want):
    if got == want:
        print(f"  ok    {what}")
    else:
        failures.append(what)
        print(f"  FAIL  {what}\n          wanted {want!r}\n          got    {got!r}")


INK = 'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"'
DRAWING = (
    f'<svg xmlns="http://www.w3.org/2000/svg" {INK} width="4in" height="4in" viewBox="0 0 4 4">'
    '<g id="s" inkscape:label="%sources" inkscape:groupmode="layer"><path d="M 0 0 L 4 4"/></g>'
    '<g id="Black" inkscape:label="Black" inkscape:groupmode="layer" fill="none" stroke="#000">'
    '<path d="M 1 1 L 2 1 M 1 2 L 2 2 M 1 3 L 2 3"/><line x1="3" y1="1" x2="3" y2="2"/></g>'
    '<g id="Red" inkscape:label="Red" inkscape:groupmode="layer" fill="none" stroke="#f00">'
    '<circle cx="2" cy="2" r="0.5"/></g></svg>'
)
TRIM = {"trim": {"length": 5, "offset": 2}}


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
    before = server.places.CURRENT_SVG.read_bytes()

    def art(**body):
        res = client.post("/api/artwork", json=body).get_json()
        root = etree.fromstring(res["svg"].encode())
        return res["stroke_key"], [(el.tag.split("}")[1], el.get("data-stroke")) for el in root.iter() if el.get("data-stroke")]

    def shown(only, extras=None, drop=None, layers=("Black",)):
        root = etree.fromstring(server.svg_input(100, list(layers), extras=extras, drop=drop, only=only).encode())
        lines = [el.get("d") or el.tag.split("}")[1] for g in root if g.get("id") != "s"
                 for el in g.iter() if el.tag.split("}")[-1] in ("path", "line", "circle")]
        return lines, root.get("viewBox")

    print("\nthe artwork is numbered")
    key, numbered = art()
    check("each element by its first stroke, the % layer never", numbered, [("path", "0"), ("line", "3"), ("circle", "4")])
    check("the same lines, the same key, turned or with marks", {art(rotation=90)[0], art(**TRIM)[0]}, {key})
    check("the marks have no number", art(**TRIM)[1], numbered)

    print("\nonly the picked ones are left")
    check("the middle stroke of a path", shown({"key": key, "paths": [1]})[0], ["M 1 2 L 2 2"])
    check("a line on its own, and one of the path", shown({"key": key, "paths": [0, 3]})[0], ["M 1 1 L 2 1", "line"])
    whole, page = shown(None, extras=dict(TRIM))
    part, part_page = shown({"key": key, "paths": [1]}, extras=dict(TRIM))
    check("none of the trim marks", part, ["M 1 2 L 2 2"])
    check("on the same page as the whole plot", (part_page, len(whole) > 4), (page, True))
    check("a linked layer with nothing picked is no trouble",
          shown({"key": key, "paths": [1]}, layers=("Black", "Red"))[0], ["M 1 2 L 2 2"])

    print("\nwith paths dropped, the count is of what's left")
    drop = {"mode": "nth", "every": 2, "start": 1}
    dropped_key, numbered = art(drop_paths=drop)
    check("one of the path and the line are left", numbered, [("path", "0"), ("line", "1")])
    check("and those are what's picked", shown({"key": dropped_key, "paths": [0]}, drop=drop)[0], ["M 1 2 L 2 2"])
    try:
        shown({"key": key, "paths": [0]}, drop=drop)
        check("picks from before are refused", "plotted", "refused")
    except RuntimeError as exc:
        check("picks from before are refused", str(exc), "The drawing has changed since these paths were picked. Pick them again.")

    print("\nthe simulated plot")
    def pen_down(**body):
        return client.post("/api/estimate", json={"layers": ["Black"], **body}).get_json()["pendown_m"]
    check("one inch of pen for the one stroke", round(pen_down(only_paths={"key": key, "paths": [1]}) * 1000, 1), 25.4)
    check("four for the layer", round(pen_down() * 1000, 1), 101.6)

    print("\nthe request")
    started = []
    server.run_plot = lambda settings, placement, resume=None: started.append(placement)
    server.several_plotters = lambda: None
    check("nothing picked: refused", client.post("/api/plot-picked", json={"layers": ["Black"]}).status_code, 400)
    res = client.post("/api/plot-picked", json={"layers": ["Black"], "only_paths": {"key": key, "paths": [3, 1, 1, "x", -2]}})
    server.job.thread.join()
    check("picked: started with just those", (res.status_code, started and started[0].get("only_paths")), (200, {"key": key, "paths": [1, 3]}))
    server.job.reset("idle")
    client.post("/api/plot", json={"layers": ["Black"]})
    server.job.thread.join()
    check("a plain plot has none", "only_paths" in started[-1], False)

    print("\na plot that runs to the end, with no plotter")
    # The driver simulates instead of opening the port; what's checked is what is marked afterwards.
    marked = []
    plotting.mark_printed = lambda ids: marked.append(ids)
    plotting.record_plot = lambda *a, **k: None
    plotting.find_home_first = plotting.set_plot_start = lambda *a, **k: 0
    plotting.go_to_plot_start = lambda nd, placement: setattr(nd.options, "preview", True)
    plotting.run_setup_step = lambda *a, **k: 0
    settings = server.clean_settings({})
    with server.app.test_request_context():
        for body, what, want in (({"only_paths": {"key": key, "paths": [1]}}, "picked paths: the layer isn't marked printed", []),
                                 ({}, "the whole layer: it is", [["Black"]])):
            server.job.reset("preparing")
            plotting.run_plot(settings, server.clean_placement({"layers": ["Black"], **body}))
            check(what, (server.job.state, marked), ("finished", want))

    check("\n  the drawing is untouched", server.places.CURRENT_SVG.read_bytes() == before, True)
    print(f"\n{'all good' if not failures else f'{len(failures)} failed'}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
