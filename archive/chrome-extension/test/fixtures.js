/* Synthetic Overpass responses for three kinds of places (no network needed). */
const geo = require('../src/geo.js');
let nextId = 1;
const id = () => nextId++;

function maker(lat0, lon0) {
  const L = geo.makeLocal(lat0, lon0);
  const els = [];
  const g = (x, y) => L.toLatLon(x, y);
  const rect = (x, y, w, h) => { const r = [g(x, y), g(x + w, y), g(x + w, y + h), g(x, y + h), g(x, y)]; return r; };
  return {
    els,
    node(x, y, tags) { const p = g(x, y); els.push({ type: 'node', id: id(), lat: p.lat, lon: p.lon, tags }); },
    building(x, y, w, h, tags) { els.push({ type: 'way', id: id(), tags: Object.assign({ building: 'yes' }, tags), geometry: rect(x, y, w, h), nodes: [1, 2, 3, 4, 1] }); },
    parking(x, y, w, h) { els.push({ type: 'way', id: id(), tags: { amenity: 'parking' }, geometry: rect(x, y, w, h), nodes: [1, 2, 3, 4, 1] }); },
    // Streets on a grid share node ids at crossings so intersections can be counted.
    street(points, highway, name) {
      els.push({ type: 'way', id: id(), tags: { highway, name }, geometry: points.map(([x, y]) => g(x, y)),
        nodes: points.map(([x, y]) => 1e6 + Math.round(x + 5000) * 10000 + Math.round(y + 5000)) });
    },
    // a street with extra tags (oneway, lanes), sharing node ids with the grid streets like street() does
    streetT(points, tags) {
      els.push({ type: 'way', id: id(), tags, geometry: points.map(([x, y]) => g(x, y)),
        nodes: points.map(([x, y]) => 1e6 + Math.round(x + 5000) * 10000 + Math.round(y + 5000)) });
    },
    way(points, tags) { els.push({ type: 'way', id: id(), tags, geometry: points.map(([x, y]) => g(x, y)), nodes: points.map(() => id()) }); },
    country(code) { els.push({ type: 'area', id: id(), tags: { 'ISO3166-1': code, admin_level: '2' } }); },
    done() { return { elements: els }; },
  };
}

function grid(m, half, step, mainY, mainName) {
  for (let v = -half; v <= half; v += step) {
    const pts = []; for (let u = -half; u <= half; u += step) pts.push([v, u]);
    m.street(pts, 'residential', 'N' + v);
    const pts2 = []; for (let u = -half; u <= half; u += step) pts2.push([u, v]);
    m.street(pts2, v === mainY ? 'secondary' : 'residential', v === mainY ? mainName : 'E' + v);
  }
}

/** Small Texas-hill-country-style town: courthouse square, ~30 shops, 1–2 story buildings, place=town pop 2100. */
function smallTown() {
  const m = maker(30.7488, -99.2306);
  m.country('US');
  m.node(20, 10, { place: 'town', name: 'Smallville', population: '2100' });
  grid(m, 800, 100, 0, 'Main Street');
  m.building(-40, -40, 80, 80, { amenity: 'courthouse', name: 'County Courthouse', historic: 'yes' });
  for (let i = 0; i < 30; i++) { const x = -250 + i * 17, y = i % 2 ? 12 : -30; m.building(x, y, 14, 18, { building: 'retail', shop: 'gift' }); m.node(x + 7, y + 9, { shop: 'clothes' }); }
  m.node(60, 60, { amenity: 'restaurant' }); m.node(-60, 60, { amenity: 'bank' }); m.node(0, 120, { amenity: 'place_of_worship' });
  m.parking(120, 40, 60, 40); m.parking(-180, 40, 50, 50); m.parking(230, -80, 70, 50);
  for (let x = -700; x <= 700; x += 50) for (let y = -700; y <= 700; y += 50) {
    if (Math.abs(x) < 300 && Math.abs(y) < 100) continue;
    if ((x + y) % 100 === 0) m.building(x + 10, y + 10, 15, 12, { building: 'house' });
  }
  // A big supermarket in the core
  m.building(150, -150, 60, 40, { building: 'supermarket', shop: 'supermarket' });
  return m.done();
}

/** smallTown plus a park with footpaths, a playground and a sports field just outside the core. */
function parkTown() {
  const d = smallTown(), m = maker(30.7488, -99.2306);
  const sq = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  m.way(sq(208, 208, 184, 84), { leisure: 'park', name: 'Town Park' });
  m.way([[210, 212], [300, 250], [390, 288]], { highway: 'footway' });
  m.way([[300, 210], [300, 250], [300, 290]], { highway: 'footway' });
  m.way(sq(330, 215, 25, 25), { leisure: 'playground' });
  m.way(sq(208, 308, 90, 60), { leisure: 'pitch', sport: 'soccer' });
  d.elements.push(...m.els);
  return d;
}

