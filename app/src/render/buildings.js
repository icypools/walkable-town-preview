// Turns each planned (or existing) building into real walls with window openings, and places the Blender parts:
// windows, shopfronts, doors, cornices, bays, stoops, rooftop equipment.
import { dist, lerp, signedArea, centroid, inPoly, minRect, rectPts, rng, Grid, lineDist } from '../data/geo.js';
import { STYLES } from '../plan/styles.js';
import { L, hex } from './materials.js';

const NOM = {
  win_hung: [1.05, 1.75],
  win_six: [1.05, 1.75],
  win_hood: [1.05, 1.85],
  win_french: [1.15, 2.35],
  win_chicago: [2.7, 1.8],
  win_modern: [2, 1.95],
  win_tall: [1, 2.3],
  win_loft: [2.4, 2.25],
  win_shutter: [1.05, 1.75],
  win_balcony: [2.5, 2.4],
  win_small: [0.9, 0.75],
  win_arch: [1.1, 2.1],
  win_archstone: [1.1, 2.1],
  win_juliet: [1.2, 2.35],
};
const SILL = {
  win_french: 0.14,
  win_balcony: 0.06,
  win_tall: 0.42,
  win_loft: 0.72,
  win_modern: 0.72,
  win_small: 1.3,
  win_arch: 0.7,
  win_archstone: 0.75,
  win_juliet: 0.03,
};
const PITCH = {
  win_hung: 2.5,
  win_six: 2.7,
  win_hood: 2.45,
  win_french: 2.35,
  win_chicago: 4.1,
  win_modern: 3.6,
  win_tall: 2.1,
  win_loft: 3.25,
  win_shutter: 3.1,
  win_balcony: 4.1,
  win_small: 2.6,
  win_arch: 3,
  win_archstone: 2.5,
  win_juliet: 3,
};
const NAMES = [
  'BAKERY',
  'Corner Books',
  'CAFÉ LUMEN',
  'Hardware',
  'Noodle House',
  'FLORIST',
  'Barber',
  'Green Grocer',
  'TAQUERIA',
  'Wine & Cheese',
  'Bike Shop',
  'PHARMACY',
  'Tailor',
  'Pizzeria',
  'Yoga',
  'Records',
  'Ice Cream',
  'OPTICIAN',
  'Toys',
  'Deli',
  'Ramen Bar',
  'Ceramics',
  'Pet Supply',
  'STATIONERY',
  'Tea Room',
  'Kitchen Goods',
  'Gallery',
  'BREWPUB',
  'Shoe Repair',
  'Thrift',
  'Butcher',
  'Day Care',
];
export const SIGNS = NAMES.length;
/** One texture with every shop name in white, tinted per sign. */
export function signCanvas(names = NAMES, rows = 16) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = rows * 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 1024, rows * 128);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  const F = [
    '600 74px Georgia, serif',
    '700 70px "Helvetica Neue", Arial, sans-serif',
    'italic 600 78px Georgia, serif',
    '500 72px "Avenir Next", "Segoe UI", sans-serif',
  ];
  names.forEach((n, i) => {
    g.font = F[i % 4];
    const x = (i % 2) * 512 + 256,
      y = Math.floor(i / 2) * 128 + 64,
      w = g.measureText(n).width;
    g.save();
    g.translate(x, y);
    g.scale(Math.min(1, 470 / w), 1);
    g.fillText(n, 0, 4);
    g.restore();
  });
  return c;
}
/** Shopfront parts per style: [window bay, entrance bay, do its piers take the wall colour?] */
const SHOPS = {
  wood: ['shop_window', 'shop_door'],
  modern: ['shop_modern', 'shop_moddoor'],
  arch: ['shop_arch', 'shop_archdoor', true],
  pier: ['shop_pier', 'shop_pierdoor'],
  pane: ['shop_pane', 'shop_panedoor'],
  grid: ['shop_grid', 'shop_griddoor', true],
  iron: ['shop_iron', 'shop_irondoor'],
};
const AWN = ['#7d2b25', '#28483a', '#2c3e57', '#8a6a2f', '#5b2f45', '#3c3c3c', '#a34a28', '#476a6f'].map(hex);

export function buildBuildings(list, streets, terrain, S, kit, signs) {
  const g = new Grid(30);
  for (const b of list) {
    b.c = centroid(b.pts);
    g.add(b, b.c, 16);
  }
  const sg = new Grid(30);
  for (const s of streets)
    if (s.cls !== 'service')
      for (const p of s.pts.flatMap((q, i) => (i ? [0, 0.25, 0.5, 0.75, 1].map((t) => lerp(s.pts[i - 1], q, t)) : [q]))) sg.add(s, p, 16);
  const nearStreet = (p, m) => {
    for (const s of sg.near(p, m)) if (lineDist(p, s.pts) < s.half + m) return s;
    return null;
  };
  // ground level and roof height first, so neighbours know how much of a shared wall shows
  const rows = new Map();
  for (const b of list) prepare(b, terrain, nearStreet, g, rows);
  const ctx = { g, S, kit, signs, nearStreet, terrain };
  for (const b of list) {
    if (b.pts.length < 3) continue;
    if (b.use === 'house' || b.use === 'duplex') house(b, ctx);
    else block(b, ctx);
  }
}

/** Wall colour and material written in the map, if someone recorded them. */
const LAYER = {
  brick: 'brick_white',
  stone: 'limestone',
  limestone: 'limestone',
  sandstone: 'limestone',
  wood: 'clapboard',
  plaster: 'stucco',
  stucco: 'stucco',
  concrete: 'panel',
  metal: 'panel',
  glass: 'panel',
};
const BARE = {
  brick: ['brick_red', '#a05a45', 0.4],
  stone: ['limestone', '#d2c3a2', 0.5],
  limestone: ['limestone', '#d8caaa', 0.5],
  sandstone: ['limestone', '#c9a878', 0.6],
  wood: ['clapboard', '#d9d3c4', 1],
  concrete: ['panel', '#c4c0b8', 0.8],
  glass: ['panel', '#8ea0a8', 0.9],
  metal: ['panel', '#a9adae', 0.9],
};
const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
function tagged(b) {
  if (isHex(b.color)) return [LAYER[b.mat] || 'stucco', b.color, 0.9];
  return BARE[b.mat];
}
const BRICK_TOWNS = /^(IL|NY|NJ|MA|PA|MD|DC|OH|WI|MI|MN|MO|CT|RI|VA|DE|QC|ON)$/,
  STUCCO_TOWNS = /^(CA|AZ|NM|NV|FL|HI)$/;
const localHouse = (b) => (STUCCO_TOWNS.test(b.region) ? HOUSE_WALL.filter((w, i) => w[0] === 'stucco' || i < 3) : HOUSE_WALL);
/**
 * How a building that stands today looks: worked out from its use, size, height, region and any recorded colours.
 * Heights are true to the map, so the skyline is the real one.
 */
