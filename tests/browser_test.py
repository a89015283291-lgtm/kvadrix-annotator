"""Headless Chromium checks of the annotator editor with the geometry controller.
Run: python3 tests/browser_test.py   (needs: pip install playwright; Google Chrome or Playwright Chromium)"""
import json, os, sys, zipfile, io, threading, http.server, functools, tempfile
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "fixtures")
SHOTS = os.environ.get("SHOTS", os.path.join(ROOT, "tests", "screenshots"))
os.makedirs(SHOTS, exist_ok=True)
results = []

def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (("  -- " + str(detail)) if detail and not cond else ""))

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve():
    h = functools.partial(Quiet, directory=ROOT)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]

def load(page, *names):
    page.set_input_files("#fi", [os.path.join(FIX, n) for n in names])
    page.wait_for_timeout(600)

def state(page):
    return page.evaluate("""() => {const p=__kv.cur; return p ? {name:p.name, checked:!!(p.json.flags||{}).checked_by_human,
        box:document.getElementById('checked').checked, badge:document.getElementById('geomBadge').textContent,
        items:[...document.querySelectorAll('#geomList .gi')].map(b=>b.className+'|'+b.textContent),
        note:document.getElementById('geomNote').textContent, undo:p.undo.length} : null}""")

def move_vertex(page, shape, vi, dx, dy):
    """Drag a vertex with real pointer events (mouse), in image coordinates delta."""
    page.evaluate("""([si]) => { window.__pick = si }""", [shape])
    pt = page.evaluate("""([si,vi]) => { const s=__kv.cur.json.shapes[si]; let p=s.points[vi];
        if(s.shape_type==='rectangle'){p=s.points[vi]}
        const v=__kv.view; const r=document.getElementById('cv').getBoundingClientRect();
        return [r.left+p[0]*v.s+v.x, r.top+p[1]*v.s+v.y, v.s]}""", [shape, vi])
    x, y, s = pt
    page.mouse.move(x, y); page.mouse.down()
    page.mouse.move(x + dx * s, y + dy * s, steps=5); page.mouse.up()
    page.wait_for_timeout(400)

def select_shape(page, si):
    # select by clicking inside shape via internal pick: use test hook-free approach -> click centroid
    c = page.evaluate("""(si) => { const s=__kv.cur.json.shapes[si]; let pts=s.points;
        if(s.shape_type==='rectangle'&&pts.length===2){const [[a,b],[c,d]]=pts;pts=[[a,b],[c,b],[c,d],[a,d]]}
        const cx=pts.reduce((t,p)=>t+p[0],0)/pts.length, cy=pts.reduce((t,p)=>t+p[1],0)/pts.length;
        const v=__kv.view; const r=document.getElementById('cv').getBoundingClientRect();
        return [r.left+cx*v.s+v.x, r.top+cy*v.s+v.y]}""", si)
    page.mouse.click(*c); page.wait_for_timeout(100)
    return page.evaluate("() => __kv.sel")

def downloads(page, action):
    got = []
    handler = lambda d: got.append(d)
    page.on("download", handler)
    dialogs = []
    def on_dialog(d):
        dialogs.append((d.type, d.message)); d.accept(d.default_value) if d.type == "prompt" else d.accept()
    page.on("dialog", on_dialog)
    action()
    page.wait_for_timeout(1200)
    page.remove_listener("download", handler); page.remove_listener("dialog", on_dialog)
    out = []
    for d in got:
        p = d.path(); out.append((d.suggested_filename, zipfile.ZipFile(p).namelist(), p))
    return out, dialogs

