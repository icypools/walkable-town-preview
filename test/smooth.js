// Street View motion must be smooth: Google reports a click-to-step, a scroll zoom or an arrow-key step ~1.3 s
// after it happens (measured on live Street View). The scene must start moving at once, then ease into Google's
// camera when the URL arrives, with no jump between frames at any point.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const geo = require('../src/geo.js');
const man = require('../manifest.json');
const L = geo.makeLocal(30.7488, -99.2306), cam = L.toLatLon(-150, 2), cam2 = L.toLatLon(-138, 2), cam3 = L.toLatLon(-128, 2);
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const f = path.join(out, 'smooth.html');
const url = (c, h, fov = 75, t = 90) => `#@${c.lat.toFixed(7)},${c.lon.toFixed(7)},3a,${fov}y,${h}h,${t}t/data=!3m6!1e1`;
fs.writeFileSync(f, `<!doctype html><html><head><link rel=stylesheet href="file://${path.resolve(__dirname, '..', man.content_scripts[0].css[0])}"></head>
<body style="margin:0;height:100vh;overflow:hidden">
<div id=scene style="position:absolute;inset:0"><canvas id=pano width=1280 height=720 style="position:absolute;inset:0;width:100%;height:100%;background:#ff00ff"></canvas></div>
<script>history.replaceState(null, '', location.pathname + '${url(cam, 90)}');</script>
${man.content_scripts[0].js.map((j) => `<script src="file://${path.resolve(__dirname, '..', j)}"></script>`).join('\n')}
<script>
const W = window.__wn, el = document.getElementById('pano'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const L0 = ${JSON.stringify(cam)};
const fire = (t, x, y, b) => el.dispatchEvent(new PointerEvent('pointer' + t, { bubbles: true, clientX: x, clientY: y, button: 0, buttons: b, pointerId: 1, isPrimary: true }));
const S = () => { W.draw(); const s = W.shown; return { m: (s.lon - L0.lon) * 111320 * Math.cos(L0.lat * Math.PI / 180), h: s.heading, f: s.fov, p: s.pitch }; };
async function track(ms, at) { // sample every frame for ms; at(t) may change the URL
  const seen = []; const t0 = performance.now();
  for (let t = 0; t < ms; t += 16) { if (at) at(t); await wait(16); seen.push(Object.assign({ t }, S())); }
  let jm = 0, jh = 0, jf = 0;
  for (let i = 1; i < seen.length; i++) { jm = Math.max(jm, Math.abs(seen[i].m - seen[i - 1].m)); jh = Math.max(jh, Math.abs(seen[i].h - seen[i - 1].h)); jf = Math.max(jf, Math.abs(seen[i].f - seen[i - 1].f)); }
  return { seen, jm: +jm.toFixed(3), jh: +jh.toFixed(3), jf: +jf.toFixed(3) };
}
(async () => {
  await wait(800); S();
  const res = {};
  // 1. click on the street ahead (below the horizon): Google steps ~12 m and reports it 1.3 s later
  fire('down', 640, 560, 1); fire('up', 640, 560, 0);
  let tr = await track(2600, (t) => { if (t === 1296) history.replaceState(null, '', location.pathname + '${url(cam2, 90)}'); });
  res.click = { at300: +tr.seen.find((s) => s.t >= 300).m.toFixed(2), end: +tr.seen[tr.seen.length - 1].m.toFixed(3), jm: tr.jm, jh: tr.jh };
  // 2. one scroll notch with the pointer right of and below the center: Google zooms 75 -> 68.2 about the pointer
  el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 960, clientY: 540, deltaY: -100 }));
  tr = await track(2600, (t) => { if (t === 1296) history.replaceState(null, '', location.pathname + '${url(cam2, 92.27, 68.2, 88.3)}'); });
  const z = tr.seen.find((s) => s.t >= 300), e2 = tr.seen[tr.seen.length - 1];
  res.zoom = { fov300: +z.f.toFixed(2), h300: +z.h.toFixed(2), endF: +e2.f.toFixed(3), endH: +e2.h.toFixed(3), jf: tr.jf, jh: tr.jh };
  // 3. arrow up: a step forward along the heading
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  tr = await track(2600, (t) => { if (t === 1296) history.replaceState(null, '', location.pathname + '${url(cam3, 92.27, 68.2, 88.3)}'); });
  res.key = { at300: +(tr.seen.find((s) => s.t >= 300).m - 12).toFixed(2), end: +tr.seen[tr.seen.length - 1].m.toFixed(3), jm: tr.jm };
  document.title = 'R ' + JSON.stringify(res);
})();
</script></body></html>`);
let log = '';
try { log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=30000', '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 240000 }).toString(); } catch (e) { log = String(e.stdout || e); }
const m = /<title>(.*?)<\/title>/s.exec(log);
const r = m && m[1].startsWith('R ') ? JSON.parse(m[1].slice(2)) : null;
console.log('smooth', m ? m[1] : 'no title');
const bad = [];
if (!r) bad.push('no result');
else {
  if (!(r.click.at300 > 2)) bad.push('a click on the street did not start moving at once');
  if (!(Math.abs(r.click.end - 12) < 0.05)) bad.push('the click did not end at the new photo');
  if (!(r.click.jm < 0.6 && r.click.jh < 0.5)) bad.push('the click step jumped between frames');
  if (!(r.zoom.fov300 < 71 && r.zoom.h300 > 91)) bad.push('the scroll zoom did not start at once, toward the pointer');
  if (!(Math.abs(r.zoom.endF - 68.2) < 0.05 && Math.abs(r.zoom.endH - 92.27) < 0.05)) bad.push('the zoom did not end at Google’s view');
  if (!(r.zoom.jf < 1.5 && r.zoom.jh < 0.6)) bad.push('the zoom jumped between frames');
  if (!(r.key.at300 > 2)) bad.push('the arrow key step did not start at once');
  if (!(Math.abs(r.key.end - 22) < 0.05 && r.key.jm < 0.6)) bad.push('the arrow key step jumped or ended wrong');
}
if (bad.length) { console.log('FAIL: ' + bad.join('; ')); process.exit(1); }
console.log('ok clicks, scroll zoom and arrow keys move at once and ease into Google’s camera with no jumps');
