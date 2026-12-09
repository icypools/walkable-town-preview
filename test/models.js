// Downloaded models (models/): stand-in GLBs in awkward frames (test/make-test-models.mjs) must come out upright,
// facing the way the procedural ones do, at real size, posed (rigged people), and then replace the procedural cars,
// buses and standing people in a town. Without models/ nothing changes (covered by every other test).
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { analyze } = require('../src/analyze.js');
const F = require('./fixtures.js'), geo = require('../src/geo.js');
execFileSync(process.execPath, [path.join(__dirname, 'make-test-models.mjs')], { stdio: 'ignore' });
const view = F.views.suburbanCore, r = analyze(F.suburbanCore(), view, { seed: 1, density: 6 });
const L = geo.makeLocal(view.lat, view.lon), c = L.toXY(r.center.lat, r.center.lon);
let best = null, bd = 1e18; // stand on the main street near the center
for (const s of r.proposal.streets) for (const q of s.latlon) { const p = L.toXY(q.lat, q.lon), d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2; if (d < bd) { bd = d; best = q; } }
const out = path.join(__dirname, 'out'), f = path.join(out, 'models.html'), png = path.join(out, 'models.png');
fs.writeFileSync(f, `<!doctype html><html><body style="margin:0"><canvas id=c width=1280 height=720 style="width:1280px;height:720px;display:block"></canvas>
${['geo', 'styles', 'blocks', 'city', 'analyze'].map((x) => `<script src="file://${path.resolve(__dirname, '../src', x + '.js')}"></script>`).join('')}
<script src="file://${path.resolve(__dirname, '../dist/scene3d.js')}"></script>
<script>window.WN_MODEL_BASE = ${JSON.stringify('file://' + path.join(out, 'models') + '/')};
(async () => { try {
  const s = WN.scene3d.create(document.getElementById('c')); await s.ready;
  const G = WN.scene3d.GLB, box = (g) => { g.computeBoundingBox(); const b = g.boundingBox; return { min: b.min.toArray().map((v) => +v.toFixed(2)), max: b.max.toArray().map((v) => +v.toFixed(2)) }; };
  const res = { errors: WN.scene3d.GLB_ERRORS, n: { car: G.car.length, bus: G.bus.length, person: G.person.length } };
  if (G.car[0]) res.car = { size: G.car[0].size.map((v) => +v.toFixed(2)), parts: G.car[0].parts.map(([g]) => box(g)), tint: G.car[0].parts.map(([, m]) => !!m.userData.tint) };
  { // the Quaternius cars: a shared grey wheel/bumper material outsizes the body; the pickup is one textured atlas
    const c = (r, g, b) => ({ r, g, b }), P = (name, count, map = false, color = c(0.5, 0.5, 0.5)) => ({ name, count, map, color, transparent: false });
    const T = { Blue: [P('Blue', 2240), P('Grey', 2192), P('Windows', 500), P('Black', 800), P('Headlights', 100), P('TailLights', 100)],
      LightBlue: [P('Grey', 2192), P('LightBlue', 1898), P('Material.007', 702), P('Windows', 500), P('Black', 800)],
      White: [P('White', 2010), P('Grey', 2194), P('Windows', 500), P('Black', 800)],
      none: [P('Atlas', 5000, true, c(1, 1, 1)), P('Headlights', 50), P('BrakeLight', 50)] };
    res.paint = Object.entries(T).map(([want, ps]) => { const i = WN.scene3d.pickPaint(ps); return [want, i < 0 ? 'none' : ps[i].name]; });
  }
  if (G.bus[0]) res.bus = { size: G.bus[0].size.map((v) => +v.toFixed(2)), parts: G.bus[0].parts.map(([g]) => box(g)) };
  if (G.person[0]) { const g = G.person[0].parts[0][0], lo = g.userData.lo, tri = (x) => (x.index ? x.index.count : x.attributes.position.count) / 3;
    if (lo) { lo.computeBoundingBox(); g.computeBoundingBox(); }
    res.person = { size: G.person[0].size.map((v) => +v.toFixed(2)), tris: tri(g), loTris: lo ? tri(lo) : 0, loH: lo ? +(lo.boundingBox.max.y - lo.boundingBox.min.y).toFixed(2) : 0, hiH: +(g.boundingBox.max.y - g.boundingBox.min.y).toFixed(2) }; }
  s.setProposal(${JSON.stringify(r)}, { style: 'mixed', seed: 1 });
  res.glb = s.stats.glb;
  s.setCamera({ lat: ${best.lat}, lon: ${best.lon}, heading: 90, pitch: -4, fov: 80 }, 1280, 720, 1); s.render();
  { let far = 0, nearN = 0; s.scene.traverse((o) => { if (o.isInstancedMesh && /^gl/.test(o.userData.kind || '')) { if (o.geometry === o.userData.lod) far++; else nearN++; } }); res.lod = { far, near: nearN }; }
  document.title = 'R ' + JSON.stringify(res);
} catch (e) { document.title = 'R ' + JSON.stringify({ err: String(e && e.stack || e) }); } })();
</script></body></html>`);
let log = '';
try { log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=30000', `--screenshot=${png}`, '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 240000 }).toString(); } catch (e) { log = String(e.stdout || e); }
const m = /<title>(.*?)<\/title>/s.exec(log), res = m && m[1].startsWith('R ') ? JSON.parse(m[1].slice(2)) : null;
console.log('models', m ? m[1] : 'no title');
const bad = [], near = (a, b, tol) => Math.abs(a - b) <= tol;
if (!res || res.err) bad.push('no result ' + (res && res.err));
else {
  if (!(res.n.car === 1 && res.n.bus === 1 && res.n.person === 1)) bad.push('not every model loaded ' + JSON.stringify(res.n));
  const C = res.car, B = res.bus, P = res.person;
  if (C) {
    if (!(near(C.size[0], 4.6, 0.05) && near(C.size[2], 1.84, 0.05) && near(C.size[1], 1.15, 0.05))) bad.push('car not 4.6 m long along +X, upright: ' + C.size);
    const glass = C.parts[1]; if (!(glass && (glass.min[0] + glass.max[0]) / 2 < -0.2 && glass.min[1] > 0.5)) bad.push('car faces the wrong way (cabin should be toward the back, -X)');
    if (!near(Math.min(...C.parts.map((p) => p.min[1])), 0, 0.01)) bad.push('car not on the ground');
    if (!(C.tint && C.tint[0] === true && C.tint[1] === false)) bad.push('car body should take a paint colour per car, the glass not: ' + C.tint);
  }
  if (!(res.paint && res.paint.every(([want, got]) => want === got))) bad.push('wrong car paint material (want, got): ' + JSON.stringify(res.paint));
  if (B) {
    if (!(near(B.size[0], 12, 0.05) && near(B.size[1], 3.24, 0.05))) bad.push('bus not 12 m long along +X: ' + B.size);
    const door = B.parts[1]; if (!(door && (door.min[2] + door.max[2]) / 2 > 1)) bad.push('bus doors not on the curb side (+Z)');
  }
  if (P && !(near(P.size[1], 1.72, 0.02) && P.size[0] < 0.6)) bad.push('person not 1.72 m tall or still in T-pose: ' + P.size);
  if (P && !(P.loTris > 0 && P.loTris < P.tris * 0.25 && near(P.loH, P.hiH, 0.03))) bad.push('person has no light far-away version of the same shape: ' + JSON.stringify(P));
  if (!(res.lod && res.lod.far > 0 && res.lod.near > 0)) bad.push('far-away models do not switch to their light versions: ' + JSON.stringify(res.lod));
  if (!(res.glb && res.glb.car > 20 && res.glb.bus > 0 && res.glb.person > 20)) bad.push('the town did not use the models ' + JSON.stringify(res.glb));
}
if (bad.length) { console.log('FAIL: ' + bad.join('; ')); process.exit(1); }
console.log('ok downloaded models load upright, facing the right way, at real size, posed, and fill the town (picture: test/out/models.png)');
