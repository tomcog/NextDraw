#!/usr/bin/env python3
"""
One drawing at a time, for all three apps: the one Plot has loaded. Studio and Image send their
changes to it, Plot shows them, and only Save writes the file.

What has to hold:
- a change sent to the current drawing doesn't touch its file, and keeps Plot's choices for it;
- Plot's own choices, saved while there are edits not saved, go to the current drawing only;
- saving from an editor writes the file - Plot's choices included - and leaves nothing to save;
- a file changed on disk is not reopened over edits not saved;
- a change to a drawing that has since been replaced by another is refused;
- the sheet chosen in Plot stands through the editors' changes, which can only carry it; the surface
  colour and a drawing with no sheet chosen are theirs, and Plot's new paper is a change they're told of.

Runs on its own, against a temporary folder:   python3 tests/one_drawing_for_every_app.py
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


def drawing(mark, plot=None):
    block = (f'<metadata id="nextdraw-plot"><nds:plot>{json.dumps(plot)}</nds:plot></metadata>' if plot else "")
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:nds="https://github.com/tomcog/NextDraw" '
        'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="11in" height="8.5in" viewBox="0 0 11 8.5">'
        f'{block}<g id="layer1" inkscape:label="Black" inkscape:groupmode="layer">'
        f'<path id="{mark}" d="M 1 1 L 2 2" stroke="#000"/></g></svg>'
    )


def paper_of(svg):
    """The paper Plot's block gives the drawing."""
    from lxml import etree
    return (server.read_plot(etree.fromstring(svg.encode("utf-8"))) or {}).get("paper") or {}


