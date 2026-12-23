// node tools/sheet.mjs out.png a.glb b.glb ...  (side views, +Z to the right)
import { build } from 'esbuild'; import fs from 'fs'; import path from 'path'; import { execFileSync } from 'child_process';
const [png, ...files] = process.argv.slice(2), tmp = path.resolve('test/out/sheet');
fs.mkdirSync(tmp, { recursive: true });
await build({ entryPoints: ['tools/sheet.js'], bundle: true, format: 'iife', outfile: path.join(tmp, 'sheet.js'), logLevel: 'error' });
const rows = Math.ceil(files.length / 4);
fs.writeFileSync(path.join(tmp, 'sheet.html'), `<!doctype html><body style="margin:0;position:relative"><canvas id=c style="display:block"></canvas><div id=l></div>
<script>window.SIDE=${JSON.stringify(process.env.SIDE || 'x')};window.FILES=${JSON.stringify(files.map((f) => 'file://' + path.resolve(f)))}</script><script src="sheet.js"></script></body>`);
const out = execFileSync(process.env.CHROME, ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--window-size=1440,${rows * 260}`, '--virtual-time-budget=' + (process.env.BUDGET || 30000) + '', `--screenshot=${path.resolve(png)}`, '--dump-dom', 'file://' + path.join(tmp, 'sheet.html')], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
console.log((/<title>(.*?)<\/title>/.exec(out) || [])[1], png);