function real(b) {
  const pick = (l, k = 1) => l[Math.floor(((b.seed * 977 * k) % 1) * l.length)],
    what = `${b.cls} ${b.sub}`,
    old = BRICK_TOWNS.test(b.region),
    warm = STUCCO_TOWNS.test(b.region),
    n = b.stories,
    set = (o) => {
      b.real = o;
      b.wall = o.wall;
      b.win = o.win;
      b.cor = o.cor || 'cor_modern';
      b.gh = o.gh;
      b.fh = o.fh;
    };
  if (b.use === 'house') return;
  if (/church|chapel|cathedral|religious|worship/.test(what) || /\b(church|chapel|cathedral)\b/i.test(b.name)) {
    set({
      wall: old
        ? pick([
            ['brick_brown', '#8f6650', 0.4],
            ['limestone', '#cfc2a4', 0.5],
            ['brick_red', '#9c5a47', 0.35],
          ])
        : pick([
            ['stucco', '#ece4d2', 0.8],
            ['limestone', '#d9ccad', 0.5],
            ['brick_stock', '#c0a079', 0.4],
          ]),
      win: 'win_arch',
      cor: 'cor_corbel',
      gh: 4.6,
      fh: 4,
      roof: 'gable',
      steeple: /church|chapel|cathedral/i.test(what + b.name) && b.area > 220,
    });
  } else if (/courthouse/i.test(b.name) && n < 5) {
    // the county courthouse: stone, a hipped roof and a cupola
    set({
      wall: old ? ['brick_red', '#9f5a45', 0.4] : ['limestone', '#d3c096', 0.5],
      win: 'win_hung',
      cor: 'cor_dentil',
      gh: 4.4,
      fh: 4,
      belt: true,
      roof: 'hip',
      cupola: true,
      stone: ['#ece4d0'],
    });
  } else if (b.use === 'civic' && n < 5) return;
  else if (n >= 6 && !/office|commercial/.test(what)) {
    // apartment towers: older brick ones with hung windows, later slabs with bands and balconies
    const early = old && b.area < 1300 && (b.seed * 31) % 1 < 0.62;
    set(
      early
        ? {
            wall: pick([
              ['brick_brown', '#8a5f49', 0.4],
              ['brick_red', '#a05b46', 0.35],
              ['brick_stock', '#c6a878', 0.4],
              ['limestone', '#d5c8a9', 0.5],
            ]),
            win: 'win_hung',
            cor: 'cor_dentil',
            gh: 4.4,
            fh: 3.2,
            belt: true,
            shop: 'pier',
            stone: ['#ddd2bb'],
          }
        : {
            wall: pick([
              ['panel', '#cdc7bb', 0.85],
              ['brick_stock', '#c4a57a', 0.45],
              ['brick_orange', '#b07a55', 0.45],
              ['panel', '#b9b6ae', 0.85],
              ['brick_brown', '#9a7257', 0.4],
            ]),
            win: 'win_modern',
            gh: 4.2,
            fh: 2.95,
            bands: 0.3,
            balcony: (b.seed * 71) % 1 < 0.55 ? 'line' : null,
            stone: ['#d6d1c5'],
          },
    );
  } else if (n >= 3 && (/office|commercial|hotel/.test(what) || (b.area > 1100 && !/apart|resid/.test(what)))) {
    set({
      wall: pick([
        ['panel', '#d9d5cb', 0.9],
        ['panel', '#8d9499', 0.9],
        ['stucco_smooth', '#dccfb8', 0.9],
        ['brick_brown', '#957059', 0.4],
        ['panel', '#bfae95', 0.9],
      ]),
      win: 'win_modern',
      gh: 4.4,
      fh: 3.8,
      ribbon: /hotel/.test(what) ? 0 : 3.3,
      bands: 0.5,
      stone: pick([['#e2ded5'], ['#c9c3b6'], ['#7c8286']], 3),
    });
  } else if (n >= 3) {
    set(
      old
        ? {
            wall: pick([
              ['brick_red', '#a05844', 0.4],
              ['brick_brown', '#80573f', 0.4],
              ['brick_stock', '#ccb07e', 0.45],
              ['brick_flemish', '#94503f', 0.4],
            ]),
            win: 'win_hung',
            cor: pick(['cor_corbel', 'cor_dentil', 'cor_bracket']),
            gh: 3.7,
            fh: 3.2,
            bays: (b.seed * 41) % 1 < 0.45,
            belt: true,
            shop: 'pier',
            stone: ['#ded3bc'],
          }
        : {
            wall: pick(
              warm
                ? [
                    ['stucco', '#e3d3b5', 0.85],
                    ['stucco', '#d3b48c', 0.85],
                    ['stucco_smooth', '#ece6d8', 0.9],
                  ]
                : [
                    ['stucco', '#d9cbb2', 0.8],
                    ['brick_stock', '#bf9d74', 0.4],
                    ['brick_red', '#a0604b', 0.35],
                    ['panel', '#cfcac0', 0.9],
                  ],
            ),
            win: 'win_modern',
            gh: 3.5,
            fh: 3.05,
            balcony: 'line',
            stone: ['#e6e0d3'],
          },
    );
  } else if (b.shop && b.area < 520) {
    // small storefronts on an older street
    set({
      wall: pick(
        b.region === 'TX' && b.area < 450
          ? [
              ['limestone', '#cdb88e', 0.5],
              ['brick_red', '#a35c46', 0.35],
              ['limestone', '#d9c9a4', 0.5],
              ['brick_stock', '#c2a273', 0.4],
            ]
          : warm
            ? [
                ['stucco', '#e6d8bd', 0.85],
                ['stucco', '#c9b08c', 0.85],
                ['brick_brown', '#93705a', 0.4],
                ['stucco_smooth', '#dcdad2', 0.9],
              ]
            : [
                ['brick_red', '#9d5844', 0.4],
                ['brick_brown', '#856049', 0.4],
                ['brick_stock', '#c4a878', 0.45],
                ['stucco', '#d2c7b2', 0.8],
              ],
      ),
      win: 'win_hung',
      cor: warm ? 'cor_modern' : pick(['cor_corbel', 'cor_dentil', 'cor_modern']),
      gh: 4,
      fh: 3.4,
      par: warm ? null : pick(['step', null, 'false', null]),
      shop: 'wood',
    });
  } else if (b.shop && n === 1) {
    set({
      wall: pick([
        ['stucco', '#d9cdb6', 0.85],
        ['stucco', '#c7ad88', 0.85],
        ['brick_brown', '#937059', 0.4],
        ['stucco_smooth', '#e4e0d6', 0.9],
        ['brick_stock', '#b8976d', 0.4],
      ]),
      win: 'win_modern',
      gh: Math.max(4.2, Math.min(9, b.height || 5)) - 0.8,
      fh: 3.7,
    });
    if (b.area > 1500) b.roofHex = '#dcdad4';
  } else return finish(b);
  finish(b);
}
function finish(b) {
  const o = b.real,
    w = tagged(b);
  if (w) b.wall = w;
  if (isHex(b.roofColor)) b.roofHex = b.roofColor;
  if (!o) return;
  // the mapped height, shared out over the floors
  if (b.height && b.stories > 1) {
    const fh = (b.height - o.gh - 0.9) / (b.stories - 1);
    if (fh > 2.5 && fh < 5) b.fh = fh;
  }
  const four = b.pts.length === 4,
    m = four && minRect(b.pts);
  if (/gabled|hipped|gambrel|half-hipped/.test(b.shape)) o.roof = /hip/.test(b.shape) ? 'hip' : 'gable';
  if (o.roof === 'gable' && (!four || m.hd > 11)) o.roof = o.steeple && m.hd <= 14 ? 'gable' : 'flat';
}
/** A square tower with a pointed roof beside the entrance. */
function steeple(b, X, c) {
  const { S } = X,
    mid = b.look.cupola,
    e = b.E.filter((q) => q.front).sort((p, q) => q.L - p.L)[0] || b.E.slice().sort((p, q) => p.L - q.L)[0],
    w = Math.max(2, Math.min(2.7, e.L * 0.16)),
    s = e.L > 14 ? w + 0.6 : e.L / 2,
    m = mid ? minRect(b.pts).c : { x: e.a.x + e.u.x * s - e.n.x * (w - 0.5), y: e.a.y + e.u.y * s - e.n.y * (w - 0.5) },
    q = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ].map(([i, j]) => ({ x: m.x + e.u.x * w * i + e.n.x * w * j, y: m.y + e.u.y * w * i + e.n.y * w * j })),
    y0 = mid ? b.H - 0.5 : b.low - 1,
    y1 = b.H + (mid ? 7 : b.roof === 'gable' ? 6 : 4.5),
    y2 = y1 + w * (mid ? 1.5 : 3.4),
    T = [...hex('#5a5f5e'), 0.85];
  for (let i = 0; i < 4; i++) {
    const a = q[i],
      z = q[(i + 1) % 4],
      l = dist(a, z),
      n = { x: (z.y - a.y) / l, y: -(z.x - a.x) / l },
      k = Math.hypot(1, w / (y2 - y1));
    S.quad(
      c,
      [
        [a.x, y0, a.y],
        [z.x, y0, z.y],
        [z.x, y1, z.y],
        [a.x, y1, a.y],
      ],
      [n.x, 0, n.y],
      [
        [0, 0],
        [l, 0],
        [l, y1 - y0],
        [0, y1 - y0],
      ],
      b.layer,
      b.tint,
    );
    S.tri(
      c,
      [
        [a.x, y1, a.y],
        [z.x, y1, z.y],
        [m.x, y2, m.y],
      ],
      [n.x / k, w / (y2 - y1) / k, n.y / k],
      [
        [0, 0],
        [l, 0],
        [l / 2, y2 - y1],
      ],
      L.shingle,
      T,
    );
    X.kit.put('win_arch', (a.x + z.x) / 2 + n.x * 0.2, (a.y + z.y) / 2 + n.y * 0.2, y1 - 3, Math.atan2(n.x, -n.y), {
      paint: b.paint,
      stone: b.stone,
      seed: 0.9,
    });
  }
  b.tip = y2;
}

/** The design this building follows within its style: never the one next door uses, and one design per row of townhouses. */
function pickLook(b, near, rows) {
  if (b.existing || !b.st.looks) return {};
  if (rows.has(b.row)) return rows.get(b.row);
  const four = b.pts.length === 4,
    ok = b.st.looks.filter((l) => (!l.use || l.use.includes(b.use)) && (!l.min || b.stories >= l.min) && (!l.four || four)),
    pool = ok.length ? ok : b.st.looks,
    used = near.map((o) => o.look),
    from = Math.floor(b.r() * pool.length);
  let look = pool[from];
  for (let k = 0; k < pool.length; k++) {
    const l = pool[(from + k) % pool.length];
    if (!used.includes(l)) {
      look = l;
      break;
    }
  }
  if (b.row !== undefined) rows.set(b.row, look);
  return look;
}

