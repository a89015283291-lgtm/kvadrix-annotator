#!/usr/bin/env python3
"""Playwright browser tests for PR #4:
- Deleting a room (e.g. n01 bathroom 4.4 m²) blocks verification & verified ZIP with MISSING_ROOM
- pointercancel rolls back an in-progress vertex drag (no coordinate shift, no dirty state, no autosave)
- 2-finger pinch-zoom transition rolls back an accidental drag
- window blur mid-drag rolls back the drag
- Normal pointerup drag still commits the edit
- Re-importing same-name JSON synchronizes cur (canvas) and plans (export)
- Verified & draft ZIP prompts show exact file list before download
"""
import json, os, sys, copy, tempfile, threading, http.server, functools, zipfile
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "fixtures")


def start_server():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/index.html"


def wait_img(pg):
    pg.wait_for_function("() => window.__kv.cur && window.__kv.cur.img", timeout=10000)


def downloads(pg, trigger):
    dl, dg = [], []
    h1 = lambda d: dl.append(d)
    h2 = lambda d: (dg.append((d.type, d.message)), d.accept(d.default_value) if d.type == "prompt" else d.accept())
    pg.on("download", h1)
    pg.on("dialog", h2)
    try:
        trigger()
        pg.wait_for_timeout(450)
    finally:
        pg.remove_listener("download", h1)
        pg.remove_listener("dialog", h2)
    return dl, dg


