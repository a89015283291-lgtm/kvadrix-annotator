#!/usr/bin/env python3
"""Playwright browser tests for PR #6:
- n01: bathroom "ванная 4.4" -> "ванная 4.9" (+0.5 m2, +11%) through the description field shows blocking
  ROOM_AREA_MISMATCH, removes "План проверен", prevents re-ticking and blocks the verified ZIP
- n02: "ванная 4.3" -> "ванная 4.8" likewise
- delete confirmation: "Отмена" keeps the shape, dirty flag and undo stack unchanged; "ОК" deletes it (Undo restores it).
  Checked for the "🗑 Фигуру" button and for the Delete / Backspace keys, on desktop and iPad-sized touch viewports.
"""
import json, os, threading, http.server, functools
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "fixtures")
LIZA = os.environ.get("KVX_LIZA18", "/workspace/kvadrix-annotator-v2-work/liza18")


def start_server():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/index.html"


def downloads(pg, trigger):
    dl, dg = [], []
    h1 = lambda d: dl.append(d)
    h2 = lambda d: (dg.append((d.type, d.message)), d.accept(d.default_value) if d.type == "prompt" else d.accept())
    pg.on("download", h1); pg.on("dialog", h2)
    try:
        trigger(); pg.wait_for_timeout(500)
    finally:
        pg.remove_listener("download", h1); pg.remove_listener("dialog", h2)
    return dl, dg


def load(pg, url, js, img):
    pg.goto(url)
    pg.evaluate("() => localStorage.clear()")
    pg.set_input_files("#fi", [js, img])
    pg.wait_for_function("() => window.__kv.cur && window.__kv.cur.img", timeout=10000)
    pg.wait_for_timeout(400)
    pg.click("#fit"); pg.wait_for_timeout(200)


def click_room(pg, pattern):
    idx = pg.evaluate("""(pat) => window.__kv.cur.json.shapes.findIndex(s => s.label === "room" && new RegExp(pat).test(s.description || ""))""", pattern)
    assert idx >= 0, pattern
    pt = pg.evaluate("""(idx) => {
        const s = window.__kv.cur.json.shapes[idx];
        let p = s.points; if (s.shape_type === "rectangle" && p.length === 2) { const [[a,b],[c,d]] = p; p = [[a,b],[c,b],[c,d],[a,d]]; }
        const cx = p.reduce((t,q)=>t+q[0],0)/p.length, cy = p.reduce((t,q)=>t+q[1],0)/p.length;
        const inside = (x,y) => { let z=false; for (let i=0,j=p.length-1;i<p.length;j=i++){ const a=p[i],b=p[j]; if ((a[1]>y)!==(b[1]>y) && x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]) z=!z } return z };
        if (inside(cx,cy)) return [cx,cy];
        const xs=p.map(q=>q[0]), ys=p.map(q=>q[1]);
        for (let x=Math.min(...xs); x<=Math.max(...xs); x+=3) for (let y=Math.min(...ys); y<=Math.max(...ys); y+=3) if (inside(x,y)) return [x,y];
        return [cx,cy];
    }""", idx)
    scr = pg.evaluate("""([x,y]) => { const v = window.__kv.view; const r = document.getElementById('cv').getBoundingClientRect(); return [r.left + v.x + x*v.s, r.top + v.y + y*v.s]; }""", pt)
    pg.mouse.click(scr[0], scr[1]); pg.wait_for_timeout(150)
    assert pg.evaluate("() => window.__kv.sel") == idx, "click did not select the room"
    return idx


def snap_state(pg):
    return pg.evaluate("""() => { const c = window.__kv.cur; return {n: c.json.shapes.length, json: JSON.stringify(c.json), dirty: !!c.dirty, undo: c.undo.length, checked: document.getElementById('checked').checked}; }""")


def answer_dialog(pg, accept, trigger):
    seen = []
    def h(d):
        seen.append((d.type, d.message))
        d.accept() if accept else d.dismiss()
    pg.on("dialog", h)
    try:
        trigger(); pg.wait_for_timeout(400)
    finally:
        pg.remove_listener("dialog", h)
    return seen


