// node tools/closeup.js [fixture] [density]: renders the real models (models/) from a main-street spot near the
// centre at 4 headings, to test/out/closeup-N.png, for a visual check of cars, people and buses.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { analyze } = require('../src/analyze.js'), F = require('../test/fixtures.js'), geo = require('../src/geo.js');
const name = process.argv[2] || 'suburbanCore', density = +(process.argv[3] || 6);
const view = F.views[name], r = analyze(F[name](), view, { seed: 1, density });
const L = geo.makeLocal(view.lat, view.lon), c = L.toXY(r.center.lat, r.center.lon);
const pts = []; for (const s of r.proposal.streets) for (const q of s.latlon) { const p = L.toXY(q.lat, q.lon); pts.push([(p.x - c.x) ** 2 + (p.y - c.y) ** 2, q]); }
pts.sort((a, b) => a[0] - b[0]);
const out = path.join(__dirname, '..', 'test', 'out');
const spots = [pts[0][1], pts[Math.floor(pts.length / 6)][1]];
let i = 0;
for (const sp of spots) for (const h of [0, 90, 180, 270]) {
  const f = path.join(out, `closeup-${i}.html`), png = path.join(out, `closeup-${i}.png`);
  fs.writeFileSync(f, `<!doctype html><body style="margin:0"><canvas id=c width=1280 height=720 style="width:1280px;height:720px;display:block"></canvas>
${['geo', 'styles', 'blocks', 'city', 'analyze'].map((x) => `<script src="file://${path.resolve(__dirname, '../src', x + '.js')}"></script>`).join('')}
<script src="file://${path.resolve(__dirname, '../dist/scene3d.js')}"></script>
<script>window.WN_MODEL_BASE=${JSON.stringify('file://' + path.resolve(__dirname, '../models') + '/')};window.WN_TEXTURE_BASE=${JSON.stringify('file://' + path.resolve(__dirname, '../textures') + '/')};
(async () => { try { const s = WN.scene3d.create(document.getElementById('c')); await s.ready; s.setQuality('high');
s.setProposal(${JSON.stringify(r)}, { style: 'mixed', seed: 1 });
s.setCamera({ lat: ${sp.lat}, lon: ${sp.lon}, heading: ${h}, pitch: -6, fov: 60 }, 1280, 720, 1); s.render();
for (let k = 0; k < 30 && s.stats.frame.ao < 1; k++) { await new Promise((r) => setTimeout(r, 30)); s.render(); }
document.title = 'OK ' + JSON.stringify(s.stats.glb); } catch (e) { document.title = 'ERR ' + e.message; } })();</script></body>`);
  let log = ''; try { log = execFileSync(process.env.CHROME, ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=40000', `--screenshot=${png}`, '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 240000 }).toString(); } catch (e) { log = String(e.stdout || e); }
  console.log(i, h, (/<title>(.*?)<\/title>/.exec(log) || [, 'no title'])[1]); i++;
}
