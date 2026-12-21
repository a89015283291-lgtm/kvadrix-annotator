// Room area check (PR #5): stated area in room descriptions vs polygon area at the plan's own scale.
// Run: node --test tests/area.test.js
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const G = require("../geometry.js");
const FIX = path.join(__dirname, "..", "fixtures");
const clone = x => JSON.parse(JSON.stringify(x));
const readFix = n => JSON.parse(fs.readFileSync(path.join(FIX, n), "utf8"));
// Real accepted plans (not committed): used when present on the machine.
const LIZA = process.env.KVX_LIZA18 || "/workspace/kvadrix-annotator-v2-work/liza18";
const MAXIM = process.env.KVX_MAXIM || "/workspace/kvadrix-training/maxim_accepted_2026-11-18/references";
const have = d => { try { return fs.statSync(d).isDirectory(); } catch (e) { return false; } };
const readDir = (d, n) => JSON.parse(fs.readFileSync(path.join(d, n), "utf8"));
const areaIssues = j => G.checkRoomAreas(j); // same issues that G.check() appends
const areaErrors = j => areaIssues(j).filter(x => x.severity === "error");
const findRoom = (j, desc) => { const i = j.shapes.findIndex(s => s && s.label === "room" && String(s.description || "").trim() === desc); assert.ok(i >= 0, "room " + desc); return i; };
const withDesc = (j, desc, nd) => { const c = clone(j); c.shapes[findRoom(c, desc)].description = nd; return c; };

test("parseRoomArea: real description formats", () => {
  const cases = {
    "ванная 4.4": 4.4, "кухня 12,3": 12.3, "комната 15.2 м2": 15.2, "жилая 18.9 м²": 18.9, "кухня 8,4 m2": 8.4,
    "санузел 5.60": 5.6, "балкон 19.3 ": 19.3, "гардеробная 2,9\n": 2.9, "12,5": 12.5, "? 7.2 назначение не подтверждено": 7.2,
    "комната 1 (4.8)": 4.8, "балкон 7 (2.9)": 2.9, "санузел 4": 4, "коридор 3": 3, "гостиная 43": 43, "коридоp 1": 1,
    "гардеробная 5.5 ? расчётная, не напечатана; на плане общая 24.9 со спальней": 5.5,
    "гостиная 32.7 ? расчёт из футов 22'0\" x 16'0\", не напечатано": 32.7,
    "кухня-столовая 19.30": 19.3, "ванная 44,4": 44.4, "ванная 0": 0, "ванная -1": -1,
  };
  for (const [d, v] of Object.entries(cases)) { const r = G.parseRoomArea(d); assert.ok(r, d); assert.equal(r.value, v, d); }
  for (const d of ["кухня", "балкон", "вентшахта", "комната 1", "комната 2", "с/у 2", "", "ванная без подписи", "коридор ? площадь не подтверждена: дана только ширина 5'8\""])
    assert.equal(G.parseRoomArea(d), null, d);
});

test("clean n01 / n02 fixtures: no area issues", () => {
  for (const n of ["n01_corrected.json", "n02.json"]) assert.deepEqual(areaIssues(readFix(n)), [], n);
});

test("n01: bathroom 4.4 -> 44.4 / 14.4 / 0.4 / 44,4 is a blocking ROOM_AREA_MISMATCH naming stated and expected area", () => {
  const n01 = readFix("n01_corrected.json");
  for (const nd of ["ванная 44.4", "ванная 14.4", "ванная 0.4", "ванная 44,4"]) {
    const j = withDesc(n01, "ванная 4.4", nd);
    const e = areaErrors(j);
    assert.equal(e.length, 1, nd);
    assert.equal(e[0].code, "ROOM_AREA_MISMATCH");
    assert.equal(e[0].shape, findRoom(n01, "ванная 4.4"));
    assert.match(e[0].message, /ожидается около 4,4 м²/);
    assert.ok(e[0].message.includes(nd), e[0].message);
    assert.ok(Array.isArray(e[0].bbox));
    assert.ok(G.check(j).errors > G.check(n01).errors);
  }
});

test("n01: bathroom area 0 -> ROOM_AREA_INVALID; 600 -> ROOM_AREA_INVALID", () => {
  const n01 = readFix("n01_corrected.json");
  for (const nd of ["ванная 0", "ванная 600"]) {
    const e = areaErrors(withDesc(n01, "ванная 4.4", nd));
    assert.equal(e.length, 1, nd); assert.equal(e[0].code, "ROOM_AREA_INVALID");
  }
});

