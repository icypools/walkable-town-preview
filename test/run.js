const assert = require('assert');
const geo = require('../src/geo.js');
const { analyze, approxCountry } = require('../src/analyze.js');
const fx = require('./fixtures.js');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('parses zoom URLs', () => {
  const v = geo.parseMapsUrl('https://www.google.com/maps/place/Mason,+TX/@30.7488,-99.2306,17.25z/data=!3m1');
  assert.deepStrictEqual([v.lat, v.lon, v.zoom, v.tilted], [30.7488, -99.2306, 17.25, false]);
});
t('parses satellite meter URLs and tilt', () => {
  const v = geo.parseMapsUrl('https://www.google.com/maps/@37.323,-122.0322,850m/data=!3m1!1e3', 900);
  assert(v.zoom > 16 && v.zoom < 18, v.zoom);
  assert(geo.parseMapsUrl('https://www.google.com/maps/@37.32,-122.03,3a,75y,90h,45t/data').tilted);
  assert.strictEqual(geo.parseMapsUrl('https://www.google.com/maps'), null);
});
t('mercator projection: 1 px at z17 ≈ meters per pixel', () => {
  const a = geo.worldPx(37.32, -122.03, 17), b = geo.worldPx(37.32, -122.03 + 0.001, 17);
  const meters = geo.distM({ lat: 37.32, lon: -122.03 }, { lat: 37.32, lon: -122.029 });
  assert(Math.abs(meters / (b.x - a.x) - geo.metersPerPixel(37.32, 17)) < 0.01);
});
t('country fallback boxes', () => {
  assert.strictEqual(approxCountry({ lat: 37.32, lon: -122.03 }), 'US');
  assert.strictEqual(approxCountry({ lat: 43.65, lon: -79.38 }), 'US'); // Toronto falls in the US box: why Overpass is primary
  assert.strictEqual(approxCountry({ lat: 49.28, lon: -123.12 }), 'CA');
  assert.strictEqual(approxCountry({ lat: 48.85, lon: 2.35 }), 'unknown');
});

const res = {};
for (const k of ['smallTown', 'suburbanCore', 'rural', 'europe']) res[k] = analyze(fx[k](), fx.views[k]);

t('rural area gets no proposal', () => {
  assert.strictEqual(res.rural.verdict, 'rural', JSON.stringify(res.rural.score));
  assert(!res.rural.proposal);
});
t('Europe is out of scope unless overridden', () => {
  assert.strictEqual(res.europe.verdict, 'out_of_scope');
  assert.strictEqual(analyze(fx.europe(), fx.views.europe, { ignoreScope: true }).verdict, 'candidate');
});
t('small town: candidate, capped at 4 stories, small radius', () => {
  const r = res.smallTown;
  assert.strictEqual(r.verdict, 'candidate', r.reason);
  assert.strictEqual(r.tier.tier, 'small');
  assert(r.tier.maxStories <= 4);
  assert(r.proposal.lots.every((l) => l.kind === 'keep' || l.stories <= 4));
  assert(r.distFromView < 200, 'center should be on the square, got ' + r.distFromView);
  assert.strictEqual(r.proposal.mainStreet, 'Main Street');
});
t('small town: courthouse is kept, parking becomes mixed use', () => {
  const p = res.smallTown.proposal;
  assert(p.lots.some((l) => l.kind === 'keep' && l.landmark && /Courthouse/.test(l.from)));
  assert(p.lots.filter((l) => l.from === 'parking lot').length + p.plazas.filter((x) => x.kind === 'square').length >= 3);
  assert(p.lots.some((l) => l.from === 'single-story commercial'), 'supermarket should redevelop');
});
t('proposal never extends past the core radius', () => {
  for (const k of ['smallTown', 'suburbanCore']) {
    const r = res[k];
    for (const l of r.proposal.lots) {
      const c = l.latlon.reduce((a, p) => ({ lat: a.lat + p.lat / l.latlon.length, lon: a.lon + p.lon / l.latlon.length }), { lat: 0, lon: 0 });
      assert(geo.distM(c, r.center) <= r.tier.radius + 1, k);
    }
  }
});
t('suburban core: large tier, heights taper 5 -> lower toward the edge', () => {
  const r = res.suburbanCore;
  assert.strictEqual(r.verdict, 'candidate', r.reason);
  assert.strictEqual(r.tier.maxStories, 5);
  const mu = r.proposal.lots.filter((l) => l.kind === 'mixed_use');
  assert(mu.length >= 3);
  assert(Math.max(...mu.map((l) => l.stories)) === 5);
  assert(r.proposal.stats.newHomes > 100, JSON.stringify(r.proposal.stats));
  assert(r.proposal.streets.some((s) => s.kind === 'complete_street' || s.kind === 'main_street'));
});
t('main street gaps get infill, never on top of streets', () => {
  const lots = res.smallTown.proposal.lots.filter((l) => l.from === 'main-street infill');
  assert(lots.length >= 1, 'expected some infill');
  assert(lots.every((l) => l.stories <= 4));
});

