// node tools/cdp-shot.mjs <file.html> <out.png> <width> <height> [timeoutSec]: opens a page in headless Chrome
// (real time, not virtual time, so big textures can decode), waits until document.title is DONE/OK/ERR, then
// saves a screenshot and prints the title. Uses Node's built-in WebSocket and $CHROME.
import { spawn } from 'child_process'; import fs from 'fs'; import os from 'os'; import path from 'path';
const [page, png, w = '1440', h = '800', T = '240'] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-'));
const ch = spawn(process.env.CHROME, ['--headless=new', '--no-sandbox', '--allow-file-access-from-files', ...(process.env.GPU ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), `--window-size=${w},${h}`, '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let port; for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch (_) {} }
const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(), ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const wait = new Map(); ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m.result); wait.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false }); await send('Page.navigate', { url: 'file://' + path.resolve(page) });
let title = ''; const t0 = Date.now();
while (Date.now() - t0 < T * 1000) { await sleep(500); const r = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }); title = r && r.result ? r.result.value : ''; if (/^(DONE|OK|ERR|P |R )/.test(title)) break; }
const shot = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(png, Buffer.from(shot.data, 'base64'));
console.log(title || 'TIMEOUT', png); ws.close(); ch.kill(); await sleep(800); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch (_) {}
