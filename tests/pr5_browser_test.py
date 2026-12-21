#!/usr/bin/env python3
"""Playwright browser tests for PR #5 (room area check):
- clean n01 can be marked verified
- changing bathroom description "ванная 4.4" -> "ванная 44.4" through the description field
  shows blocking ROOM_AREA_MISMATCH, removes "План проверен", prevents re-ticking and blocks verified ZIP
- 14.4 / 0.4 / 44,4 / 0 are blocked too; restoring 4.4 clears the error
"""
import json, os, threading, http.server, functools
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "fixtures")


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


def select_bath(pg):
    pg.evaluate("""() => {
        const cur = window.__kv.cur;
        const idx = cur.json.shapes.findIndex(s => s.label === "room" && /^ванная 4[.,]/.test(s.description || ""));
        window.__kv.selectShape ? window.__kv.selectShape(idx) : null;
        window.__kv.sel = idx;
    }""")
    # select by clicking inside the bathroom polygon (more realistic)
    ok = pg.evaluate("""() => {
        const cur = window.__kv.cur;
        return cur.json.shapes.findIndex(s => s.label === "room" && /^ванная/.test(s.description || ""));
    }""")
    return ok


def set_desc_via_field(pg, idx, text):
    # select the shape through the app's own click path: click on a point inside the room
    pt = pg.evaluate("""(idx) => {
        const s = window.__kv.cur.json.shapes[idx];
        let p = s.points; if (s.shape_type === "rectangle" && p.length === 2) { const [[a,b],[c,d]] = p; p = [[a,b],[c,b],[c,d],[a,d]]; }
        // centroid-ish: average of vertices, then search for an interior point on a grid if outside
        const cx = p.reduce((t,q)=>t+q[0],0)/p.length, cy = p.reduce((t,q)=>t+q[1],0)/p.length;
        const inside = (x,y) => { let z=false; for (let i=0,j=p.length-1;i<p.length;j=i++){ const a=p[i],b=p[j]; if ((a[1]>y)!==(b[1]>y) && x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]) z=!z } return z };
        if (inside(cx,cy)) return [cx,cy];
        const xs=p.map(q=>q[0]), ys=p.map(q=>q[1]);
        for (let x=Math.min(...xs); x<=Math.max(...xs); x+=3) for (let y=Math.min(...ys); y<=Math.max(...ys); y+=3) if (inside(x,y)) return [x,y];
        return [cx,cy];
    }""", idx)
    scr = pg.evaluate("""([x,y]) => { const v = window.__kv.view; const r = document.getElementById('cv').getBoundingClientRect(); return [r.left + v.x + x*v.s, r.top + v.y + y*v.s]; }""", pt)
    pg.mouse.click(scr[0], scr[1])
    pg.wait_for_timeout(150)
    sel = pg.evaluate("() => window.__kv.sel")
    assert sel == idx, f"click did not select bathroom: sel={sel}, want {idx}"
    pg.fill("#desc", text)
    pg.evaluate("() => document.getElementById('desc').blur()")
    pg.wait_for_timeout(400)


def main():
    srv, url = start_server()
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"))
        ctx = br.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        pg = ctx.new_page()
        pg.goto(url)
        pg.evaluate("() => localStorage.clear()")
        pg.set_input_files("#fi", [os.path.join(FIX, "n01_corrected.json"), os.path.join(FIX, "n01.png")])
        pg.wait_for_function("() => window.__kv.cur && window.__kv.cur.img", timeout=10000)
        pg.wait_for_timeout(400)
        pg.click("#fit")
        pg.wait_for_timeout(200)
        r0 = pg.evaluate("() => window.__kv.fullCheck()")
        assert r0["errors"] == 0, f"clean n01 should have 0 errors: {r0['issues']}"
        pg.evaluate("() => { if (!document.getElementById('checked').checked) document.getElementById('checked').click(); }")
        pg.wait_for_timeout(200)
        assert pg.evaluate("() => document.getElementById('checked').checked") is True
        print("[PASS] 1. Clean n01: 0 errors, marked verified")

        bath = select_bath(pg)
        set_desc_via_field(pg, bath, "ванная 44.4")
        st = pg.evaluate("""() => ({desc: window.__kv.cur.json.shapes.find(s => s.label==="room" && /ванная/.test(s.description||"")).description,
            checked: document.getElementById('checked').checked, flag: window.__kv.cur.json.flags.checked_by_human,
            issues: window.__kv.fullCheck().issues.filter(i => /^ROOM_AREA_/.test(i.code)),
            list: document.getElementById('geomList') ? document.getElementById('geomList').textContent : document.body.innerText})""")
        assert st["desc"] == "ванная 44.4", st
        errs = [i for i in st["issues"] if i["severity"] == "error" and i["code"] == "ROOM_AREA_MISMATCH"]
        assert len(errs) == 1, f"ROOM_AREA_MISMATCH not reported: {st['issues']}"
        assert "4,4" in errs[0]["message"], errs[0]["message"]
        assert "ROOM_AREA" not in "" and "44.4" in st["list"] and "ожидается около 4,4" in st["list"], "message not shown in the check panel"
        assert st["checked"] is False and st["flag"] is not True, f"verified tick not removed: {st}"
        print("[PASS] 2. «ванная 44.4»: " + errs[0]["message"])

        pg.evaluate("() => { if (!document.getElementById('checked').checked) document.getElementById('checked').click(); }")
        pg.wait_for_timeout(200)
        assert pg.evaluate("() => document.getElementById('checked').checked") is False, "tick must not be settable with area error"
        dl, dg = downloads(pg, lambda: pg.click("#zip"))
        assert len(dl) == 0, f"verified ZIP must be blocked, got {dl}"
        print(f"[PASS] 3. Tick cannot be set; verified ZIP blocked (dialogs: {[m for _, m in dg]})")

        for bad, code in [("ванная 14.4", "ROOM_AREA_MISMATCH"), ("ванная 0.4", "ROOM_AREA_MISMATCH"), ("ванная 44,4", "ROOM_AREA_MISMATCH"), ("ванная 0", "ROOM_AREA_INVALID")]:
            pg.fill("#desc", bad); pg.wait_for_timeout(350)
            iss = pg.evaluate("() => window.__kv.fullCheck().issues.filter(i => /^ROOM_AREA_/.test(i.code) && i.severity==='error')")
            assert any(i["code"] == code for i in iss), f"{bad}: expected {code}, got {iss}"
            print(f"[PASS] 4. «{bad}» -> {code}")

        pg.fill("#desc", "ванная 4.4"); pg.wait_for_timeout(350)
        r1 = pg.evaluate("() => window.__kv.fullCheck()")
        assert not any(i["code"].startswith("ROOM_AREA_") for i in r1["issues"]) and r1["errors"] == 0, r1["issues"]
        pg.evaluate("() => { if (!document.getElementById('checked').checked) document.getElementById('checked').click(); }"); pg.wait_for_timeout(200)
        assert pg.evaluate("() => document.getElementById('checked').checked") is True
        dl, dg = downloads(pg, lambda: pg.click("#zip"))
        assert len(dl) == 1, f"verified ZIP should download after restoring 4.4, got {dl} {dg}"
        print("[PASS] 5. Restored «ванная 4.4»: no area issues, verified ZIP downloads")
        br.close()
    srv.shutdown()
    print("ALL PR #5 BROWSER TESTS PASSED.")


if __name__ == "__main__":
    main()