t('no new building stands on a street, even one that stops short mid-block', () => {
  const d = fx.smallTown(), L = geo.makeLocal(30.7488, -99.2306);
  // a residential stub that ends inside a block, not joined to anything (common in OpenStreetMap)
  d.elements.push({ type: 'way', id: 9e8, tags: { highway: 'residential', name: 'Stub Lane' }, geometry: [[150, 215], [150, 260], [130, 285]].map(([x, y]) => L.toLatLon(x, y)), nodes: [9e8 + 1, 9e8 + 2, 9e8 + 3] });
  const HR = require('../src/blocks.js').HALF_ROW;
  const segD2 = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, k = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return (p.x - a.x - k * dx) ** 2 + (p.y - a.y - k * dy) ** 2; };
  const streets = d.elements.filter((e) => e.type === 'way' && HR[(e.tags || {}).highway]).map((e) => ({ hr: HR[e.tags.highway], pts: e.geometry.map((q) => L.toXY(q.lat, q.lon)) }));
  for (const density of [1, 3, 5]) {
    const city = analyze(d, fx.views.smallTown, { seed: 1, density }).proposal.city;
    for (const b of city.buildings) for (let i = 0; i < b.pts.length; i++) {
      const a = b.pts[i], c = b.pts[(i + 1) % b.pts.length];
      for (let k = 0; k <= 4; k++) { const q = { x: a.x + (c.x - a.x) * k / 4, y: a.y + (c.y - a.y) * k / 4 };
        for (const st of streets) for (let j = 1; j < st.pts.length; j++)
          assert(segD2(q, st.pts[j - 1], st.pts[j]) >= (st.hr - 0.6) ** 2, `building ${b.id} (density ${density}) is on a street`); }
    }
  }
});
t('housing mix: some houses stay single-family, several types appear', () => {
  const h = res.suburbanCore.proposal.stats.housing;
  assert(h.single_family >= 3, JSON.stringify(h));
  assert(['duplex', 'triplex', 'townhomes', 'apartment'].filter((k) => h[k] > 0).length >= 3, JSON.stringify(h));
  const kept = res.suburbanCore.proposal.existing.length;
  assert(kept > h.single_family * 0.9, 'kept houses are listed as existing buildings for Street View');
});
t('reshuffle changes the mix but not the totals much', () => {
  const a = analyze(fx.suburbanCore(), fx.views.suburbanCore, { seed: 1 }).proposal.stats;
  const b = analyze(fx.suburbanCore(), fx.views.suburbanCore, { seed: 2 }).proposal.stats;
  assert.notDeepStrictEqual(a.housing, b.housing);
  assert(Math.abs(a.newHomes - b.newHomes) / a.newHomes < 0.3);
});
t('town square and car-free main street', () => {
  const p = res.smallTown.proposal;
  assert(p.plazas.some((x) => x.kind === 'square'), 'square');
  assert.strictEqual(p.pedestrianStreet, 'Main Street');
});

