// Downloads real OpenStreetMap data (the same Overpass query the extension uses) for test places, so the
// see-through check can run on real towns:  node test/fetch-osm.js   ->  test/osm/<place>.json
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf8');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(src.slice(0, src.indexOf('const sleep')) + '\nthis.buildQuery = buildQuery; this.ENDPOINTS = ENDPOINTS;', ctx);
const PLACES = {
  sunset: [37.7637, -122.4807],    // Irving St, Sunset District, San Francisco
  mason: [30.7488, -99.2306],      // Mason, TX courthouse square
  cupertino: [37.3230, -122.0322], // Cupertino, CA
  bayside: [40.7630, -73.7695],    // Bell Blvd, Bayside, Queens
};
const R = 450;
(async () => {
  fs.mkdirSync(path.join(__dirname, 'osm'), { recursive: true });
  for (const [name, [lat, lon]] of Object.entries(PLACES)) {
    const f = path.join(__dirname, 'osm', name + '.json');
    if (fs.existsSync(f)) { console.log(name, 'cached'); continue; }
    let ok = false;
    for (const url of ctx.ENDPOINTS) {
      try {
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(ctx.buildQuery(lat, lon, R + 300)), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(90000) });
        const txt = await res.text();
        if (!res.ok || txt[0] !== '{') throw new Error('HTTP ' + res.status);
        fs.writeFileSync(f, txt); console.log(name, 'ok from', url, Math.round(txt.length / 1024), 'KB'); ok = true; break;
      } catch (e) { console.log(name, url, 'failed:', e.message); }
    }
    if (!ok) console.log(name, 'NO DATA');
  }
  console.log('views:', JSON.stringify(Object.fromEntries(Object.entries(PLACES).map(([k, v]) => [k, v.join(',')]))));
})();