def area_case(pg, url, js, img, bath_pat, new_desc, label):
    load(pg, url, js, img)
    r0 = pg.evaluate("() => window.__kv.fullCheck()")
    pg.evaluate("() => { if (!document.getElementById('checked').checked) document.getElementById('checked').click(); }")
    pg.wait_for_timeout(200)
    was_checked = pg.evaluate("() => document.getElementById('checked').checked")
    idx = click_room(pg, bath_pat)
    old = pg.evaluate("(i) => window.__kv.cur.json.shapes[i].description", idx)
    pg.fill("#desc", new_desc); pg.evaluate("() => document.getElementById('desc').blur()"); pg.wait_for_timeout(400)
    st = pg.evaluate("""() => ({checked: document.getElementById('checked').checked, flag: (window.__kv.cur.json.flags||{}).checked_by_human,
        issues: window.__kv.fullCheck().issues.filter(i => /^ROOM_AREA_/.test(i.code)), list: document.getElementById('geomList').textContent})""")
    errs = [i for i in st["issues"] if i["severity"] == "error" and i["code"] == "ROOM_AREA_MISMATCH" and i["shape"] == idx]
    assert len(errs) == 1, f"{label}: {old} -> {new_desc} not blocked: {st['issues']}"
    assert st["checked"] is False and st["flag"] is not True, f"{label}: tick not removed {st}"
    pg.evaluate("() => { if (!document.getElementById('checked').checked) document.getElementById('checked').click(); }"); pg.wait_for_timeout(200)
    assert pg.evaluate("() => document.getElementById('checked').checked") is False, f"{label}: tick settable with area error"
    dl, dg = downloads(pg, lambda: pg.click("#zip"))
    assert len(dl) == 0, f"{label}: verified ZIP must be blocked, got {dl}"
    print(f"[PASS] {label}: «{old}» -> «{new_desc}» blocked: {errs[0]['message']} (tick was {was_checked}, clean errors before: {r0['errors']})")
    pg.fill("#desc", old); pg.evaluate("() => document.getElementById('desc').blur()"); pg.wait_for_timeout(400)
    r1 = pg.evaluate("() => window.__kv.fullCheck().issues.filter(i => /^ROOM_AREA_/.test(i.code))")
    assert r1 == [], f"{label}: restoring {old} should clear area issues: {r1}"
    print(f"[PASS] {label}: restored «{old}» -> no area issues")


def delete_cases(pg, url, label):
    load(pg, url, os.path.join(FIX, "n01_corrected.json"), os.path.join(FIX, "n01.png"))
    for how in ["button", "Delete", "Backspace"]:
        idx = click_room(pg, "^ванная")
        before = snap_state(pg)
        trig = (lambda: pg.click("#delS")) if how == "button" else (lambda k=how: pg.keyboard.press(k))
        seen = answer_dialog(pg, False, trig)
        after = snap_state(pg)
        assert len(seen) == 1 and seen[0][0] == "confirm" and "Удалить" in seen[0][1] and "ванная 4.4" in seen[0][1], f"{label}/{how}: no confirmation dialog: {seen}"
        assert after["json"] == before["json"] and after["dirty"] == before["dirty"] and after["undo"] == before["undo"] and after["checked"] == before["checked"], \
            f"{label}/{how}: Cancel changed the plan: before {before} after {after}"
        print(f"[PASS] {label}/{how}: «Отмена» -> {seen[0][1].splitlines()[0]} shape kept, dirty={after['dirty']}, undo={after['undo']}")
        seen = answer_dialog(pg, True, trig)
        after2 = snap_state(pg)
        assert len(seen) == 1 and after2["n"] == before["n"] - 1 and after2["undo"] == before["undo"] + 1 and after2["dirty"], f"{label}/{how}: OK did not delete: {after2}"
        pg.click("#undo"); pg.wait_for_timeout(300)
        restored = snap_state(pg)
        assert restored["n"] == before["n"] and json.loads(restored["json"])["shapes"] == json.loads(before["json"])["shapes"], f"{label}/{how}: undo did not restore"
        print(f"[PASS] {label}/{how}: «ОК» -> shape deleted, Undo restores it")


def main():
    srv, url = start_server()
    n02_js = os.path.join(LIZA, "n02.json") if os.path.exists(os.path.join(LIZA, "n02.json")) else os.path.join(FIX, "n02.json")
    n02_img = os.path.join(LIZA, "n02.png") if os.path.exists(os.path.join(LIZA, "n02.png")) else os.path.join(FIX, "n02.png")
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"))
        ctx = br.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        pg = ctx.new_page()
        area_case(pg, url, os.path.join(FIX, "n01_corrected.json"), os.path.join(FIX, "n01.png"), "^ванная", "ванная 4.9", "n01")
        area_case(pg, url, n02_js, n02_img, "^ванная", "ванная 4.8", "n02")
        delete_cases(pg, url, "desktop")
        ctx.close()
        ipad = br.new_context(viewport={"width": 820, "height": 1180}, has_touch=True, device_scale_factor=2, accept_downloads=True)
        pg2 = ipad.new_page()
        delete_cases(pg2, url, "ipad_portrait")
        br.close()
    srv.shutdown()
    print("ALL PR #6 BROWSER TESTS PASSED.")


if __name__ == "__main__":
    main()