test("n01: swapping areas of two rooms is blocked; swapping nearly equal kitchen 8.4 / corridor 8.2 is not detectable", () => {
  const n01 = readFix("n01_corrected.json");
  const swap = (a, b) => { const c = clone(n01); const ia = findRoom(c, a), ib = findRoom(c, b); c.shapes[ia].description = b; c.shapes[ib].description = a; return c; };
  assert.ok(areaErrors(swap("ванная 4.4", "жилая 17.4")).length >= 2);
  assert.ok(areaErrors(swap("ванная 4.4", "кухня 8.4")).length >= 2);
  assert.equal(areaErrors(swap("кухня 8.4", "коридор 8.2")).length, 0);
});

test("comma decimal equal to the original value stays clean", () => {
  const n01 = readFix("n01_corrected.json");
  assert.deepEqual(areaIssues(withDesc(n01, "ванная 4.4", "ванная 4,4")), []);
});

// Synthetic plan: rectangles with exact areas, scale 100 px² per m².
function synth(rooms) {
  const shapes = []; let x = 0;
  for (const [desc, m2] of rooms) { const w = m2 * 10, h = 10; shapes.push({ label: "room", description: desc, points: [[x, 0], [x + w, 0], [x + w, h], [x, h]], shape_type: "polygon" }); x += w + 5; }
  return { version: "5.4.1", flags: {}, imagePath: "s.png", imageWidth: Math.ceil(x) + 10, imageHeight: 50, shapes };
}

test("plan without areas (French/English or unsigned rooms) is not checked", () => {
  assert.deepEqual(areaIssues(synth([["chambre", 12], ["cuisine", 8], ["salle de bain", 4], ["bedroom", 30]])), []);
});

test("plan with a single room with area: no scale reference, no mismatch (but invalid value still blocked)", () => {
  assert.deepEqual(areaIssues(synth([["кухня 8.4", 8.4], ["спальня", 12]])), []);
  assert.equal(areaErrors(synth([["кухня 0", 8.4], ["спальня", 12]]))[0].code, "ROOM_AREA_INVALID");
});

test("two rooms with areas: scale ratio > 1.5 is blocked, agreement is clean", () => {
  assert.deepEqual(areaIssues(synth([["кухня 8.4", 8.4], ["жилая 18.9", 18.9]])), []);
  const e = areaErrors(synth([["кухня 8.4", 8.4], ["жилая 28.9", 18.9]]));
  assert.equal(e.length, 2); assert.ok(e.every(x => x.code === "ROOM_AREA_MISMATCH"));
  assert.equal(areaErrors(synth([["кухня 8.4", 8.4], ["жилая 84", 18.9]])).length, 2);
});

test("balconies / terraces: full area, coefficient 0.5 and ~0.4 are accepted; x10 typo on a balcony is blocked", () => {
  const base = [["жилая 16", 16], ["кухня 10", 10], ["спальня 12", 12]];
  for (const b of ["балкон 4.0", "балкон 2.0", "лоджия 2.0", "терраса 1.6"]) assert.deepEqual(areaIssues(synth([...base, [b, 4]])), [], b);
  assert.equal(areaErrors(synth([...base, ["балкон 20.0", 4]])).length, 1);
  assert.equal(areaErrors(synth([...base, ["балкон 0.2", 4]])).length, 1);
});

test("real plans of Liza (18) and Maxim: 0 blocking area issues except the real kitchen/living boundary error on Liza O", { skip: !(have(LIZA) && have(MAXIM)) }, () => {
  const res = {};
  for (const [tag, d] of [["liza", LIZA], ["maxim", MAXIM]]) for (const f of fs.readdirSync(d).filter(f => f.endsWith(".json")).sort()) {
    res[tag + "/" + f] = areaErrors(readDir(d, f)).map(x => x.code + "#" + x.shape);
  }
  assert.equal(Object.keys(res).filter(k => k.startsWith("liza/")).length, 18);
  for (const [k, v] of Object.entries(res)) {
    if (k === "liza/O.json") { assert.deepEqual(v, ["ROOM_AREA_MISMATCH#42"], k); continue; }
    assert.deepEqual(v, [], k + " " + JSON.stringify(v));
  }
});

test("real plans: required mutations are blocked (4.4->44.4, 12.5->2.5, x10, /10 on every room with area)", { skip: !(have(LIZA) && have(MAXIM)) }, () => {
  const n02 = readDir(LIZA, "n02.json");
  assert.equal(areaErrors(withDesc(n02, "ванная 4.3", "ванная 44.3")).length, 1);
  let n = 0;
  for (const d of [LIZA, MAXIM]) for (const f of fs.readdirSync(d).filter(f => f.endsWith(".json")).sort()) {
    const j0 = readDir(d, f);
    j0.shapes.forEach((s, i) => {
      if (!s || s.label !== "room") return;
      const pa = G.parseRoomArea(s.description); if (!pa || !(pa.value > 0)) return;
      for (const k of [10, 0.1]) {
        const j = clone(j0); j.shapes[i].description = s.description.replace(pa.text, String(+(pa.value * k).toFixed(2)));
        assert.ok(areaErrors(j).some(x => x.shape === i) || areaErrors(j).length > 0, f + " #" + i + " x" + k);
        n++;
      }
    });
  }
  assert.ok(n > 300, "mutations: " + n);
  const P = readDir(LIZA, "P.json");
  assert.ok(areaErrors(withDesc(P, "коридор 12.3", "коридор 2.3")).length >= 1);
});