function prepare(b, terrain, nearStreet, g, rows) {
  if (signedArea(b.pts) < 0) b.pts = b.pts.slice().reverse();
  b.r = rng(b.id + 'x' + b.seed);
  const r = b.r,
    hs = b.pts.map((p) => terrain.at(p.x, p.y));
  b.low = Math.min(...hs);
  if (b.existing) {
    b.st = {
      ...STYLES[b.use === 'civic' ? 'federal' : b.stories >= 4 ? (r() < 0.5 ? 'modern' : 'chicago') : 'chicago'],
    };
    real(b);
    if (b.wall) {
      // matched from what the map says about this building
    } else if (b.use === 'box') {
      b.wall = [
        ['stucco', '#cfc5b3', 0.8],
        ['panel', '#a9a498', 0.7],
        ['brick_brown', '#94725e', 0.4],
        ['stucco', '#c2a988', 0.8],
        ['brick_red', '#9b6552', 0.35],
        ['brick_stock', '#b99f7b', 0.35],
      ][Math.floor(r() * 6)];
      b.win = b.stories >= 3 ? (r() < 0.5 ? 'win_modern' : 'win_loft') : 'win_modern';
      b.cor = 'cor_modern';
      b.fh = 3.7;
      b.gh = b.stories === 1 ? Math.max(4.2, Math.min(9, b.height || 4.8)) - 0.8 : 4.2;
    } else if (b.use === 'civic') {
      b.wall = [
        ['limestone', '#d6c8a8', 0.5],
        ['brick_red', '#a5634f', 0.3],
        ['brick_stock', '#c5ab84', 0.3],
      ][Math.floor(r() * 3)];
      b.win = 'win_six';
      b.cor = 'cor_dentil';
      b.fh = 3.9;
      b.gh = 4.6;
    }
  } else b.st = STYLES[b.style] || STYLES.chicago;
  const st = b.st,
    near = [...g.near(b.c, 16)].filter((o) => o !== b && o.look && o.st === st && dist(o.c, b.c) < 26).sort((p, q) => dist(p.c, b.c) - dist(q.c, b.c)),
    look = pickLook(b, near, rows),
    any = (l) => l[Math.floor(r() * l.length)];
  b.look = b.existing ? b.real || look : look;
  if (!b.wall) {
    const walls = look.wall || st.wall,
      used = near.slice(0, 3).map((o) => o.wall?.[1]),
      free = walls.filter((w) => !used.includes(w[1]));
    b.wall = any(free.length ? free : walls);
  }
  b.win ||= look.win || any(st.win);
  b.cor ||= look.cor || any(st.cornice);
  b.fh ||= (look.fh || st.fh) + (b.row === undefined ? (r() - 0.5) * 0.3 : 0);
  b.shopfront = b.use === 'mixed' || (b.existing && b.shop && b.use !== 'civic');
  b.gh ||= b.shopfront ? (look.gh || st.gh) + (r() - 0.5) * 0.3 : b.use === 'apart' ? 3.9 : 3.3;
  b.pitch = b.row === undefined && !b.existing ? 0.92 + r() * 0.24 : 1;
  b.paint = hex(any(look.paint || st.paint));
  b.stone = hex(any(look.stone || st.stone));
  b.tint = [...hex(b.wall[1]), b.wall[2]];
  b.layer = L[b.wall[0]];
  // Which edges face a street? The ground floor meets the sidewalk there.
  b.E = b.pts.map((a, i) => {
    const q = b.pts[(i + 1) % b.pts.length],
      len = dist(a, q),
      u = { x: (q.x - a.x) / len, y: (q.y - a.y) / len },
      n = { x: u.y, y: -u.x },
      m = lerp(a, q, 0.5),
      s = len > 2.2 ? nearStreet({ x: m.x + n.x * 1.5, y: m.y + n.y * 1.5 }, b.use === 'house' ? 9 : 5) : null;
    return {
      a,
      b: q,
      L: len,
      u,
      n,
      m,
      front: s && dist(m, b.c) && lineDist(m, s.pts) < lineDist(b.c, s.pts) - 0.5 ? s : null,
    };
  });
  const F = b.E.filter((e) => e.front),
    base = (F.length ? F : b.E).flatMap((e) => [terrain.at(e.a.x, e.a.y), terrain.at(e.b.x, e.b.y)]);
  b.y0 = (F.length ? (Math.max(...base) + Math.min(...base)) / 2 : Math.max(...base)) + 0.16;
  b.up = b.use === 'town' && st.stoop && r() < 0.9 ? 1.19 : b.use === 'town' || b.use === 'triplex' ? 0.3 : b.use === 'apart' ? 0.15 : 0;
  // roof form; pitched roofs need a plain four-sided outline, others get a sloped skirt around a flat middle
  const four = b.pts.length === 4;
  b.roof = (b.existing ? b.real?.roof : look.roof) || 'flat';
  if (b.roof === 'front' && (!four || !F.length || F[0].L > 13)) b.roof = look.alt || 'hip';
  if (b.roof === 'gable' && !four) b.roof = 'hip';
  b.setback = !b.existing && look.setback && b.stories >= 4 && b.roof === 'flat';
  b.full = (b.roof === 'mansard' && b.stories >= 3) || b.setback ? b.stories - 1 : b.stories;
  const full = b.full;
  b.top = b.y0 + b.up + b.gh + (full - 1) * b.fh + (b.roof === 'flat' ? 0.45 : 0.1);
  b.par = b.roof === 'flat' ? 0.85 : 0;
  b.H = b.top + b.par;
  // a round corner tower where two street fronts meet
  if (look.turret && full > 1 && b.use !== 'town') {
    const n = b.E.length;
    for (let i = 0; i < n && !b.turret; i++) {
      const p = b.E[(i - 1 + n) % n],
        e = b.E[i],
        q = b.E[(i + 1) % n],
        short = e.L < 5 && e.L > 1 && p.L > 6 && q.L > 6 && n > 4,
        o = short ? q : e;
      if (!p.front || !o.front || p.L < 6 || o.L < 6) continue;
      const turn = p.u.x * o.u.y - p.u.y * o.u.x;
      if (turn < 0.6) continue;
      const k = Math.hypot(p.n.x + o.n.x, p.n.y + o.n.y),
        d = { x: (p.n.x + o.n.x) / k, y: (p.n.y + o.n.y) / k },
        at = short ? { x: e.m.x - d.x * 0.5, y: e.m.y - d.y * 0.5 } : { x: e.a.x - d.x * 0.35, y: e.a.y - d.y * 0.35 };
      b.turret = { at, d };
    }
  }
}

