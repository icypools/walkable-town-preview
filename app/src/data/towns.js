// Finds a town or neighborhood by name without asking any server. The list ships with the app.
const STATES =
  'Alabama AL,Alaska AK,Arizona AZ,Arkansas AR,California CA,Colorado CO,Connecticut CT,Delaware DE,District of Columbia DC,Florida FL,Georgia GA,Hawaii HI,Idaho ID,Illinois IL,Indiana IN,Iowa IA,Kansas KS,Kentucky KY,Louisiana LA,Maine ME,Maryland MD,Massachusetts MA,Michigan MI,Minnesota MN,Mississippi MS,Missouri MO,Montana MT,Nebraska NE,Nevada NV,New Hampshire NH,New Jersey NJ,New Mexico NM,New York NY,North Carolina NC,North Dakota ND,Ohio OH,Oklahoma OK,Oregon OR,Pennsylvania PA,Rhode Island RI,South Carolina SC,South Dakota SD,Tennessee TN,Texas TX,Utah UT,Vermont VT,Virginia VA,Washington WA,West Virginia WV,Wisconsin WI,Wyoming WY,Alberta AB,British Columbia BC,Manitoba MB,New Brunswick NB,Newfoundland and Labrador NL,Nova Scotia NS,Ontario ON,Prince Edward Island PE,Quebec QC,Saskatchewan SK,Yukon YT,Northwest Territories NT,Nunavut NU';
export const plain = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/[-\s]+/g, ' ')
    .replace(/^(st|ste|mt|ft) /, (m, a) => ({ st: 'saint ', ste: 'sainte ', mt: 'mount ', ft: 'fort ' })[a])
    .trim();
const CODE = new Map(
  STATES.split(',').flatMap((s) => {
    const c = s.slice(-2);
    return [
      [plain(s.slice(0, -3)), c],
      [c.toLowerCase(), c],
    ];
  }),
);
/** The two-letter code for a state or province name. */
export const stateCode = (s) => CODE.get(plain(s || '')) || '';

let list;
export function parseTowns(text) {
  return text.split('\n').map((l) => {
    const [name, st, pop, lat, lon] = l.split('|');
    return { name, st, pop: +pop, lat: +lat, lon: +lon, key: plain(name) };
  });
}
export async function loadTowns(base) {
  return (list ||= fetch(`${base}towns.txt`)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error('no town list'))))
    .then(parseTowns)
    .catch((e) => {
      list = null;
      throw e;
    }));
}
/** Best matches, biggest places first: "mason tx", "Mason, Texas" and "maso" all find Mason, TX. */
export function findTowns(towns, q, max = 6) {
  const words = plain(q.replace(/,/g, ' ').replace(/\b(usa|united states|canada)\b/gi, ''))
      .split(' ')
      .filter(Boolean),
    tries = [[words.join(' '), '']];
  for (const n of [1, 2, 3, 4]) {
    const st = words.length > n && CODE.get(words.slice(-n).join(' '));
    if (st) tries.push([words.slice(0, -n).join(' '), st]);
  }
  if (!words.length || words.join('').length < 2) return [];
  const out = [];
  for (const t of towns)
    for (const [name, st] of tries) {
      if (st && t.st !== st) continue;
      const s = t.key === name ? 3 : t.key.startsWith(name) ? 1 : 0;
      if (s) {
        out.push({ t, s: s * 1e9 + (st ? 5e8 : 0) + t.pop });
        break;
      }
    }
  const seen = new Set();
  return out
    .sort((a, b) => b.s - a.s)
    .map(({ t, s }) => ({ name: `${t.name}, ${t.st}`, lat: t.lat, lon: t.lon, exact: s >= 3e9 }))
    .filter((t) => !seen.has(t.name) && seen.add(t.name))
    .slice(0, max);
}
