// Node >= 18, no dependencies:  node --test tests/
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const G = require("../geometry.js");
const clone = x => JSON.parse(JSON.stringify(x));
const read = n => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", n + ".json"), "utf8"));
const rect = (label, x0, y0, x1, y1, description = "") => ({ label, shape_type: "rectangle", points: [[x0, y0], [x1, y1]], description });
const poly = (label, points, description = "") => ({ label, shape_type: "polygon", points, description });
// Same synthetic plan as the prototype's own tests: bottom door x 40..60, wall y 90..100, midline y=95.
const synthetic = (shift = 0) => ({ imageWidth: 120, imageHeight: 120, imagePath: "synthetic.png", flags: { checked_by_human: true }, shapes: [
  rect("wall", 0, 0, 100, 10), rect("wall", 0, 10, 10, 100), rect("wall", 90, 10, 100, 100),
  rect("wall", 10, 90, 40, 100), rect("wall", 60, 90, 90, 100), rect("door", 40, 90, 60, 100),
  poly("room", [[10, 10], [90, 10], [90, 90], [60, 90], [60, 95 + shift], [40, 95 + shift], [40, 90], [10, 90]], "комната")] });
const sev = (r, s) => r.issues.filter(x => x.severity === s);
const codes = (r, s) => sev(r, s).map(x => x.code);