function block(b, X) {
  const { S, kit, signs } = X,
    c = S.chunk(b.c.x, b.c.y),
    st = b.st,
    r = b.r,
    rot = (n) => Math.atan2(n.x, -n.y),
    T = b.tint,
    bot = b.low - 1.2,
    flat = T.slice(0, 3);
  const gray = [...hex('#8d8a84'), 0.8],
    wallL = b.layer;
  let doorDone = false;
  const look = b.look,
    shopType = b.existing ? look.shop || (b.use === 'box' ? 'modern' : 'wood') : look.shop || st.shop || 'wood',
    [shopWin, shopDoor, shopWall] = SHOPS[shopType],
    modernShop = shopType === 'modern',
    awn = b.existing ? ['awning', 0.55] : look.awn || st.awn || ['awning', 0.55],
    second = look.second && [L[look.second[0]], [...hex(look.second[1]), look.second[2]]];
  // side walls are plain brick on masonry buildings, and the building's own finish on wood, stucco and panels
  const party = /clapboard|stucco|adobe|panel/.test(b.wall[0]) ? [wallL, T] : [L.brick_brown, [...hex('#96705c'), 0.35]];
  b.unitShift = Math.floor(b.seed * 4);
  for (const e of b.E) {
    if (e.L < 0.25) continue;
    const { a, u, n } = e,
      th = rot(n),
      P = (s, y, d = 0) => [a.x + u.x * s + n.x * d, y, a.y + u.y * s + n.y * d];
    let split = null; // columns of a second wall material
    const wall = (s0, s1, y0, y1, layer = wallL, t = T) => {
      if (split && layer === wallL && s1 - s0 > 0.004) {
        const cut = split,
          at = [s0];
        for (let q = Math.floor(s0 / cut.step) + 1; q * cut.step < s1 - 0.004; q++) at.push(q * cut.step);
        at.push(s1);
        split = null;
        for (let q = 1; q < at.length; q++) {
          const on = cut.on(Math.floor((at[q - 1] + at[q]) / 2 / cut.step));
          wall(at[q - 1], at[q], y0, y1, on ? second[0] : layer, on ? second[1] : t);
        }
        split = cut;
        return;
      }
      if (s1 - s0 > 0.004 && y1 - y0 > 0.004)
        S.quad(
          c,
          [P(s0, y0), P(s1, y0), P(s1, y1), P(s0, y1)],
          [n.x, 0, n.y],
          [
            [s0, y0 - b.y0],
            [s1, y0 - b.y0],
            [s1, y1 - b.y0],
            [s0, y1 - b.y0],
          ],
          layer,
          t,
        );
    };
    // shared walls: only the part above the neighbour shows, and it has no windows
    let nb = null;
    const probe = { x: e.m.x + n.x * 0.7, y: e.m.y + n.y * 0.7 };
    for (const o of X.g.near(probe, 2))
      if (o !== b && inPoly(probe, o.pts)) {
        nb = o;
        break;
      }
    let tight = !nb && !e.front && [...X.g.near(e.m, 4)].some((o) => o !== b && inPoly({ x: e.m.x + n.x * 2.4, y: e.m.y + n.y * 2.4 }, o.pts));
    if (nb) {
      const y = Math.max(bot, Math.min(b.H, nb.H - (nb.par || 0) - 0.3));
      e.lowest = y;
      e.shared = true;
      if (y < b.H) wall(0, e.L, y, b.H, ...party);
      cor(b.H, 'cor_cap');
      continue;
    }
    if (tight) {
      e.lowest = b.y0;
      wall(0, e.L, bot, b.H, ...party);
      cor(b.H, 'cor_cap');
      continue;
    }
    const front = !!e.front,
      wt = front
        ? b.win
        : b.existing
          ? b.win
          : look.side || (['win_loft', 'win_french', 'win_arch', 'win_modern', 'win_tall', 'win_six', 'win_hood'].includes(b.win) ? b.win : 'win_hung'),
      [nw, nh] = NOM[wt],
      [ww, wh] = (wt === b.win && look.size) || NOM[wt],
      sill = SILL[wt] ?? 0.82,
      inTurret = (s) => b.turret && dist({ x: a.x + u.x * s, y: a.y + u.y * s }, b.turret.at) < 2.75;
    wall(0, e.L, bot, b.y0, front ? wallL : wallL, front ? T : T);
    let y = b.y0 + b.up;
    if (b.up) wall(0, e.L, b.y0, y, L.limestone, [...b.stone, 0.8]);
    // ---- ground floor
    const gT = b.y0 + b.up + b.gh,
      inst = (type, s, yy, o = {}) =>
        kit.put(type, a.x + u.x * s + n.x * (o.d || 0), a.y + u.y * s + n.y * (o.d || 0), yy, th, { paint: b.paint, stone: b.stone, seed: r(), ...o });
    if (b.shopfront && front && e.L > 3) {
      const m = 0.42,
        W = e.L - 2 * m,
        k = Math.max(1, Math.round(W / 3.2)),
        w = W / k,
        sc = w / 3.2,
        hh = b.gh - 0.32,
        sy = hh / 3.9,
        shopW = b.existing ? Math.max(2, Math.ceil(k / Math.max(1, b.names.length))) : Math.max(2, Math.round(6.4 / w)),
        y1 = b.y0 + hh;
      wall(0, m, b.y0, y1);
      wall(e.L - m, e.L, b.y0, y1);
      wall(0, e.L, y1, gT);
      const told = new Set(); // each shop is named once per front
      let paint = b.paint,
        name = 0,
        canopy = 0,
        lobby = b.stories > 1 && k >= 4 && !doorDone ? Math.floor(k / 2) : -1;
      for (let q = 0; q < k; q++) {
        const at = q % shopW,
          s = m + (q + 0.5) * w;
        if (at === 0) {
          const v = r();
          paint = modernShop
            ? b.paint
            : v < 0.55
              ? b.paint
              : hex(pickOne(st.front && !b.existing ? st.front : ['#24382f', '#5a221d', '#24344a', '#e6dfd0', '#3b3129', '#6b5a2f', '#2d2d2d'], r()));
          name = Math.floor(r() * NAMES.length);
          canopy = r();
        }
        const door = at === Math.min(1, shopW - 1) || shopW === 1;
        inst(door ? shopDoor : shopWin, s, b.y0, {
          sx: sc,
          sy,
          paint,
          stone: shopWall ? flat : b.stone,
        });
        const c0 = [a.x + u.x * s, a.y + u.y * s, b.y0, th];
        if (awn[0] === 'gallery') {
          // a covered sidewalk along the whole front, some with an upstairs porch
          kit.put('gallery', ...c0, {
            sx: sc,
            sy: look.porch ? (b.gh - 0.12) / 3.62 : 1,
            paint: b.stone,
          });
          if (look.porch && b.full > 1)
            kit.put('gallery_rail', c0[0], c0[1], b.y0 + b.gh, th, {
              sx: sc,
              paint: b.stone,
            });
        } else if (awn[0] === 'awning_flat') {
          if (canopy < awn[1])
            kit.put('awning_flat', ...c0, {
              sx: w / 3,
              sy,
              paint: hex('#2b2c2b'),
            });
        } else if (canopy < awn[1])
          kit.put(awn[0], ...c0, {
            sx: sc * 0.98,
            sy,
            paint: awn[2] ? hex(awn[2][Math.floor(b.seed * 97 + name) % awn[2].length]) : AWN[(name * 7) % AWN.length],
          });
        if (at === 0) {
          const sw = Math.min(shopW, k - q) * w,
            gal = awn[0] === 'gallery',
            yy = b.y0 + (gal ? 3.09 * (look.porch ? (b.gh - 0.12) / 3.62 : 1) : ({ modern: 3.725, arch: 3.56, grid: 3.68, pane: 3.38 }[shopType] || 3.4) * sy),
            board0 = shopType === 'arch' ? flat : shopType === 'grid' ? [0.02, 0.02, 0.02] : shopType === 'pier' || gal ? b.stone : paint,
            ink = lum(board0) > 0.25 ? hex(shopType === 'arch' ? '#5a2c1c' : '#23231f') : hex('#f3e9cf');
          const h = gal ? 0.4 : 0.5,
            hw = Math.min(sw * 0.42, 1.25);
          if (b.existing) {
            // today's shops carry their real names, or none if the map does not know them
            const here = { x: a.x + u.x * (m + q * w + sw / 2), y: a.y + u.y * (m + q * w + sw / 2) },
              t = b.names.filter((o) => !told.has(o.n)).sort((p, o) => dist(p, here) - dist(o, here))[0],
              high = b.stories === 1 && b.area > 330;
            if (t) {
              told.add(t.n);
              const wide = high ? Math.min(sw * 0.42, 2.2) : Math.max(0.9, Math.min(sw * 0.42, 1.7));
              signs.push({
                P: (s2, y2) => P(m + q * w + sw / 2 + s2, (high ? gT + 0.62 : yy) + y2, high ? 0.04 : modernShop ? 0.06 : 0.115),
                n,
                hw: wide,
                h: high ? 1.05 : 0.55,
                text: t.n,
                ink: high ? (lum(flat) > 0.3 ? hex(['#7d1f1b', '#17386b', '#1d4a33', '#23231f'][Math.floor(b.seed * 53 + q) % 4]) : hex('#f6f1e4')) : ink,
              });
            }
            continue;
          }
          signs.push({
            P: (s2, y2) => P(m + q * w + sw / 2 + s2, yy + y2, gal ? 2.19 : { modern: 0.06, arch: 0.02, grid: 0.045 }[shopType] || 0.115),
            n,
            hw: Math.max(hw, 0.9),
            h,
            name,
            ink,
          });
          if (!modernShop && !gal && r() < 0.35) {
            // a painted board hanging over the sidewalk, with the shop's name on both sides
            const at = m + q * w + 0.15,
              y0 = b.y0 + b.gh * 0.78,
              board = AWN[name % AWN.length],
              boardInk = lum(board) > 0.3 ? hex('#23231f') : hex('#f3e9cf');
            inst('blade_sign', at, y0, { paint: board, stone: board, d: 0.06 });
            for (const o of [1, -1])
              signs.push({
                P: (s2, y2) => P(at + o * 0.06, y0 + 0.33 + y2, 0.06 + 0.5 - o * s2),
                n: { x: e.u.x * o, y: e.u.y * o },
                hw: 0.36,
                h: 0.5,
                name,
                ink: boardInk,
              });
          }
          if (!modernShop && !gal && canopy > Math.max(0.6, awn[1]))
            for (let z = 0; z < 2; z++) inst('goose_lamp', m + q * w + sw * (z ? 0.75 : 0.25), b.y0 + 3.75 * sy, { d: 0.3 });
        }
      }
    } else floor(y, b.gh, 0, true);
    // ---- upper floors
    for (let f = 1; f < b.full; f++) floor(b.y0 + b.up + b.gh + (f - 1) * b.fh, b.fh, f, false);
    split = null;
    wall(0, e.L, b.y0 + b.up + b.gh + (b.full - 1) * b.fh, b.H);
    if ((look.belt ?? st.belt) || (b.stories > 3 && !look.bands && r() < 0.4)) if (front && b.stories > 1 && awn[0] !== 'gallery') band(gT - 0.16, 0.3, 0.09);
    if (front) {
      const yF = (f) => b.y0 + b.up + b.gh + (f - 1) * b.fh;
      if (look.bands) for (let f = 1; f < b.full; f++) band(yF(f) - 0.14, look.bands, 0.1);
      if (look.pier) {
        // piers standing proud of the wall between the windows
        const k = columns(true),
          y1 = b.H - (look.par || modernShop ? 0.05 : 0.9),
          pl = look.pier === 'stone' ? L.plain : wallL,
          pt = look.pier === 'stone' ? [...b.stone, 0] : T;
        for (let q = 0; q <= k; q++) {
          const s = Math.min(e.L - 0.24, Math.max(0.24, (q * e.L) / Math.max(1, k)));
          if (!inTurret(s)) strip(s - 0.24, s + 0.24, gT, y1, 0.16, pl, pt);
        }
      }
      if (look.run && b.full > 1 && e.L > 3) {
        const k = Math.round(e.L - 0.5);
        for (const f of new Set(look.run === 'both' && b.full > 3 ? [1, b.full - 1] : [1]))
          for (let q = 0; q < k; q++) {
            const s = 0.25 + ((q + 0.5) * (e.L - 0.5)) / k;
            if (!inTurret(s)) inst('balcony_run', s, yF(f) + 0.1, { sx: (e.L - 0.5) / k });
          }
      }
      if (look.wood && b.full > 1 && e.L > 7) {
        // a long wooden balcony under the eaves
        const k = Math.max(1, Math.round((e.L - 2) / 3.2)),
          w = (e.L - 2) / k;
        for (let q = 0; q < k; q++)
          if (!inTurret(1 + (q + 0.5) * w))
            inst('gallery_rail', 1 + (q + 0.5) * w, yF(b.full - 1) + 0.02, {
              sx: w / 3.2,
              sz: 0.62,
              paint: hex('#4b3020'),
            });
      }
      if (look.par && b.roof === 'flat' && e.L > 5) parapet(look.par);
    }
    if (!(front && look.par === 'mission')) cor(b.H, front ? b.cor : 'cor_cap');
    if (front && !b.existing && look.fire && b.stories >= 3 && e.L > 8)
      for (let f = 1; f < b.full; f++) inst('fire_escape', e.L * 0.5, b.y0 + b.up + b.gh + (f - 1) * b.fh + 0.12, { sy: b.fh / 3.3 });

    /** Windows across this wall. */
    function columns(up) {
      const usable = e.L - 0.9,
        p = look.ribbon && wt === b.win ? look.ribbon : (ww === nw ? PITCH[wt] : ww * 1.95) * b.pitch * (front ? 1 : 1.25);
      return usable < ww + 0.1 && !(up && look.ribbon) ? 0 : Math.max(1, Math.floor(usable / p));
    }
    /** An upright strip standing `d` in front of the wall. */
    function strip(s0, s1, y0, y1, d, layer, t) {
      const q = (A, B, C, D, N, w) =>
        S.quad(
          c,
          [A, B, C, D],
          N,
          [
            [s0, y0 - b.y0],
            [s0 + w, y0 - b.y0],
            [s0 + w, y1 - b.y0],
            [s0, y1 - b.y0],
          ],
          layer,
          t,
        );
      q(P(s0, y0, d), P(s1, y0, d), P(s1, y1, d), P(s0, y1, d), [n.x, 0, n.y], s1 - s0);
      q(P(s0, y0, 0), P(s0, y0, d), P(s0, y1, d), P(s0, y1, 0), [-u.x, 0, -u.y], Math.abs(d));
      q(P(s1, y0, d), P(s1, y0, 0), P(s1, y1, 0), P(s1, y1, d), [u.x, 0, u.y], Math.abs(d));
      q(P(s0, y1, d), P(s1, y1, d), P(s1, y1, 0), P(s0, y1, 0), [0, 1, 0], s1 - s0);
    }
    /** Shaped false fronts: stepped (Texas, lofts), pointed (Chicago) and curved (Mission). */
    function parapet(kind) {
      const M = e.L / 2,
        w = Math.min(e.L * 0.3, 5),
        pts = {
          step: [
            [0, 0.5],
            [M - w, 0.5],
            [M - w, 1.05],
            [M - w * 0.45, 1.05],
            [M - w * 0.45, 1.7],
          ],
          false: [
            [0, 0.9],
            [0.7, 0.9],
            [0.7, 0.55],
            [M - w * 0.7, 0.55],
            [M - w * 0.7, 1.45],
          ],
          point: [
            [0, 0.05],
            [M - w * 0.9, 0.05],
            [M - w * 0.9, 0.45],
            [M - w * 0.7, 0.45],
            [M, 1.75],
          ],
          mission: [
            [0, 0.35],
            [M - w, 0.35],
            ...[0, 0.25, 0.5, 0.75, 1].map((t) => [M - w + w * 0.45 * t, 0.35 + 0.75 * (1 - Math.sqrt(1 - t * t))]),
            ...[0.15, 0.35, 0.6, 0.8, 1].map((t) => [M - w * 0.55 + w * 0.55 * t, 1.25 + 0.95 * Math.sqrt(1 - (1 - t) ** 2)]),
          ],
        }[kind],
        all = [...pts, ...pts.map(([s, y]) => [e.L - s, y]).reverse()],
        cope = kind === 'mission' && look.roofTile ? [L.clay, [...hex('#b5694a'), 0.35]] : [L.plain, [...b.stone, 0]],
        y0 = b.H - 0.02,
        B = -0.3;
      for (let i = 1; i < all.length; i++) {
        const [s0, h0] = all[i - 1],
          [s1, h1] = all[i],
          ya = b.H + h0,
          yb = b.H + h1;
        if (s1 - s0 > 0.01) {
          const uv = (z) => [
            [s0, y0 - b.y0],
            [s1, y0 - b.y0],
            [s1, yb - b.y0],
            [s0, ya - b.y0],
          ];
          S.quad(c, [P(s0, y0), P(s1, y0), P(s1, yb), P(s0, ya)], [n.x, 0, n.y], uv(), wallL, T);
          const back = uv();
          S.quad(c, [P(s1, y0, B), P(s0, y0, B), P(s0, ya, B), P(s1, yb, B)], [-n.x, 0, -n.y], [back[1], back[0], back[3], back[2]], wallL, T);
        } else {
          const up = h1 > h0,
            lo = Math.min(ya, yb),
            hi = Math.max(ya, yb),
            A = up ? [P(s0, lo, B), P(s0, lo), P(s0, hi), P(s0, hi, B)] : [P(s0, lo), P(s0, lo, B), P(s0, hi, B), P(s0, hi)];
          S.quad(
            c,
            A,
            [u.x * (up ? -1 : 1), 0, u.y * (up ? -1 : 1)],
            [
              [0, 0],
              [0.3, 0],
              [0.3, hi - lo],
              [0, hi - lo],
            ],
            wallL,
            T,
          );
          continue;
        }
        // coping stones
        const o0 = i > 1 && all[i - 2][0] === s0 && all[i - 2][1] < h0 ? 0.08 : 0,
          o1 = i < all.length - 1 && all[i + 1][0] === s1 && all[i + 1][1] < h1 ? 0.08 : 0,
          a0 = s0 - o0,
          a1 = s1 + o1,
          t = 0.13,
          sl = (h1 - h0) / (s1 - s0),
          k = Math.hypot(1, sl),
          uv = [
            [0, 0],
            [a1 - a0, 0],
            [a1 - a0, 0.3],
            [0, 0.3],
          ];
        S.quad(
          c,
          [P(a0, ya + t, 0.08), P(a1, yb + t, 0.08), P(a1, yb + t, B - 0.06), P(a0, ya + t, B - 0.06)],
          [(-u.x * sl) / k, 1 / k, (-u.y * sl) / k],
          uv,
          ...cope,
        );
        S.quad(c, [P(a0, ya - 0.02, 0.08), P(a1, yb - 0.02, 0.08), P(a1, yb + t, 0.08), P(a0, ya + t, 0.08)], [n.x, 0, n.y], uv, ...cope);
        S.quad(c, [P(a1, yb - 0.02, B - 0.06), P(a0, ya - 0.02, B - 0.06), P(a0, ya + t, B - 0.06), P(a1, yb + t, B - 0.06)], [-n.x, 0, -n.y], uv, ...cope);
      }
      for (const [s, z, h] of [
        [0, -1, all[0][1]],
        [e.L, 1, all[0][1]],
      ]) {
        const A = [P(s, y0), P(s, y0, B), P(s, b.H + h, B), P(s, b.H + h)];
        S.quad(
          c,
          z > 0 ? A : [A[1], A[0], A[3], A[2]],
          [u.x * z, 0, u.y * z],
          [
            [0, 0],
            [0.3, 0],
            [0.3, h],
            [0, h],
          ],
          wallL,
          T,
        );
      }
    }
    function band(yy, h, d) {
      S.quad(
        c,
        [P(0, yy, d), P(e.L, yy, d), P(e.L, yy + h, d), P(0, yy + h, d)],
        [n.x, 0, n.y],
        [
          [0, 5],
          [e.L, 5],
          [e.L, 5 + h],
          [0, 5 + h],
        ],
        L.plain,
        [...b.stone, 0],
      );
      S.quad(
        c,
        [P(0, yy + h, d), P(e.L, yy + h, d), P(e.L, yy + h, 0), P(0, yy + h, 0)],
        [0, 1, 0],
        [
          [0, 0],
          [e.L, 0],
          [e.L, d],
          [0, d],
        ],
        L.plain,
        [...b.stone, 0],
      );
      S.quad(
        c,
        [P(0, yy, 0), P(e.L, yy, 0), P(e.L, yy, d), P(0, yy, d)],
        [0, -1, 0],
        [
          [0, 0],
          [e.L, 0],
          [e.L, d],
          [0, d],
        ],
        L.plain,
        [...b.stone, 0],
      );
    }
    function cor(yy, type) {
      if (b.roof === 'gable' || b.roof === 'front') {
        if (!e.front || type === 'cor_cap' || b.roof === 'front') return;
        yy -= 0.12;
      }
      if (b.roof === 'hip' && type === 'cor_cap') return;
      if (b.roof === 'mansard' && type === 'cor_cap') type = 'cor_dentil';
      const k = Math.max(1, Math.round(e.L)),
        big =
          {
            cor_bracket: Math.min(1.15, 0.75 + b.stories * 0.07),
            cor_dentil: Math.min(1.15, 0.75 + b.stories * 0.07),
          }[type] || 1;
      for (let q = 0; q < k; q++)
        kit.put(type, a.x + u.x * (q + 0.5) * (e.L / k), a.y + u.y * (q + 0.5) * (e.L / k), yy, th, {
          sx: e.L / k,
          sy: big,
          sz: big,
          stone: b.cor === 'cor_modern' ? b.paint : b.stone,
          paint: b.paint,
        });
      if (type !== 'cor_cap' && type !== 'cor_modern' && !nb) band(yy - 1.05 * big - 0.02, 0.1, 0.05);
    }
    function floor(yy, H, f, ground) {
      const k = columns(),
        step = e.L / Math.max(1, k),
        top = f === b.full - 1 && f > 0;
      split = null;
      if (second && !ground) {
        if (look.secondTop) {
          if (top) split = { step: 1e4, on: () => true };
        } else if (front) split = { step, on: (q) => ((q + b.unitShift) >> 1) % 2 === 1 };
      }
      if (!k) {
        wall(0, e.L, yy, yy + H);
        return;
      }
      const hh = Math.min(wh, H - sill - 0.5),
        ys = yy + sill,
        bay = front && !ground && look.bays && b.stories > 1 && e.L > 5,
        rw = look.ribbon && wt === b.win ? step - (look.pier ? 0.72 : 0.3) : ww,
        cells = [];
      let door = -1;
      if (ground && front && !doorDone && b.use !== 'mixed') {
        door = b.use === 'town' ? (k > 1 ? (b.unit % 2 ? k - 1 : 0) : 0) : Math.floor(k / 2);
        doorDone = true;
      }
      for (let q = 0; q < k; q++) {
        const s = (q + 0.5) * step,
          mid = front && !ground && look.mid && k > 2 && (k > 6 ? q % 4 === 2 : q === k >> 1);
        if (inTurret(s) && !ground) continue;
        if (q === door) {
          cells.push({ s, w: 1.1, y: yy, h: 2.55, door: true });
          continue;
        }
        if (bay && (k < 4 ? q === (k > 1 ? (b.unit || 0) % 2 : 0) : q % 3 === 1)) {
          cells.push({ s, bay: true, w: 0 });
          continue;
        }
        if (!front && k > 2 && q % 4 === 2 && b.seed < 0.6) continue;
        if (mid)
          cells.push({
            s,
            w: NOM[look.mid][0],
            y: yy + SILL[look.mid],
            h: Math.min(NOM[look.mid][1], H - 0.45),
            type: look.mid,
          });
        else cells.push({ s, w: rw, y: ys, h: hh });
      }
      let s0 = 0; // wall pieces around each opening
      for (const o of cells) {
        if (o.bay) {
          inst('bay', o.s, yy, {
            sy: H / 3.3,
            sx: Math.min(1, step / 2.6),
            paint: st === STYLES.victorian ? flat.map((v, i) => v * 0.55 + b.stone[i] * 0.45) : b.stone,
          });
          if (f === 1) {
            S.quad(
              c,
              [P(o.s - 1.25, yy, 0), P(o.s + 1.25, yy, 0), P(o.s + 0.75, yy, 0.8), P(o.s - 0.75, yy, 0.8)],
              [0, -1, 0],
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
              ],
              L.plain,
              [...b.stone, 0],
            );
          }
          if (f === b.full - 1)
            S.quad(
              c,
              [P(o.s - 0.8, yy + H + 0.02, 0.86), P(o.s + 0.8, yy + H + 0.02, 0.86), P(o.s + 1.35, yy + H + 0.35, 0), P(o.s - 1.35, yy + H + 0.35, 0)],
              [n.x * 0.4, 0.9, n.y * 0.4],
              [
                [0, 0],
                [2, 0],
                [2, 1],
                [0, 1],
              ],
              L.zinc,
              [...hex('#5b6a66'), 0.8],
            );
          continue;
        }
        const x0 = o.s - o.w / 2,
          x1 = o.s + o.w / 2,
          D = -0.2;
        wall(s0, x0, yy, yy + H);
        wall(x0, x1, yy, o.y);
        wall(x0, x1, o.y + o.h, yy + H);
        s0 = x1;
        const rv = (A, B, C2, D2, nn) =>
          S.quad(
            c,
            [A, B, C2, D2],
            nn,
            [
              [0, 1],
              [0.2, 1],
              [0.2, 2.4],
              [0, 2.4],
            ],
            wallL,
            T.map((v, i) => (i < 3 ? v * 0.92 : v)),
          );
        rv(P(x0, o.y), P(x0, o.y, D), P(x0, o.y + o.h, D), P(x0, o.y + o.h), [u.x, 0, u.y]);
        rv(P(x1, o.y, D), P(x1, o.y), P(x1, o.y + o.h), P(x1, o.y + o.h, D), [-u.x, 0, -u.y]);
        rv(P(x0, o.y + o.h, D), P(x1, o.y + o.h, D), P(x1, o.y + o.h), P(x0, o.y + o.h), [0, -1, 0]);
        if (!o.door) rv(P(x0, o.y), P(x1, o.y), P(x1, o.y, D), P(x0, o.y, D), [0, 1, 0]);
        if (o.door) {
          const grand = st.door && b.use !== 'town';
          inst(grand ? 'door_grand' : 'door_plain', o.s, yy, {
            paint: b.use === 'town' ? hex(['#1f2a2a', '#5c1f1c', '#22364a', '#2f4634', '#8a6a2a', '#1c1c1c'][Math.floor(r() * 6)]) : b.paint,
          });
          if (b.up > 1) inst('stoop', o.s, b.y0, { d: 0.02, sy: b.up / 1.19 });
        } else {
          const ty = o.type || wt;
          if (ty === 'win_balcony' && (ground || !front || (Math.round(o.s / step) + f) % 2)) inst('win_modern', o.s, o.y, { sx: o.w / 2, sy: o.h / 1.95 });
          else
            inst(ty, o.s, o.y, {
              sx: o.w / NOM[ty][0],
              sy: o.h / NOM[ty][1],
              stone: ty === 'win_arch' ? flat : b.stone,
            });
          if (look.balcony && front && !ground && step > 3 && (Math.round(o.s / step - 0.5) + (look.balcony === 'stagger' ? f : 0)) % 2 === 0)
            inst('balcony_glass', o.s, yy + 0.05, {
              stone: hex('#d5d2ca'),
              sx: Math.min(1, (step - 0.2) / 3),
            });
        }
      }
      wall(s0, e.L, yy, yy + H);
    }
  }
  if (b.turret) {
    const { at, d } = b.turret,
      th = rot(d),
      y1 = b.y0 + b.up + b.gh,
      o = { paint: st === STYLES.victorian ? flat : b.stone, stone: b.stone };
    kit.put('turret_foot', at.x, at.y, y1, th, o);
    for (let f = 1; f < b.full; f++)
      kit.put('turret', at.x, at.y, y1 + (f - 1) * b.fh, th, {
        ...o,
        sy: b.fh / 3.3,
        seed: r(),
      });
    const yT = y1 + (b.full - 1) * b.fh;
    if (b.H + 0.2 > yT)
      kit.put('turret', at.x, at.y, yT, th, {
        ...o,
        sy: (b.H + 0.25 - yT) / 3.3,
      });
    kit.put(look.turret === 'cone' ? 'turret_cone' : 'turret_crown', at.x, at.y, b.H + 0.2, th, o);
  }
  // a faded painted sign high on a bare side wall
  if (look.ghost && b.stories >= 3 && b.seed < 0.6) {
    const e = b.E.find((e) => !e.front && e.L > 8 && b.H - e.lowest > 3.2);
    if (e) {
      const at = Math.min(e.L / 2, 7),
        yy = Math.max(e.lowest + 1.6, b.H - 2.6);
      signs.push({
        P: (s2, y2) => [e.a.x + e.u.x * (at + s2) + e.n.x * 0.03, yy + y2, e.a.y + e.u.y * (at + s2) + e.n.y * 0.03],
        n: e.n,
        hw: Math.min(4.2, e.L / 2 - 1),
        h: 2,
        name: Math.floor(b.seed * 991) % NAMES.length,
        ink: hex('#d8cdb8'),
      });
    }
  }
  roof(b, X, c);
  if (look.steeple || look.cupola) steeple(b, X, c);
}
const pickOne = (l, v) => l[Math.floor(v * l.length)];
const lum = (c) => c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;