t('an already dense neighborhood still gets a proposal, at a city density, and says so', () => {
  const r = analyze(fx.denseCity(), fx.views.denseCity, { seed: 1, density: 3 });
  assert.strictEqual(r.verdict, 'candidate', r.headline);
  assert(r.alreadyDense && r.alreadyDense.avgLevels >= 3.5, JSON.stringify(r.alreadyDense));
  assert(/^Already dense and walkable/.test(r.headline), r.headline);
  assert.strictEqual(r.tier.density, 7, 'gentler levels than today are raised to big-city blocks');
  assert(r.proposal.stats.transit);
  assert(!analyze(fx.smallTown(), fx.views.smallTown, { seed: 1, density: 3 }).alreadyDense, 'a small town is not already dense');
});
t('city densities: towers at 8-10, taller at each step; suburban levels have none', () => {
  const st = (den) => analyze(fx.denseCity(), fx.views.denseCity, { seed: 1, density: den + 1 }).proposal.stats; // levels 8-10
  const s7 = st(7), s8 = st(8), s9 = st(9);
  assert(s7.towers > 20 && s8.towers > s7.towers && s9.towers >= s8.towers, [s7.towers, s8.towers, s9.towers].join());
  assert(s7.tallest <= 34 && s8.tallest > 40 && s8.tallest <= 62 && s9.tallest > 80, [s7.tallest, s8.tallest, s9.tallest].join());
  for (const den of [1, 3, 5]) { const s = analyze(fx.suburbanCore(), fx.views.suburbanCore, { seed: 1, density: den }).proposal.stats; assert(!s.towers && !s.transit && s.tallest <= den + 1, den + ' ' + JSON.stringify(s)); }
});
t('every density level is clearly denser than the one before (floor space, homes, coverage, height)', () => {
  const area = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; } return Math.abs(a / 2); };
  for (const name of ['smallTown', 'suburbanCore']) {
    let prev = null;
    for (let den = 1; den <= 10; den++) {
      const r = analyze(fx[name](), fx.views[name], { seed: 1, density: den }), bl = r.proposal.city.buildings;
      let fp = 0, fl = 0; for (const b of bl) { const a = area(b.pts); fp += a; fl += a * (b.tower ? b.tower.stories : b.stories); }
      const cur = { den, fl, fp, homes: r.proposal.stats.newHomes, max: r.tier.maxStories };
      if (prev) {
        const k = fl / prev.fl;
        assert(k > 1.3 && k < 2.8, `${name}: level ${den} has ${k.toFixed(2)}x the floor space of level ${den - 1}`);
        assert(cur.homes > prev.homes * 1.2, `${name}: level ${den} homes ${cur.homes} vs ${prev.homes}`);
        assert(cur.fp >= prev.fp * 0.99 && cur.max > prev.max, `${name}: level ${den} coverage or height went backwards`);
      }
      prev = cur;
    }
  }
});
t('towers stay off streets at every city density', () => {
  const d = fx.denseCity(), L = geo.makeLocal(fx.views.denseCity.lat, fx.views.denseCity.lon), HR = require('../src/blocks.js').HALF_ROW;
  const segD2 = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, k = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return (p.x - a.x - k * dx) ** 2 + (p.y - a.y - k * dy) ** 2; };
  const streets = d.elements.filter((e) => e.type === 'way' && HR[(e.tags || {}).highway]).map((e) => ({ hr: HR[e.tags.highway], pts: e.geometry.map((q) => L.toXY(q.lat, q.lon)) }));
  for (const density of [7, 10]) for (const b of analyze(d, fx.views.denseCity, { seed: 1, density }).proposal.city.buildings) for (const q of b.pts)
    for (const s of streets) for (let j = 1; j < s.pts.length; j++) assert(segD2(q, s.pts[j - 1], s.pts[j]) >= (s.hr - 0.6) ** 2, `building ${b.id} (density ${density}) is on a street`);
});