test("n01 initial: 8.22 px entrance deviation is a hard error", () => {
  const r = G.check(read("n01_initial"));
  assert.equal(r.status, "error"); assert.equal(r.errors, 1);
  assert.ok(r.issues.some(i => i.code === "DOOR_MIDLINE" && i.severity === "error" && i.deviationPx > 8.2));
});
test("n01 corrected: no errors, no warnings (only 'check against picture' for the entrance)", () => {
  const r = G.check(read("n01_corrected"));
  assert.equal(r.errors, 0); assert.equal(r.warnings, 0); assert.equal(r.status, "review");
});
test("n02: 2.89 px is a hard error, 2.036 px kitchen door is a non-blocking warning", () => {
  const r = G.check(read("n02"));
  assert.equal(r.errors, 1); assert.equal(r.warnings, 1);
  assert.ok(Math.abs(sev(r, "error")[0].deviationPx - 2.890495) < 1e-4);
  assert.ok(Math.abs(sev(r, "warning")[0].deviationPx - 2.035995) < 1e-4);
});
test("threshold: exactly 2.00 px passes", () => { const r = G.check(synthetic(2)); assert.equal(r.errors, 0); assert.equal(r.warnings, 0); assert.ok(!codes(r, "warning").includes("DOOR_MIDLINE")); });
test("threshold: 2.01 px is a warning, not a blocking error", () => { const r = G.check(synthetic(2.01)); assert.equal(r.errors, 0); assert.ok(codes(r, "warning").includes("DOOR_MIDLINE")); });
test("threshold: 2.50 px is still a warning", () => { const r = G.check(synthetic(2.5)); assert.equal(r.errors, 0); assert.ok(codes(r, "warning").includes("DOOR_MIDLINE")); });
test("threshold: 2.51 px is a hard error", () => { const r = G.check(synthetic(2.51)); assert.ok(codes(r, "error").includes("DOOR_MIDLINE")); });
test("3 px inward deviation is a hard error", () => assert.ok(codes(G.check(synthetic(-3)), "error").includes("DOOR_MIDLINE")));
test("tilted boundary: middle correct, ends off -> caught", () => { const j = synthetic(); j.shapes[6].points[4][1] = 99; j.shapes[6].points[5][1] = 91; assert.ok(codes(G.check(j), "error").includes("DOOR_MIDLINE")); });
test("rotated 30° plan keeps a 3 px deviation", () => {
  const j = synthetic(3), c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6); j.imageWidth = j.imageHeight = 300;
  for (const r of j.shapes) { if (r.shape_type === "rectangle") { const [[x, y], [X, Y]] = r.points; r.points = [[x, y], [X, y], [X, Y], [x, Y]]; r.shape_type = "polygon"; } r.points = r.points.map(([x, y]) => [100 + x * c - y * s, 40 + x * s + y * c]); }
  assert.ok(codes(G.check(j), "error").includes("DOOR_MIDLINE"));
});
test("two rooms each within 2 px but a 3 px gap between them -> DOOR_PAIR error", () => {
  const j = synthetic(-1.5); j.imageHeight = 200; j.shapes.push(poly("room", [[10, 100], [40, 100], [40, 96.5], [60, 96.5], [60, 100], [90, 100], [90, 160], [10, 160]], "вторая"));
  const r = G.check(j); assert.ok(codes(r, "error").includes("DOOR_PAIR"));
});
test("two rooms overlapping by 3 px -> DOOR_PAIR error", () => {
  const j = synthetic(1.5); j.imageHeight = 200; j.shapes.push(poly("room", [[10, 100], [40, 100], [40, 93.5], [60, 93.5], [60, 100], [90, 100], [90, 160], [10, 160]], "вторая"));
  assert.ok(codes(G.check(j), "error").includes("DOOR_PAIR"));
});
test("jamb detached from wall by 3 px", () => { const j = synthetic(); j.shapes[3].points[1][0] = 37; assert.ok(codes(G.check(j), "error").includes("JAMB_WALL")); });
test("room gap to wall 3 px and room overlap into wall 3 px", () => {
  let j = synthetic(); j.shapes[0].points[1][1] = 7; assert.ok(codes(G.check(j), "error").includes("ROOM_WALL"));
  j = synthetic(); j.shapes[0].points[1][1] = 13; assert.ok(codes(G.check(j), "error").includes("ROOM_WALL"));
});
test("wall closing a doorway", () => { const j = synthetic(); j.shapes.push(rect("wall", 47, 90, 53, 100)); assert.ok(codes(G.check(j), "error").includes("WALL_IN_OPENING")); });
test("self-intersection, zero area, out-of-bounds, string coordinate, duplicate are hard errors", () => {
  let j = synthetic(); j.shapes.push(poly("wall", [[1, 1], [5, 5], [5, 1], [1, 5]])); assert.ok(codes(G.check(j), "error").includes("SELF_INTERSECTION"));
  j = synthetic(); j.shapes[0].points[1][1] = 0; assert.ok(codes(G.check(j), "error").includes("ZERO_AREA"));
  j = synthetic(); j.shapes[0].points[0][0] = -1; assert.ok(codes(G.check(j), "error").includes("BOUNDS"));
  j = synthetic(); j.shapes[0].points[0][0] = "0"; assert.ok(codes(G.check(j), "error").includes("COORDINATE"));
  j = synthetic(); const d = clone(j.shapes[6]); d.points.reverse(); j.shapes.push(d); assert.ok(codes(G.check(j), "error").includes("DUPLICATE_SHAPE"));
});
test("malformed input never throws", () => { for (const j of [null, {}, [], { shapes: "x" }, { shapes: [null] }]) assert.equal(G.check(j).status, "error"); });
test("check does not mutate the JSON", () => { const j = read("n02"), before = JSON.stringify(j); G.check(j); assert.equal(JSON.stringify(j), before); });
test("issues carry point/target for zoom & highlight", () => {
  const r = G.check(read("n02")); const e = sev(r, "error")[0];
  assert.ok(Array.isArray(e.point) && Array.isArray(e.target) && Array.isArray(e.axis));
});
test("fingerprint ignores checked_by_human and imageData, is key-order independent, detects edits", () => {
  const j = read("n01_corrected"), f = G.fingerprint(j);
  const a = clone(j); a.flags.checked_by_human = !a.flags.checked_by_human; assert.equal(G.fingerprint(a), f);
  const b = clone(j); b.imageData = "zzz"; assert.equal(G.fingerprint(b), f);
  const c = {}; for (const k of Object.keys(j).reverse()) c[k] = j[k]; assert.equal(G.fingerprint(c), f);
  const d = clone(j); d.shapes[0].points[0][0] += 0.1; assert.notEqual(G.fingerprint(d), f);
  const e = clone(j); const r = e.shapes.find(s => s.label === "room"); r.description = (r.description || "") + "x"; assert.notEqual(G.fingerprint(e), f);
  const g = clone(j); g.shapes[1].label = g.shapes[1].label === "wall" ? "room" : "wall"; assert.notEqual(G.fingerprint(g), f);
  assert.equal(G.fingerprint(clone(j)), f);
});
test("editor loads geometry.js and keeps the kvadrix block serializer", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('<script src="geometry.js"><\/script>'));
  assert.ok(html.includes('rawValue(p.orig,"kvadrix")'));
  assert.ok(!/https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org/g, "")), "no external resources");
});
