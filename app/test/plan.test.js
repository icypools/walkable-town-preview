// Checks the plan itself on five real places and one patch of open countryside.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EXAMPLES } from '../src/examples.js';
import { checkPlace } from '../src/plan/check.js';
import { buildPlans } from '../src/plan/plan.js';
import { STYLES, STYLE_LIST } from '../src/plan/styles.js';
import { centroid, dist, inPoly, area, lineDist } from '../src/data/geo.js';
import { parseSpot } from '../src/data/geocode.js';

const load = (id) => {
  const d = JSON.parse(fs.readFileSync(new URL(`../public/examples/${id}.json`, import.meta.url)));
  for (const b of d.buildings) b.c = centroid(b.pts);
  return d;
};

for (const { id } of EXAMPLES)
  test(id, async (t) => {
    const d = load(id),
      v = checkPlace(d),
      { plan, today, c, R } = buildPlans(d, v, { seed: 1 });
    for (const b of [...plan.buildings, ...today.buildings]) b.c = centroid(b.pts);
    await t.test('qualifies and adds homes, shops and trees', () => {
      assert.ok(v.ok);
      const s = plan.stats;
      assert.ok(s.homes > s.homesNow, `${s.homes} vs ${s.homesNow}`);
      assert.ok(s.shops > 40);
      assert.ok(s.trees > 200);
      assert.ok(s.square);
    });
    await t.test('stays between 1 and 6 stories', () => {
      for (const b of plan.buildings) if (!b.existing) assert.ok(b.stories >= 1 && b.stories <= v.max, `${b.stories}`);
    });
    await t.test('new buildings stay in the core and off the streets', () => {
      let bad = 0;
      const fresh = plan.buildings.filter((b) => !b.existing);
      for (const b of fresh) {
        assert.ok(dist(b.c, c) < R + 40);
        for (const s of plan.streets) if (s.cls !== 'service' && lineDist(b.c, s.pts) < s.half) bad++;
      }
      assert.equal(bad, 0);
    });
    await t.test('new buildings do not stand inside each other', () => {
      const fresh = plan.buildings.filter((b) => !b.existing);
      let bad = 0;
      for (const a of fresh) for (const b of fresh) if (a !== b && dist(a.c, b.c) < 40 && inPoly(a.c, b.pts)) bad++;
      assert.equal(bad, 0);
    });
    await t.test('mixes building types and street designs', () => {
      assert.ok(Object.values(plan.stats.counts).filter((n) => n > 0).length >= 4);
      assert.ok(new Set(plan.streets.filter((s) => s.core).map((s) => s.kind + (s.variant || ''))).size >= 3);
    });
    await t.test('same place and seed give the same plan', () => {
      const again = buildPlans(load(id), v, { seed: 1 }).plan;
      assert.deepEqual(again.stats, plan.stats);
      assert.equal(again.trees.length, plan.trees.length);
    });
    await t.test('today keeps every real building in view', () => {
      const real = d.buildings.filter((b) => b.area > 20 && dist(b.c, c) < R).length,
        shown = today.buildings.filter((b) => dist(b.c, c) < R).length;
      assert.ok(shown > real * 0.9, `${shown} of ${real}`);
    });
  });

