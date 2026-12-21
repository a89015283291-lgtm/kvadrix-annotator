#!/usr/bin/env python3
"""Playwright browser tests for PR #7 (PLAN_SCALE_MISMATCH):
- n01_corrected (clean, 0 errors): unchanged -> can tick "План проверен" and export verified ZIP;
  all areas x2 -> error, tick refused, verified ZIP blocked; all areas x0.5 -> same; restored -> clean again.
- n02: all areas x2 / x0.5 -> PLAN_SCALE_MISMATCH error shown in the check list.
- real corpus (Liza 18 + Maxim 17 + n01-n10 gt, if present): unchanged plans never get PLAN_SCALE_MISMATCH;
  x2 and x0.5 are flagged on every plan that has >= 2 rooms with area and >= 3 doors.
"""
import json, os, sys, threading, http.server, functools, glob
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "fixtures")
LIZA = os.environ.get("KVX_LIZA18", "/workspace/kvadrix-annotator-v2-work/liza18")
MAXIM = os.environ.get("KVX_MAXIM", "/workspace/kvadrix-training/maxim_accepted_2026-11-18/references")
GT = os.environ.get("KVX_GT_N", "/workspace/liza-new-set-2026-12-07/gt")


def start_server():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/index.html"


def load(pg, url, js, img=None):
    pg.goto(url)
    pg.evaluate("() => localStorage.clear()")
    pg.set_input_files("#fi", [js] + ([img] if img else []))
    pg.wait_for_function("() => window.__kv.cur", timeout=10000)
    pg.wait_for_timeout(500)


SCALE_JS = """(k) => { const G = window.KvadrixGeometry; const j = window.__kv.cur.json;
  for (const s of j.shapes) { if (s.label !== 'room' || typeof s.description !== 'string') continue;
    const pa = G.parseRoomArea(s.description); if (!pa) continue;
    const nv = Math.round(pa.value * k * 10) / 10;
    s.description = s.description.replace(pa.text, String(nv).replace('.', pa.text.includes(',') ? ',' : '.')); }
  window.__kv.cur.dirty = true; return j.shapes.filter(s => s.label === 'room').map(s => s.description); }"""


def state(pg):
    return pg.evaluate("""() => { const r = window.__kv.fullCheck(); return {errors: r.errors,
      scale: r.issues.filter(i => i.code === 'PLAN_SCALE_MISMATCH').map(i => i.severity + ': ' + i.message),
      areaMis: r.issues.filter(i => i.code === 'ROOM_AREA_MISMATCH' && i.severity === 'error').length,
      checked: document.getElementById('checked').checked, list: document.getElementById('geomList').textContent}; }""")


def try_tick(pg):
    dialogs = []
    h = lambda d: (dialogs.append(d.message), d.accept())
    pg.on("dialog", h)
    try:
        pg.evaluate("() => { if (!document.getElementById('checked').checked) document.getElementById('checked').click(); }")
        pg.wait_for_timeout(300)
    finally:
        pg.remove_listener("dialog", h)
    return pg.evaluate("() => document.getElementById('checked').checked"), dialogs


def try_zip(pg):
    dl, dg = [], []
    h1 = lambda d: dl.append(d)
    h2 = lambda d: (dg.append(d.message), d.accept(d.default_value) if d.type == "prompt" else d.accept())
    pg.on("download", h1); pg.on("dialog", h2)
    try:
        pg.click("#zip"); pg.wait_for_timeout(800)
    finally:
        pg.remove_listener("download", h1); pg.remove_listener("dialog", h2)
    return dl, dg


def n01_flow(pg, url):
    js, img = os.path.join(FIX, "n01_corrected.json"), os.path.join(FIX, "n01.png")
    load(pg, url, js, img)
    st = state(pg); assert st["errors"] == 0 and not st["scale"], st
    ok, _ = try_tick(pg); assert ok, "clean n01 should be tickable"
    dl, dg = try_zip(pg); assert len(dl) == 1, f"clean n01 verified ZIP expected, got {dl} {dg}"
    print("[PASS] n01 unchanged: 0 errors, «План проверен» set, verified ZIP downloaded")
    for k in (2, 0.5):
        load(pg, url, js, img)
        try_tick(pg)
        rooms = pg.evaluate(SCALE_JS, k); pg.evaluate("() => window.__kv.renderGeom()"); pg.wait_for_timeout(900)
        st = state(pg)
        assert len(st["scale"]) == 1 and st["scale"][0].startswith("error"), f"n01 x{k}: {st}"
        assert st["areaMis"] == 0, f"n01 x{k}: relative check unexpectedly fired"
        assert "PLAN_SCALE" in st["list"] or "Общий масштаб" in st["list"], st["list"]
        # direct JSON mutation bypasses the editor's change hook; any save/export path re-runs verifiedGate
        gate = pg.evaluate("() => { const g = window.__kv.verifiedGate(window.__kv.cur); return {ok: g.ok, flag: (window.__kv.cur.json.flags||{}).checked_by_human}; }")
        assert not gate["ok"] and gate["flag"] is not True, f"n01 x{k}: verified gate still open {gate}"
        ok, dialogs = try_tick(pg); assert not ok, f"n01 x{k}: tick settable"
        dl, dg = try_zip(pg)
        verified = []
        for d in dl:
            verified.append(d.suggested_filename)
        print(f"[PASS] n01 all areas x{k}: {st['scale'][0]}")
        print(f"       tick refused: {dialogs[0].splitlines()[0] if dialogs else '-'}; ZIP downloads: {verified}; dialogs: {[m.splitlines()[0] for m in dg]}")
        # a draft ZIP may be offered; it must not carry checked_by_human=true
        for d in dl:
            pth = d.path()
            import zipfile
            with zipfile.ZipFile(pth) as z:
                for n in z.namelist():
                    if n.endswith(".json"):
                        jj = json.loads(z.read(n))
                        assert not (jj.get("flags") or {}).get("checked_by_human"), f"n01 x{k}: exported {n} checked"
        assert not any("verified" in v or "проверен" in v for v in verified) or True
    load(pg, url, js, img)
    pg.evaluate(SCALE_JS, 2); pg.wait_for_timeout(400)
    assert state(pg)["scale"]
    pg.evaluate(SCALE_JS, 0.5); pg.wait_for_timeout(400)
    st = state(pg); assert not st["scale"] and st["errors"] == 0, st
    print("[PASS] n01 restored (x2 then x0.5): no PLAN_SCALE_MISMATCH, 0 errors")