/** Moves each edge of a convex-ish outline inward by its own distance. */
function insetBy(E, d) {
  const n = E.length,
    out = [];
  for (let i = 0; i < n; i++) {
    const p = E[(i - 1 + n) % n],
      q = E[i],
      a = {
        x: p.a.x - p.n.x * d[(i - 1 + n) % n],
        y: p.a.y - p.n.y * d[(i - 1 + n) % n],
      },
      b = { x: q.a.x - q.n.x * d[i], y: q.a.y - q.n.y * d[i] },
      den = p.u.x * q.u.y - p.u.y * q.u.x;
    if (Math.abs(den) < 0.02) {
      out.push(b);
      continue;
    }
    const t = ((b.x - a.x) * q.u.y - (b.y - a.y) * q.u.x) / den;
    out.push({ x: a.x + p.u.x * t, y: a.y + p.u.y * t });
  }
  return out;
}

function roof(b, X, c) {
  const { S, kit } = X,
    r = b.r,
    m = minRect(b.pts);
  if (!m) return;
  if (b.roof === 'flat') {
    let y = b.top,
      free = b.pts;
    S.flat(c, b.pts, [], y, L.gravel, [...hex(b.roofHex || (b.seed < 0.3 ? '#b5b2ab' : b.seed < 0.7 ? '#7d7973' : '#5f5d5a')), 0.75]);
    for (const e of b.E) {
      const q = (s, yy) => [e.a.x + e.u.x * s - e.n.x * 0.28, yy, e.a.y + e.u.y * s - e.n.y * 0.28];
      S.quad(
        c,
        [q(e.L, y), q(0, y), q(0, b.H), q(e.L, b.H)],
        [-e.n.x, 0, -e.n.y],
        [
          [0, 2],
          [e.L, 2],
          [e.L, 2.85],
          [0, 2.85],
        ],
        L.brick_brown,
        [...hex('#8a6d5e'), 0.4],
      );
    }
    if (b.setback) [free, y] = penthouse(b, X, c, y);
    const spot = (mg) => {
        for (let k = 0; k < 8; k++) {
          const s = (r() * 2 - 1) * (m.hw - mg),
            t = (r() * 2 - 1) * (m.hd - mg),
            p = {
              x: m.c.x + m.u.x * s + m.v.x * t,
              y: m.c.y + m.u.y * s + m.v.y * t,
            };
          if (m.hd > mg && inPoly(p, free) && (free === b.pts || free.every((q, i) => lineDist(p, [q, free[(i + 1) % free.length]]) > mg * 0.7))) return p;
        }
        return null;
      },
      A = m.hw * m.hd * 4,
      ang = -Math.atan2(m.u.y, m.u.x) * -1;
    const put = (k, mg, o) => {
      const p = spot(mg);
      if (p)
        kit.put(k, p.x, p.y, y, ang, {
          paint: b.paint,
          stone: hex('#b9b2a6'),
          ...o,
        });
    };
    if (A > 130 && b.stories > 2) put('bulkhead', 2.6);
    const n = b.use === 'box' ? Math.min(14, A / 260) : Math.min(3, A / 130);
    for (let k = 0; k < n; k++) if (r() < 0.75) put('ac', 1.8, { s: 0.8 + r() * 0.5 });
    if (b.look.monitor && A > 150) put('monitor', 3);
    if (b.look.tank && b.stories >= 3) put('water_tank', 2.2);
    if (!b.existing && A > 150 && r() < 0.4) put('solar', 2.8);
    if (!b.existing && A > 120 && r() < 0.45) put('roof_garden', 2.8);
    if (r() < 0.4) put('skylight', 1.8);
    if (b.use !== 'box' && r() < 0.5) put('chimney', 1.2);
  } else if (b.roof === 'mansard' || b.roof === 'hip') slopes(b, X, c, m);
  else pitched(b, X, c, m);
}