def run(pw, label, viewport, touch):
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"))
    ctx = browser.new_context(viewport=viewport, has_touch=touch, accept_downloads=True, device_scale_factor=2 if touch else 1)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    srv, port = serve()
    page.goto(f"http://127.0.0.1:{port}/index.html")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, f"{label}_00_empty.png"))

    # --- n02: 1 hard error (2.89) + 1 warning (2.04) + review, checked_by_human=true in file
    load(page, "n02.json", "n02.png")
    st = state(page)
    check(f"{label}: n02 opens", st and st["name"] == "n02", st)
    check(f"{label}: n02 imported with errors -> stale tick cleared", st and not st["checked"] and not st["box"], st)
    check(f"{label}: n02 badge shows errors", st and "ошибок: 1" in st["badge"] and "предупреждений: 1" in st["badge"], st and st["badge"])
    check(f"{label}: n02 list has error and warning", st and any(i.startswith("gi error") for i in st["items"]) and any(i.startswith("gi warning") for i in st["items"]), st and st["items"])
    page.screenshot(path=os.path.join(SHOTS, f"{label}_01_n02_overview.png"))

    # tap first issue -> zoom + highlight
    before = page.evaluate("() => JSON.stringify(__kv.cur.json)")
    page.click("#geomList .gi.error")
    page.wait_for_timeout(300)
    ga = page.evaluate("() => {const g=__kv.geomActive; return g ? {code:g.it.code, dev:g.it.deviationPx, s:__kv.view.s} : null}")
    check(f"{label}: tap issue zooms to it", ga and ga["code"] == "DOOR_MIDLINE" and ga["s"] >= 2, ga)
    check(f"{label}: viewing an issue does not mutate JSON", page.evaluate("() => JSON.stringify(__kv.cur.json)") == before)
    page.screenshot(path=os.path.join(SHOTS, f"{label}_02_n02_issue_zoom.png"))

    # tick refused while errors
    page.click("#checked")
    page.wait_for_timeout(200)
    st = state(page)
    check(f"{label}: cannot tick 'checked' while hard errors remain", st and not st["checked"] and not st["box"], st)

    # verified ZIP blocked, draft allowed
    dl, dg = downloads(page, lambda: page.click("#zip"))
    check(f"{label}: verified ZIP blocked for n02 (no tick / errors)", not dl, dl)
    dl, dg = downloads(page, lambda: page.click("#zipDraft"))
    check(f"{label}: draft ZIP always available", len(dl) == 1 and dl[0][1] == ["n02.json"] and "draft" in dl[0][0], (dl, dg))

    # --- n01 corrected: no errors -> tick kept
    load(page, "n01_corrected.json", "n01.png")
    page.select_option("#plan", "n01_corrected"); page.wait_for_timeout(400)
    st = state(page)
    check(f"{label}: n01 corrected keeps its valid tick", st and st["checked"] and st["box"], st)
    check(f"{label}: n01 corrected badge has no errors", st and "ошибок: 1" not in st["badge"], st and st["badge"])
    page.screenshot(path=os.path.join(SHOTS, f"{label}_03_n01_corrected.png"))
    dl, dg = downloads(page, lambda: page.click("#zip"))
    check(f"{label}: verified ZIP allowed for clean checked plan", len(dl) == 1 and dl[0][1] == ["n01_corrected.json"], (dl, dg))
    if dl:
        z = zipfile.ZipFile(dl[0][2]); txt = z.read("n01_corrected.json").decode()
        orig = open(os.path.join(FIX, "n01_corrected.json"), encoding="utf-8").read()
        check(f"{label}: exported JSON byte-identical to untouched source", txt == orig, (len(txt), len(orig)))

    # --- edit a vertex of a room -> tick cleared
    page.click("#fit"); page.wait_for_timeout(200)
    rooms = page.evaluate("() => __kv.cur.json.shapes.map((s,i)=>[i,s.label]).filter(x=>x[1]==='room').map(x=>x[0])")
    sel = select_shape(page, rooms[0])
    check(f"{label}: room selectable", sel == rooms[0], sel)
    move_vertex(page, rooms[0], 0, 3, 3)
    st = state(page)
    check(f"{label}: vertex drag clears stale tick", st and not st["checked"] and not st["box"], st)
    check(f"{label}: note explains reset", st and "снята" in st["note"], st and st["note"])
    page.screenshot(path=os.path.join(SHOTS, f"{label}_04_after_edit_tick_cleared.png"))
    dl, dg = downloads(page, lambda: page.click("#zip"))
    check(f"{label}: verified ZIP excludes plan edited after approval", not dl, dl)

    # undo back to approved content restores tick
    page.click("#undo"); page.wait_for_timeout(400)
    st = state(page)
    check(f"{label}: undo to exactly approved content restores tick", st and st["checked"] and st["box"], st)

    # description edit clears tick
    sel = select_shape(page, rooms[0])
    page.fill("#desc", "изменено")
    page.wait_for_timeout(400)
    st = state(page)
    check(f"{label}: description edit clears stale tick", st and not st["checked"], st)
    page.click("#undo"); page.wait_for_timeout(400)
    st = state(page)
    check(f"{label}: undo after description edit restores tick", st and st["checked"], st)

    # label change clears tick
    other = page.evaluate("(si) => __kv.cur.json.shapes[si].label", rooms[0])
    page.click('[data-l="wall"]'); page.wait_for_timeout(400)
    st = state(page)
    check(f"{label}: label change clears stale tick", st and not st["checked"], st)
    page.click("#undo"); page.wait_for_timeout(400)
    # delete shape clears tick
    st = state(page)
    check(f"{label}: undo after label change restores tick", st and st["checked"], st)
    sel = select_shape(page, rooms[0])
    page.once("dialog", lambda d: d.accept())  # PR #6: deleting a shape asks for confirmation
    page.click("#delS"); page.wait_for_timeout(400)
    st = state(page)
    check(f"{label}: delete shape clears stale tick", st and not st["checked"], st)
    page.click("#undo"); page.wait_for_timeout(400)

    # redo is not in editor; check n01 initial
    load(page, "n01_initial.json")
    page.select_option("#plan", "n01_initial"); page.wait_for_timeout(400)
    st = state(page)
    check(f"{label}: n01 initial (8.22 px) flagged as error, tick cleared", st and not st["checked"] and "ошибок: 1" in st["badge"], st)

    check(f"{label}: no JS errors", not errors, errors)
    # layout: sidebar visible, canvas has size
    lay = page.evaluate("() => {const s=document.getElementById('side').getBoundingClientRect(), c=document.getElementById('cv').getBoundingClientRect(); return [s.width, c.width, c.height, document.documentElement.scrollWidth, innerWidth]}")
    check(f"{label}: layout fits viewport", lay[1] > 200 and lay[3] <= lay[4] + 1, lay)
    browser.close(); srv.shutdown()

def main():
    with sync_playwright() as pw:
        run(pw, "desktop", {"width": 1366, "height": 900}, False)
        run(pw, "ipad", {"width": 1024, "height": 768}, True)
        run(pw, "ipad_portrait", {"width": 768, "height": 1024}, True)
    bad = [n for n, ok in results if not ok]
    print(f"\n{len(results)-len(bad)}/{len(results)} passed")
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