test('amount of change really changes the plan', () => {
  const d = load('ricevillage'),
    v = checkPlace(d),
    homes = [1, 2, 3].map((density) => buildPlans(load('ricevillage'), v, { density }).plan.stats.homes);
  assert.ok(homes[0] < homes[1] && homes[1] < homes[2], homes.join());
  assert.ok(d);
});
test('every architecture style builds', () => {
  const v = checkPlace(load('mason'));
  for (const [style] of STYLE_LIST) {
    const b = buildPlans(load('mason'), v, { style }).plan.buildings.filter((x) => !x.existing);
    assert.ok(b.length > 50);
    for (const x of b) assert.ok(STYLES[x.style], `${x.style}`);
  }
});
test('countryside is left alone', () => {
  const v = checkPlace({ buildings: [], streets: [], pois: [], place: null });
  assert.equal(v.ok, false);
  assert.match(v.reason, /countryside/);
});
test('reads coordinates and Google Maps links', () => {
  assert.deepEqual(parseSpot('30.7488, -99.2303').lat, 30.7488);
  const g = parseSpot('https://www.google.com/maps/place/Mason,+TX/@30.7487,-99.2314,16z/data=x');
  assert.equal(g.lon, -99.2314);
  assert.equal(parseSpot('Mason, Texas'), null);
  assert.ok(
    area([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
    ]) === 2,
  );
});
test('medians are clean, planted and sometimes carry the bike path', async () => {
  const K = await import('../src/plan/clip.js');
  const d = load('cupertino'),
    v = checkPlace(d),
    { plan, today } = buildPlans(d, v);
  for (const p of [plan, today]) {
    // points down the middle of every median must be planted, never paved with sidewalk
    const mid = plan.medians.flatMap((m) => m.pts.filter((q) => q.w > 5 && plan.streets.every((s) => (s.oneway && s.mate) || lineDist(q, s.pts) > s.half + 3)));
    assert.ok(mid.length > 100);
    const walk = K.fromC(p.walk);
    const paved = mid.filter((q) => walk.reduce((n, r) => n + (inPoly(q, r) ? 1 : 0), 0) % 2);
    assert.ok(paved.length < mid.length * 0.02, `${p.mode}: ${paved.length} of ${mid.length} median points are paved`);
  }
  const bike = plan.medians.filter((m) => m.bike),
    plain = plan.medians.filter((m) => m.core && !m.bike);
  assert.ok(bike.length && plain.length, 'some avenues have the bike path in the median, others do not');
  assert.ok(
    plan.streets.some((s) => s.pockets?.length && !s.bands.length),
    'its kerb lane became parking',
  );
});
test('Gentle, Balanced and Bold are far apart', () => {
  for (const { id } of EXAMPLES) {
    const d = load(id),
      v = checkPlace(d),
      [a, b, c] = [1, 2, 3].map((density) => {
        const { plan } = buildPlans(load(id), v, { density }),
          n = plan.buildings.filter((x) => !x.existing);
        return { max: Math.max(...n.map((x) => x.stories)), floors: n.reduce((s, x) => s + area(x.pts) * x.stories, 0), kept: plan.stats.kept };
      });
    assert.ok(a.max <= 3 && b.max > 3 && c.max === 6, `${id} ${a.max} ${b.max} ${c.max}`);
    assert.ok(b.floors > a.floors * 2 && c.floors > b.floors * 1.5, `${id} floors`);
    assert.ok(a.kept > b.kept * 1.5 && b.kept > c.kept, `${id} kept ${a.kept} ${b.kept} ${c.kept}`);
    assert.ok(d);
  }
});
test('towns are found by name, state and spelling without a server', async () => {
  const { parseTowns, findTowns } = await import('../src/data/towns.js'),
    { brief } = await import('../src/data/geocode.js'),
    t = parseTowns(fs.readFileSync(new URL('../public/towns.txt', import.meta.url), 'utf8')),
    first = (q) => findTowns(t, q)[0]?.name;
  assert.equal(first('Mason, Texas'), 'Mason, TX');
  assert.equal(first('bayside ny'), 'Bayside, NY');
  assert.equal(first('St Louis'), 'St. Louis, MO');
  assert.equal(first('montreal quebec'), 'Montréal, QC');
  assert.equal(first('new york'), 'New York City, NY');
  assert.ok(findTowns(t, 'mason').filter((m) => m.exact).length > 3, 'every Mason is offered');
  assert.deepEqual(findTowns(t, 'zzzqqq'), []);
  assert.equal(brief('123, Main Street, Fredericksburg, Gillespie County, Texas, 78624, United States'), '123 Main Street, Fredericksburg, TX');
});
test('people housed follow the homes, and kept buildings keep their mapped height and names', () => {
  for (const { id } of EXAMPLES) {
    const d = load(id),
      { plan, today } = buildPlans(d, checkPlace(d)),
      s = plan.stats;
    assert.ok(s.people > s.peopleNow, `${id} houses more people`);
    for (const [p, h] of [
      [s.people, s.homes],
      [s.peopleNow, s.homesNow],
    ])
      assert.ok(p / h > 1.5 && p / h < 3, `${id}: ${p} people in ${h} homes`);
    assert.ok(
      today.buildings.some((b) => b.names.length),
      `${id} has named shops`,
    );
    const now = new Map(today.buildings.map((b) => [b.id, b]));
    for (const b of plan.buildings.filter((x) => x.existing)) {
      const o = now.get(b.id);
      assert.ok(o && o.stories === b.stories && o.height === b.height && o.name === b.name, 'a kept building is the same in both versions');
    }
  }
});