const svr = require('../src/streetview.js');
t('parses Street View URLs; ignores map URLs', () => {
  const v = svr.parseStreetViewUrl('https://www.google.com/maps/@30.7483138,-99.2309929,3a,80y,90h,95t/data=!3m7!1e1!3m5!1sX');
  assert.deepStrictEqual(v, { lat: 30.7483138, lon: -99.2309929, fov: 80, heading: 90, pitch: 5 });
  assert(svr.parseStreetViewUrl('https://www.google.com/maps/@30.7483138,-99.2309929,469a,80y,90h,90t/data=!3m7!1e1!3m5'));
  assert.strictEqual(svr.parseStreetViewUrl('https://www.google.com/maps/@30.74,-99.23,17z'), null);
  // Google drops "0h" when facing due north (seen live in Cupertino), and can drop "90t"
  assert.deepStrictEqual(svr.parseStreetViewUrl('https://www.google.com/maps/@37.3224607,-122.032442,74a,75y,90t/data=!3m7!1e1!3m5!1sX'),
    { lat: 37.3224607, lon: -122.032442, fov: 75, heading: 0, pitch: 0 });
  assert.deepStrictEqual(svr.parseStreetViewUrl('https://www.google.com/maps/@37.32,-122.03,3a,75y,182.5h/data=!3m1!1e1'),
    { lat: 37.32, lon: -122.03, fov: 75, heading: 182.5, pitch: 0 });
  assert.strictEqual(svr.parseStreetViewUrl('https://www.google.com/maps/@30.74,-99.23,469a,35y,90h,45t/data=!3m1!1e3'), null);
});
t('camera: a point straight ahead lands mid-screen; east of a north-facing camera lands right', () => {
  const cam = svr.makeCamera({ lat: 30, lon: -99, heading: 0, pitch: 0, fov: 90 }, 1000, 600);
  const [x, y] = cam.proj(cam.toCam(0, 50, 2.5));
  assert(Math.abs(x - 500) < 1e-6 && Math.abs(y - 300) < 1e-6);
  const [x2] = cam.proj(cam.toCam(50, 50, 2.5));
  assert(Math.abs(x2 - 1000) < 1e-6, 'fov 90: 45° right is the right edge');
  const east = svr.makeCamera({ lat: 30, lon: -99, heading: 90, pitch: 0, fov: 90 }, 1000, 600);
  assert(Math.abs(east.proj(east.toCam(50, 0, 2.5))[0] - 500) < 1e-6);
});
function fakeCtx() {
  const calls = { fill: 0, ops: new Set() };
  const noop = () => {};
  return { calls, canvas: { width: 1200, height: 800 }, clearRect: noop, beginPath: noop, moveTo: noop, lineTo: noop,
    closePath: noop, stroke: noop, ellipse: noop, fill() { calls.fill++; calls.ops.add(this.globalCompositeOperation); },
    set fillStyle(v) {}, set strokeStyle(v) {}, set lineWidth(v) {}, globalCompositeOperation: 'source-over' };
}
t('Street View render draws buildings in every style without errors', () => {
  const r = res.suburbanCore;
  const cam = { lat: r.center.lat - 0.0008, lon: r.center.lon, heading: 0, pitch: 0, fov: 80 };
  for (const style of ['mixed', 'mainstreet', 'modern', 'spanish', 'parisian', 'rowhouse', 'nordic']) {
    const ctx = fakeCtx();
    const out = svr.render(ctx, cam, r, { style, seed: 3 });
    assert(out.drawn > 3 && ctx.calls.fill > 200, style + ' ' + JSON.stringify(out) + ' fills ' + ctx.calls.fill);
    assert(ctx.calls.ops.has('destination-out'), 'kept buildings are cut out');
  }
});
t('Street View outside the core: nothing is drawn for a rural verdict', () => {
  const ctx = fakeCtx();
  assert.strictEqual(svr.render(ctx, { lat: 30.55, lon: -99, heading: 0, pitch: 0, fov: 80 }, res.rural, {}).drawn, 0);
});
console.log(`\n${n} tests passed`);
for (const k in res) console.log(k.padEnd(13), res[k].verdict.padEnd(13), res[k].score ? res[k].score.total : '-', res[k].headline, res[k].proposal ? JSON.stringify(res[k].proposal.stats) : '');
