// The app: picks a place, gets its data, asks for the plan and hands both versions to the 3D view.
import { CityView, TIMES } from './render/scene.js';
import { Labels } from './render/names.js';
import { STYLE_LIST } from './plan/styles.js';
import { EXAMPLES } from './examples.js';
import { fetchPlace } from './data/overture.js';
import { fetchTerrain, makeTerrain } from './data/terrain.js';
import { makeLocal, centroid } from './data/geo.js';
import { geocode, parseSpot } from './data/geocode.js';
import { loadTowns, findTowns } from './data/towns.js';
import { recall, remember, keyOf } from './data/store.js';

const PREVIEW = import.meta.env.VITE_PREVIEW === '1'; // the shared preview cannot reach outside data
const BASE = import.meta.env.BASE_URL;
const RADIUS = 950;
const TOUCH = matchMedia('(pointer: coarse)').matches;
const $ = (id) => document.getElementById(id);
const say = (n) => Number(n).toLocaleString('en-US');

const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem('liveable-city')) || {};
  } catch {
    return {};
  }
})();
const S = { style: 'mix', density: 2, time: 'noon', quality: 'auto', names: true, places: [], ...saved };
const save = () => {
  try {
    localStorage.setItem(
      'liveable-city',
      JSON.stringify({ style: S.style, density: S.density, time: S.time, quality: S.quality, auto: S.auto, names: S.names, places: S.places }),
    );
  } catch {
    /* fine */
  }
};

let view,
  place = null,
  terrain = null,
  job = 0;

