// See-through check: anywhere the 3D scene leaves a pixel less than fully opaque, the real Street View photo
// would show through in the browser. Renders many Street View cameras (positions along every street inside the
// core, at its edge and beyond it, 8 headings each, level and looking down/up, flat ground and rolling hills,
// three densities) in one headless Chrome page and counts pixels with alpha < 250.
//
//   node test/seethrough.js [fixture ...]          (fixtures from test/fixtures.js, default: smallTown suburbanCore parkTown)
//   OSM=path/to/overpass.json VIEW=lat,lon R=450 node test/seethrough.js osm   (real OpenStreetMap data)
//   SHOTS=dir  also saves a few frames composited over bright magenta (the "photo")
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { analyze } = require('../src/analyze.js');
const F = require('./fixtures.js');
const geo = require('../src/geo.js');

const cases = process.argv.slice(2).length ? process.argv.slice(2) : ['smallTown', 'suburbanCore', 'parkTown'];
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
let worst = 0, total = 0, bad = 0;

function terrainBump(view, amp) {
  const z = 14, c = geo.worldPx(view.lat, view.lon, z), mpp = geo.metersPerPixel(view.lat, z), n = 300, x0 = Math.floor(c.x - n / 2), y0 = Math.floor(c.y - n / 2), h = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const dx = (x0 + i - c.x) * mpp, dy = (y0 + j - c.y) * mpp; h.push(+(amp * Math.sin(dx / 29) * Math.cos(dy / 23) + dx * 0.03).toFixed(1)); }
  return { z, x0, y0, step: 1, nx: n, ny: n, h };
}