/** Cupertino-style suburban core: arterials, strip malls with big parking lots, offices, many shops. */
function suburbanCore(divided) {
  const m = maker(37.3230, -122.0322);
  m.country('US');
  m.node(-300, 200, { place: 'city', name: 'Suburbia', population: '60000' });
  if (!divided) m.street([[-1000, 0], [0, 0], [1000, 0]], 'primary', 'Big Creek Boulevard');
  else { // like Stevens Creek Blvd: each direction its own one-way way, 18 m apart, eastbound on the south side
    m.streetT([[-1000, -9], [0, -9], [1000, -9]], { highway: 'primary', name: 'Big Creek Boulevard', oneway: 'yes', lanes: '3' });
    m.streetT([[1000, 9], [0, 9], [-1000, 9]], { highway: 'primary', name: 'Big Creek Boulevard', oneway: 'yes', lanes: '3' });
  }
  if (divided) m.street([[0, -1000], [0, -9], [0, 9], [0, 1000]], 'primary', 'De Anza Boulevard');
  else m.street([[0, -1000], [0, 0], [0, 1000]], 'primary', 'De Anza Boulevard');
  for (let v = -900; v <= 900; v += 200) if (v) {
    m.street([[v, 150], [v, 900 * Math.sign(v)]], 'residential', 'Cul ' + v);
  }
  for (let i = 0; i < 80; i++) { const a = i * 0.3, r = 80 + (i % 10) * 25; m.node(Math.cos(a) * r, Math.sin(a) * r, { shop: 'yes' }); }
  for (let i = 0; i < 20; i++) m.node(-200 + i * 20, -60, { amenity: 'restaurant' });
  m.building(40, 40, 120, 70, { building: 'retail', shop: 'department_store' });
  m.parking(40, 120, 200, 120);
  m.parking(-260, -260, 180, 150);
  m.building(-260, -100, 90, 30, { building: 'retail' });
  m.building(150, -200, 80, 60, { building: 'office', 'building:levels': '2' });
  for (let x = -900; x <= 900; x += 40) for (let y = 160; y <= 900; y += 40) m.building(x + 5, y + 5, 18, 14, { building: 'house' });
  for (let x = -900; x <= 900; x += 40) for (let y = -900; y <= -400; y += 40) m.building(x + 5, y + 5, 18, 14, { building: 'house' });
  return m.done();
}

/** Brooklyn-style: 80 x 200 m blocks, a commercial avenue, 3-5 story rowhouses and walk-ups filling most of each block. */
function denseCity() {
  const m = maker(40.6782, -73.9442);
  m.country('US');
  m.node(30, 20, { place: 'suburb', name: 'Brownstone Heights' });
  const ys = [], xs = []; for (let y = -1000; y <= 1000; y += 80) ys.push(y); for (let x = -800; x <= 800; x += 200) xs.push(x);
  for (const x of xs) m.street(ys.map((y) => [x, y]), x === 0 ? 'secondary' : 'residential', x === 0 ? 'Nostrand Avenue' : 'St ' + x);
  for (const y of ys) m.street(xs.map((x) => [x, y]), y === 0 ? 'secondary' : 'residential', y === 0 ? 'Atlantic Avenue' : 'Pl ' + y);
  for (const bx of xs.slice(0, -1)) for (const by of ys.slice(0, -1)) {
    for (const [y0, y1] of [[by + 11.5, by + 39.5], [by + 40.5, by + 68.5]]) for (let x = bx + 11.5; x < bx + 182; x += 6.5) {
      const lv = 3 + ((Math.round(x) * 7 + by) >>> 0) % 3;
      m.building(x, y0, 6.3, y1 - y0, { building: lv > 3 ? 'apartments' : 'house', 'building:levels': String(lv) });
      if ((Math.abs(x) < 25 || Math.abs(by) < 90) && Math.round(x) % 3 === 0) m.node(x + 3, y0, { shop: 'convenience' });
    }
  }
  for (let i = 0; i < 40; i++) m.node(-150 + i * 8, 4, { amenity: i % 2 ? 'restaurant' : 'cafe' });
  return m.done();
}

/** Farmland: a county road, a handful of farmhouses and barns. */
function rural() {
  const m = maker(30.55, -99.0);
  m.country('US');
  m.node(3500, 0, { place: 'hamlet', name: 'Crossing' });
  m.street([[-1000, 0], [1000, 0]], 'tertiary', 'County Road 101');
  m.street([[300, 0], [300, 900]], 'unclassified', 'Ranch Rd');
  for (let i = 0; i < 6; i++) { m.building(-800 + i * 300, 60, 15, 12, { building: 'house' }); m.building(-780 + i * 300, 100, 30, 20, { building: 'barn' }); }
  return m.done();
}

/** Same small town but in France: should be out of scope. */
function europe() {
  const d = smallTown();
  d.elements = d.elements.filter((e) => e.type !== 'area');
  d.elements.push({ type: 'area', id: 999999, tags: { 'ISO3166-1': 'FR', admin_level: '2' } });
  return d;
}

const boulevard = () => suburbanCore(true);
module.exports = { parkTown, smallTown, suburbanCore, boulevard, rural, europe, denseCity,
  views: { smallTown: { lat: 30.7488, lon: -99.2306 }, suburbanCore: { lat: 37.3230, lon: -122.0322 }, boulevard: { lat: 37.3230, lon: -122.0322 },
    rural: { lat: 30.55, lon: -99.0 }, denseCity: { lat: 40.6782, lon: -73.9442 }, europe: { lat: 30.7488, lon: -99.2306 } } };
