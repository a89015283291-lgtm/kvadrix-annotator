// Node >= 18: node --test tests/   Image decoding uses Pillow (python3 -c "import PIL") when available; image tests are skipped otherwise.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { execFileSync } = require("node:child_process");
const G = require("../geometry.js"), IC = require("../imagecheck.js");
const FIX = path.join(__dirname, "..", "fixtures");
const clone = x => JSON.parse(JSON.stringify(x));
const read = n => JSON.parse(fs.readFileSync(path.join(FIX, n + ".json"), "utf8"));
let havePIL = true; try { execFileSync("python3", ["-c", "import PIL"]); } catch (e) { havePIL = false; }
function loadImage(file) {
  const code = "import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGBA')\nsys.stdout.buffer.write(im.width.to_bytes(4,'little')+im.height.to_bytes(4,'little')+im.tobytes())";
  const b = execFileSync("python3", ["-c", code, path.join(FIX, file)], { maxBuffer: 1 << 30 });
  return IC.makeImage(b.readUInt32LE(0), b.readUInt32LE(4), b.subarray(8));
}
// same combination as the editor's fullCheck: geometry + architectural-line notes + pixel check
function full(j, img) {
  const r = G.check(j);
  if (!img) r.issues.unshift({ severity: "error", code: "NO_IMAGE" });
  else { r.issues = IC.refineArchitecturalLines(j, r.issues, img).concat(IC.checkImage(j, img).issues); }
  r.errors = r.issues.filter(x => x.severity === "error").length;
  r.warnings = r.issues.filter(x => x.severity === "warning").length;
  return r;
}
const count = (r, code) => r.issues.filter(x => x.code === code).length;
const shiftAll = (j, dx, dy) => { for (const s of j.shapes) s.points = s.points.map(p => [p[0] + dx, p[1] + dy]); return j; };

test("n01 original: door midline 8.22 px is an error; fixed n01 has no errors", () => {
  const a = G.check(read("n01_initial"));
  assert.equal(a.errors, 1); assert.ok(Math.abs(a.issues.find(i => i.severity === "error").deviationPx - 8.2237) < 1e-3);
  const b = G.check(read("n01_corrected")); assert.equal(b.errors, 0); assert.equal(b.warnings, 0);
});

test("open-zone boundary between two rooms is a note, not an error", () => {
  const r = G.check(read("synthetic_openzone"));
  assert.equal(r.errors, 0); assert.equal(count(r, "OPEN_ZONE"), 2);
});

test("completeness: one wall only is blocked (no rooms, no doors)", () => {
  const r = G.check(read("synthetic_wall_only"));
  assert.ok(count(r, "NO_ROOMS") === 1 && count(r, "NO_DOORS") === 1);
});

test("missing image is blocking", () => { assert.equal(full(read("n01_corrected"), null).errors, 1); });

test("pixel check: fixed n01 clean; whole markup +10 px right is caught although geometry sees nothing", { skip: !havePIL }, () => {
  const img = loadImage("n01.png");
  const ok = full(read("n01_corrected"), img);
  assert.equal(ok.errors, 0);
  const s = full(shiftAll(read("n01_corrected"), 10, 0), img);
  assert.equal(G.check(shiftAll(read("n01_corrected"), 10, 0)).errors, 0);
  assert.ok(count(s, "IMG_SHIFT") >= 10, "IMG_SHIFT count " + count(s, "IMG_SHIFT"));
});

test("pixel check: synchronized 10 px shift of one wall face + adjacent room edge is caught", { skip: !havePIL }, () => {
  const img = loadImage("n01.png");
  const j = read("n01_corrected");
  for (const k of [2, 3]) j.shapes[9].points[k][0] += 10;
  for (const k of [6, 7]) j.shapes[16].points[k][0] += 10;
  assert.equal(G.check(j).errors, 0);
  assert.ok(count(full(j, img), "IMG_SHIFT") >= 2);
});

test("3 px boundary shift blocked; 2.4 px is a warning", { skip: !havePIL }, () => {
  const img = loadImage("synthetic.png");
  assert.ok(full(read("synthetic_3px"), img).errors >= 1);
  const w = full(read("synthetic_2_4px"), img);
  assert.equal(w.errors, 0); assert.ok(w.warnings >= 1);
  assert.equal(full(read("synthetic"), img).errors, 0);
});

test("open-zone synthetic passes pixel check too", { skip: !havePIL }, () => {
  assert.equal(full(read("synthetic_openzone"), loadImage("synthetic_openzone.png")).errors, 0);
});
