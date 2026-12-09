// Turning must stay lined up with Google. While the pointer moves the scene is grabbed (matches Google exactly).
// Letting go of a flick: Google keeps coasting (its compass needle shows it live, the URL ~1 s later), so the scene
// coasts too and ends exactly on Google's heading, with no jump and no leftover offset (an offset made clicks land
// somewhere other than where the drawing showed). Letting go of a pointer that had stopped: nothing moves.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const F = require('./fixtures.js'), geo = require('../src/geo.js');
const man = require('../manifest.json');
const L = geo.makeLocal(30.7488, -99.2306), cam = L.toLatLon(-150, 2), cam2 = L.toLatLon(-140, 2);
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const f = path.join(out, 'release.html');
const url = (c, h) => `#@${c.lat.toFixed(7)},${c.lon.toFixed(7)},3a,90y,${h}h,90t/data=!3m6!1e1`;
fs.writeFileSync(f, `<!doctype html><html><head><link rel=stylesheet href="file://${path.resolve(__dirname, '..', man.content_scripts[0].css[0])}"></head>
<body style="margin:0;height:100vh;overflow:hidden">
<div id=scene style="position:absolute;inset:0"><canvas id=pano width=1280 height=720 style="position:absolute;inset:0;width:100%;height:100%;background:#ff00ff"></canvas>
<div id=catcher style="position:absolute;inset:0"></div></div>
<script>history.replaceState(null, '', location.pathname + '${url(cam, 90)}');
window.__wnFetch = () => Promise.resolve(${JSON.stringify(F.smallTown())});</script>
${man.content_scripts[0].js.map((j) => `<script src="file://${path.resolve(__dirname, '..', j)}"></script>`).join('\n')}
<script>
const W = window.__wn, el = document.getElementById('catcher'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fire = (t, x, b) => el.dispatchEvent(new PointerEvent('pointer' + t, { bubbles: true, clientX: x, clientY: 400, button: 0, buttons: b, pointerId: 1, isPrimary: true }));
const H = () => { W.draw(); return W.shown && +W.shown.heading.toFixed(3); };
window.onerror = (m) => { document.title = 'R ' + JSON.stringify({ err: String(m) }); };
(async () => { try {
  await wait(800); H(); // no proposal needed: only the camera is checked (keeps every frame cheap)
  const res = { h0: H() };
  const needle = document.createElement('div'); needle.setAttribute('jsaction', 'compass.needle'); document.body.appendChild(needle);
  const setNeedle = (h) => { needle.style.transform = 'rotate(' + (-Math.round(h)) + 'deg)'; };
  setNeedle(90);
  const track = async (ms, at) => { const seen = []; for (let t = 0; t < ms; t += 20) { if (at) at(t); await wait(20); seen.push(H()); }
    let jump = 0; for (let i = 1; i < seen.length; i++) jump = Math.max(jump, Math.abs(((seen[i] - seen[i - 1] + 540) % 360) - 180)); return { seen, jump: +jump.toFixed(3) }; };
  // 1. a flick to the right (scene turns left): Google coasts ~20 deg more, needle live, URL with the exact end later
  fire('down', 500, 1); for (let i = 1; i <= 12; i++) { await wait(16); fire('move', 500 + i * 20, 1); }
  res.atRelease = H(); fire('up', 740, 0);
  const g0 = res.atRelease;
  let tr = await track(2400, (t) => { // Google's needle coasts 18 deg over ~0.6 s, the URL lands at 1.2 s
    if (t <= 600) setNeedle(g0 - 18 * (1 - Math.exp(-t / 190)));
    if (t === 1200) history.replaceState(null, '', location.pathname + '${url(cam, 0)}'.replace('0h', (g0 - 18.4).toFixed(2) + 'h'));
  });
  res.coast = +(((g0 - tr.seen[30] + 540) % 360) - 180).toFixed(2); res.flickJump = tr.jump;
  res.flickEnd = +(((tr.seen[tr.seen.length - 1] - (g0 - 18.4) + 540) % 360) - 180).toFixed(3); res.offAfterFlick = W.rotOff.h;
  // 2. drag, stop, then let go: no coast; the URL (same heading, rounding) changes nothing visible
  const h1 = H(); fire('down', 500, 1); for (let i = 1; i <= 6; i++) { await wait(16); fire('move', 500 + i * 10, 1); }
  await wait(200); const atStop = H(); fire('up', 560, 0); setNeedle(atStop);
  tr = await track(1600, (t) => { if (t === 1000) history.replaceState(null, '', location.pathname + '${url(cam, 0)}'.replace('0h', atStop.toFixed(2) + 'h')); });
  res.stopDrift = +Math.max(...tr.seen.map((h) => Math.abs(((h - atStop + 540) % 360) - 180))).toFixed(3); res.turned2 = +(h1 - atStop).toFixed(2);
  // 3. a second drag starts from what you see
  fire('down', 600, 1); await wait(16); fire('move', 601, 1); await wait(16); res.secondStart = +(H() - atStop).toFixed(3); fire('up', 601, 0);
  await wait(3000); // later: a turn from the keyboard or compass is followed
  window.requestAnimationFrame = () => 0; // and glides must end on time even with no animation frames (busy or background tab)
  history.replaceState(null, '', location.pathname + '${url(cam, 120)}'); await wait(800); res.keyTurn = H();
  history.replaceState(null, '', location.pathname + '${url(cam2, 125)}'); await wait(900); res.afterStep = H(); res.offAfterStep = W.rotOff.h;
  document.title = 'R ' + JSON.stringify(res);
  } catch (e) { document.title = 'R ' + JSON.stringify({ err: String(e && e.stack || e) }); }
})();
</script></body></html>`);
let log = '';
try { log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=40000', '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 240000 }).toString(); } catch (e) { log = String(e.stdout || e); }
const m = /<title>(.*?)<\/title>/s.exec(log);
const r = m && m[1].startsWith('R ') ? JSON.parse(m[1].slice(2)) : null;
console.log('release', m ? m[1] : 'no title');
const bad = [];
if (!r) bad.push('no result');
else {
  if (!(r.coast > 8)) bad.push('the scene did not coast with Google after a flick (' + r.coast + ' deg)');
  if (!(r.flickJump < 2.4)) bad.push('the coast jumped between frames (faster than the flick itself) (' + r.flickJump + ' deg)');
  if (!(Math.abs(r.flickEnd) < 0.05 && r.offAfterFlick === 0)) bad.push('after a flick the scene did not end on Google\u2019s heading (' + r.flickEnd + ')');
  if (!(Math.abs(r.turned2) > 2 && r.stopDrift < 0.05)) bad.push('letting go of a stopped pointer moved the view (' + r.stopDrift + ' deg)');
  if (!(Math.abs(r.secondStart) < 0.5)) bad.push('the next drag jumped');
  if (!(Math.abs(r.keyTurn - 120) < 0.01)) bad.push('a key/compass turn was not followed');
  if (!(Math.abs(r.afterStep - 125) < 0.01 && r.offAfterStep === 0)) bad.push('a step did not end on Google\u2019s heading');
}
if (bad.length) { console.log('FAIL: ' + bad.join('; ')); process.exit(1); }
console.log('ok a flick coasts with Google and ends exactly on its heading, a stopped pointer stays still, key turns and steps are followed');
