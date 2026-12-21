"""Browser checks of image-pixel verification, completeness guards and open-zone handling.
Run: python3 tests/pixel_browser_test.py   (needs playwright + Google Chrome or Playwright Chromium)"""
import json, os, copy, tempfile, threading, http.server, functools, zipfile
from PIL import Image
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
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]

TMP = tempfile.mkdtemp(prefix="kvx_mut_")

def fixture(name):
    return json.load(open(os.path.join(FIX, name), encoding="utf8"))

def save(j, name, image=None):
    j = copy.deepcopy(j)
    if image: j["imagePath"] = image
    d = os.path.join(TMP, name); os.makedirs(d, exist_ok=True)
    p = os.path.join(d, name + ".json")
    json.dump(j, open(p, "w", encoding="utf8"), ensure_ascii=False)
    return p

def shift_all(dx, dy):
    def f(j):
        for s in j["shapes"]:
            s["points"] = [[p[0] + dx, p[1] + dy] for p in s["points"]]
    return f

def sync_face(d):
    # n01: right face of the wall between kitchen and bathroom (wall #9, vertices 2,3)
    # together with the adjacent kitchen boundary (room #16, vertices 6,7)
    def f(j):
        for k in (2, 3): j["shapes"][9]["points"][k][0] += d
        for k in (6, 7): j["shapes"][16]["points"][k][0] += d
    return f

def mutated(src, fn):
    j = fixture(src); fn(j); return j

REPORT = """() => {const r=__kv.fullCheck(); const g=__kv.geom ? __kv.geom(undefined) : null;
 return {status:r.status, errors:r.errors, warnings:r.warnings, review:r.review, needsAck:r.needsAck, acked:r.acked,
  codes:r.issues.map(i=>i.severity[0]+':'+i.code), stats:r.imageStats||null}}"""

def open_plan(page, port, files):
    page.goto(f"http://127.0.0.1:{port}/index.html")
    page.set_input_files("#fi", files)
    page.wait_for_timeout(1500)
    return page.evaluate(REPORT)

def downloads(page, action):
    dl, dg = [], []
    h1 = lambda d: dl.append(d); h2 = lambda d: (dg.append(d.message), d.accept(d.default_value) if d.type == "prompt" else d.accept())
    page.on("download", h1); page.on("dialog", h2)
    action(); page.wait_for_timeout(1200)
    page.remove_listener("download", h1); page.remove_listener("dialog", h2)
    return dl, dg