def x_of(svg):
    """Where Plot's block says the drawing sits, across."""
    from lxml import etree
    plot = server.read_plot(etree.fromstring(svg.encode("utf-8"))) or {}
    return (plot.get("placement") or {}).get("x")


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

    file = folder / "portrait.svg"
    file.write_text(drawing("original", {"placement": {"x": 0, "y": 0}, "scale": 100, "rotation": 0}))

    print("opening a file makes it the current drawing")
    opened = client.post("/api/open?svg=1", json={"path": str(file)}).get_json()
    check("the editor gets its SVG", 'id="original"' in opened.get("svg", ""), True)
    check("and the file it lives in", opened.get("path"), str(file.resolve()))
    check("with nothing to save", opened.get("dirty"), False)
    base = opened["opened"]

    print("\nPlot moves it, with nothing unsaved: into the file, as before")
    res = client.post("/api/drawing", json={"file": "portrait.svg", "plot": {"placement": {"x": 20, "y": 10}, "scale": 80, "rotation": 0}})
    check("Plot's save went through", res.status_code, 200)
    check("the file has Plot's placement", x_of(file.read_text()) == 20, True)

    print("\nan editor sends a change")
    res = client.post("/api/current", json={"svg": drawing("edited"), "name": "portrait", "base": base, "dirty": True})
    check("it's taken", res.status_code, 200)
    check("the file is untouched", 'id="original"' in file.read_text(), True)
    now = client.get("/api/current").get_json()
    check("the current drawing has the change", 'id="edited"' in now["svg"], True)
    check("and says it isn't saved", now["dirty"], True)
    check("Plot's placement is kept in it", x_of(now["svg"]) == 20, True)
    status = client.get("/api/status").get_json()
    check("Plot is told it changed", bool(status.get("file_edited")), True)
    check("and that it isn't saved", status.get("file_dirty"), True)

    print("\nPlot moves it while it isn't saved")
    res = client.post("/api/drawing", json={"file": "portrait.svg", "plot": {"placement": {"x": 30, "y": 10}, "scale": 80, "rotation": 0}})
    check("Plot's save went through", res.status_code, 200)
    check("the file is still untouched", 'id="original"' in file.read_text() and x_of(file.read_text()) == 20, True)
    check("the current drawing has the new placement", x_of(client.get("/api/current").get_json()["svg"]) == 30, True)

    print("\nthe file changes on disk meanwhile")
    import os
    import time
    os.utime(file, ns=(time.time_ns(), time.time_ns() + 10**9))
    file.write_text(file.read_text() + " ")
    check("Plot isn't told to reopen it over the edits", client.get("/api/status").get_json().get("drawing_stale"), False)

    print("\nthe editor saves")
    res = client.post("/api/studio/save", json={"svg": drawing("edited"), "name": "portrait", "folder": str(folder),
                                                "replace": True, "current": base})
    check("it's saved", res.status_code, 200)
    check("into its own file", res.get_json().get("name"), "portrait.svg")
    text = file.read_text()
    check("the file has the edit", 'id="edited"' in text, True)
    check("and Plot's latest placement", x_of(text) == 30, True)
    now = client.get("/api/current").get_json()
    check("nothing is left to save", now["dirty"], False)
    check("it's the same opening, so Plot keeps its place", now["opened"], base)

    print("\na new drawing from an editor")
    res = client.post("/api/current", json={"svg": drawing("new"), "name": "sunset", "base": None, "dirty": True})
    check("it's taken", res.status_code, 200)
    now = client.get("/api/current").get_json()
    check("it has no file yet", now["path"], None)
    check("it's a new opening", now["opened"] != base, True)
    check("the old file is untouched", 'id="edited"' in file.read_text(), True)

    print("\nthe paper, changed in either kind of app")
    sunset = client.get("/api/current").get_json()["opened"]
    res = client.post("/api/drawing", json={"file": "sunset.svg", "plot": {"placement": {"x": 0, "y": 0}, "scale": 100, "rotation": 0,
                                            "paper": {"paper_size": "letter", "paper_w": 215.9, "paper_h": 279.4, "paper_x": 5, "paper_y": 0, "paper_color": "#ffffff"}}})
    check("Plot's paper is saved", res.status_code, 200)
    edited = client.get("/api/status").get_json().get("file_edited")
    res = client.post("/api/current", json={"svg": drawing("new", {"tool": "Pen", "paper": {"paper_size": "9x12", "paper_w": 304.8, "paper_h": 228.6, "paper_x": 0, "paper_y": 0, "paper_color": "#c6a57a"}}),
                                            "name": "sunset", "base": sunset, "dirty": True})
    check("an editor's change is taken", res.status_code, 200)
    paper = paper_of(client.get("/api/current").get_json()["svg"])
    # The editor has no sheet to choose - it can only send back the one it last read - so the sheet it
    # names is ignored. Sent while Plot's change was still on its way, it used to put the old sheet
    # back for good, and Plot's Layout card went with it (Tom, 2026-12-01).
    check("the sheet chosen in Plot stands", (paper.get("paper_size"), paper.get("paper_w"), paper.get("paper_h")), ("letter", 215.9, 279.4))
    check("the surface the art is made on is the editor's", paper.get("paper_color"), "#c6a57a")
    check("where it sits on the bed stays Plot's", paper.get("paper_x"), 5)
    edited = client.get("/api/status").get_json().get("file_edited")
    client.post("/api/drawing", json={"file": "sunset.svg", "plot": {"placement": {"x": 0, "y": 0}, "scale": 100, "rotation": 0,
                                      "paper": {"paper_size": "letter", "paper_w": 215.9, "paper_h": 279.4, "paper_x": 5, "paper_y": 0, "paper_color": "#c6a57a"}}})
    check("Plot saving the same paper isn't news to the editors", client.get("/api/status").get_json().get("file_edited"), edited)
    client.post("/api/drawing", json={"file": "sunset.svg", "plot": {"placement": {"x": 0, "y": 0}, "scale": 100, "rotation": 0,
                                      "paper": {"paper_size": "letter", "paper_w": 279.4, "paper_h": 215.9, "paper_x": 5, "paper_y": 0, "paper_color": "#c6a57a"}}})
    check("Plot turning the paper is", client.get("/api/status").get_json().get("file_edited") != edited, True)
    check("and still has nothing saved", client.get("/api/current").get_json()["dirty"], True)

    print("\nwhile a stopped plot waits to be resumed")
    server.places.RESUME_META.write_text(json.dumps({"done_mm": 10, "total_mm": 100}))
    server.places.RESUME_SVG.write_text(drawing("stopped"))
    sunset = client.get("/api/current").get_json()["opened"]
    res = client.post("/api/current", json={"svg": drawing("while-paused"), "name": "sunset", "base": sunset, "dirty": True})
    check("a change is refused", res.status_code, 409)
    check("as the plotter being busy, for the editor to wait", res.get_json().get("busy"), True)
    check("and the drawing stays as the plot left it", 'id="new"' in client.get("/api/current").get_json()["svg"], True)
    server.clear_resume()
    res = client.post("/api/current", json={"svg": drawing("after"), "name": "sunset", "base": sunset, "dirty": True})
    check("once it's resumed or discarded, changes are taken again", res.status_code, 200)

    print("\na change to the drawing that was replaced")
    res = client.post("/api/current", json={"svg": drawing("late"), "name": "portrait", "base": base, "dirty": True})
    check("is refused", res.status_code, 409)
    check("and the new drawing stands", 'id="after"' in client.get("/api/current").get_json()["svg"], True)

    print("\na drawing nobody has chosen a sheet for")
    client.post("/api/current", json={"svg": drawing("fresh", {"tool": "Pen"}), "name": "fresh", "base": None, "dirty": True})
    fresh = client.get("/api/current").get_json()["opened"]
    res = client.post("/api/current", json={"svg": drawing("fresh-again", {"tool": "Pen", "paper": {"paper_size": "letter", "paper_w": 279.4, "paper_h": 215.9, "paper_x": 0, "paper_y": 0, "paper_color": "#ffffff"}}),
                                            "name": "fresh", "base": fresh, "dirty": True})
    check("the editor's change is taken", res.status_code, 200)
    paper = paper_of(client.get("/api/current").get_json()["svg"])
    check("with no sheet chosen, the drawing's own size is the sheet", (paper.get("paper_size"), paper.get("paper_w"), paper.get("paper_h")), ("letter", 279.4, 215.9))

    print(f"\n{'all good' if not failures else f'{len(failures)} failed'}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
