// Comprehensive mutation suite on real plans (n01, n02) + synthetic open-zone.
// Run: node --test tests/mutation.test.js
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
function whiteImage(w, h) {
  const g = new Float32Array(w * h); g.fill(255);
  return { width: w, height: h, gray: g };
}
function full(j, img) {
  const r = G.check(j);
  if (!img) r.issues.unshift({ severity: "error", code: "NO_IMAGE" });
  else {
    const px = IC.checkImage(j, img);
    r.imageStats = px.stats;
    r.issues = IC.refineArchitecturalLines(j, r.issues, img);
    r.issues = r.issues.concat(IC.detectMissedOpenings(j, r.issues, img), px.issues);
  }
  r.errors = r.issues.filter(x => x.severity === "error").length;
  r.warnings = r.issues.filter(x => x.severity === "warning").length;
  return r;
}
const has = (r, code) => r.issues.some(x => x.severity === "error" && x.code === code);
const shiftAll = (j, dx, dy) => { for (const s of j.shapes) s.points = s.points.map(p => [p[0] + dx, p[1] + dy]); return j; };

test("white image of exact same size is blocked by IMG_UNCONFIRMED (n01 & n02)", { skip: !havePIL }, () => {
  for (const name of ["n01_corrected", "n02"]) {
    const j = read(name);
    const r = full(j, whiteImage(j.imageWidth, j.imageHeight));
    assert.ok(r.errors >= 1 && has(r, "IMG_UNCONFIRMED"), name + ": expected IMG_UNCONFIRMED, got " + JSON.stringify(r.issues.map(i => i.code)));
    assert.equal(r.imageStats.aligned, 0);
  }
});

test("swapped plan image (n01.json + n02.png, n02.json + n01.png) is blocked", { skip: !havePIL }, () => {
  const img1 = loadImage("n01.png"), img2 = loadImage("n02.png");
  const r1 = full(read("n01_corrected"), img2);
  assert.ok(r1.errors >= 1 && has(r1, "IMG_UNCONFIRMED"), "n01+n02.png should fail IMG_UNCONFIRMED");
  const r2 = full(read("n02"), img1);
  assert.ok(r2.errors >= 1 && has(r2, "IMG_UNCONFIRMED"), "n02+n01.png should fail IMG_UNCONFIRMED");
});

test("deleting EVERY door in n01 is blocked with MISSING_DOOR", { skip: !havePIL }, () => {
  const base = read("n01_corrected"), img = loadImage("n01.png");
  assert.equal(full(base, img).errors, 0);
  let doors = 0;
  base.shapes.forEach((s, idx) => {
    if (s.label !== "door") return;
    doors++;
    const j = clone(base); j.shapes.splice(idx, 1);
    const r = full(j, img);
    assert.ok(r.errors >= 1 && has(r, "MISSING_DOOR"), "n01 del door #" + idx + " not caught: " + JSON.stringify(r.issues.map(i => i.severity + ":" + i.code)));
  });
  assert.equal(doors, 4);
});

test("deleting EVERY window in n01 is blocked with MISSING_WINDOW", { skip: !havePIL }, () => {
  const base = read("n01_corrected"), img = loadImage("n01.png");
  let wins = 0;
  base.shapes.forEach((s, idx) => {
    if (s.label !== "window") return;
    wins++;
    const j = clone(base); j.shapes.splice(idx, 1);
    const r = full(j, img);
    assert.ok(r.errors >= 1 && has(r, "MISSING_WINDOW"), "n01 del window #" + idx + " not caught: " + JSON.stringify(r.issues.map(i => i.severity + ":" + i.code)));
  });
  assert.equal(wins, 4);
});

test("deleting EVERY door and EVERY window in n02 is blocked", { skip: !havePIL }, () => {
  const base = read("n02"), img = loadImage("n02.png");
  let doors = 0, wins = 0;
  base.shapes.forEach((s, idx) => {
    if (s.label !== "door" && s.label !== "window") return;
    const j = clone(base); j.shapes.splice(idx, 1);
    const r = full(j, img);
    if (s.label === "door") {
      doors++;
      assert.ok(has(r, "MISSING_DOOR"), "n02 del door #" + idx + " not caught");
    } else {
      wins++;
      assert.ok(has(r, "MISSING_WINDOW"), "n02 del window #" + idx + " not caught");
    }
  });
  assert.equal(doors, 4);
  assert.equal(wins, 6);
});

test("shifting entire n01 by +9 px right is blocked", { skip: !havePIL }, () => {
  const r = full(shiftAll(read("n01_corrected"), 9, 0), loadImage("n01.png"));
  assert.ok(r.errors >= 1 && has(r, "IMG_SHIFT"));
});

test("synthetic open-zone still passes with 0 errors", { skip: !havePIL }, () => {
  const r = full(read("synthetic_openzone"), loadImage("synthetic_openzone.png"));
  assert.equal(r.errors, 0);
  assert.ok(r.issues.some(x => x.code === "OPEN_ZONE" && x.severity === "review"));
});