/* ---------- plan worker ---------- */
const worker = new Worker(new URL('./plan/worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
worker.onmessage = ({ data }) => {
  const w = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error) w?.no(new Error(data.error));
  else w?.ok(data);
};
worker.onerror = (e) => {
  for (const w of waiting.values()) w.no(new Error(e.message || 'The planner stopped'));
  waiting.clear();
};
let sent = null;
function plan() {
  const id = ++plan.n,
    fresh = sent !== place;
  sent = place;
  return new Promise((ok, no) => {
    waiting.set(id, { ok, no });
    worker.postMessage({ id, place: fresh ? place : undefined, options: { style: S.style, density: S.density } });
  });
}
plan.n = 0;

/* ---------- messages ---------- */
function cover(title, text = '', part = 0) {
  $('cover').classList.add('on');
  $('cover-b').hidden = true;
  $('cover').querySelector('i').hidden = false;
  if (title) $('cover-t').textContent = title;
  $('cover-p').textContent = text;
  $('bar').style.width = Math.round(part * 100) + '%';
}
function trouble(title, text) {
  cover(title, text);
  $('cover-b').hidden = false;
  $('cover').querySelector('i').hidden = true;
  $('cover-b').focus();
}
const uncover = () => $('cover').classList.remove('on');
let hintTimer;
function hint(text, ms = 7000) {
  $('hint').textContent = text;
  clearTimeout(hintTimer);
  if (ms) hintTimer = setTimeout(() => ($('hint').textContent = ''), ms);
}

/* ---------- opening a place ---------- */
async function getPlace(spot, tell) {
  const example = spot.id && EXAMPLES.find((e) => e.id === spot.id);
  if (example) {
    const d = await (await fetch(`${BASE}examples/${example.id}.json`)).json(),
      t = d.terrain;
    for (const b of d.buildings) b.c = centroid(b.pts); // left out of the file to keep it small
    return { data: d, ground: makeTerrain(Float32Array.from(t.h), t.N, t.S) };
  }
  const key = keyOf(spot.lat, spot.lon),
    old = await recall(key);
  if (old) return { data: old, ground: makeTerrain(Float32Array.from(old.terrain.h), old.terrain.N, old.terrain.S) };
  const [data, ground] = await Promise.all([fetchPlace(spot.lat, spot.lon, RADIUS, tell), fetchTerrain(makeLocal(spot.lat, spot.lon), RADIUS)]);
  data.terrain = { h: ground.h, N: ground.N, S: ground.S };
  remember(key, data);
  return { data, ground };
}
async function open(spot) {
  const me = ++job,
    name = spot.name;
  $('hits').hidden = true;
  cover(name, 'Getting buildings, streets and trees', 0.05);
  let got;
  try {
    got = await getPlace(spot, (p, what) => me === job && cover(name, `${what} loaded`, 0.05 + p * 0.4));
  } catch (e) {
    console.error(e);
    if (me === job) trouble('The map data did not load', 'Check your internet connection, then try again.');
    return;
  }
  if (me !== job) return;
  if (!got.data.streets.length && !got.data.buildings.length)
    return trouble('Nothing is mapped here', 'Try a spot in the middle of a town in the US or Canada.');
  place = got.data;
  terrain = got.ground;
  S.spot = spot;
  if (!spot.id || !PREVIEW) history.replaceState(null, '', spot.id ? '#' + spot.id : `#at_${spot.lat.toFixed(5)}_${spot.lon.toFixed(5)}`);
  const at = place.place,
    st = at?.region?.slice(-2),
    label = spot.id || spot.typed ? name : at?.name ? at.name + (st ? ', ' + st : '') : name;
  $('place').textContent = label;
  S.here = spot.id || keyOf(spot.lat, spot.lon);
  if (!spot.id) keep({ name: label, lat: spot.lat, lon: spot.lon });
  places();
  await rebuild(me, true);
}
/** Plans and draws the current place again, for a new place or a changed option. */
async function rebuild(me = ++job, fresh = false) {
  if (!place) return;
  const name = $('place').textContent;
  if (fresh) cover(name, 'Working out a walkable plan', 0.5);
  else hint('Redrawing the neighborhood', 0);
  let r;
  try {
    r = await plan();
  } catch (e) {
    console.error(e);
    if (me === job) trouble('This spot could not be planned', 'Try a point a little closer to the middle of town.');
    return;
  }
  if (me !== job) return;
  if (fresh) cover(name, 'Putting up the buildings', 0.65);
  await new Promise((f) => setTimeout(f, 30));
  try {
    await view.build(place, r.plans, terrain, (p) => fresh && cover(name, 'Putting up the buildings', 0.65 + p * 0.33));
  } catch (e) {
    console.error(e);
    if (me === job) trouble('The 3D view ran out of room', 'Close other tabs or choose Light under Detail, then reload.');
    return;
  }
  if (me !== job) return;
  if (fresh || !r.verdict.ok) view.aerial();
  describe(r);
  setMode(r.verdict.ok ? (fresh ? 'plan' : view.mode) : 'today');
  if (fresh) {
    cover(name, 'Turning on the lights', 0.99);
    await new Promise((f) => setTimeout(f, 30));
    view.draw();
  }
  uncover();
  hint(
    r.verdict.ok
      ? fresh
        ? TOUCH
          ? 'Drag to move, use two fingers to turn and zoom.'
          : 'Drag to move, right-drag to turn, scroll to zoom. Double-click a street to stand there.'
        : ''
      : document.body.classList.contains('folded')
        ? r.verdict.reason
        : '',
    r.verdict.ok ? 9000 : 0,
  );
  if (S.quality === 'auto') measure();
}
/** Remembers a place the person opened, newest first, in this browser. */
function keep(p) {
  const k = keyOf(p.lat, p.lon);
  if (S.places.some((q) => keyOf(q.lat, q.lon) === k)) return;
  const twins = S.places.filter((q) => q.name.replace(/ \(\d+\)$/, '') === p.name).length;
  S.places = [{ ...p, name: twins ? `${p.name} (${twins + 1})` : p.name }, ...S.places].slice(0, 12);
  save();
}
function places() {
  const nav = $('examples');
  nav.textContent = '';
  const row = (p, note, id, drop) => {
    const d = document.createElement('div'),
      b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = id;
    b.textContent = p.name;
    if (note) {
      const s = document.createElement('small');
      s.textContent = note;
      b.append(' ', s);
    }
    b.setAttribute('aria-pressed', S.here === id);
    b.onclick = () => open(drop ? { ...p, typed: true } : p);
    d.append(b);
    if (drop) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'drop';
      x.textContent = '×';
      x.setAttribute('aria-label', `Remove ${p.name} from the list`);
      x.onclick = drop;
      d.append(x);
    }
    nav.append(d);
  };
  if (!PREVIEW)
    for (const p of S.places)
      row(p, '', keyOf(p.lat, p.lon), () => {
        S.places = S.places.filter((q) => q !== p);
        save();
        places();
      });
  for (const e of EXAMPLES) row(e, e.note, e.id);
}
function describe({ verdict, plans }) {
  const ok = verdict.ok,
    box = $('stats');
  box.textContent = '';
  $('kind').textContent = ok ? `${verdict.label}, up to ${plans.plan.stats.max} stories` : 'Left as it is';
  for (const b of $('mode').children) b.disabled = !ok && b.dataset.m === 'plan';
  if (!ok) {
    const p = document.createElement('p');
    p.textContent = verdict.reason;
    box.append(p);
    return;
  }
  const s = plans.plan.stats;
  const rows = [
    [`${say(s.homes)}`, `homes, from about ${say(s.homesNow)} today`],
    [
      `${s.people >= s.peopleNow ? '+' : '−'}${say(Math.abs(s.people - s.peopleNow))}`,
      `${s.people >= s.peopleNow ? 'more' : 'fewer'} people housed: about ${say(s.people)}, from ${say(s.peopleNow)} today`,
    ],
    [say(s.shops), 'shops and workplaces at street level'],
    [say(s.trees), 'trees in the center'],
    [say(s.kept), 'existing buildings kept'],
  ];
  if (s.parking > 40) rows.push([say(s.parking), 'parking spaces turned into places']);
  if (s.newStreets) rows.push([say(s.newStreets), s.newStreets === 1 ? 'new walking street or lane' : 'new walking streets and lanes']);
  for (const [n, label] of rows) {
    const d = document.createElement('div'),
      t = document.createElement('dt'),
      v = document.createElement('dd');
    t.textContent = label;
    v.textContent = n;
    d.append(t, v);
    box.append(d);
  }
}
function setMode(m) {
  view.setMode(m);
  for (const b of $('mode').children) b.setAttribute('aria-checked', b.dataset.m === view.mode);
}