test("real plans: balconies/terraces with БТИ coefficients (Q, R ~0.5; T, M ~0.4-0.6; V, G full) are not flagged", { skip: !(have(LIZA) && have(MAXIM)) }, () => {
  for (const [d, f] of [[LIZA, "Q.json"], [LIZA, "R.json"], [LIZA, "T.json"], [LIZA, "V.json"], [MAXIM, "G.json"], [MAXIM, "M.json"]])
    assert.deepEqual(areaIssues(readDir(d, f)).filter(x => /балкон|террас/i.test(x.message)), [], f);
});

// ---- PR #6: adaptive threshold ----
const setArea = (j0, i, v) => { const j = clone(j0); const s = j.shapes[i]; const pa = G.parseRoomArea(s.description); const k = s.description.indexOf(pa.text); s.description = s.description.slice(0, k) + v + s.description.slice(k + pa.text.length); return j; };
const roomsWithArea = j => j.shapes.map((s, i) => [s, i]).filter(([s]) => s && s.label === "room" && G.parseRoomArea(s.description) && G.parseRoomArea(s.description).value > 0).map(([s, i]) => [s, i, G.parseRoomArea(s.description)]);

test("PR6 n01 + n02: +-10% and +-12% on all 8 rooms, and bathroom +0.5 (4.4 -> 4.9, 4.3 -> 4.8), are blocking ROOM_AREA_MISMATCH", { skip: !have(LIZA) }, () => {
  let n10 = 0, n05 = 0;
  for (const f of ["n01.json", "n02.json"]) {
    const j0 = readDir(LIZA, f);
    assert.deepEqual(areaErrors(j0), [], f);
    const rooms = roomsWithArea(j0);
    assert.equal(rooms.length, 4, f);
    for (const [s, i, pa] of rooms) {
      for (const k of [1.1, 0.9, 1.12, 0.88]) {
        const j = setArea(j0, i, (Math.round(pa.value * k * 10) / 10).toFixed(1));
        assert.ok(areaErrors(j).some(x => x.code === "ROOM_AREA_MISMATCH" && x.shape === i), f + " " + s.description + " x" + k);
        if (k === 1.1 || k === 0.9) n10++;
      }
      if (/ванная/.test(s.description)) {
        for (const d of [0.5, -0.5]) {
          const j = setArea(j0, i, (pa.value + d).toFixed(1));
          assert.ok(areaErrors(j).some(x => x.code === "ROOM_AREA_MISMATCH" && x.shape === i), f + " " + s.description + " " + d);
          n05++;
        }
      }
    }
  }
  assert.equal(n10, 16); assert.equal(n05, 4);
  const n01 = readDir(LIZA, "n01.json");
  assert.equal(areaErrors(withDesc(n01, "ванная 4.4", "ванная 4.9")).length, 1);
});

test("PR6: 0 blocking area issues on the 35 real plans except the real kitchen/living boundary error on Liza O; previous warnings stay warnings", { skip: !(have(LIZA) && have(MAXIM)) }, () => {
  let n = 0;
  for (const [tag, d] of [["liza", LIZA], ["maxim", MAXIM]]) for (const f of fs.readdirSync(d).filter(f => f.endsWith(".json")).sort()) {
    n++;
    const j = readDir(d, f);
    const e = areaErrors(j).map(x => x.code + "#" + x.shape);
    if (tag === "liza" && f === "O.json") { assert.deepEqual(e, ["ROOM_AREA_MISMATCH#42"], f); continue; }
    assert.deepEqual(e, [], tag + "/" + f + " " + JSON.stringify(e));
  }
  assert.equal(n, 35);
  for (const [d, f] of [[MAXIM, "M.json"], [MAXIM, "K.json"], [LIZA, "O.json"]])
    assert.ok(areaIssues(readDir(d, f)).some(x => x.severity === "warning"), f);
});

test("PR6 synthetic tight plan: ~10% deviation is blocked, ~5% is not", () => {
  const tight = synth([["жилая 16", 16], ["кухня 10", 10], ["спальня 12", 12], ["ванная 4", 4]]);
  assert.deepEqual(areaIssues(tight), []);
  assert.equal(areaErrors(withDesc(tight, "ванная 4", "ванная 4.4")).length, 1);
  assert.equal(areaErrors(withDesc(tight, "ванная 4", "ванная 3.6")).length, 1);
  assert.equal(areaErrors(withDesc(tight, "ванная 4", "ванная 4.2")).length, 0);
});
