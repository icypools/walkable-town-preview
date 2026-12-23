// Offline visual check: renders the 3D scene for a fixture town in headless Chrome and saves PNGs.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { analyze } = require('../src/analyze.js');
const F = require('./fixtures.js');
const geo = require('../src/geo.js');
const which = process.argv[2] || 'smallTown';
// OSM=test/osm/cupertino.json VIEW=lat,lon [R=450]: a real town (saved OpenStreetMap data) instead of a fixture
const data = process.env.OSM ? JSON.parse(fs.readFileSync(process.env.OSM, 'utf8')) : F[which]();
const view = process.env.VIEW ? (([lat, lon]) => ({ lat, lon }))(process.env.VIEW.split(',').map(Number)) : F.views[which] || (/^(smallTown|parkTown)$/.test(which) ? { lat: 30.7488, lon: -99.2306 } : { lat: 37.3230, lon: -122.0322 });
const r = analyze(data, view, Object.assign({ seed: 1, density: +(process.env.DENSITY || 3) }, process.env.OSM ? { area: { radius: +(process.env.R || 450) }, force: true } : {}));
const L = geo.makeLocal(view.lat, view.lon);
const shots = (process.argv[3] ? JSON.parse(process.argv[3]) : [
  { x: -120, y: 2, heading: 90, pitch: 0, fov: 90, style: 'mixed' },
  { x: -120, y: 2, heading: 270, pitch: 0, fov: 90, style: 'mixed' },
  { x: 30, y: 98, heading: 90, pitch: 0, fov: 90, style: 'parisian' },
  { x: 100, y: -60, heading: 0, pitch: 0, fov: 90, style: 'nordic' },
]);
const out = path.join(__dirname, 'out');
// SLOPE=0.08 adds a synthetic hill rising to the east (grade 8 %), to check that everything follows the ground
// BUMP=4 adds rolling hills (4 m amplitude, ~180 m wavelength), the convex kind that real towns have
const terrain = process.env.SLOPE || process.env.BUMP ? (() => {
  const z = 14, c = geo.worldPx(view.lat, view.lon, z), mpp = geo.metersPerPixel(view.lat, z), n = 300, x0 = Math.floor(c.x - n / 2), y0 = Math.floor(c.y - n / 2), h = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const dx = (x0 + i - c.x) * mpp, dy = (y0 + j - c.y) * mpp, B = +(process.env.BUMP || 0);
    h.push(+(Math.max(0, dx) * +(process.env.SLOPE || 0) + B * Math.sin(dx / 29) * Math.cos(dy / 23)).toFixed(1)); }
  return { z, x0, y0, step: 1, nx: n, ny: n, h };
})() : null;
const page = (s) => `<!doctype html><html><body style="margin:0;background:linear-gradient(#9fb6cc,#dfe6ec 50%,#7d776c 50%,#5f5a52)">
<canvas id=c width=1280 height=720 style="width:1280px;height:720px;display:block"></canvas>
${['geo', 'styles', 'blocks', 'city', 'analyze'].map((f) => `<script src="file://${path.resolve(__dirname, '../src', f + '.js')}"></script>`).join('')}
<script src="file://${path.resolve(__dirname, '../dist/scene3d.js')}"></script>
<script>
${process.env.TEX ? `window.WN_TEXTURE_BASE = ${JSON.stringify('file://' + path.resolve(process.env.TEX) + '/')};` : ''}
${process.env.MODELS ? `window.WN_MODEL_BASE = ${JSON.stringify('file://' + path.resolve(process.env.MODELS) + '/')};` : ''}
${process.env.AODEBUG ? 'window.WN_AO_DEBUG = 1;' : ''}
const r = ${JSON.stringify(r)};
(async () => { try {
const s = WN.scene3d.create(document.getElementById('c'));
const nPhotos = await s.ready;
const tb = performance.now(); const st = s.setProposal(r, { style: ${JSON.stringify(s.style)}, seed: 1, terrain: ${JSON.stringify(terrain)} });
const ll = ${JSON.stringify(L.toLatLon(s.x, s.y))};
s.setCamera({ lat: ll.lat, lon: ll.lon, heading: ${s.heading}, pitch: ${s.pitch}, fov: ${s.fov} }, 1280, 720, 1);
if (s.setQuality) s.setQuality(${JSON.stringify(process.env.QUALITY || 'light')}); // light = the plain render (old pictures stay comparable)
let t = performance.now(); s.render();
document.title = 'OK ' + JSON.stringify(Object.assign({}, s.stats, { heavy: undefined })) + ' photos=' + nPhotos + ' build=' + Math.round(t - tb) + 'ms render=' + Math.round(performance.now() - t) + 'ms';
} catch (e) { document.title = 'ERR ' + e.stack; } })();
</script></body></html>`;
shots.forEach((s, i) => {
  const f = path.join(out, `${which}-${i}.html`);
  fs.writeFileSync(f, page(s));
  const png = path.join(out, `${which}-${i}.png`);
  let log = '';
  try {
    log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=20000', `--screenshot=${png}`, '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).toString();
  } catch (e) { log = String(e.stdout || e); }
  const m = /<title>(.*?)<\/title>/s.exec(log);
  console.log(i, m ? m[1].slice(0, 400) : 'no title', fs.existsSync(png) ? 'png ok' : 'no png');
});
