// Loads the real content scripts (manifest order) into headless Chrome on a fake Street View URL,
// feeds a fixture town, then simulates a drag. Saves before/after screenshots.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const F = require('./fixtures.js'), geo = require('../src/geo.js');
const man = require('../manifest.json');
const L = geo.makeLocal(30.7488, -99.2306), cam = L.toLatLon(-150, 2);
const out = path.join(__dirname, 'out');
function run(name, dragPx) {
  const f = path.join(out, `int-${name}.html`);
  fs.writeFileSync(f, `<!doctype html><html><head><link rel=stylesheet href="file://${path.resolve(__dirname, '..', man.content_scripts[0].css[0])}"></head>
<body style="margin:0;height:100vh;background:linear-gradient(#9fb6cc,#dfe6ec 50%,#7d776c 50%,#5f5a52)">
<script>history.replaceState(null, '', location.pathname + '#@${cam.lat.toFixed(7)},${cam.lon.toFixed(7)},3a,90y,90h,90t/data=!3m6!1e1');
window.__wnFetch = () => Promise.resolve(${JSON.stringify(F.smallTown())});</script>
${man.content_scripts[0].js.map((j) => `<script src="file://${path.resolve(__dirname, '..', j)}"></script>`).join('\n')}
<script>
setTimeout(() => window.__wn.analyzeSelection(), 500); // no auto-fetch any more: press "Analyze around me"
setTimeout(() => {
  const st = window.__wn.state, s = window.__wn.scene;
  if (${dragPx}) {
    const o = { bubbles: true, clientX: 600, clientY: 400, buttons: 1 };
    document.body.dispatchEvent(new PointerEvent('pointerdown', o));
    document.body.dispatchEvent(new PointerEvent('pointermove', Object.assign({}, o, { clientX: 600 + ${dragPx} })));
  }
  setTimeout(() => { document.title = 'R ' + (st.result && st.result.verdict) + ' ' + JSON.stringify(s && s.stats) + ' cam=' + (s && s.camera.rotation.y.toFixed(3)) + ' live=' + JSON.stringify(window.__wn.liveCam) + ' drag=' + JSON.stringify(window.__wn.drag); }, 300);
}, 6000);
</script></body></html>`);
  const png = path.join(out, `int-${name}.png`);
  let log = '';
  try { log = execFileSync('google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=12000', `--screenshot=${png}`, '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).toString(); } catch (e) { log = String(e.stdout || e); }
  const m = /<title>(.*?)<\/title>/s.exec(log);
  console.log(name, m ? m[1] : 'no title');
}
run('still', 0);
run('drag', 300);