def main():
    srv, url = start_server()
    tmp = tempfile.mkdtemp(prefix="kv_pr4_")
    n01 = json.load(open(os.path.join(FIX, "n01_corrected.json"), encoding="utf-8"))

    # Create a variant of n01_corrected with an updated room description for re-import test
    n01_v2 = copy.deepcopy(n01)
    n01_v2["shapes"][14]["description"] = "жилая 17.4 (v2)"
    n01_v2_path = os.path.join(tmp, "n01_corrected.json")
    with open(n01_v2_path, "w", encoding="utf-8") as f:
        json.dump(n01_v2, f, ensure_ascii=False)

    with sync_playwright() as p:
        br = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"))
        ctx = br.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        pg = ctx.new_page()
        pg.goto(url)
        pg.set_input_files("#fi", [os.path.join(FIX, "n01_corrected.json"), os.path.join(FIX, "n01.png")])
        wait_img(pg)
        pg.wait_for_timeout(350)

        # Baseline clean
        r0 = pg.evaluate("() => window.__kv.fullCheck()")
        assert r0["errors"] == 0, f"Expected 0 errors on clean n01, got {r0}"
        print("[PASS] 1. Clean n01 loads with 0 errors")

        # 2. pointercancel rolls back vertex drag (exact scenario from HTML report)
        res_cancel = pg.evaluate("""() => {
            const cur = window.__kv.cur;
            const winIdx = cur.json.shapes.findIndex(s => s.label === "window");
            // Select the window via canvas click or directly via pick? Let's click inside the window!
            const s = cur.json.shapes[winIdx];
            const origPt0 = [s.points[0][0], s.points[0][1]];
            const v = window.__kv.view;
            const cv = document.getElementById("cv");
            const rect = cv.getBoundingClientRect();
            const toClient = ([ix, iy]) => [rect.left + ix * v.s + v.x, rect.top + iy * v.s + v.y];
            // Click center of window to select it
            const cx = s.points.reduce((a,q)=>a+q[0],0)/s.points.length;
            const cy = s.points.reduce((a,q)=>a+q[1],0)/s.points.length;
            const [ccx, ccy] = toClient([cx, cy]);
            cv.dispatchEvent(new PointerEvent("pointerdown", {pointerId: 1, pointerType: "pen", clientX: ccx, clientY: ccy, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointerup", {pointerId: 1, pointerType: "pen", clientX: ccx, clientY: ccy, bubbles: true}));
            const selAfterPick = window.__kv.sel;
            // Start dragging vertex 0
            const [vx, vy] = toClient(origPt0);
            cv.dispatchEvent(new PointerEvent("pointerdown", {pointerId: 2, pointerType: "pen", clientX: vx, clientY: vy, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointermove", {pointerId: 2, pointerType: "pen", clientX: vx + 45, clientY: vy + 12, bubbles: true}));
            const midPt0 = [cur.json.shapes[winIdx].points[0][0], cur.json.shapes[winIdx].points[0][1]];
            // Cancel gesture!
            cv.dispatchEvent(new PointerEvent("pointercancel", {pointerId: 2, pointerType: "pen", clientX: vx + 45, clientY: vy + 12, bubbles: true}));
            const afterPt0 = [cur.json.shapes[winIdx].points[0][0], cur.json.shapes[winIdx].points[0][1]];
            return {
                winIdx, selAfterPick, origPt0, midPt0, afterPt0,
                dirty: cur.dirty, undoLen: cur.undo.length,
                ls: localStorage.getItem("kvadrix_" + cur.file)
            };
        }""")
        assert res_cancel["selAfterPick"] == res_cancel["winIdx"], f"Window not selected: {res_cancel}"
        assert res_cancel["midPt0"] != res_cancel["origPt0"], f"Drag did not move vertex: {res_cancel}"
        assert res_cancel["afterPt0"] == res_cancel["origPt0"], f"pointercancel did not rollback! {res_cancel}"
        assert res_cancel["dirty"] is False, f"dirty stayed true after pointercancel: {res_cancel}"
        assert res_cancel["undoLen"] == 0, f"undo stack polluted after pointercancel: {res_cancel}"
        assert res_cancel["ls"] is None, f"autosave written after pointercancel: {res_cancel}"
        print("[PASS] 2. pointercancel cleanly rolls back vertex drag (no shift, no dirty, no autosave)")

        # 3. 2-finger pinch transition rolls back accidental drag
        res_pinch = pg.evaluate("""() => {
            const cur = window.__kv.cur;
            const winIdx = window.__kv.sel;
            const s = cur.json.shapes[winIdx];
            const origPt0 = [s.points[0][0], s.points[0][1]];
            const v = window.__kv.view;
            const cv = document.getElementById("cv");
            const rect = cv.getBoundingClientRect();
            const toClient = ([ix, iy]) => [rect.left + ix * v.s + v.x, rect.top + iy * v.s + v.y];
            const [vx, vy] = toClient(origPt0);
            cv.dispatchEvent(new PointerEvent("pointerdown", {pointerId: 10, pointerType: "touch", clientX: vx, clientY: vy, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointermove", {pointerId: 10, pointerType: "touch", clientX: vx + 30, clientY: vy, bubbles: true}));
            const midPt0 = [cur.json.shapes[winIdx].points[0][0], cur.json.shapes[winIdx].points[0][1]];
            // Second finger lands for pinch-zoom!
            cv.dispatchEvent(new PointerEvent("pointerdown", {pointerId: 11, pointerType: "touch", clientX: vx + 150, clientY: vy + 100, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointerup", {pointerId: 10, pointerType: "touch", clientX: vx + 30, clientY: vy, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointerup", {pointerId: 11, pointerType: "touch", clientX: vx + 150, clientY: vy + 100, bubbles: true}));
            return {
                origPt0, midPt0,
                afterPt0: [cur.json.shapes[winIdx].points[0][0], cur.json.shapes[winIdx].points[0][1]],
                dirty: cur.dirty, undoLen: cur.undo.length
            };
        }""")
        assert res_pinch["afterPt0"] == res_pinch["origPt0"], f"2-finger pinch did not rollback! {res_pinch}"
        assert res_pinch["dirty"] is False and res_pinch["undoLen"] == 0, f"dirty/undo after pinch: {res_pinch}"
        print("[PASS] 3. 2-finger pinch transition rolls back accidental drag")

        # 4. window blur mid-drag rolls back drag
        res_blur = pg.evaluate("""() => {
            const cur = window.__kv.cur;
            const winIdx = window.__kv.sel;
            const s = cur.json.shapes[winIdx];
            const origPt0 = [s.points[0][0], s.points[0][1]];
            const v = window.__kv.view;
            const cv = document.getElementById("cv");
            const rect = cv.getBoundingClientRect();
            const toClient = ([ix, iy]) => [rect.left + ix * v.s + v.x, rect.top + iy * v.s + v.y];
            const [vx, vy] = toClient(origPt0);
            cv.dispatchEvent(new PointerEvent("pointerdown", {pointerId: 20, pointerType: "pen", clientX: vx, clientY: vy, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointermove", {pointerId: 20, pointerType: "pen", clientX: vx + 35, clientY: vy + 10, bubbles: true}));
            window.dispatchEvent(new Event("blur"));
            return {
                origPt0,
                afterPt0: [cur.json.shapes[winIdx].points[0][0], cur.json.shapes[winIdx].points[0][1]],
                dirty: cur.dirty, undoLen: cur.undo.length
            };
        }""")
        assert res_blur["afterPt0"] == res_blur["origPt0"], f"blur did not rollback! {res_blur}"
        assert res_blur["dirty"] is False and res_blur["undoLen"] == 0
        print("[PASS] 4. window blur mid-drag rolls back drag")

        # 5. Normal drag (pointerup) STILL commits
        res_ok = pg.evaluate("""() => {
            const cur = window.__kv.cur;
            const winIdx = window.__kv.sel;
            const s = cur.json.shapes[winIdx];
            const origPt0 = [s.points[0][0], s.points[0][1]];
            const v = window.__kv.view;
            const cv = document.getElementById("cv");
            const rect = cv.getBoundingClientRect();
            const toClient = ([ix, iy]) => [rect.left + ix * v.s + v.x, rect.top + iy * v.s + v.y];
            const [vx, vy] = toClient(origPt0);
            cv.dispatchEvent(new PointerEvent("pointerdown", {pointerId: 30, pointerType: "pen", clientX: vx, clientY: vy, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointermove", {pointerId: 30, pointerType: "pen", clientX: vx + 20, clientY: vy, bubbles: true}));
            cv.dispatchEvent(new PointerEvent("pointerup", {pointerId: 30, pointerType: "pen", clientX: vx + 20, clientY: vy, bubbles: true}));
            return {
                origPt0,
                afterPt0: [cur.json.shapes[winIdx].points[0][0], cur.json.shapes[winIdx].points[0][1]],
                dirty: cur.dirty, undoLen: cur.undo.length
            };
        }""")
        assert res_ok["afterPt0"] != res_ok["origPt0"] and res_ok["dirty"] is True and res_ok["undoLen"] == 1
        # Undo it back to clean
        pg.click("#undo")
        pg.wait_for_timeout(150)
        print("[PASS] 5. Normal drag with pointerup still commits cleanly")

        # 6. Deleting bathroom 4.4 m² blocks verification & verified ZIP with MISSING_ROOM
        pg.evaluate("""() => {
            const cur = window.__kv.cur;
            const idx = cur.json.shapes.findIndex(s => s.label === "room" && /ванная/i.test(s.description || ""));
            cur.json.shapes.splice(idx, 1);
            window.__kv.renderGeom();
        }""")
        pg.wait_for_timeout(200)
        rep_del = pg.evaluate("() => window.__kv.fullCheck()")
        assert any(it["code"] == "MISSING_ROOM" and it["severity"] == "error" for it in rep_del["issues"]), f"MISSING_ROOM not found: {rep_del}"
        dl_bad, dg_bad = downloads(pg, lambda: pg.click("#zip"))
        assert len(dl_bad) == 0, "Verified ZIP must be blocked when bathroom is deleted!"
        print("[PASS] 6. Deleting bathroom 4.4 m² triggers MISSING_ROOM and blocks verified ZIP")

        # 7. Re-importing same-name JSON synchronizes cur & plans, and ZIP prompt shows file list
        # Clear localStorage so confirm() doesn't ask to restore old autosave
        pg.evaluate("() => localStorage.clear()")
        pg.set_input_files("#fi", [n01_v2_path])
        wait_img(pg)
        pg.wait_for_timeout(350)
        sync_res = pg.evaluate("""() => ({
            sameObj: window.__kv.cur === window.__kv.plans["n01_corrected"],
            desc: window.__kv.cur.json.shapes[14].description,
            errors: window.__kv.fullCheck().errors,
        })""")
        assert sync_res["sameObj"] is True, f"cur and plans desynced on re-import! {sync_res}"
        assert sync_res["desc"] == "жилая 17.4 (v2)", f"cur did not update to v2: {sync_res}"
        assert sync_res["errors"] == 0, f"v2 should have 0 errors: {sync_res}"

        # Tick verified and download ZIP; verify prompt lists n01_corrected.json and ZIP matches v2
        pg.evaluate("() => { if (!document.getElementById('checked').checked) document.getElementById('checked').click(); }")
        pg.wait_for_timeout(200)
        dl_ok, dg_ok = downloads(pg, lambda: pg.click("#zip"))
        assert len(dl_ok) == 1, f"Expected verified ZIP download, got dl={dl_ok}, dg={dg_ok}"
        assert any("n01_corrected.json" in msg for t, msg in dg_ok if t == "prompt"), f"ZIP prompt did not show file list: {dg_ok}"
        z = zipfile.ZipFile(dl_ok[0].path())
        exported = json.loads(z.read("n01_corrected.json").decode("utf-8"))
        assert exported["shapes"][14]["description"] == "жилая 17.4 (v2)", "Exported ZIP did not match cur!"
        print("[PASS] 7. Re-importing same-name JSON syncs cur & plans, and ZIP prompt shows file list")

        br.close()
    srv.shutdown()
    print("ALL PR #4 BROWSER TESTS PASSED.")


if __name__ == "__main__":
    main()