/* ---------- detail that suits this computer ---------- */
function setQuality(q) {
  S.level = q;
  view.setQuality(q);
}
let measuring = 0;
/** Draws a second of frames back to back and steps the detail down if they come too slowly. */
function measure(round = 0) {
  const id = ++measuring,
    gaps = [];
  let last = 0;
  const tick = (t) => {
    if (id !== measuring || document.hidden) return;
    if (last) gaps.push(t - last);
    last = t;
    view.dirty(true);
    if (gaps.length < 36) return requestAnimationFrame(tick);
    const mid = gaps.slice(10).sort((a, b) => a - b)[13],
      next = { high: 'medium', medium: 'low' }[S.level];
    if (mid > (S.level === 'high' ? 27 : 36) && next && round < 2) {
      setQuality(next);
      S.auto = next;
      save();
      setTimeout(() => measure(round + 1), 400);
    }
  };
  setTimeout(() => requestAnimationFrame(tick), 900);
}

/* ---------- controls ---------- */
function segments(id, options, key) {
  for (const [value, label] of options) {
    const l = document.createElement('label'),
      i = document.createElement('input'),
      s = document.createElement('span');
    Object.assign(i, { type: 'radio', name: id, value, id: `${id}-${value}`, checked: String(S[key]) === String(value) });
    s.textContent = label;
    l.append(i, s);
    $(id).append(l);
  }
}
function controls() {
  segments(
    'density',
    [
      [1, 'Gentle'],
      [2, 'Balanced'],
      [3, 'Bold'],
    ],
    'density',
  );
  segments(
    'time',
    Object.entries(TIMES).map(([k, t]) => [k, t.name]),
    'time',
  );
  for (const [k, n] of STYLE_LIST) $('style').append(new Option(n, k, false, k === S.style));
  $('quality').value = S.quality;
  places();

  let later;
  const soon = () => {
    clearTimeout(later);
    later = setTimeout(() => rebuild(), 160);
  };
  $('style').onchange = (e) => {
    S.style = e.target.value;
    save();
    soon();
  };
  const note = () =>
    ($('change-note').textContent = [
      '',
      'Most of today stays. Small buildings of 2 or 3 stories fill the gaps.',
      'The middle is rebuilt with shops and homes. Some houses stay.',
      'Full city blocks of up to 6 stories, with more walking streets.',
    ][S.density]);
  note();
  $('names-on').checked = S.names;
  $('names-on').onchange = (e) => {
    S.names = view.labels.on = e.target.checked;
    save();
    view.dirty();
  };
  $('stay-on').onchange = (e) => {
    view.marked = e.target.checked;
    if (view.marked && view.mode === 'today' && view.worlds.plan) setMode('plan');
    view.showStay();
  };
  $('density').onchange = (e) => {
    S.density = +e.target.value;
    note();
    save();
    soon();
  };
  $('time').onchange = (e) => {
    S.time = e.target.value;
    save();
    view.setTime(S.time);
  };
  $('quality').onchange = (e) => {
    S.quality = e.target.value;
    save();
    if (S.quality === 'auto') {
      setQuality('high');
      measure();
    } else {
      measuring++;
      setQuality(S.quality);
    }
  };
  $('mode').onclick = (e) => {
    const m = e.target.dataset.m;
    if (m) setMode(m);
  };
  $('walk').onclick = () => {
    view.enterWalk();
    $('view').focus();
  };
  $('tour').onclick = () => {
    view.startTour();
    hint('Touch or click the view to take over.');
    $('view').focus();
  };
  $('up').onclick = () => (view.walk ? view.aerialFromWalk() : view.aerial());
  $('fold').onclick = () => fold(!document.body.classList.contains('folded'));
  $('cover-b').onclick = uncover;
  $('about').onclick = () => $('credits').showModal();
  $('here').onclick = () => {
    const p = view.lookingAt(),
      g = makeLocal(place.lat, place.lon).toLatLon(p.x, p.y);
    open({ ...g, name: 'This spot' });
  };
  $('snap').onclick = () => {
    const a = document.createElement('a');
    a.href = view.picture();
    a.download = `${$('place').textContent} ${view.mode === 'plan' ? 'walkable' : 'today'}.jpg`;
    a.click();
  };
  if (PREVIEW) for (const id of ['search', 'here', 'snap']) $(id).hidden = true;
  $('preview-note').hidden = !PREVIEW;

  $('search').onsubmit = async (e) => {
    e.preventDefault();
    const q = $('q').value.trim();
    if (!q) return;
    clearTimeout(typing);
    asked++;
    const box = $('hits');
    box.hidden = false;
    box.textContent = 'Searching';
    let list = [];
    // towns come from the list inside the app; only addresses need the search service
    if (!parseSpot(q) && !/\d/.test(q))
      try {
        const t = findTowns(await loadTowns(BASE), q),
          exact = t.filter((h) => h.exact);
        list = exact.length ? exact : t;
      } catch {
        /* fall through to the search service */
      }
    try {
      if (!list.length) list = await geocode(q);
    } catch {
      box.textContent = 'The address search did not answer. You can also type coordinates such as 30.7488, -99.2303.';
      return;
    }
    if (!list.length) {
      box.textContent = 'No match in the US or Canada. Try adding the state or province.';
      return;
    }
    if (list.length === 1) return pick(list[0], !parseSpot(q));
    offer(list);
  };
  const pick = (h, typed = true) => {
    $('q').value = '';
    $('q').setAttribute('aria-expanded', false);
    open({ lat: h.lat, lon: h.lon, name: h.name, typed });
  };
  const offer = (list) => {
    const box = $('hits');
    box.textContent = '';
    box.hidden = !list.length;
    $('q').setAttribute('aria-expanded', !!list.length);
    for (const h of list) {
      const li = document.createElement('li'),
        b = document.createElement('button');
      b.type = 'button';
      b.textContent = h.full || h.name;
      b.onclick = () => pick(h);
      li.append(b);
      box.append(li);
    }
  };
  let typing,
    asked = 0;
  $('q').oninput = () => {
    clearTimeout(typing);
    const q = $('q').value.trim(),
      me = ++asked;
    if (q.length < 2 || /\d|https?:/.test(q)) return offer([]);
    typing = setTimeout(async () => {
      try {
        const t = findTowns(await loadTowns(BASE), q);
        if (me === asked) offer(t);
      } catch {
        /* suggestions are a bonus */
      }
    }, 120);
  };
  $('q').onkeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      $('hits').querySelector('button')?.focus();
    }
  };
  $('hits').onkeydown = (e) => {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const l = [...$('hits').querySelectorAll('button')],
      i = l.indexOf(document.activeElement) + d;
    (l[i] || (i < 0 ? $('q') : l[l.length - 1])).focus();
  };
  addEventListener('keydown', (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) || e.metaKey || e.ctrlKey || e.key.toLowerCase() !== 't') return;
    const other = view.mode === 'plan' ? 'today' : 'plan';
    if (view.worlds[other]) setMode(other);
  });
  const go = $('go');
  go.onpointerdown = (e) => {
    go.setPointerCapture(e.pointerId);
    view.keys.add('w');
    view.tour = null;
    view.dirty();
  };
  go.onpointerup = go.onpointercancel = () => view.keys.delete('w');
  go.oncontextmenu = (e) => e.preventDefault();
  view.onwalk = (on) => {
    $('walk').setAttribute('aria-pressed', on);
    go.hidden = !on;
    if (on) hint(TOUCH ? 'Drag to look around.' : 'Arrow keys or W A S D to walk, Shift to go faster, drag to look, Esc to rise up.');
  };
}
function fold(on) {
  document.body.classList.toggle('folded', on);
  $('fold').setAttribute('aria-expanded', !on);
  $('fold').firstElementChild.textContent = on ? 'Show options' : 'Hide options';
}
async function credits() {
  const m = await (await fetch(`${BASE}models/credits.json`)).json();
  for (const c of m) {
    const li = document.createElement('li'),
      a = document.createElement('a');
    a.href = c.url;
    a.rel = 'noreferrer';
    a.textContent = c.title;
    li.append(a, ` by ${c.by}`);
    $('models').append(li);
  }
}
function fromHash() {
  const h = decodeURIComponent(location.hash.slice(1)),
    m = /^at_(-?[\d.]+)_(-?[\d.]+)$/.exec(h);
  if (m && !PREVIEW) {
    // a place from the list keeps the name it was added with
    const p = S.places.find((q) => q.lat.toFixed(5) === m[1] && q.lon.toFixed(5) === m[2]);
    return p ? { ...p, typed: true } : { lat: +m[1], lon: +m[2], name: 'Your spot' };
  }
  return EXAMPLES.find((e) => e.id === h) || EXAMPLES[0];
}

