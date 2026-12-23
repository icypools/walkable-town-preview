/* Loads content.js against a tiny fake DOM to catch runtime errors in the panel and both render modes. */
const assert = require('assert');
const fx = require('./fixtures.js');
function node(tag) {
  const n = { tag, children: [], style: {}, attrs: {}, innerHTML: '', textContent: '', listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; }, contains() { return false; },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    getContext() { const noop = () => {}; return { canvas: n, clearRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop, stroke: noop, ellipse: noop, globalCompositeOperation: 'source-over' }; } };
  return n;
}
global.window = global; global.innerWidth = 1200; global.innerHeight = 800; global.devicePixelRatio = 1;
global.document = { documentElement: node('html'), head: node('head'), createElement: node, createElementNS: (_, t) => node(t), querySelector: () => null };
global.addEventListener = () => {}; global.requestAnimationFrame = () => 0; global.performance = global.performance || { now: () => Date.now() };
const timers = [];
global.setInterval = (f) => { timers.push(f); return 1; };
global.location = { href: 'https://www.google.com/maps/@30.7488,-99.2306,17z' };
global.WN = {};
global.WN.geo = require('../src/geo.js'); global.WN.analyze = require('../src/analyze.js');
global.WN.styles = require('../src/styles.js'); global.WN.sv = require('../src/streetview.js');
global.__wnFetch = async () => fx.smallTown();
require('../src/content.js');
(async () => {
  const wn = global.__wn;
  await wn.runAnalysis(wn.currentView());
  assert.strictEqual(wn.state.result.verdict, 'candidate', wn.state.error);
  const panel = document.documentElement.children.find((c) => c.attrs.id === 'wn-panel' || c.id === 'wn-panel');
  assert(/new homes/.test(panel.innerHTML) && /Mix of styles/.test(panel.innerHTML));
  wn.draw();
  global.location.href = 'https://www.google.com/maps/@30.7480,-99.2306,3a,75y,0h,90t/data=!3m6!1e1!3m4!1sX';
  timers.forEach((f) => f());
  assert.strictEqual(wn.currentView().mode, 'sv');
  wn.draw();
  assert(/Before/.test(panel.innerHTML), 'Street View controls shown');
  wn.settings.seed = 2; wn.reanalyze(); wn.draw();
  console.log('ok content smoke test (map + Street View)');
})().catch((e) => { console.error(e); process.exit(1); });
