// Hand alignment: Option/Alt-drag grabs the ground and slides the drawing; the ground point under the pointer must
// stay under the pointer, Google must not see the drag (its photo must not turn), a plain drag still turns, and
// Reset clears it.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const geo = require('../src/geo.js'), svr = require('../src/streetview.js');
const man = require('../manifest.json');
const L = geo.makeLocal(30.7488, -99.2306), cam = L.toLatLon(-150, 2);
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const f = path.join(out, 'align.html');
const url = `#@${cam.lat.toFixed(7)},${cam.lon.toFixed(7)},3a,90y,30h,90t/data=!3m6!1e1`;
fs.writeFileSync(f, `<!doctype html><html><head><link rel=stylesheet href="file://${path.resolve(__dirname, '..', man.content_scripts[0].css[0])}"></head>
<body style="margin:0;height:100vh;overflow:hidden">
<div id=scene style="position:absolute;inset:0"><canvas id=pano width=1280 height=720 style="position:absolute;inset:0;width:100%;height:100%;background:#ff00ff"></canvas>
<div id=catcher style="position:absolute;inset:0"></div></div>
<script>history.replaceState(null, '', location.pathname + '${url}');
window.__wnFetch = () => new Promise(() => {});</script>
${man.content_scripts[0].js.map((j) => `<script src="file://${path.resolve(__dirname, '..', j)}"></script>`).join('\n')}
<script>
const W = window.__wn, el = document.getElementById('catcher'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let google = 0; for (const t of ['pointerdown', 'pointermove', 'mousedown']) el.addEventListener(t, () => google++);
const fire = (t, x, y, b, alt) => el.dispatchEvent(new PointerEvent('pointer' + t, { bubbles: true, clientX: x, clientY: y, button: 0, buttons: b, altKey: !!alt, pointerId: 1, isPrimary: true }));
(async () => { try {
  await wait(800);
  W.settings.enabled = false; // camera only: no proposal to build
  W.state.result = { verdict: 'candidate', headline: 'Test', reason: '', center: { lat: 30.7488, lon: -99.2306 }, tier: { radius: 2000, label: 'Medium' }, proposal: { origin: { lat: 30.7488, lon: -99.2306 }, stats: { newHomes: 1, newShops: 1, housing: {} } } };
  W.draw(); const res = { cam0: Object.assign({}, W.shown), W: innerWidth, H: innerHeight };
  // 1. Option-drag on the street: from (640, 600) to (760, 560)
  fire('down', 640, 600, 1, true); for (let i = 1; i <= 6; i++) { await wait(16); fire('move', 640 + i * 20, 600 - i * 6.67, 1, true); }
  fire('up', 760, 560, 0, true); W.draw();
  res.align = W.align; res.google = google; res.headingAfter = W.shown.heading; res.alignedCam = W.aligned(W.shown);
  // 2. a plain drag still turns the view (and Google sees it)
  google = 0; fire('down', 500, 300, 1); for (let i = 1; i <= 5; i++) { await wait(16); fire('move', 500 + i * 10, 300, 1); } fire('up', 550, 300, 0);
  W.draw(); res.turned = W.shown.heading - res.cam0.heading; res.googleSaw = google;
  // 3. Reset in the panel
    W.settings.enabled = true; W.renderPanel();
  res.hint = /nudged 1\.5 m/.test(document.getElementById('wn-panel').innerText);
  const b = document.querySelector('[data-act="unalign"]'); res.hasReset = !!b; if (b) b.click();
  res.afterReset = W.align;
  document.title = 'R ' + JSON.stringify(res);
  } catch (e) { document.title = 'R ' + JSON.stringify({ err: String(e && e.stack || e) }); }
})();
</script></body></html>`);
let log = '';
try { log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=20000', '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 240000 }).toString(); } catch (e) { log = String(e.stdout || e); }
const m = /<title>(.*?)<\/title>/s.exec(log);
const r = m && m[1].startsWith('R ') ? JSON.parse(m[1].slice(2)) : null;
console.log('align', m ? m[1].slice(0, 600) : 'no title');
const bad = [];
if (!r || r.err) bad.push('no result ' + (r && r.err));
else {
  // where was the ground under (640, 600) at the start? It must now be drawn under (760, 560).
  const W = r.W, H = r.H, c0 = r.cam0, C0 = svr.makeCamera(c0, W, H);
  let best = null; // find the ground point under (640, 600) by searching along the ray
  for (let d = 2; d < 60; d += 0.01) {
    const h = (c0.heading * Math.PI) / 180, yaw = h + Math.atan((640 - W / 2) / C0.focal);
    const p = [Math.sin(yaw) * d, Math.cos(yaw) * d, 0], [x, y] = C0.proj(C0.toCam(...p));
    if (Math.abs(x - 640) < 0.6 && Math.abs(y - 600) < 0.6) { best = p; break; }
  }
  // the world point moved by (e, n): project it from the camera that the scene now uses
  const L0 = geo.makeLocal(c0.lat, c0.lon), cp = L0.toXY ? L0.toXY(r.alignedCam.lat, r.alignedCam.lon) : null;
  const rel = cp && best ? [best[0] - cp.x, best[1] - cp.y] : null;
  if (!best || !rel) bad.push('could not find the grabbed ground point');
  else {
    const Cc = svr.makeCamera(Object.assign({}, c0, { lat: c0.lat, lon: c0.lon }), W, H);
    const [x, y] = Cc.proj(Cc.toCam(rel[0], rel[1], 0));
    r.landed = [+x.toFixed(1), +y.toFixed(1)];
    console.log('grabbed point now drawn at', r.landed, 'pointer at [760, 560]');
    if (Math.hypot(x - 760, y - 560) > 3) bad.push('the grabbed street point did not follow the pointer');
  }
  if (r.google !== 0) bad.push('Google saw the Option-drag (' + r.google + ' events): its photo would turn');
  if (Math.abs(r.headingAfter - c0.heading) > 1e-6) bad.push('Option-drag turned the view');
  if (!(Math.abs(r.turned) > 1 && r.googleSaw > 0)) bad.push('a plain drag no longer turns the view');
  if (!r.hint) bad.push('the panel does not say the drawing was nudged');
  if (!r.hasReset || r.afterReset.e || r.afterReset.n) bad.push('Reset did not clear the nudge');
}
if (bad.length) { console.log('FAIL: ' + bad.join('; ')); process.exit(1); }
console.log('ok Option-drag slides the drawing with the street point under the pointer, Google never sees it, Reset clears it');