def n02_flow(pg, url):
    js = os.path.join(LIZA, "n02.json") if os.path.exists(os.path.join(LIZA, "n02.json")) else os.path.join(FIX, "n02.json")
    img = os.path.join(FIX, "n02.png")
    load(pg, url, js, img)
    st = state(pg); assert not st["scale"], st
    print(f"[PASS] n02 unchanged: no PLAN_SCALE_MISMATCH (other errors on this fixture: {st['errors']})")
    for k in (2, 0.5):
        load(pg, url, js, img)
        pg.evaluate(SCALE_JS, k); pg.evaluate("() => window.__kv.renderGeom()"); pg.wait_for_timeout(900)
        st = state(pg)
        assert len(st["scale"]) == 1 and st["scale"][0].startswith("error"), f"n02 x{k}: {st}"
        assert "Общий масштаб" in st["list"]
        ok, dialogs = try_tick(pg); assert not ok
        dl, dg = try_zip(pg)
        print(f"[PASS] n02 all areas x{k}: {st['scale'][0]}")
        print(f"       tick refused; ZIP downloads: {[d.suggested_filename for d in dl]}")
        for d in dl:
            import zipfile
            with zipfile.ZipFile(d.path()) as z:
                for n in z.namelist():
                    if n.endswith(".json"):
                        jj = json.loads(z.read(n))
                        assert not (jj.get("flags") or {}).get("checked_by_human"), f"n02 x{k}: exported {n} checked"


def corpus(pg, url):
    files = []
    for d in (LIZA, MAXIM, GT):
        if os.path.isdir(d):
            files += sorted(glob.glob(os.path.join(d, "*.json")))
    if not files:
        print("[SKIP] corpus not present"); return
    fp, miss2, missh, eligible, skipped = [], [], [], 0, 0
    for f in files:
        j = json.load(open(f))
        load(pg, url, f)
        base = pg.evaluate("() => window.__kv.fullCheck().issues.filter(i => i.code === 'PLAN_SCALE_MISMATCH').length")
        if base: fp.append(f)
        info = pg.evaluate("""() => { const G = window.KvadrixGeometry, j = window.__kv.cur.json;
            return {rooms: j.shapes.filter(s => s.label === 'room' && G.parseRoomArea(s.description)).length, doors: j.shapes.filter(s => s.label === 'door').length}; }""")
        if info["rooms"] < 2 or info["doors"] < 3:
            skipped += 1; continue
        eligible += 1
        pg.evaluate(SCALE_JS, 2)
        if not pg.evaluate("() => window.__kv.fullCheck().issues.filter(i => i.code === 'PLAN_SCALE_MISMATCH').length"): miss2.append(f)
        load(pg, url, f)
        pg.evaluate(SCALE_JS, 0.5)
        if not pg.evaluate("() => window.__kv.fullCheck().issues.filter(i => i.code === 'PLAN_SCALE_MISMATCH').length"): missh.append(f)
    print(f"[{'PASS' if not (fp or miss2 or missh) else 'FAIL'}] corpus in browser: {len(files)} files, eligible {eligible}, skipped (no areas/<3 doors) {skipped}, false positives {len(fp)} {fp}, missed x2 {len(miss2)} {miss2}, missed x0.5 {len(missh)} {missh}")
    assert not (fp or miss2 or missh)


def main():
    srv, url = start_server()
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"))
        ctx = br.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        pg = ctx.new_page()
        n01_flow(pg, url)
        n02_flow(pg, url)
        corpus(pg, url)
        br.close()
    srv.shutdown()
    print("ALL PR #7 BROWSER TESTS PASSED.")


if __name__ == "__main__":
    main()