for (const name of cases) {
  let data, view, opts = {};
  if (name === 'osm') {
    data = JSON.parse(fs.readFileSync(process.env.OSM, 'utf8'));
    const [lat, lon] = process.env.VIEW.split(',').map(Number); view = { lat, lon };
    opts.area = { radius: +(process.env.R || 450) }; opts.force = true;
  } else {
    data = F[name]();
    view = F.views[name] || (/^(smallTown|parkTown)$/.test(name) ? F.views.smallTown : F.views.suburbanCore);
  }
  for (const density of (process.env.DENSITIES || '1,5').split(',').map(Number)) for (const hills of [false, true]) {
    const r = analyze(data, view, Object.assign({ seed: 1, density }, opts));
    if (!r.proposal) { console.log(name, 'no proposal:', r.verdict); continue; }
    const L = geo.makeLocal(view.lat, view.lon), c = L.toXY(r.center.lat, r.center.lon), R = r.tier.radius;
    // camera spots: along the streets, every ~35 m, inside the core, at its edge and 100 m beyond
    const spots = [];
    for (const s of r.proposal.streets) {
      const pts = s.latlon.map((q) => L.toXY(q.lat, q.lon));
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.y - a.y);
        for (let d = 0; d < len; d += 35) spots.push({ x: a.x + (b.x - a.x) * d / len, y: a.y + (b.y - a.y) * d / len });
      }
    }
    for (const s of r.proposal.approaches || []) { // beyond the core, along the approach streets
      const pts = s.latlon.map((q) => L.toXY(q.lat, q.lon));
      for (const q of pts) { const d = Math.hypot(q.x - c.x, q.y - c.y); if (d > R && d < R + 120) spots.push(q); }
    }
    // spread the sample: at most SPOTS (default 16) spots, chosen evenly
    const NS = +(process.env.SPOTS || 16), pick = spots.filter((_, i) => i % Math.max(1, Math.ceil(spots.length / NS)) === 0);
    const cams = [];
    pick.forEach((q, i) => { for (let h = 0; h < 360; h += 45) cams.push({ ll: L.toLatLon(q.x, q.y), heading: h + (i * 7) % 45, pitch: [0, -12, 12][(i + h / 45) % 3], fov: 90 }); });
    const terrain = hills ? terrainBump(view, 4) : null;
    const tag = `${name === 'osm' ? (process.env.TAG || 'osm') : name}-d${density}${hills ? '-hills' : ''}`;
    const html = path.join(out, `see-${tag}.html`);
    const shotsDir = process.env.SHOTS;
    fs.writeFileSync(html, `<!doctype html><html><body style="margin:0;background:#ff00ff">
<canvas id=c width=320 height=180 style="width:320px;height:180px;display:block"></canvas>
${['geo', 'styles', 'blocks', 'city', 'analyze'].map((f) => `<script src="file://${path.resolve(__dirname, '../src', f + '.js')}"></script>`).join('')}
<script src="file://${path.resolve(__dirname, '../dist/scene3d.js')}"></script>
<script>
${process.env.TEX ? `window.WN_TEXTURE_BASE = ${JSON.stringify('file://' + path.resolve(process.env.TEX) + '/')};` : ''}
${process.env.MODELS ? `window.WN_MODEL_BASE = ${JSON.stringify('file://' + path.resolve(process.env.MODELS) + '/')};` : ''}
const r = ${JSON.stringify(r)}, cams = ${JSON.stringify(cams)};
(async () => { try {
  const cv = document.getElementById('c'), s = WN.scene3d.create(cv);
  await s.ready;
  s.setProposal(r, { style: 'mixed', seed: 1, terrain: ${JSON.stringify(terrain)} });
  const gl = cv.getContext('webgl2') || cv.getContext('webgl'), W = 320, H = 180, px = new Uint8Array(W * H * 4);
  const res = [];
  for (const c of cams) {
    s.setCamera({ lat: c.ll.lat, lon: c.ll.lon, heading: c.heading, pitch: c.pitch, fov: c.fov }, W, H, 1);
    s.render();
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] < 250) n++;
    res.push(n);
  }
  document.title = 'OK ' + JSON.stringify(res);
} catch (e) { document.title = 'ERR ' + e.stack; } })();
</script></body></html>`);
    let log = ''; const t0 = Date.now();
    try {
      log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=320,180', '--virtual-time-budget=600000', '--dump-dom', 'file://' + html], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 900000, maxBuffer: 1 << 26 }).toString();
    } catch (e) { log = String(e.stdout || e); }
    const m = /<title>(.*?)<\/title>/s.exec(log);
    if (!m || !m[1].startsWith('OK ')) { console.log(tag, 'FAILED', m ? m[1].slice(0, 300) : 'no title'); bad++; continue; }
    const res = JSON.parse(m[1].slice(3)), leaks = res.map((n, i) => ({ n, i })).filter((x) => x.n > 0);
    total += res.length; worst = Math.max(worst, ...res);
    console.log(`${tag}: ${Math.round((Date.now() - t0) / 1000)} s, ${res.length} views, ${leaks.length} with see-through pixels${leaks.length ? ' (worst ' + Math.max(...leaks.map((x) => x.n)) + ' px at ' + JSON.stringify(cams[leaks.sort((a, b) => b.n - a.n)[0].i]) + ')' : ''}`);
    if (leaks.length) bad++;
    if (shotsDir) { // a few composited frames for people to look at (magenta = where the photo would show)
      fs.mkdirSync(shotsDir, { recursive: true });
      const pickShots = leaks.length ? leaks.slice(0, 3).map((x) => x.i) : [0, Math.floor(cams.length / 3), Math.floor(cams.length * 2 / 3)];
      pickShots.forEach((ci, k) => {
        const c = cams[ci], f = path.join(out, `see-${tag}-${k}.html`), png = path.join(shotsDir, `${tag}-${k}.png`);
        fs.writeFileSync(f, fs.readFileSync(html, 'utf8').replace('width=320 height=180 style="width:320px;height:180px', 'width=1280 height=720 style="width:1280px;height:720px')
          .replace(/const r = (.*), cams = .*;/, (all, rr) => `const r = ${rr}, cams = ${JSON.stringify([c])};`).replace('W = 320, H = 180', 'W = 1280, H = 720'));
        try { execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=60000', `--screenshot=${png}`, 'file://' + f], { stdio: 'ignore', timeout: 300000 }); } catch (_) {}
      });
    }
  }
}
console.log(`\n${total} views checked; ${bad ? bad + ' run(s) with see-through or errors' : 'no see-through anywhere'}; worst view ${worst} px`);
process.exit(bad ? 1 : 0);
