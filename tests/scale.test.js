// Plan scale check (PR #7): uniform error of all stated areas (x2, x0.5) detected via door widths (PLAN_SCALE_MISMATCH).
// Run: node --test tests/scale.test.js
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const G = require("../geometry.js");
const FIX = path.join(__dirname, "..", "fixtures");
const clone = x => JSON.parse(JSON.stringify(x));
const readFix = n => JSON.parse(fs.readFileSync(path.join(FIX, n), "utf8"));
const LIZA = process.env.KVX_LIZA18 || "/workspace/kvadrix-annotator-v2-work/liza18";
const MAXIM = process.env.KVX_MAXIM || "/workspace/kvadrix-training/maxim_accepted_2026-11-18/references";
const GT = process.env.KVX_GT_N || "/workspace/liza-new-set-2026-12-07/gt";
const have = d => { try { return fs.statSync(d).isDirectory(); } catch (e) { return false; } };

// Multiply every stated room area by k (rounded to 0.1 as a person would type it).
function scaleAreas(j, k) {
  const c = clone(j);
  for (const s of c.shapes) {
    if (!s || s.label !== "room" || typeof s.description !== "string") continue;
    const pa = G.parseRoomArea(s.description); if (!pa) continue;
    const nv = Math.round(pa.value * k * 10) / 10;
    s.description = s.description.replace(pa.text, String(nv).replace(".", pa.text.includes(",") ? "," : "."));
  }
  return c;
}
const scaleIssues = j => G.check(j).issues.filter(x => x.code === "PLAN_SCALE_MISMATCH");

test("n02: x2 and x0.5 of all areas -> PLAN_SCALE_MISMATCH error; unchanged plan -> none", () => {
  const j = readFix("n02.json");
  assert.equal(scaleIssues(j).length, 0);
  assert.equal(G.check(scaleAreas(j, 2)).issues.filter(x => x.code === "ROOM_AREA_MISMATCH").length, 0, "relative check is blind to x2");
  const x2 = scaleIssues(scaleAreas(j, 2));
  assert.equal(x2.length, 1); assert.equal(x2[0].severity, "error"); assert.equal(x2[0].direction, "too_wide");
  assert.match(x2[0].message, /около 120 см/); assert.match(x2[0].message, /завышены/);
  const h = scaleIssues(scaleAreas(j, 0.5));
  assert.equal(h.length, 1); assert.equal(h[0].direction, "too_narrow"); assert.match(h[0].message, /занижены/);
});

test("n01: x2 and x0.5 of all areas -> PLAN_SCALE_MISMATCH error", () => {
  const j = readFix("n01_corrected.json");
  assert.equal(G.check(j).errors, 0);
  assert.equal(scaleIssues(j).length, 0);
  assert.equal(scaleIssues(scaleAreas(j, 2)).length, 1);
  assert.equal(scaleIssues(scaleAreas(j, 0.5)).length, 1);
  assert.equal(G.check(scaleAreas(j, 2)).errors, 1);
});

test("too few doors (< 3) or too few rooms with area (< 2): no verdict", () => {
  const j = scaleAreas(readFix("n01_corrected.json"), 2);
  let kept = 0;
  const few = clone(j);
  few.shapes = few.shapes.filter(s => s.label !== "door" || ++kept <= 2);
  assert.equal(scaleIssues(few).length, 0);
  const oneRoom = clone(j);
  let seen = 0;
  for (const s of oneRoom.shapes) if (s.label === "room" && G.parseRoomArea(s.description) && ++seen > 1) s.description = s.description.replace(/\d+([.,]\d+)?/, "").trim();
  assert.equal(scaleIssues(oneRoom).length, 0);
});

test("an unusual wide (double) door among normal doors do not trigger", () => {
  const j = readFix("n01_corrected.json");
  const c = clone(j);
  let wi = 0;
  for (const s of c.shapes) { if (s.label !== "door" || ++wi > 1) continue;
    const p = s.points, xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    const horiz = Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    s.points = p.map(q => horiz ? [cx + (q[0] - cx) * 1.6, q[1]] : [q[0], cy + (q[1] - cy) * 1.6]); }
  const widths = G.checkPlanScale(c);
  const probe = G.checkPlanScale(scaleAreas(c, 0.5)); // sanity: function runs
  assert.equal(widths.length, 0, "double-door plan should not be blocked: " + JSON.stringify(widths) + JSON.stringify(probe.length));
});

test("real corpus: 0 false positives, x2 and x0.5 caught on every plan with stated areas", { skip: !(have(LIZA) && have(MAXIM)) }, () => {
  const files = [];
  for (const d of [LIZA, MAXIM, GT]) if (have(d)) for (const f of fs.readdirSync(d).filter(f => f.endsWith(".json")).sort()) files.push(path.join(d, f));
  let withAreas = 0, skipped = 0, fp = 0, miss2 = 0, missH = 0;
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const rooms = j.shapes.filter(s => s.label === "room" && G.parseRoomArea(s.description));
    const doors = j.shapes.filter(s => s.label === "door").length;
    if (scaleIssues(j).length) { fp++; console.log("FP", f); }
    if (rooms.length < 2 || doors < 3) { skipped++; continue; }
    withAreas++;
    if (!scaleIssues(scaleAreas(j, 2)).length) { miss2++; console.log("miss x2", f); }
    if (!scaleIssues(scaleAreas(j, 0.5)).length) { missH++; console.log("miss x0.5", f); }
  }
  console.log("corpus files " + files.length + ", with areas+doors " + withAreas + ", skipped (no areas / <3 doors) " + skipped + ", FP " + fp + ", missed x2 " + miss2 + ", missed x0.5 " + missH);
  assert.equal(fp, 0); assert.equal(miss2, 0); assert.equal(missH, 0); assert.ok(withAreas >= 35);
});
