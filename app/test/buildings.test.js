// Builds every style without a screen: walls must face outward, parts must exist, and neighbours must differ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlace } from '../src/plan/check.js';
import { buildPlans } from '../src/plan/plan.js';
import { STYLES } from '../src/plan/styles.js';
import { centroid, dist } from '../src/data/geo.js';
import { flatTerrain } from '../src/data/terrain.js';
import { Surfaces } from '../src/render/surface.js';
import { buildBuildings } from '../src/render/buildings.js';

const glb = readFileSync(new URL('../public/kit/kit.glb', import.meta.url)),
  json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()),
  parts = new Set(json.nodes.map((n) => n.name)),
  place = JSON.parse(readFileSync(new URL('../public/examples/mason.json', import.meta.url)));
for (const b of place.buildings) b.c = centroid(b.pts);
const view = checkPlace(place);

function build(style) {
  const { plan } = buildPlans(place, view, { style }),
    S = new Surfaces(),
    used = {},
    bad = [];
  const turned = (P, n) => {
    const [a, b, c] = P,
      e = [b[0] - a[0], b[1] - a[1], -(b[2] - a[2])],
      f = [c[0] - a[0], c[1] - a[1], -(c[2] - a[2])],
      N = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]],
      l = Math.hypot(...N);
    return l > 1e-3 && (N[0] * n[0] + N[1] * n[1] - N[2] * n[2]) / l < 0.3;
  };
  for (const k of ['quad', 'tri']) {
    const f = S[k].bind(S);
    S[k] = (c, P, n, ...o) => {
      if (P.flat().some((v) => !Number.isFinite(v)) || turned(P, n)) bad.push([k, new Error().stack.split('\n').slice(2, 4).join(' < '), JSON.stringify(P)]);
      f(c, P, n, ...o);
    };
  }
  const kit = {
    put(t, x, y, h, a, o = {}) {
      used[t] = (used[t] || 0) + 1;
      assert.ok(parts.has(t) || /tree|bush/.test(t), `part ${t} is missing from kit.glb`);
      assert.ok([x, y, h, a ?? 0, o.sx ?? 1, o.sy ?? 1].every(Number.isFinite), `${t} has a bad position`);
      assert.ok((o.sx ?? 1) > 0 && (o.sy ?? 1) > 0, `${t} is inside out`);
    },
  };
  buildBuildings(plan.buildings, plan.streets, flatTerrain(), S, kit, []);
  return { plan, used, bad };
}

const seen = {};
for (const style of Object.keys(STYLES))
  test(`${style} builds with outward walls and varied neighbours`, () => {
    const { plan, used, bad } = build(style),
      list = plan.buildings.filter((b) => !b.existing && b.look && b.use === 'mixed');
    seen[style] = used;
    assert.equal(bad.length, 0, `${bad.length} faces point the wrong way, first: ${bad[0]}`);
    let same = 0,
      pairs = 0;
    for (const a of list) {
      const n = list.filter((b) => b !== a).sort((p, q) => dist(p.c, a.c) - dist(q.c, a.c))[0];
      if (!n || dist(n.c, a.c) > 24) continue;
      pairs++;
      if (n.look === a.look) same++;
    }
    assert.ok(same / pairs < 0.1, `${same} of ${pairs} neighbours share a design`);
    assert.ok(new Set(list.map((b) => b.look)).size >= 4, 'at least four designs are used');
  });

test('styles do not share the parts that give them their character', () => {
  const only = {
    spanish: 'shop_arch',
    chicago: 'shop_pier',
    federal: 'shop_pane',
    loft: 'shop_grid',
    texas: 'gallery',
    parisian: 'balcony_run',
    modern: 'balcony_glass',
  };
  for (const [s, part] of Object.entries(only)) for (const [o, used] of Object.entries(seen)) assert.equal(!!used[part], o === s, `${part} in ${o}`);
});