def run(pw, label, viewport, touch):
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None)
    ctx = browser.new_context(viewport=viewport, has_touch=touch, accept_downloads=True)
    srv, port = serve()
    n01img = os.path.join(FIX, "n01.png")
    P = lambda n: os.path.join(FIX, n)

    # clean fixed n01 passes
    pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    r = open_plan(pg, port, [P("n01_corrected.json"), n01img])
    check(f"[{label}] fixed n01 passes: 0 errors, 0 warnings", r["errors"] == 0 and r["warnings"] == 0, r)
    check(f"[{label}] fixed n01: every checked edge aligned with image", r["stats"] and r["stats"]["shifted"] == 0 and r["stats"]["aligned"] == r["stats"]["checked"], r["stats"])
    dl, dg = downloads(pg, lambda: None)
    check(f"[{label}] fixed n01: tick accepted", pg.evaluate("()=>!!__kv.cur.json.flags.checked_by_human"), dg)
    dl, dg = downloads(pg, lambda: pg.click("#zip"))
    check(f"[{label}] fixed n01: verified ZIP exported", len(dl) == 1, dg)
    # before/after toggle
    has_loaded = pg.evaluate("()=>!!(__kv.cur.loaded)")
    pg.click("#cmpBtn"); pg.wait_for_timeout(300)
    on = pg.evaluate("()=>__kv.cmpOn")
    pg.click("#cmpBtn"); pg.wait_for_timeout(300)
    off = pg.evaluate("()=>__kv.cmpOn")
    check(f"[{label}] before/after toggle switches on and off", has_loaded and on and not off, (has_loaded, on, off))
    pg.close()

    # whole markup +10 px right: geometry stays consistent, pixel check must block
    pg = ctx.new_page()
    p = save(mutated("n01_corrected.json", shift_all(10, 0)), "n01_shift10", "n01.png")
    r = open_plan(pg, port, [p, n01img])
    geo = pg.evaluate("()=>{const r=KvadrixGeometry.check(__kv.cur.json);return r.errors}")
    pix = [c for c in r["codes"] if c == "e:IMG_SHIFT"]
    check(f"[{label}] n01 shifted +10 px: geometry alone sees 0 errors", geo == 0, geo)
    check(f"[{label}] n01 shifted +10 px: pixel check blocks ({len(pix)} IMG_SHIFT)", r["errors"] > 0 and len(pix) > 0, r)
    dl, dg = downloads(pg, lambda: pg.click("#checked"))
    check(f"[{label}] n01 shifted +10 px: tick refused", not pg.evaluate("()=>!!__kv.cur.json.flags.checked_by_human"), dg)
    dl, dg = downloads(pg, lambda: pg.click("#zipDraft"))
    check(f"[{label}] n01 shifted +10 px: draft ZIP still available", len(dl) == 1, dg)
    if label == "desktop":
        pg.evaluate("()=>{const b=[...document.querySelectorAll('#geomList .gi')].find(b=>/IMG_SHIFT|чертеж/.test(b.textContent)); if(b) b.click()}")
        pg.wait_for_timeout(500)
        pg.screenshot(path=os.path.join(ROOT, "pixel_check_demo.png"))
    pg.close()

    # synchronized shift of one wall face + adjacent room edge by 10 px
    pg = ctx.new_page()
    p = save(mutated("n01_corrected.json", sync_face(10)), "n01_sync10", "n01.png")
    r = open_plan(pg, port, [p, n01img])
    geo = pg.evaluate("()=>KvadrixGeometry.check(__kv.cur.json).errors")
    pix = [c for c in r["codes"] if c == "e:IMG_SHIFT"]
    check(f"[{label}] synchronized 10 px wall face + room edge: geometry alone sees 0 errors", geo == 0, geo)
    check(f"[{label}] synchronized 10 px wall face + room edge: pixel check blocks ({len(pix)} IMG_SHIFT)", len(pix) >= 2, r)
    pg.close()

    # 3 px
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("synthetic_3px.json"), P("synthetic.png")])
    check(f"[{label}] 3 px boundary shift blocked", r["errors"] >= 1 and "e:DOOR_MIDLINE" in r["codes"], r)
    pg.close()

    # 2.4 px: warning, tick and verified export need explicit acknowledgement
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("synthetic_2_4px.json"), P("synthetic.png")])
    check(f"[{label}] 2.4 px boundary shift is a warning (not an error)", r["errors"] == 0 and r["warnings"] >= 1, r)
    check(f"[{label}] 2.4 px: acknowledgement required and not yet given", r["needsAck"] and not r["acked"], r)
    dl, dg = downloads(pg, lambda: pg.click("#checked"))
    check(f"[{label}] 2.4 px: tick refused before acknowledgement", not pg.evaluate("()=>!!__kv.cur.json.flags.checked_by_human"), dg)
    vis = pg.evaluate("()=>!document.getElementById('warnAck').hidden")
    pg.check("#warnAckBox"); pg.wait_for_timeout(300)
    dl, dg = downloads(pg, lambda: pg.click("#checked"))
    check(f"[{label}] 2.4 px: after acknowledgement tick accepted", vis and pg.evaluate("()=>!!__kv.cur.json.flags.checked_by_human"), (vis, dg))
    dl, dg = downloads(pg, lambda: pg.click("#zip"))
    check(f"[{label}] 2.4 px: verified ZIP exported after acknowledgement", len(dl) == 1, dg)
    pg.close()

    # one wall only
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("synthetic_wall_only.json"), P("synthetic.png")])
    check(f"[{label}] 1 wall, 0 rooms, 0 doors blocked", r["errors"] >= 2 and "e:NO_ROOMS" in r["codes"] and "e:NO_DOORS" in r["codes"], r)
    pg.close()

    # missing source image
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("n01_corrected.json")])
    check(f"[{label}] missing source image blocked", "e:NO_IMAGE" in r["codes"] and r["errors"] >= 1, r)
    dl, dg = downloads(pg, lambda: pg.click("#checked"))
    check(f"[{label}] missing source image: tick refused", not pg.evaluate("()=>!!__kv.cur.json.flags.checked_by_human"), dg)
    pg.close()

    # open-zone synthetic
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("synthetic_openzone.json"), P("synthetic_openzone.png")])
    check(f"[{label}] open-zone boundary (synthetic) not blocked", r["errors"] == 0 and "r:OPEN_ZONE" in r["codes"], r)
    pg.close()

    # white image of same size as n01 -> IMG_UNCONFIRMED, tick stripped, single JSON saves checked_by_human=false
    wdir = os.path.join(TMP, "white_case_" + label); os.makedirs(wdir, exist_ok=True)
    wimg = os.path.join(wdir, "n01.png")
    im0 = Image.open(n01img)
    Image.new("RGB", im0.size, (255, 255, 255)).save(wimg)
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("n01_corrected.json"), wimg])
    check(f"[{label}] white image blocked (IMG_UNCONFIRMED)", r["errors"] >= 1 and "e:IMG_UNCONFIRMED" in r["codes"], r)
    check(f"[{label}] white image strips checked_by_human on load", not pg.evaluate("()=>!!__kv.cur.json.flags.checked_by_human"))
    dl, dg = downloads(pg, lambda: pg.click("#save"))
    saved_white = json.load(open(dl[0].path(), encoding="utf8")) if dl else None
    check(f"[{label}] white image single JSON save has checked_by_human=false", bool(saved_white) and saved_white.get("flags", {}).get("checked_by_human") is False, saved_white and saved_white.get("flags"))
    pg.close()

    # swapped plan image (n01.json + n02.png) -> IMG_UNCONFIRMED
    sdir = os.path.join(TMP, "swap_case_" + label); os.makedirs(sdir, exist_ok=True)
    simg = os.path.join(sdir, "n01.png")
    Image.open(P("n02.png")).save(simg)
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("n01_corrected.json"), simg])
    check(f"[{label}] swapped plan image blocked (IMG_UNCONFIRMED)", r["errors"] >= 1 and "e:IMG_UNCONFIRMED" in r["codes"], r)
    pg.close()

    # deleted interior door in n01 -> MISSING_DOOR
    pg = ctx.new_page()
    def del_shape(idx):
        def f(j): j["shapes"].pop(idx)
        return f
    p_dd = save(mutated("n01_corrected.json", del_shape(11)), "n01_del_door11_" + label, "n01.png")
    r = open_plan(pg, port, [p_dd, n01img])
    check(f"[{label}] deleted interior door blocked (MISSING_DOOR)", r["errors"] >= 1 and "e:MISSING_DOOR" in r["codes"], r)
    pg.close()

    # deleted window in n01 -> MISSING_WINDOW
    pg = ctx.new_page()
    p_dw = save(mutated("n01_corrected.json", del_shape(3)), "n01_del_win3_" + label, "n01.png")
    r = open_plan(pg, port, [p_dw, n01img])
    check(f"[{label}] deleted window blocked (MISSING_WINDOW)", r["errors"] >= 1 and "e:MISSING_WINDOW" in r["codes"], r)
    pg.close()

    # single JSON save & draft ZIP without source image -> checked_by_human MUST be false
    pg = ctx.new_page()
    r = open_plan(pg, port, [P("n01_corrected.json")])
    dl, dg = downloads(pg, lambda: pg.click("#save"))
    saved_noimg = json.load(open(dl[0].path(), encoding="utf8")) if dl else None
    check(f"[{label}] single JSON save without image forces checked_by_human=false", bool(saved_noimg) and saved_noimg.get("flags", {}).get("checked_by_human") is False, saved_noimg and saved_noimg.get("flags"))
    dl2, dg2 = downloads(pg, lambda: pg.click("#zipDraft"))
    draft_noimg = json.loads(zipfile.ZipFile(dl2[0].path()).read("n01_corrected.json").decode("utf8")) if dl2 else None
    check(f"[{label}] draft ZIP without image forces checked_by_human=false", bool(draft_noimg) and draft_noimg.get("flags", {}).get("checked_by_human") is False, draft_noimg and draft_noimg.get("flags"))
    pg.close()

    # single JSON save with blocking error (shifted +10 px) -> checked_by_human MUST be false
    pg = ctx.new_page()
    p_s10 = save(mutated("n01_corrected.json", shift_all(10, 0)), "n01_save_shift10_" + label, "n01.png")
    r = open_plan(pg, port, [p_s10, n01img])
    dl, dg = downloads(pg, lambda: pg.click("#save"))
    saved_err = json.load(open(dl[0].path(), encoding="utf8")) if dl else None
    check(f"[{label}] single JSON save with IMG_SHIFT forces checked_by_human=false", bool(saved_err) and saved_err.get("flags", {}).get("checked_by_human") is False, saved_err and saved_err.get("flags"))
    pg.close()

    check(f"[{label}] no page errors", not errs, errs)
    browser.close()

def main():
    with sync_playwright() as pw:
        run(pw, "desktop", {"width": 1366, "height": 900}, False)
        run(pw, "ipad", {"width": 1180, "height": 820}, True)
    bad = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(bad)}/{len(results)} passed")
    raise SystemExit(1 if bad else 0)

if __name__ == "__main__":
    main()
