// Memory check: rebuilds a big town several times in one page (as restyling does) and reports the JS heap
// after each rebuild. Before v0.9.15 every rebuild kept the previous town alive until the next frame, so a
// High-rise build followed by a few restyles ran out of memory and froze the view.
// Usage: node test/memory.js [rounds]   (DIST=path/to/scene3d.js to measure another build)
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { analyze } = require('../src/analyze.js');
const F = require('./fixtures.js');
const rounds = +(process.argv[2] || 8);
const view = F.views.suburbanCore;
const big = analyze(F.suburbanCore(), view, { seed: 1, density: +(process.env.DENSITY || 8) });
const dist = process.env.DIST || path.resolve(__dirname, '../dist/scene3d.js');
const styles = ['mixed', 'parisian', 'italian', 'saucer', 'artdeco', 'nordic', 'mixed', 'parisian'];
const out = path.join(__dirname, 'out'); fs.mkdirSync(out, { recursive: true });
const f = path.join(out, 'memory.html');
fs.writeFileSync(f, `<!doctype html><html><body style="margin:0"><canvas id=c width=640 height=360></canvas>
${['geo', 'styles', 'blocks', 'city', 'analyze'].map((n) => `<script src="file://${path.resolve(__dirname, '../src', n + '.js')}"></script>`).join('')}
<script src="file://${dist}"></script>
<script>
const r = ${JSON.stringify(big)};
(async () => { try {
  const s = WN.scene3d.create(document.getElementById('c')); await s.ready;
  s.setCamera({ lat: ${view.lat}, lon: ${view.lon - 0.0013}, heading: 90, pitch: 0, fov: 90 }, 640, 360, 1);
  const mb = [];
  for (let i = 0; i < ${rounds}; i++) {
    const old = [], w = s.scene.children.find((c) => c.userData && c.userData.stats); if (w) w.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o.geometry && o.geometry.attributes.position && old.length < 400) old.push(o.geometry); });
    s.setProposal(r, { style: ${JSON.stringify(styles)}[i % 8], seed: 1 }); s.render();
    const kept = old.filter((g) => g.attributes.position).length; // the previous town's vertex arrays must be gone
    if (kept) { mb.push('KEPT:' + kept + '/' + old.length); break; }
    if (s.lastError) { mb.push('ERR:' + s.lastError); break; }
    gc(); await new Promise((res) => setTimeout(res, 50)); gc();
    mb.push(Math.round(performance.memory.usedJSHeapSize / 1048576));
  }
  document.title = 'OK ' + mb.join(',');
} catch (e) { document.title = 'ERR ' + e.message; } })();
</script></body></html>`);
const log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--js-flags=--expose-gc', '--enable-precise-memory-info', '--window-size=640,360', '--virtual-time-budget=600000', '--dump-dom', 'file://' + f],
  { stdio: ['ignore', 'pipe', 'pipe'], timeout: 590000 }).toString();
const m = /<title>([^<]*)<\/title>/.exec(log);
const t = m ? m[1] : 'no title';
console.log('heap MB after each rebuild:', t);
if (!/^OK [\d,]+$/.test(t)) { console.log('FAIL'); process.exit(1); }
const v = t.slice(3).split(',').map(Number);
// the same town drawn again later must not take more memory than the first time (nothing piles up)
if (v.length >= 7) {
  const grow = v[6] - v[0];
  console.log(grow > 60 ? `FAIL: heap grew ${grow} MB between the 1st and 7th rebuild` : `ok: heap ${v[0]} MB at the 1st rebuild, ${v[6]} MB at the 7th (same style)`);
  if (grow > 60) process.exit(1);
} else console.log('ok: old town released after each rebuild');