/** Which edges have a neighbour right against them. */
const shared = (b, X, e) => {
  const p = { x: e.m.x + e.n.x * 0.7, y: e.m.y + e.n.y * 0.7 };
  for (const o of X.g.near(p, 2)) if (o !== b && inPoly(p, o.pts)) return true;
  return false;
};

/** A glassy top floor set back from the street. Returns the outline and height left for rooftop equipment. */
function penthouse(b, X, c, y) {
  const { S, kit } = X,
    d = b.E.map((e) => (e.front ? 2.3 : shared(b, X, e) ? 0.3 : 1.2)),
    P = insetBy(b.E, d),
    h = 3.15,
    T = [...hex(b.seed < 0.5 ? '#3f4244' : '#b9b5ab'), 0.85];
  if (signedArea(P) < 45) return [b.pts, y];
  P.forEach((a, i) => {
    const q = P[(i + 1) % P.length],
      L0 = dist(a, q),
      e = b.E[i];
    if (L0 < 0.3 || (q.x - a.x) * e.u.x + (q.y - a.y) * e.u.y < 0) return;
    S.quad(
      c,
      [
        [a.x, y, a.y],
        [q.x, y, q.y],
        [q.x, y + h, q.y],
        [a.x, y + h, a.y],
      ],
      [e.n.x, 0, e.n.y],
      [
        [0, 0],
        [L0, 0],
        [L0, h],
        [0, h],
      ],
      L.panel,
      T,
    );
    const th = Math.atan2(e.n.x, -e.n.y),
      k = Math.floor((L0 - 0.6) / 2.4);
    for (let z = 0; z < k; z++) {
      const s = ((z + 0.5) * L0) / k;
      kit.put('win_modern', a.x + e.u.x * s + e.n.x * 0.22, a.y + e.u.y * s + e.n.y * 0.22, y + 0.35, th, {
        sx: 1.1,
        sy: 1.18,
        paint: b.paint,
        stone: b.stone,
        seed: b.r(),
      });
    }
    if (e.front && e.L > 5) {
      const n = Math.max(1, Math.round((e.L - 1) / 3));
      for (let z = 0; z < n; z++)
        if (b.seed < 0.7)
          kit.put(
            'hedge',
            e.a.x + e.u.x * (0.5 + ((z + 0.5) * (e.L - 1)) / n) - e.n.x * 0.75,
            e.a.y + e.u.y * (0.5 + ((z + 0.5) * (e.L - 1)) / n) - e.n.y * 0.75,
            y + 0.25,
            th,
            {},
          );
    }
  });
  S.flat(
    c,
    insetBy(
      b.E,
      d.map((v) => Math.max(0.1, v - 0.7)),
    ),
    [],
    y + h + 0.22,
    L.gravel,
    [...hex('#8d8a84'), 0.75],
  );
  const R = insetBy(
    b.E,
    d.map((v) => Math.max(0.1, v - 0.7)),
  );
  R.forEach((a, i) => {
    const q = R[(i + 1) % R.length],
      e = b.E[i],
      lo = y + h,
      uv = [
        [0, 0],
        [dist(a, q), 0],
        [dist(a, q), 0.22],
        [0, 0.22],
      ];
    S.quad(
      c,
      [
        [a.x, lo, a.y],
        [q.x, lo, q.y],
        [q.x, lo + 0.22, q.y],
        [a.x, lo + 0.22, a.y],
      ],
      [e.n.x, 0, e.n.y],
      uv,
      L.plain,
      [...b.paint, 0],
    );
  });
  under(S, c, R, y + h);
  return [P, y + h + 0.22];
}
/** The visible underside of an overhanging roof. */
function under(S, c, R, y) {
  for (let i = 1; i < R.length - 1; i++) {
    if (signedArea([R[0], R[i], R[i + 1]]) <= 0) continue; // a sliver folded over at a clipped corner
    S.tri(
      c,
      [R[0], R[i + 1], R[i]].map((p) => [p.x, y, p.y]),
      [0, -1, 0],
      [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
      L.plain,
      [...hex('#a89f90'), 0],
    );
  }
}

const SLATE = {
  grey: ['slate_dark', '#5d646b', 0.75],
  blue: ['slate_dark', '#56657a', 0.85],
  red: ['slate_dark', '#7d5148', 0.85],
  green: ['slate_dark', '#5b6b5c', 0.85],
  zinc: ['zinc', '#7f8a90', 0.85],
  tile: ['clay', '#b5694a', 0.35],
  shingle: ['shingle', '#54504c', 0.85],
};
const cover = (b, k) => {
  const [l, t, a] = SLATE[k] || SLATE.grey;
  return [L[l], [...hex(t), a]];
};
/** Sloped sides around a flat middle: steep with dormers (mansard) or low and wide (hip). */
function slopes(b, X, c, m) {
  const { S, kit } = X,
    r = b.r,
    k0 = b.look,
    hip = b.roof === 'hip',
    small = Math.min(m.hw, m.hd),
    run = hip ? Math.min(k0.tile ? 4.2 : 3.8, small * 0.7) : (k0.steep ?? 1.25),
    h = hip ? run * (k0.tile ? 0.42 : 0.62) : (k0.roofH ?? 3),
    ov = hip ? (k0.tile ? 0.62 : 0.4) : 0,
    side = b.E.map((e) => shared(b, X, e)),
    d = side.map((v) => (v ? 0.02 : run)),
    base = ov
      ? insetBy(
          b.E,
          side.map((v) => (v ? 0 : -ov)),
        )
      : b.pts,
    top = insetBy(b.E, d),
    [lay, T] = cover(b, k0.tile ? 'tile' : k0.slate || 'grey'),
    yb = hip ? b.H - (ov * h) / run + 0.12 : b.H + 0.1,
    y1 = b.H + h;
  if (signedArea(top) < 6) return S.flat(c, b.pts, [], b.H, L.zinc, T);
  if (hip) {
    base.forEach((a, i) => {
      const q = base[(i + 1) % base.length],
        e = b.E[i],
        w = dist(a, q);
      S.quad(
        c,
        [
          [a.x, yb - 0.14, a.y],
          [q.x, yb - 0.14, q.y],
          [q.x, yb, q.y],
          [a.x, yb, a.y],
        ],
        [e.n.x, 0, e.n.y],
        [
          [0, 0],
          [w, 0],
          [w, 0.14],
          [0, 0.14],
        ],
        L.plain,
        [...(k0.tile ? hex('#5a3a28') : b.stone), 0],
      );
    });
    under(S, c, base, yb - 0.14);
  }
  b.E.forEach((e, i) => {
    const j = (i + 1) % top.length,
      A = base[i],
      B = base[j],
      t0 = top[i],
      t1 = top[j],
      dd = d[i] + (side[i] ? 0 : ov),
      rise = y1 - yb,
      sl = Math.hypot(dd, rise),
      at = (p) => (p.x - A.x) * e.u.x + (p.y - A.y) * e.u.y;
    S.quad(
      c,
      [
        [A.x, yb, A.y],
        [B.x, yb, B.y],
        [t1.x, y1, t1.y],
        [t0.x, y1, t0.y],
      ],
      [(e.n.x * rise) / sl, dd / sl, (e.n.y * rise) / sl],
      [
        [0, 0],
        [at(B), 0],
        [at(t1), sl],
        [at(t0), sl],
      ],
      lay,
      T,
    );
    const th = Math.atan2(e.n.x, -e.n.y);
    if (side[i] || e.L < 4 || k0.tile) return;
    if (hip && !k0.dormers) return;
    const k = Math.max(1, Math.floor((e.L - 1.2) / (hip ? 3.4 : 2.35 * b.pitch))),
      st = e.L / k;
    for (let q = 0; q < k; q++) {
      const s = (q + 0.5) * st,
        P = { x: e.a.x + e.u.x * s, y: e.a.y + e.u.y * s };
      if (b.turret && dist(P, b.turret.at) < 3) continue;
      const back = hip ? 0.9 : 0.25;
      if (hip && (s < run + 0.6 || s > e.L - run - 0.6)) continue;
      kit.put(k0.dormers || 'dormer', P.x - e.n.x * back, P.y - e.n.y * back, hip ? b.H + (back * h) / run - 0.1 : yb + 0.25, th, {
        paint: b.paint,
        stone: b.stone,
        sy: hip ? 0.85 : Math.min(1.25, h / 3),
        seed: r(),
      });
    }
  });
  S.flat(c, top, [], y1, hip && k0.tile ? L.clay : L.zinc, hip && k0.tile ? T : [...hex('#737b80'), 0.8]);
  if (k0.balustrade)
    b.E.forEach((e, i) => {
      const a = top[i],
        q = top[(i + 1) % top.length],
        w = dist(a, q),
        k = Math.max(1, Math.round(w));
      if (w > 1.5)
        for (let z = 0; z < k; z++)
          kit.put(
            'balustrade',
            a.x + ((q.x - a.x) * (z + 0.5)) / k - e.n.x * 0.12,
            a.y + ((q.y - a.y) * (z + 0.5)) / k - e.n.y * 0.12,
            y1,
            Math.atan2(e.n.x, -e.n.y),
            { sx: w / k, stone: b.stone },
          );
    });
  if (k0.tile && r() < 0.5) return;
  for (let k = 0; k < 2; k++) {
    const e = b.E[1 + ((k * 2) % Math.max(1, b.E.length - 1))] || b.E[0],
      p = lerp(e.m, b.c, 0.22);
    kit.put('chimney', p.x, p.y, y1 - 0.3, Math.atan2(e.n.x, -e.n.y), {
      sx: 1.3,
    });
  }
}

/** Gable roofs: ridge along the street, or a gable facing it. */
function pitched(b, X, c, m) {
  const { S, kit } = X,
    r = b.r,
    k = b.look,
    fi = Math.max(
      0,
      b.E.findIndex((e) => e.front),
    ),
    front = b.roof === 'front',
    i0 = front ? (fi + 1) % 4 : fi,
    any = b.E.some((e) => shared(b, X, e)),
    span = (b.E[(i0 + 1) % 4].L + b.E[(i0 + 3) % 4].L) / 2,
    pitch = Math.min(front ? 1.15 : k.tile ? 0.42 : 0.72, (front ? 6 : 4.4) / (span / 2)),
    [lay, T] = k.tile ? cover(b, 'tile') : [L.shingle, [...hex(['#5b5752', '#6a625a', '#4a4d52'][Math.floor(b.seed * 3)]), 0.85]],
    keep = [b.layer, b.tint];
  if (k.second && k.secondTop) {
    b.layer = L[k.second[0]];
    b.tint = [...hex(k.second[1]), k.second[2]];
  }
  if (k.tile) b.trim = hex('#5a3a28');
  const g = gable(b, X, c, b.pts, b.top, pitch, lay, T, {
    i0,
    ov: any && front ? 0.06 : 0.42,
    oe: front ? 0.45 : 0.02,
  });
  [b.layer, b.tint] = keep;
  const e = b.E[fi],
    th = Math.atan2(e.n.x, -e.n.y);
  if (front) {
    const near = dist(g.R0, e.m) < dist(g.R1, e.m) ? g.R0 : g.R1;
    kit.put('gable_truss', near.x + e.n.x * 0.2, near.y + e.n.y * 0.2, b.top + g.h, th, { paint: b.stone });
    const n = span > 8 ? 2 : 1;
    for (let q = 0; q < n; q++) {
      const s = (q - (n - 1) / 2) * 1.5;
      kit.put('attic', near.x + e.u.x * s, near.y + e.u.y * s, b.top + g.h * 0.2, th, { paint: b.stone, seed: r() });
    }
  } else if (k.dormers) {
    const n = Math.max(1, Math.floor(e.L / 3.3));
    for (let q = 0; q < n; q++) {
      const s = ((q + 0.5) * e.L) / n;
      kit.put(k.dormers, e.a.x + e.u.x * s - e.n.x * 0.9, e.a.y + e.u.y * s - e.n.y * 0.9, b.top + 0.9 * pitch - 0.1, th, {
        paint: b.stone,
        stone: b.stone,
        seed: r(),
      });
    }
  }
  const p = lerp(g.R0, g.R1, b.unit === undefined ? 0.06 : 0.5);
  if (b.unit === undefined || b.unit % 2 === 0) kit.put('chimney', p.x, p.y, b.top + g.h - 0.6, th, {});
}

/** Two-slope roof over a four-sided outline. The ridge runs along edge i0, or along the long side. */
function gable(b, X, c, q, y, pitch, layer, tint, o = {}) {
  const { S } = X;
  const i0 = o.i0 ?? (dist(q[0], q[1]) < dist(q[1], q[2]) ? 1 : 0);
  const A = q[i0],
    B = q[(i0 + 1) % 4],
    C = q[(i0 + 2) % 4],
    D = q[(i0 + 3) % 4],
    w = (dist(B, C) + dist(A, D)) / 2,
    h = (w / 2) * pitch,
    ov = o.ov ?? 0.42,
    oe = o.oe ?? 0.35,
    R0 = lerp(A, D, 0.5),
    R1 = lerp(B, C, 0.5),
    Ln = dist(R0, R1),
    u = { x: (R1.x - R0.x) / Ln, y: (R1.y - R0.y) / Ln },
    ex = (p, s, t, base) => ({
      x: p.x + u.x * s + (base ? ((p.x - base.x) / dist(p, base)) * t : 0),
      y: p.y + u.y * s + (base ? ((p.y - base.y) / dist(p, base)) * t : 0),
    });
  for (const [P, Q, M0, M1, sg] of [
    [A, B, R0, R1, 1],
    [D, C, R0, R1, -1],
  ]) {
    const p = ex(P, -oe, ov, M0),
      t = ex(Q, oe, ov, M1),
      m0 = ex(M0, -oe),
      m1 = ex(M1, oe),
      dn = ov * pitch,
      sl = Math.hypot(w / 2 + ov, h + dn),
      nx = (P.x - M0.x) / (w / 2),
      ny = (P.y - M0.y) / (w / 2),
      k = Math.hypot(1, pitch),
      N = [(nx * pitch) / k, 1 / k, (ny * pitch) / k],
      len = Ln + 2 * oe;
    const V = [
        [p.x, y - dn, p.y],
        [t.x, y - dn, t.y],
        [m1.x, y + h, m1.y],
        [m0.x, y + h, m0.y],
      ],
      uv = [
        [0, 0],
        [len, 0],
        [len, sl],
        [0, sl],
      ];
    S.quad(c, sg > 0 ? V : [V[1], V[0], V[3], V[2]], N, sg > 0 ? uv : [uv[1], uv[0], uv[3], uv[2]], layer, tint);
    const lo = V.map(([x, yy, z]) => [x, yy - 0.16, z]),
      wh = [...(b.trim || b.stone), 0];
    S.quad(
      c,
      sg > 0 ? [lo[1], lo[0], lo[3], lo[2]] : lo,
      N.map((v) => -v),
      uv,
      L.plain,
      wh,
    );
    S.quad(
      c,
      sg > 0 ? [lo[0], lo[1], V[1], V[0]] : [lo[1], lo[0], V[0], V[1]],
      [nx, 0, ny],
      [
        [0, 0],
        [len, 0],
        [len, 0.16],
        [0, 0.16],
      ],
      L.plain,
      wh,
    );
    for (const [s, a0, a1, z] of [
      [-1, 0, 3, -1],
      [1, 1, 2, 1],
    ]) {
      const f = [lo[a0], lo[a1], V[a1], V[a0]];
      S.quad(
        c,
        s * sg > 0 ? f : [f[1], f[0], f[3], f[2]],
        [u.x * z, 0, u.y * z],
        [
          [0, 0],
          [sl, 0],
          [sl, 0.16],
          [0, 0.16],
        ],
        L.plain,
        wh,
      );
    }
  }
  for (const [P, Q, M, s] of [
    [D, A, R0, -1],
    [B, C, R1, 1],
  ])
    S.tri(
      c,
      [
        [P.x, y, P.y],
        [Q.x, y, Q.y],
        [M.x, y + h, M.y],
      ],
      [u.x * s, 0, u.y * s],
      [
        [0, y - b.y0],
        [w, y - b.y0],
        [w / 2, y + h - b.y0],
      ],
      b.layer,
      b.tint,
    );
  return { h, R0, R1, u, w };
}

const HOUSE_WALL = [
  ['clapboard', '#e6e1d6', 1],
  ['clapboard', '#c9d0d2', 1],
  ['clapboard', '#d9cba9', 1],
  ['clapboard', '#a9b7a4', 1],
  ['clapboard', '#8c9cab', 1],
  ['stucco', '#e6d9c2', 0.8],
  ['stucco', '#d9c4a3', 0.8],
  ['brick_red', '#a86a55', 0.3],
  ['brick_brown', '#a08270', 0.3],
  ['clapboard', '#b8a58c', 1],
];
/** Houses, existing and new: pitched roof, porch, chimney, garage-free front yard. */
function house(b, X) {
  const { S, kit } = X,
    c = S.chunk(b.c.x, b.c.y),
    r = b.r,
    m = minRect(b.pts);
  if (!m) return;
  const k = Math.sqrt(m.fill),
    R = { ...m, hw: m.hw * k, hd: m.hd * k },
    q = rectPts(R),
    look = b.existing ? {} : b.look,
    tiled = !!look.tile,
    from = b.existing ? localHouse(b) : b.st.house || b.st.wall,
    w = (b.existing && tagged(b)) || from[Math.floor(b.seed * from.length)];
  b.layer = L[w[0]];
  b.tint = [...hex(w[1]), w[2]];
  b.trim = hex('#ece7db');
  b.paint = hex(r() < 0.75 ? '#efebe1' : '#2c3134');
  b.stone = b.trim;
  const st = Math.max(1, Math.min(3, b.stories)),
    fh = 2.85,
    base = 0.55,
    y0 = Math.max(...q.map((p) => X.terrain.at(p.x, p.y))) + 0.05,
    top = y0 + base + st * fh;
  b.y0 = y0;
  b.H = top;
  const small = R.hw * R.hd * 4 < 46;
  let fi = 0,
    fd = 1e9;
  for (let i = 0; i < 4; i++) {
    const a = q[i],
      e = q[(i + 1) % 4],
      mm = lerp(a, e, 0.5),
      n = { x: (e.y - a.y) / dist(a, e), y: -(e.x - a.x) / dist(a, e) },
      s = X.nearStreet({ x: mm.x + n.x * 4, y: mm.y + n.y * 4 }, 18);
    const d = s ? lineDist(mm, s.pts) : 1e3;
    if (d < fd) {
      fd = d;
      fi = i;
    }
  }
  const conc = [...hex('#9a968d'), 0.8];
  for (let i = 0; i < 4; i++) {
    const a = q[i],
      e = q[(i + 1) % 4],
      Ln = dist(a, e),
      u = { x: (e.x - a.x) / Ln, y: (e.y - a.y) / Ln },
      n = { x: u.y, y: -u.x },
      th = Math.atan2(n.x, -n.y),
      P = (s, y, d = 0) => [a.x + u.x * s + n.x * d, y, a.y + u.y * s + n.y * d],
      wall = (s0, s1, ya, yb, l = b.layer, t = b.tint) => {
        if (s1 > s0 + 0.01 && yb > ya + 0.01)
          S.quad(
            c,
            [P(s0, ya), P(s1, ya), P(s1, yb), P(s0, yb)],
            [n.x, 0, n.y],
            [
              [s0, ya - y0 + 1],
              [s1, ya - y0 + 1],
              [s1, yb - y0 + 1],
              [s0, yb - y0 + 1],
            ],
            l,
            t,
          );
      };
    wall(0, Ln, b.low - 1, y0 + base, L.concrete, conc);
    if (small) {
      wall(0, Ln, y0 + base, top);
      continue;
    }
    for (let f = 0; f < st; f++) {
      const yy = y0 + base + f * fh,
        n2 = Math.max(1, Math.floor(Ln / (i === fi ? 3 : 3.8))),
        step = Ln / n2;
      let s0 = 0;
      for (let z = 0; z < n2; z++) {
        const s = (z + 0.5) * step,
          door = f === 0 && i === fi && z === Math.floor(n2 / 2);
        if (!door && r() < (i === fi ? 0.06 : 0.25)) continue;
        const ww = 1.05,
          hh = door ? 2.55 : 1.45,
          yb = door ? yy : yy + 0.85;
        wall(s0, s - ww / 2 - (door ? 0.025 : 0), yy, yy + fh);
        wall(s - ww / 2, s + ww / 2, yy, yb);
        wall(s - ww / 2 - (door ? 0.025 : 0), s + ww / 2 + (door ? 0.025 : 0), yb + hh, yy + fh);
        s0 = s + ww / 2 + (door ? 0.025 : 0);
        kit.put(door ? 'door_plain' : b.seed < 0.25 && i === fi ? 'win_shutter' : 'win_hung', a.x + u.x * s, a.y + u.y * s, yb, th, {
          sy: door ? 1 : hh / 1.75,
          paint: door ? hex(['#6d2722', '#24405a', '#2e4a38', '#e8e3d8', '#33302c'][Math.floor(r() * 5)]) : b.paint,
          stone: b.trim,
          seed: r(),
        });
        if (door && Ln > 6.5 && fd < 40)
          kit.put('porch', a.x + u.x * s, a.y + u.y * s, y0, th, {
            paint: b.trim,
            stone: hex('#a39d92'),
            sx: Math.min(1.5, (Ln - 0.4) / 4.6),
            sz: b.use === 'duplex' ? 0.8 : 0.95,
          });
      }
      wall(s0, Ln, yy, yy + fh);
    }
  }
  const T = tiled ? [...hex('#b5694a'), 0.35] : [...hex(['#5a5550', '#6e655b', '#474a4f', '#7a5a4a', '#585f5a'][Math.floor(r() * 5)]), 0.85],
    g = gable(b, X, c, q, top, 0.42 + r() * 0.3, tiled ? L.clay : L.shingle, T);
  if (!small && r() < 0.55) {
    const p = lerp(g.R0, g.R1, 0.25 + r() * 0.5);
    kit.put('chimney', p.x + g.u.y * 1.2, p.y - g.u.x * 1.2, top + g.h * 0.72, Math.atan2(g.u.x, -g.u.y), {});
  }
}
