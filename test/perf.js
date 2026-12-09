// Frame-time benchmark: builds the scene for a town and renders a full 360° turn (36 frames) at 1280x720,
// waiting for the GPU after each frame, and reports the median and worst frame time plus draw calls and triangles.
//   node test/perf.js [fixture]          or   OSM=test/osm/sunset.json VIEW=lat,lon R=450 node test/perf.js osm
// Real time (no virtual time), so the timings are real. With MODELS=models (and TEX=textures) the page first waits for
// the downloaded models and photo textures (s.ready), so the numbers include them; it is then driven over the
// DevTools protocol (tools/cdp-shot.mjs), because --dump-dom would not wait for them.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { analyze } = require('../src/analyze.js');
const F = require('./fixtures.js'), geo = require('../src/geo.js');
const name = process.argv[2] || 'suburbanCore';
let data, view, opts = { seed: 1, density: +(process.env.DENSITY || 3) };
if (name === 'osm') { data = JSON.parse(fs.readFileSync(process.env.OSM, 'utf8')); const [lat, lon] = process.env.VIEW.split(',').map(Number); view = { lat, lon }; opts.area = { radius: +(process.env.R || 450) }; opts.force = true; }
else { data = F[name](); view = /^(smallTown|parkTown)$/.test(name) ? F.views.smallTown : F.views.suburbanCore; }
const r = analyze(data, view, opts);
const L = geo.makeLocal(view.lat, view.lon), c = L.toXY(r.center.lat, r.center.lon);
// stand on the street closest to the center
let best = null, bd = 1e18;
for (const s of r.proposal.streets) for (const q of s.latlon) { const p = L.toXY(q.lat, q.lon), d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2; if (d < bd) { bd = d; best = q; } }
const out = path.join(__dirname, 'out'); fs.mkdirSync(out, { recursive: true });
const f = path.join(out, 'perf.html');
fs.writeFileSync(f, `<!doctype html><html><body style="margin:0"><canvas id=c width=1280 height=720 style="width:1280px;height:720px"></canvas>
${['geo', 'styles', 'blocks', 'city', 'analyze'].map((x) => `<script src="file://${path.resolve(__dirname, '../src', x + '.js')}"></script>`).join('')}
<script src="file://${path.resolve(__dirname, '../dist/scene3d.js')}"></script>
<script>
${process.env.MODELS ? `window.WN_MODEL_BASE = ${JSON.stringify('file://' + path.resolve(process.env.MODELS) + '/')};` : ''}
${process.env.TEX ? `window.WN_TEXTURE_BASE = ${JSON.stringify('file://' + path.resolve(process.env.TEX) + '/')};` : ''}
(async () => { try {
  const r = ${JSON.stringify(r)}, cv = document.getElementById('c'), s = WN.scene3d.create(cv), gl = cv.getContext('webgl2') || cv.getContext('webgl'); if (${JSON.stringify(!!(process.env.MODELS || process.env.TEX))}) { await s.ready; await new Promise((r) => setTimeout(r, 500)); }
  if (s.setQuality) s.setQuality(${JSON.stringify(process.env.QUALITY || 'auto')});
  let t = performance.now(); s.setProposal(r, { style: 'mixed', seed: 1 }); const build = performance.now() - t;
  const px = new Uint8Array(4), times = []; let calls = 0, tris = 0;
  for (let i = 0; i <= 36; i++) {
    s.setCamera({ lat: ${best.lat}, lon: ${best.lon}, heading: i * 10, pitch: 0, fov: 90 }, 1280, 720, 1);
    t = performance.now(); s.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // readPixels waits for the GPU
    if (i) { times.push(performance.now() - t); calls = Math.max(calls, s.stats.frame.calls); tris = Math.max(tris, s.stats.frame.triangles); }
  }
  times.sort((a, b) => a - b);
  document.title = 'P ' + JSON.stringify({ build: Math.round(build), medianMs: Math.round(times[18]), worstMs: Math.round(times[35]), maxCalls: calls, maxTriangles: tris, buildings: s.stats.buildings, kept: s.stats.kept, glb: s.stats.glb, mix: (() => { if (!s.stats.glb || !s.stats.glb.car) return undefined; // cars per downloaded model (instances can be culled, so count the placed spots)
    const at = {}; s.scene.traverse((o) => { const k = o.isInstancedMesh && o.userData.kind; if (!k || !/^glcar[0-9]+$/.test(k) || !o.userData.near) return;
      const set = at[k] || (at[k] = new Set()); for (const spot of o.userData.near) set.add(spot); });
    return Object.fromEntries(Object.entries(at).map(([k, v]) => [(WN.scene3d.GLB.car[+k.slice(5)] || {}).name || k, v.size])); })() });
} catch (e) { document.title = 'ERR ' + e.stack; } })();
</script></body></html>`);
let log = '';
if (process.env.MODELS || process.env.TEX) { // wait for the files: drive Chrome in real time and read the title
  try { log = '<title>' + execFileSync('node', [path.join(__dirname, '../tools/cdp-shot.mjs'), f, path.join(out, 'perf.png'), '1280', '720', '900'], { env: process.env }).toString().replace(/ \S+perf\.png\s*$/, '') + '</title>'; } catch (e) { log = String(e.stdout || e); }
} else try { log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', ...(process.env.GPU ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--window-size=1280,720', '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 900000, maxBuffer: 1 << 26 }).toString(); } catch (e) { log = String(e.stdout || e); }
const m = /<title>(.*?)<\/title>/s.exec(log);
console.log(name, m ? m[1] : 'no title');
