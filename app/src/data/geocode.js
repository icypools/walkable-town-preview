// Finds a place from an address, coordinates, or a pasted Google Maps link. US and Canada first.
import { stateCode } from './towns.js';
export function parseSpot(q) {
  const m =
    /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(q) || /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(q) || /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q);
  return m && Math.abs(+m[1]) < 85 ? { lat: +m[1], lon: +m[2], name: 'Your spot' } : null;
}
/** "Main Street, Mason, Mason County, Texas, 76856, United States" becomes "Main Street, Mason, TX". */
export function brief(full) {
  const w = full.split(',').map((s) => s.trim()),
    i = w.findIndex((s, k) => k > 0 && stateCode(s));
  if (i < 0) return w.slice(0, 2).join(', ');
  const before = w.slice(0, i).filter((s) => !/county|parish|township|region|municipality/i.test(s)),
    head = /^\d+[a-z]?$/i.test(before[0] || '') && before[1] ? [before[0] + ' ' + before[1], ...before.slice(2)] : before;
  return [...new Set([head[0] || w[0], ...(head.length > 1 ? [head[head.length - 1]] : [])]), stateCode(w[i])].join(', ');
}
export async function geocode(q) {
  const s = parseSpot(q);
  if (s) return [s];
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=us,ca&q=' + encodeURIComponent(q));
    if (r.ok) {
      const j = await r.json();
      if (j.length) return j.map((p) => ({ lat: +p.lat, lon: +p.lon, name: brief(p.display_name), full: p.display_name }));
    }
  } catch {}
  const r = await fetch('https://photon.komoot.io/api/?limit=8&lang=en&q=' + encodeURIComponent(q)),
    j = await r.json();
  return j.features
    .filter((f) => ['US', 'CA'].includes(f.properties.countrycode))
    .map((f) => ({
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
      name: [f.properties.name, f.properties.city, f.properties.state].filter(Boolean).join(', '),
    }));
}
