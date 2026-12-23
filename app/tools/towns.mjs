// Makes public/towns.txt, the list behind the "find a town" box: every US and Canadian place of about 1,000 people or more.
// Source: GeoNames (CC BY 4.0), from the npm package all-the-cities.   node tools/towns.mjs <path to cities.pbf>
import fs from 'node:fs';
import { PbfReader } from 'pbf';
const CA = { '01': 'AB', '02': 'BC', '03': 'MB', '04': 'NB', '05': 'NL', '07': 'NS', '08': 'ON', '09': 'PE', 10: 'QC', 11: 'SK', 12: 'YT', 13: 'NT', 14: 'NU' };
const p = new PbfReader(fs.readFileSync(process.argv[2])),
  out = [];
let lat = 0,
  lon = 0;
const read = (t, c, p) => {
  if (t === 1) p.readSVarint();
  else if (t === 2) c.name = p.readString();
  else if (t === 3) c.country = p.readString();
  else if (t >= 4 && t <= 7) p.readString();
  else if (t === 8) c.admin = p.readString();
  else if (t === 9) c.pop = p.readVarint();
  else if (t === 10) lon += p.readSVarint();
  else if (t === 11) lat += p.readSVarint();
};
while (p.pos < p.length) {
  const c = { pop: 0 };
  p.readMessage(read, c);
  const st = c.country === 'US' ? c.admin : c.country === 'CA' ? CA[c.admin] : null;
  if (st) out.push([c.name, st, c.pop, (lat / 1e5).toFixed(4), (lon / 1e5).toFixed(4)]);
}
out.sort((a, b) => b[2] - a[2]);
fs.writeFileSync('public/towns.txt', out.map((r) => r.join('|')).join('\n'));
console.log(out.length, 'places');
