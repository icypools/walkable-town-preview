// Google's Street View controls must stay visible over the 3D scene. Loads the real content scripts on a fake
// Street View page that mimics Google's layout: a full-window photo canvas, a transparent full-window layer over it
// (as Google uses for dragging), an info card top-left whose exit X is a plain div (not a <button>), and zoom
// buttons bottom-right. Checks the 3D layer's clip leaves every one of them uncovered, and saves a screenshot.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const F = require('./fixtures.js'), geo = require('../src/geo.js');
const man = require('../manifest.json');
const L = geo.makeLocal(30.7488, -99.2306), cam = L.toLatLon(-150, 2);
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const f = path.join(out, 'holes.html');
fs.writeFileSync(f, `<!doctype html><html><head><link rel=stylesheet href="file://${path.resolve(__dirname, '..', man.content_scripts[0].css[0])}"></head>
<body style="margin:0;height:100vh;overflow:hidden"><style>${process.env.NOPANEL ? "#wn-panel{display:none}" : ""}${process.env.NOEMBED ? "#pano{width:40%!important}" : ""}</style>
<div id=scene style="position:absolute;inset:0"><canvas id=pano width=1280 height=720 style="position:absolute;inset:0;width:100%;height:100%;background:#ff00ff"></canvas>
<div id=catcher style="position:absolute;inset:0"></div></div>
<div id=card style="position:absolute;left:8px;top:8px;width:360px;height:96px;background:#222;color:#fff;border-radius:8px;font:14px Arial;z-index:3">
  <div id=x style="position:absolute;left:10px;top:10px;width:28px;height:28px;background:#fff;color:#000;text-align:center;line-height:28px" jsaction="close">✕</div>
  <div style="position:absolute;left:52px;top:12px">Irving St<br>San Francisco, California<br><span>Street View</span></div></div>
<div style="position:absolute;right:16px;bottom:16px;z-index:3"><button id=zin style="width:40px;height:40px">+</button><br><button id=zout style="width:40px;height:40px">−</button></div>
<script>history.replaceState(null, '', location.pathname + '#@${cam.lat.toFixed(7)},${cam.lon.toFixed(7)},3a,90y,90h,90t/data=!3m6!1e1');
window.__wnFetch = () => Promise.resolve(${JSON.stringify(F.smallTown())});</script>
${man.content_scripts[0].js.map((j) => `<script src="file://${path.resolve(__dirname, '..', j)}"></script>`).join('\n')}
<script>
setTimeout(() => window.__wn.analyzeSelection(), 500);
setTimeout(() => {
  const clip = window.__wn.holes || '';
  const holes = clip.split('Z').slice(1).join('').split(';').filter(Boolean).map((t) => t.split(',').map(Number));
  const c3 = document.getElementById('wn-3d');
  // a control is fine if it is drawn above the scene, or the scene has a hole cut around it
  const inside = (id) => {
    const r = document.getElementById(id).getBoundingClientRect();
    const el = document.getElementById(id); c3.style.pointerEvents = 'auto'; const st = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2); c3.style.pointerEvents = '';
    const iS = st.indexOf(c3), iU = st.findIndex((n) => n === el || el.contains(n));
    return (iU >= 0 && iU < iS) || holes.some(([x0, y0, x1, y1]) => r.left >= x0 - 1 && r.top >= y0 - 1 && r.right <= x1 + 1 && r.bottom <= y1 + 1);
  };
  const res = { embedded: c3.classList.contains('wn-embedded'), err: window.__wnHolesError, clipSet: !!(c3 && c3.style.clipPath), scene: !!(window.__wn.scene && window.__wn.scene.stats), holes: holes.length, card: inside('card'), x: inside('x'), zin: inside('zin'), zout: inside('zout'), panelCovered: false };
  document.title = 'R ' + JSON.stringify(res);
}, 7000);
</script></body></html>`);
const png = path.join(out, 'holes.png');
let log = '';
try { log = execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', '--virtual-time-budget=14000', `--screenshot=${png}`, '--dump-dom', 'file://' + f], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 }).toString(); } catch (e) { log = String(e.stdout || e); }
const m = /<title>(.*?)<\/title>/s.exec(log);
const r = m && m[1].startsWith('R ') ? JSON.parse(m[1].slice(2)) : null;
console.log('holes', m ? m[1] : 'no title');
if (!r || !r.scene || !r.embedded || !r.card || !r.x || !r.zin || !r.zout || r.holes !== 0) { console.log('FAIL: a Google control is covered by the 3D layer'); process.exit(1); }
console.log('ok Google controls stay visible: the scene sits under them (no cut-outs), and only a control drawn under the scene gets a tight hole');
