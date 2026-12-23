// Is this a place where a walkable core makes sense, and how big should it be?
import { dist } from '../data/geo.js';
const SKIP = /home_service|corporate|technical|manufactur|supplier|distribut|storage|real_estate|building_or_construction|professional_service|media_service/;
const DRIVE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street']);
export function checkPlace(d) {
  const pois = d.pois.filter((p) => !SKIP.test(p.cat)),
    at = (c, r) => pois.filter((p) => dist(p, c) < r).length;
  // Slide the centre toward the busiest spot nearby, but never far from where the person pointed.
  let c = { x: 0, y: 0 },
    best = -1;
  for (let x = -240; x <= 240; x += 40)
    for (let y = -240; y <= 240; y += 40) {
      const r = Math.hypot(x, y);
      if (r > 240) continue;
      const s = at({ x, y }, 170) * (1 - r / 700);
      if (s > best + 0.5) {
        best = s;
        c = { x, y };
      }
    }
  if (best < 12) c = { x: 0, y: 0 };
  const near = d.buildings.filter((b) => b.area > 35 && dist(b.c, c) < 450),
    n = near.length,
    shops = at(c, 450);
  const nodes = new Map();
  for (const s of d.streets)
    if (DRIVE.has(s.cls))
      for (const p of s.pts)
        if (dist(p, c) < 450) {
          const k = Math.round(p.x / 1.5) + ':' + Math.round(p.y / 1.5);
          if (!nodes.has(k)) nodes.set(k, new Set());
          nodes.get(k).add(s.id);
        }
  const cross = [...nodes.values()].filter((v) => v.size > 1).length,
    pop = d.place && d.place.d < 2500 && d.place.population;
  const base = { c, buildings: n, shops, cross };
  if (n < 70 || cross < 12)
    return {
      ok: false,
      ...base,
      reason:
        n < 15
          ? 'This is open countryside. Walkable density belongs in towns and suburbs, so this spot is left as it is.'
          : 'This is a rural or very spread-out area. The plan only applies to town centers and suburban cores.',
    };
  if (shops < 6 && n < 220) return { ok: false, ...base, reason: 'There is too little here to grow a walkable center from. Try the middle of town.' };
  if (shops >= 90 && !(pop && pop < 12000)) return { ok: true, ...base, tier: 'large', label: n > 480 ? 'City neighborhood' : 'Suburban core', max: 6, R: 330 };
  if (shops >= 35 && !(pop && pop < 8000)) return { ok: true, ...base, tier: 'medium', label: 'Town center', max: 5, R: 290 };
  if (shops >= 12) return { ok: true, ...base, tier: 'small', label: 'Small-town main street', max: 4, R: 220 };
  return { ok: true, ...base, tier: 'homes', label: 'Residential neighborhood', max: 4, R: 230 };
}