async function start() {
  cover('Loading Liveable City', 'Getting the building parts ready', 0.02);
  if (innerWidth < 760) fold(true);
  try {
    view = new CityView($('view'), BASE);
  } catch (e) {
    console.error(e);
    return trouble('This browser cannot draw 3D', 'Try a current version of Chrome, Edge, Safari or Firefox with graphics acceleration turned on.');
  }
  window.view = view;
  view.labels = new Labels($('names'), $('where'));
  view.labels.on = S.names;
  controls();
  credits().catch(() => {});
  setQuality(S.quality === 'auto' ? S.auto || (TOUCH ? 'medium' : 'high') : S.quality);
  view.setTime(S.time);
  addEventListener('resize', () => view.resize(innerWidth, innerHeight));
  try {
    await view.load((p) => cover('', 'Getting the building parts ready', p * 0.5));
  } catch (e) {
    console.error(e);
    return trouble('Some files did not load', 'Reload the page to try again.');
  }
  view.resize(innerWidth, innerHeight);
  const loop = (t) => {
    requestAnimationFrame(loop);
    view.frame(t);
  };
  requestAnimationFrame(loop);
  addEventListener('hashchange', () => {
    const s = fromHash();
    if (s.id !== S.spot?.id || !s.id) open(s);
  });
  await open(fromHash());
  document.documentElement.dataset.ready = '1';
}
start();
