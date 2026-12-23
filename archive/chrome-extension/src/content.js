/* Shows the walkable-neighborhood proposal on Google Maps: a plan overlay on the map, 3D buildings in Street View. */
(function () {
  if (window.__wnLoaded) return;
  window.__wnLoaded = true;
  const { geo, analyze, sv, styles } = window.WN;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MIN_ZOOM = 14.5;           // below this the plan overlay is too small to read

  const COLORS = {
    mixed_use: { roof: '#e8743b', wall: '#b9531f', label: 'Mixed-use: shops below, homes above' },
    apartment: { roof: '#d9822b', wall: '#a85f17', label: 'Small apartment building (4–5 stories)' },
    townhomes: { roof: '#e6a04f', wall: '#b77a33', label: 'Townhomes' },
    triplex: { roof: '#efbd73', wall: '#c4914b', label: 'Triplex' },
    duplex: { roof: '#f5d59f', wall: '#cdb07a', label: 'Duplex' },
    keep: { roof: '#9aa5b1', wall: '#6b7682', label: 'Kept as is (incl. many single-family homes)' },
    plaza: { roof: '#d8cbb3', label: 'Town square / car-free street' },
    main_street: { stroke: '#d6336c', width: 7, label: 'Main street: wide sidewalks, slow traffic' },
    complete_street: { stroke: '#1c7ed6', width: 6, label: 'Protected bike lanes and street trees' },
    slow_street: { stroke: '#2f9e44', width: 4, label: 'Narrow shared street for bikes and walking' },
  };

  const settings = { enabled: true, extrude: true, ignoreScope: false, style: 'mixed', seed: 1, selR: 450, density: 0, aligns: {}, quality: 'auto' }; // density 0: let the town's size pick the starting level
  // Ten levels, each adding roughly 1.5-2x the floor space of the one before (see analyze.js)
  const DENSITY_LABEL = ['', 'Gentle: today\'s suburb with light infill. Most houses stay; some lots get a duplex or a garden; 2-story shops on part of the main street',
    'Light: up to 3 stories, houses, duplexes and triplexes behind front yards, some lots left as lawn',
    'Moderate: up to 4 stories, townhomes and small apartments, small front yards',
    'Medium: up to 5 stories, the default mix, close to the sidewalk',
    'Dense: apartments up to 6 stories, wide and deep, side by side at the sidewalk',
    'Mid-rise city: continuous 5 to 8 story blocks, like Paris, with a subway and buses',
    'Big-city blocks: 7 to 12 stories, like Brooklyn or Manhattan avenues',
    'High-rise city: towers up to about 30 stories on street-wall podiums, like Vancouver or Manhattan',
    'Hong Kong density: slender towers up to about 60 stories, packed close, over shops at street level',
    'Extreme density: towers past 100 stories, almost every lot built up, beyond anywhere today'];
  const SEL_MIN = 150, SEL_MAX = 1500; // meters: the circle you analyze
  const state = { result: null, osm: null, loading: false, error: null, analyzedAt: null, lastUrl: '', before: false, sel: null, force: false };

  // ---------- data ----------
  function fetchOsm(lat, lon, radius) {
    if (window.__wnFetch) return window.__wnFetch(lat, lon, radius); // test harness hook outside the extension
    // a port, so the background can report progress while it downloads
    try {
      const port = chrome.runtime.connect({ name: 'wn-fetch' });
      return new Promise((resolve, reject) => {
        port.onMessage.addListener((m) => {
          if (m.type === 'progress') { state.progress = m.p; renderPanel(); return; }
          port.disconnect();
          m.type === 'done' ? resolve(m.data) : reject(new Error(m.error || 'Fetch failed'));
        });
        port.onDisconnect.addListener(() => reject(new Error((chrome.runtime.lastError && chrome.runtime.lastError.message) || 'extension was reloaded; refresh the page')));
        port.postMessage({ lat, lon, radius });
      });
    } catch (e) { /* fall back to a one-shot message */ }
    return new Promise((resolve, reject) => chrome.runtime.sendMessage({ type: 'wn-fetch', lat, lon, radius }, (r) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      r && r.ok ? resolve(r.data) : reject(new Error((r && r.error) || 'Fetch failed'));
    }));
  }

  /** Ground heights for the circle (see background.js); null when unavailable, and then the ground stays flat. */
  function fetchTerrain(lat, lon, radius) {
    if (window.__wnTerrain) return window.__wnTerrain(lat, lon, radius);
    if (window.__wnFetch) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const port = chrome.runtime.connect({ name: 'wn-fetch' });
        port.onMessage.addListener((m) => { if (m.type === 'progress') return; port.disconnect(); resolve(m.type === 'done' ? m.data : null); });
        port.onDisconnect.addListener(() => resolve(null));
        port.postMessage({ kind: 'terrain', lat, lon, radius });
      } catch (e) { resolve(null); }
    });
  }

  function reanalyze() {
    if (!state.osm || !state.analyzedAt) return;
    state.result = analyze.analyze(state.osm, state.analyzedAt, { ignoreScope: settings.ignoreScope, seed: settings.seed, density: +settings.density || 0,
      area: state.analyzedAt.r ? { radius: state.analyzedAt.r } : null, force: state.force });
  }

  /** Analyze the circle on the map, or (in Street View) a circle of the same size around where you stand. */
  function analyzeSelection(force = false) {
    const v = currentView(); if (!v) return;
    const c = v.mode === 'sv' || !state.sel ? { lat: v.lat, lon: v.lon, r: settings.selR } : Object.assign({}, state.sel);
    if (v.mode === 'map') state.sel = Object.assign({}, c);
    state.force = force;
    runAnalysis(c);
  }

  let runId = 0;
  async function runAnalysis(view) {
    const id = ++runId; // only the latest request may change the panel
    state.loading = true; state.error = null; state.progress = { stage: 'start' }; state.loadStart = Date.now(); renderPanel();
    const terrainP = fetchTerrain(view.lat, view.lon, Math.round((view.r || 650) + 360)).catch(() => null);
    try {
      const osm = await fetchOsm(+view.lat.toFixed(5), +view.lon.toFixed(5), Math.round((view.r || 650) + 300));
      if (id !== runId) return;
      state.osm = osm;
      state.analyzedAt = { lat: view.lat, lon: view.lon, r: view.r || null };
      state.error = null;
      state.progress = { stage: 'analyze' }; renderPanel();
      state.terrain = await Promise.race([terrainP, new Promise((r) => setTimeout(() => r(null), 4000))]);
      if (!state.terrain) terrainP.then((t) => { if (t && id === runId) { state.terrain = t; draw(); } });
      if (id !== runId) return;
      await new Promise((r) => setTimeout(r, 30)); // let the panel paint before the heavy work
      reanalyze();
      if (state.result && state.result.verdict === 'candidate' && inSV()) {
        state.progress = { stage: 'draw' }; renderPanel();
        await new Promise((r) => setTimeout(r, 30));
      }
    } catch (e) {
      if (id !== runId) return;
      // keep a proposal that already covers this spot; only show the error when there is nothing to draw
      if (state.result && state.result.center && geo.distM(state.result.center, view) < state.result.tier.radius) state.refreshFailed = true;
      else { state.error = e.message || String(e); state.result = null; }
    }
    state.loading = false;
    renderPanel(); draw();
  }

  // ---------- view ----------
  /** Either {mode:'sv', lat, lon, heading, pitch, fov} or {mode:'map', lat, lon, zoom, tilted}. */
  function currentView() {
    const s = sv.parseStreetViewUrl(location.href);
    if (s) return Object.assign({ mode: 'sv' }, s);
    const m = geo.parseMapsUrl(location.href, window.innerHeight);
    return m && Object.assign({ mode: 'map' }, m);
  }

  // ---------- layers ----------
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.id = 'wn-overlay';
  document.documentElement.appendChild(svg);
  const canvas = document.createElement('canvas');
  canvas.id = 'wn-sv';
  document.documentElement.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  function el(tag, attrs, parent) {
    const n = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  // Street View: a WebGL scene (dist/scene3d.js) when available, else the older 2D canvas drawing.
  let s3 = null, s3canvas = null, s3failed = false, liveCam = null, walk = null, shownCam = null, sharpTimer = 0;
  let walkDrag = null, walkLoop = 0, refineTimer = 0;
  const keys = new Set();
  // Draw the 3D scene inside Google's own page, right on top of the Street View photo but under Google's controls
  // (search box, back arrow, Share, the exit X, zoom). Those then sit on the new neighborhood exactly as they sit on
  // the photo, with nothing cut out around them. If they still end up under the scene, updateHoles() cuts them out.
  function photoCanvas() {
    let pano = null, best = 0;
    for (const c of document.querySelectorAll('canvas')) {
      if (c === s3canvas || c === canvas) continue;
      const r = c.getBoundingClientRect(), a = r.width * r.height;
      if (a > best) { best = a; pano = c; }
    }
    return best > window.innerWidth * window.innerHeight * 0.5 ? pano : null;
  }
  let embedAt = 0;
  function embedScene() {
    if (!s3canvas) return;
    // Finding Google's photo canvas forces a page layout; do it at most twice a second while we're still in place.
    const now = performance.now(), prev = s3canvas.previousElementSibling;
    if (now - embedAt < 500 && s3canvas.isConnected && prev && prev.tagName === 'CANVAS') return;
    embedAt = now;
    const pano = photoCanvas();
    if (pano && pano.parentElement) {
      if (s3canvas.previousElementSibling !== pano) {
        pano.after(s3canvas);
        const z = getComputedStyle(pano).zIndex;
        s3canvas.classList.add('wn-embedded'); s3canvas.style.zIndex = z === 'auto' ? 'auto' : z;
      }
    } else if (!s3canvas.isConnected || s3canvas.parentElement !== document.documentElement) {
      document.documentElement.appendChild(s3canvas); s3canvas.classList.remove('wn-embedded'); s3canvas.style.zIndex = '';
    }
  }
  function scene3d() {
    if (s3 || s3failed || !window.WN.scene3d) return s3;
    try {
      s3canvas = document.createElement('canvas'); s3canvas.id = 'wn-3d';
      document.documentElement.appendChild(s3canvas);
      s3 = window.WN.scene3d.create(s3canvas);
      if (s3.setQuality) s3.setQuality(settings.quality);
      s3.onchange = () => draw(); // photo textures arrived: show them
    } catch (e) { s3failed = true; console.warn('[wn] 3D unavailable, using 2D drawing', e); if (s3canvas) s3canvas.remove(); s3canvas = null; }
    return s3;
  }

  function draw() {
    svg.textContent = ''; selSvg.style.display = 'none'; // the circle is only drawn on the map (drawSel shows it)
    if (state.lastUrl && location.href !== state.lastUrl && syncUrl() && !(s3 && (currentView() || {}).mode === 'sv')) return;
    const view = currentView(), r = state.result;
    const show = settings.enabled && view && r && r.verdict === 'candidate' && !state.before;
    const dpr = window.devicePixelRatio || 1;
    if (view && view.mode === 'sv') {
      const s = scene3d();
      if (s) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        s3canvas.style.display = '';
        embedScene();
        s.setVisible(!!show);
        if (show) {
          const hadErr = s.lastError;
          s.setProposal(r, { style: settings.style, seed: settings.seed, terrain: state.terrain });
          if (s.lastError !== hadErr) renderPanel(); // say so if this town didn't fit in the tab's memory
        }
        // Sharp when still, lighter while the view moves (turning, gliding, walking): far fewer pixels to shade per
        // frame, and the full-resolution frame follows a moment after the motion stops.
        // One camera for the frame: walking, a live drag, or the follower easing toward where Google is (or is about to be).
        if (coast && !coast.done) updateCoast();
        if (walk || liveCam) { fol = null; shownCam = Object.assign({}, walk || liveCam); if (liveCam) followFrom(liveCam); }
        else shownCam = Object.assign({}, follow(pred ? pred.cam : withOff(view)));
        if (pred && performance.now() > pred.until) pred = null; // Google never confirmed the guess: ease back to its view
        settle = fol && fol.moving ? fol : null;
        // A fixed resolution: switching between a light one while moving and a sharp one when still read as flicker
        // (and every switch reallocated the drawing buffer, a hitch right when motion starts).
        s.setCamera(aligned(shownCam), window.innerWidth, window.innerHeight, Math.min(1, dpr));
        const next = s.render(); // the scene may want more frames: soft shading fading in once the view is still
        clearTimeout(refineTimer);
        if (settle || pred || (coast && !coast.done) || next === 0) kick();
        else if (next > 0) refineTimer = setTimeout(kick, next);
        return;
      }
      canvas.width = Math.round(window.innerWidth * dpr); canvas.height = Math.round(window.innerHeight * dpr);
      if (show) sv.render(ctx, view, r, { style: settings.style, seed: settings.seed, debug: window.__wnDebug });
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    if (s3canvas) s3canvas.style.display = 'none';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (show && view.zoom >= MIN_ZOOM && !view.tilted) drawPlan(view, r);
    drawSel(view);
  }

  /** Google Maps centers the URL coordinate on the full-window map canvas (checked on live Maps). */
  function drawPlan(view, r) {
    const W = window.innerWidth, H = window.innerHeight;
    const c = geo.worldPx(view.lat, view.lon, view.zoom);
    const P = (p) => { const w = geo.worldPx(p.lat, p.lon, view.zoom); return [W / 2 + w.x - c.x, H / 2 + w.y - c.y]; };
    const mpp = geo.metersPerPixel(view.lat, view.zoom);
    const pts = (ll) => ll.map(P);
    const str = (a) => a.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');

    const cc = P(r.center);
    if (!state.sel || geo.distM(state.sel, r.center) > 5 || Math.abs(state.sel.r - r.tier.radius) > 5) el('circle', { cx: cc[0], cy: cc[1], r: r.tier.radius / mpp, class: 'wn-core' }, svg);
    const gPl = el('g', { class: 'wn-plazas' }, svg);
    for (const p of r.proposal.plazas || []) el('polygon', { points: str(pts(p.latlon)), fill: COLORS.plaza.roof, class: 'wn-plaza' }, gPl);
    const gStreets = el('g', { class: 'wn-streets' }, svg);
    for (const s of r.proposal.streets) {
      const st = COLORS[s.kind];
      if (st && st.stroke) el('polyline', { points: str(pts(s.latlon)), stroke: st.stroke, 'stroke-width': st.width, class: 'wn-street' }, gStreets);
    }
    const gLots = el('g', { class: 'wn-lots' }, svg);
    const city = r.proposal.city, org = r.proposal.origin;
    let lotList = r.proposal.lots;
    if (city && org && city.buildings.length) {
      const L = geo.makeLocal(org.lat, org.lon), toLL = (q) => L.toLatLon(q.x, q.y);
      const keep = new Set(r.proposal.lots.filter((l) => l.kind === 'keep' && l.landmark).map((l) => l.id));
      lotList = r.proposal.lots.filter((l) => keep.has(l.id))
        .concat(city.buildings.map((b) => ({ id: b.id, kind: b.kind === 'mixed_use' ? 'mixed_use' : 'housing', type: b.type, stories: b.stories, latlon: b.pts.map(toLL) })));
      for (const gd of city.gardens || []) el('polygon', { points: str(pts(gd.pts.map(toLL))), fill: gd.playground ? '#b7d98b' : '#cfe3b0', class: 'wn-plaza' }, gPl);
    }
    const lots = lotList.map((l) => ({ l, p: pts(l.latlon) }))
      .map((o) => Object.assign(o, { maxY: Math.max(...o.p.map((q) => q[1])) }))
      .sort((a, b) => a.maxY - b.maxY);
    const showLabels = view.zoom >= 17;
    for (const { l, p } of lots) {
      const col = COLORS[l.kind === 'housing' ? l.type : l.kind] || COLORS.keep;
      const h = settings.extrude ? Math.min(140, (l.stories * 3.3) / mpp * 0.4) : 0; // pseudo-3D, 0.4 = tilt GUESS
      const roof = p.map((q) => [q[0], q[1] - h]);
      const g = el('g', { class: 'wn-lot wn-' + l.kind }, gLots);
      if (h > 1) for (let i = 0; i < p.length; i++) { // roof is drawn last, so it hides the back walls
        const a = p[i], b = p[(i + 1) % p.length];
        el('polygon', { points: str([a, b, roof[(i + 1) % p.length], roof[i]]), fill: col.wall }, g);
      }
      el('polygon', { points: str(roof), fill: col.roof, class: 'wn-roof' }, g);
      if (showLabels && l.kind === 'mixed_use') {
        const cx = roof.reduce((s, q) => s + q[0], 0) / roof.length, cy = roof.reduce((s, q) => s + q[1], 0) / roof.length;
        el('text', { x: cx, y: cy, class: 'wn-label' }, g).textContent = l.stories + ' fl';
      }
    }
  }

  // ---------- the analysis circle: drag it to move, drag its handle to resize ----------
  const selSvg = document.createElementNS(SVG_NS, 'svg');
  selSvg.id = 'wn-sel';
  document.documentElement.appendChild(selSvg);
  let selDrag = null;
  function screenToLatLon(view, x, y) {
    const c = geo.worldPx(view.lat, view.lon, view.zoom), size = 256 * Math.pow(2, view.zoom);
    const wx = c.x + x - window.innerWidth / 2, wy = c.y + y - window.innerHeight / 2;
    return { lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * wy) / size))) * 180) / Math.PI, lon: (wx / size) * 360 - 180 };
  }
  function selPx(view) {
    const c = geo.worldPx(view.lat, view.lon, view.zoom), w = geo.worldPx(state.sel.lat, state.sel.lon, view.zoom);
    return { x: window.innerWidth / 2 + w.x - c.x, y: window.innerHeight / 2 + w.y - c.y, r: state.sel.r / geo.metersPerPixel(view.lat, view.zoom) };
  }
  // The circle's elements are made once and only moved afterwards: rebuilding them on every pointer move (the
  // handle under the pointer included) made resizing lag behind the mouse.
  let selEls = null;
  function drawSel(view) {
    const off = !settings.enabled || !view || view.mode !== 'map' || view.tilted || view.zoom < 12;
    if (!off && !state.sel) state.sel = { lat: view.lat, lon: view.lon, r: settings.selR };
    const p = off ? null : selPx(view);
    if (!p || p.r < 6) { selSvg.style.display = 'none'; return; }
    selSvg.style.display = '';
    if (!selEls || !selEls.c.isConnected) {
      selSvg.textContent = '';
      selEls = { c: el('circle', { class: 'wn-selc' }, selSvg), grab: el('circle', { class: 'wn-selgrab', 'data-sel': 'move' }, selSvg), // wide invisible rim to grab
        mid: el('circle', { r: 9, class: 'wn-selmid', 'data-sel': 'move' }, selSvg), h: el('circle', { r: 9, class: 'wn-selh', 'data-sel': 'size' }, selSvg),
        t: el('text', { class: 'wn-sell' }, selSvg) };
    }
    const E = selEls, set = (n, a) => { for (const k in a) n.setAttribute(k, a[k]); };
    set(E.c, { cx: p.x, cy: p.y, r: p.r }); set(E.grab, { cx: p.x, cy: p.y, r: p.r });
    set(E.mid, { cx: p.x, cy: p.y }); set(E.h, { cx: p.x + p.r, cy: p.y }); set(E.t, { x: p.x, y: p.y - p.r - 10 });
    const label = `${Math.round(state.sel.r)} m radius · click the map or drag to move · drag ● to resize`;
    if (E.t.textContent !== label) E.t.textContent = label;
  }
  function onSelDown(e) {
    const kind = e.target && e.target.getAttribute && e.target.getAttribute('data-sel');
    const view = currentView();
    if (!kind || !view || view.mode !== 'map') return false;
    const p = selPx(view);
    selDrag = { kind, dx: e.clientX - p.x, dy: e.clientY - p.y, view };
    try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    return true;
  }
  function onSelMove(e) {
    if (!selDrag) return false;
    const v = selDrag.view;
    if (selDrag.kind === 'move') Object.assign(state.sel, screenToLatLon(v, e.clientX - selDrag.dx, e.clientY - selDrag.dy));
    else {
      const p = selPx(v), mpp = geo.metersPerPixel(v.lat, v.zoom);
      state.sel.r = Math.max(SEL_MIN, Math.min(SEL_MAX, Math.hypot(e.clientX - p.x, e.clientY - p.y) * mpp));
    }
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (!selDrag.raf) selDrag.raf = requestAnimationFrame(() => { if (selDrag) selDrag.raf = 0; drawSel(v); });
    return true;
  }
  function onSelUp(e) {
    if (!selDrag) return false;
    selDrag = null; settings.selR = Math.round(state.sel.r); saveSettings(); renderPanel();
    e.stopPropagation(); e.stopImmediatePropagation();
    return true;
  }

  // Map: hide while the person drags or zooms; the URL only updates once the view settles.
  // Street View: follow a drag live (the photo moves with the pointer), hide only while stepping or zooming.
  let showTimer = null, drag = null, raf = 0, settle = null, mapClick = null;
  // Turning: the scene is "grabbed" (the point under the pointer stays under it), which matches Google's photo
  // exactly while the pointer moves (measured live: 200 px at 75 deg fov turns both 12.5 deg). When you let go
  // with the pointer still moving, Google keeps coasting (a 200 px flick coasted another ~20 deg over ~0.6 s), so the
  // scene coasts with it: Google's compass needle shows its heading live (whole degrees), the URL the exact one
  // ~0.5-1.4 s later. The scene never keeps an offset from Google, so a click lands where the drawing shows.
  let rotOff = { h: 0, p: 0 }, lastRelease = -1e9, coast = null;
  let needleEl = null;
  function needleHeading() { // Google's compass: rotate(-Xdeg) while the camera faces X
    if (!needleEl || !needleEl.isConnected) needleEl = document.querySelector('[jsaction="compass.needle"]');
    const m = needleEl && /rotate\((-?[\d.]+)deg\)/.exec(needleEl.style.transform || '');
    return m ? ((-parseFloat(m[1]) % 360) + 360) % 360 : null;
  }
  const COAST_TAU = 0.19; // s: Google's coast after a flick (decay time of the turn speed), measured live
  function updateCoast() {
    if (!coast || !liveCam) { coast = null; return; }
    const now = performance.now(), dt = (now - coast.t0) / 1000, k = COAST_TAU * (1 - Math.exp(-dt / COAST_TAU));
    let h = coast.h + coast.vH * k;
    const n = needleHeading();
    if (n != null) {
      if (n !== coast.lastN) { coast.lastN = n; coast.lastChange = now; }
      // the needle is Google's truth (to the degree): pull the model onto it when they disagree by more than that
      const d = wrap(n - h);
      if (Math.abs(d) > 1) { coast.h += (d - Math.sign(d)) * 0.35; h = coast.h + coast.vH * k; }
    }
    liveCam = Object.assign({}, liveCam, { heading: h, pitch: Math.max(-85, Math.min(85, coast.p + coast.vP * k)) });
    if (dt > COAST_TAU * 5 && (n == null || now - coast.lastChange > 300)) coast.done = true; // hold until the URL arrives
  }
  const wrap = (a) => ((a + 540) % 360) - 180;
  const withOff = (v) => (v && v.mode === 'sv' && (rotOff.h || rotOff.p))
    ? Object.assign({}, v, { heading: v.heading + rotOff.h, pitch: Math.max(-85, Math.min(85, v.pitch + rotOff.p)) }) : v;
  try { localStorage.removeItem('wn:panGain'); } catch (_) {} // older versions learned a drag gain; it fed back on itself
  // Camera follower: a critically damped spring (velocity carries over when the target changes), so a new report
  // from Google mid-glide bends the motion instead of restarting it, and nothing ever snaps. It runs off the clock,
  // so a glide still ends on time when animation frames are throttled (a stalled frame just lands on the target).
  let fol = null, pred = null, kickRaf = 0;
  const kick = () => { if (!kickRaf) kickRaf = requestAnimationFrame(() => { kickRaf = 0; draw(); }); };
  function damp(x, v, T, dt) { // x: offset from the target, v: its velocity; returns [x, v] after dt
    const w = 2 / T, a = w * dt, e = 1 / (1 + a + 0.48 * a * a + 0.235 * a * a * a), tmp = (v + w * x) * dt;
    return [(x + tmp) * e, (v - w * tmp) * e];
  }
  function followFrom(cam) { fol = { cam: Object.assign({}, cam), v: { n: 0, e: 0, h: 0, p: 0, f: 0 }, t: performance.now(), moving: false }; }
  function follow(tg) {
    if (!tg || tg.mode !== 'sv') { fol = null; return tg; }
    const now = performance.now();
    if (!fol) { followFrom(tg); return fol.cam; }
    const dt = (now - fol.t) / 1000, c = fol.cam; fol.t = now;
    const K = 111320, KX = K * Math.cos((tg.lat * Math.PI) / 180);
    let n = (c.lat - tg.lat) * K, e = (c.lon - tg.lon) * KX, h = wrap(c.heading - tg.heading), p = c.pitch - tg.pitch, f = (c.fov || tg.fov) - tg.fov;
    if (dt > 0.25 || Math.hypot(n, e) > 60 || Math.abs(h) > 100) { followFrom(tg); return fol.cam; }
    const V = fol.v;
    [n, V.n] = damp(n, V.n, 0.2, dt); [e, V.e] = damp(e, V.e, 0.2, dt);
    [h, V.h] = damp(h, V.h, 0.09, dt); [p, V.p] = damp(p, V.p, 0.09, dt); [f, V.f] = damp(f, V.f, 0.09, dt);
    fol.moving = Math.hypot(n, e) > 0.02 || Math.abs(h) > 0.03 || Math.abs(p) > 0.03 || Math.abs(f) > 0.03;
    if (!fol.moving) { followFrom(tg); return fol.cam; }
    fol.cam = Object.assign({}, tg, { lat: tg.lat + n / K, lon: tg.lon + e / KX, heading: tg.heading + h, pitch: tg.pitch + p, fov: tg.fov + f });
    return fol.cam;
  }
  // Google reports a click-to-step, a scroll zoom or an arrow-key step ~1.3 s after it happens. Waiting for that
  // and then catching up reads as a lurch, so the scene starts moving at once toward a guess (pred), and eases
  // into Google's exact camera when the URL arrives.
  const baseCam = () => { const v = inSV(); return v ? (pred ? pred.cam : (fol && fol.cam) || withOff(v)) : null; };
  function predict(cam, ms = 2500) { pred = { cam, until: performance.now() + ms }; lastRelease = -1e9; kick(); }
  function startSettle() { kick(); }
  // The bearing (radians) of the street the camera stands on, pointed the way of yaw; null when the click is
  // across the street (then don't guess: wait for Google); yaw itself when no street is near.
  function streetDir(c, yaw) {
    const r = state.result, S = r && r.proposal && r.proposal.streets; if (!S) return yaw; // nothing drawn: no street to follow
    const K = 111320, KX = K * Math.cos((c.lat * Math.PI) / 180);
    let best = null, bd = 30 * 30;
    for (const s of S) {
      const q = s.latlon || []; 
      for (let i = 1; i < q.length; i++) {
        const ax = (q[i - 1].lon - c.lon) * KX, ay = (q[i - 1].lat - c.lat) * K, bx = (q[i].lon - c.lon) * KX, by = (q[i].lat - c.lat) * K;
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy; if (!L2) continue;
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)), px = ax + t * dx, py = ay + t * dy, d2 = px * px + py * py;
        if (d2 < bd) { bd = d2; best = Math.atan2(dx, dy); } // bearing: 0 north, clockwise
      }
    }
    if (best == null) return yaw;
    let a = wrapR(best - yaw); if (Math.abs(a) > Math.PI / 2) { best += Math.PI; a = wrapR(best - yaw); }
    return Math.abs(a) < (55 * Math.PI) / 180 ? best : null;
  }
  const wrapR = (a) => Math.atan2(Math.sin(a), Math.cos(a));


  const layers = () => [svg, selSvg, canvas, s3canvas].filter(Boolean);
  // Google's own controls (the X that leaves Street View, zoom, compass, the back arrow, the mini-map) must stay
  // visible: cut a hole in our full-window layers around each control that is on top of the page there.
  let holesKey = '';
  function updateHoles() {
    const v = currentView();
    const holes = [];
    const W = window.innerWidth, H = window.innerHeight;
    if (v && v.mode === 'sv' && settings.enabled && !walk && s3canvas && s3canvas.style.display !== 'none') {
      embedScene();
      const pano = photoCanvas(), seen = new Set();
      // Find Google's on-screen UI by probing the screen (our layers ignore the pointer, so the probe sees through them)
      const ui = [];
      for (let y = 4; y < H; y += 20) for (let x = 4; x < W; x += 20) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || hit === pano || hit === document.documentElement || hit === document.body || panel.contains(hit) || (pano && hit.contains(pano))) continue;
        let u = hit;
        while (u.parentElement && u.parentElement !== document.body && !(pano && u.parentElement.contains(pano))) {
          const pr = u.parentElement.getBoundingClientRect();
          if (pr.width * pr.height > W * H * 0.35) break;
          u = u.parentElement;
        }
        if (seen.has(u)) continue;
        seen.add(u);
        const r = u.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.width * r.height > W * H * 0.35) continue;
        ui.push({ el: u, r, x: Math.min(W - 1, Math.max(0, x)), y: Math.min(H - 1, Math.max(0, y)) });
      }
      // ...and keep only what the scene would cover: let the scene take the pointer for a moment and see what wins
      const pe = s3canvas.style.pointerEvents;
      s3canvas.style.pointerEvents = 'auto';
      for (const u of ui) {
        const stack = document.elementsFromPoint(u.x, u.y), iS = stack.indexOf(s3canvas), iU = stack.findIndex((n) => n === u.el || u.el.contains(n));
        if (iS < 0 || (iU >= 0 && iU < iS)) continue; // Google's control is drawn over the scene: nothing to do
        const cs = getComputedStyle(u.el), rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, u.r.height / 2, u.r.width / 2);
        holes.push([u.r.left, u.r.top, u.r.right, u.r.bottom, rad].map((n) => Math.round(n)));
      }
      s3canvas.style.pointerEvents = pe;
    }
    // overlapping holes would cancel out in the clip: merge them
    for (let merged = true; merged;) {
      merged = false;
      outer: for (let a = 0; a < holes.length; a++) for (let b = a + 1; b < holes.length; b++) {
        const A = holes[a], B = holes[b];
        if (A[0] <= B[2] && B[0] <= A[2] && A[1] <= B[3] && B[1] <= A[3]) {
          const inA = B[0] >= A[0] && B[1] >= A[1] && B[2] <= A[2] && B[3] <= A[3], inB = A[0] >= B[0] && A[1] >= B[1] && A[2] <= B[2] && A[3] <= B[3];
          holes[a] = inA ? A : inB ? B : [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3]), Math.min(A[4], B[4])];
          holes.splice(b, 1); merged = true; break outer;
        }
      }
    }
    const full = `M0 0H${W}V${H}H0Z`;
    const key = holes.length ? full + holes.join(';') : '';
    if (key === holesKey) return;
    holesKey = key;
    // tight shapes with the control's own rounded corners (overlaps merged by drawing all holes as one nonzero set)
    const shape = ([x0, y0, x1, y1, r]) => r > 0.5
      ? `M${x0 + r} ${y0}A${r} ${r} 0 0 0 ${x0} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 0 ${x0 + r} ${y1}H${x1 - r}A${r} ${r} 0 0 0 ${x1} ${y1 - r}V${y0 + r}A${r} ${r} 0 0 0 ${x1 - r} ${y0}Z`
      : `M${x0} ${y0}V${y1}H${x1}V${y0}Z`; // counter-clockwise: cuts out of the clockwise full-screen rectangle
    const clip = holes.length ? `path(nonzero, '${full} ${holes.map(shape).join(' ')}')` : '';
    if (s3canvas) s3canvas.style.clipPath = clip;
    [svg, selSvg, canvas].forEach((l) => { l.style.clipPath = ''; });
  }
  // The probe below costs tens of milliseconds on Google's page (thousands of hit tests and forced layouts), so it
  // never runs while the view moves: a stall mid-motion reads as a stutter. Google's controls don't move then anyway.
  let lastMotion = 0;
  const moving = () => !!(drag || walk || pred || (fol && fol.moving) || liveCam);
  const safeHoles = (force) => {
    if (moving()) lastMotion = performance.now();
    if (force !== true && performance.now() - lastMotion < 700) return;
    const t0 = performance.now();
    try { updateHoles(); } catch (e) { window.__wnHolesError = String(e); }
    window.__wnHolesMs = Math.round(performance.now() - t0);
  };
  setInterval(safeHoles, 400);
  window.addEventListener('resize', () => { holesKey = '-'; safeHoles(true); });
  // Fade rather than blink: a quick fade out when Google starts moving (stepping, zooming), and a gentle fade in
  // once the new view has settled and the scene has been drawn for it.
  function fadeLayers(show) {
    layers().forEach((l) => { l.style.transition = show ? 'opacity 240ms ease-out' : 'opacity 90ms ease-in'; l.style.opacity = show ? '' : '0'; });
  }
  let hiddenAt = 0;
  function hideUntilUrl(ms = 1500) {
    fadeLayers(false); hiddenAt = performance.now();
    clearTimeout(showTimer);
    showTimer = setTimeout(() => { draw(); fadeLayers(true); }, ms);
  }
  const outsidePanel = (e) => !panel.contains(e.target);
  const inSV = () => { const v = currentView(); return v && v.mode === 'sv' ? v : null; };
  // ---------- hand alignment ----------
  // OpenStreetMap outlines and Google's photo positions each carry a metre or two of error, so the drawing can sit
  // a little to one side of the photo (measured live: up to ~2 m, i.e. 2-4 degrees on things 30 m away; the heading
  // itself agrees within ~0.6 degrees). Option/Alt-drag grabs the ground and slides the drawing onto the photo.
  // The shift is kept per analyzed area, since nearby photos share the same error.
  const alignKey = () => { const r = state.result, o = r && r.proposal && r.proposal.origin; return o ? `${o.lat.toFixed(3)},${o.lon.toFixed(3)}` : null; };
  const curAlign = () => { const k = alignKey(); return (k && settings.aligns && settings.aligns[k]) || { e: 0, n: 0 }; };
  const KM = 111320, kx = (lat) => KM * Math.cos((lat * Math.PI) / 180);
  function aligned(c) { // the drawing moves by (e, n) metres = the camera moves the other way
    const a = curAlign(); if (!c || (!a.e && !a.n)) return c;
    return Object.assign({}, c, { lat: c.lat - a.n / KM, lon: c.lon - a.e / kx(c.lat) });
  }
  /** Ground point (east, north metres from the camera) under a screen point, or null above the horizon. */
  function groundAt(c, x, y) {
    const W = window.innerWidth, H = window.innerHeight, f = (W / 2) / Math.tan((c.fov * Math.PI) / 360), D = Math.PI / 180;
    // ray in camera space -> world: right r, up u, forward w (pinhole, same focal both ways)
    const h = c.heading * D, p = c.pitch * D, fx = Math.sin(h), fy = Math.cos(h);
    const r = [Math.cos(h), -Math.sin(h), 0], w = [fx * Math.cos(p), fy * Math.cos(p), Math.sin(p)], u = [-fx * Math.sin(p), -fy * Math.sin(p), Math.cos(p)];
    const X = (x - W / 2) / f, Y = -(y - H / 2) / f, d = [0, 1, 2].map((i) => r[i] * X + u[i] * Y + w[i]);
    if (d[2] > -0.02) return null; // at or above the horizon
    const t = Math.min(60 / Math.hypot(d[0], d[1]), 2.5 / -d[2]); // camera 2.5 m up; cap at 60 m out
    return { e: d[0] * t, n: d[1] * t };
  }
  let alignDrag = null;
  function alignStart(e) {
    const v = inSV(), c = shownCam || (v && withOff(v));
    if (!c || !s3 || !state.result || state.result.verdict !== 'candidate' || state.before) return false;
    let g = groundAt(c, e.clientX, e.clientY);
    if (!g) { const W = window.innerWidth, f = (W / 2) / Math.tan((c.fov * Math.PI) / 360); g = { side: 25 / f }; } // sky: slide sideways as if 25 m away
    alignDrag = { c: Object.assign({}, c), x: e.clientX, y: e.clientY, g, a0: Object.assign({}, curAlign()) };
    return true;
  }
  function alignMove(e) {
    const ad = alignDrag, c = ad.c; let de, dn;
    if (ad.g.side) { const s = (e.clientX - ad.x) * ad.g.side, h = (c.heading * Math.PI) / 180; de = s * Math.cos(h); dn = -s * Math.sin(h); }
    else { const g = groundAt(c, e.clientX, e.clientY) || ad.g; de = g.e - ad.g.e; dn = g.n - ad.g.n; }
    const cl = (v) => Math.max(-8, Math.min(8, v));
    const k = alignKey(); if (!k) return;
    settings.aligns = settings.aligns || {};
    settings.aligns[k] = { e: +cl(ad.a0.e + de).toFixed(2), n: +cl(ad.a0.n + dn).toFixed(2) };
    kick();
  }

  window.addEventListener('pointerdown', (e) => {
    if (!outsidePanel(e) || onSelDown(e)) return;
    if (e.altKey && e.button === 0 && !walk && alignStart(e)) { stopEv(e); return; }
    if (walk) { walkDrag = { x: e.clientX, y: e.clientY, heading: walk.heading, pitch: walk.pitch }; stopEv(e); return; }
    const v = inSV();
    if (!v || !s3) {
      const mv = currentView();
      if (mv && mv.mode === 'map' && e.button === 0 && e.target && e.target.tagName === 'CANVAS') mapClick = { x: e.clientX, y: e.clientY, t: performance.now(), view: mv };
      hideUntilUrl(); return;
    }
    const cam = Object.assign({}, liveCam || shownCam || withOff(v)); pred = null; coast = null;
    drag = { x: e.clientX, y: e.clientY, cam, moved: 0, bled: { h: 0, p: 0 }, last: { h: 0, p: 0 }, hist: [] };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (alignDrag) { if (e.buttons & 1) alignMove(e); stopEv(e); return; }
    if (onSelMove(e)) return;
    if (walk) {
      if (walkDrag && (e.buttons & 1)) {
        const W = window.innerWidth, f = (W / 2) / Math.tan((walk.fov * Math.PI) / 360), D = 180 / Math.PI;
        walk.heading = walkDrag.heading - (Math.atan((e.clientX - W / 2) / f) - Math.atan((walkDrag.x - W / 2) / f)) * D;
        walk.pitch = Math.max(-80, Math.min(80, walkDrag.pitch + (Math.atan((e.clientY - window.innerHeight / 2) / f) - Math.atan((walkDrag.y - window.innerHeight / 2) / f)) * D));
        kick();
      }
      stopEv(e); return;
    }
    if (!drag || !(e.buttons & 1)) return;
    const W = window.innerWidth, H = window.innerHeight, dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
    // "grab" the photo: the point under the pointer stays under the pointer (pinhole camera, same focal length
    // both ways), so dragging right turns the view left. More exact than a fixed degrees-per-pixel near the edges.
    const f = (W / 2) / Math.tan((drag.cam.fov * Math.PI) / 360), deg = 180 / Math.PI;
    const ang = (px, c) => Math.atan((px - c) / f) * deg;
    const turnH = ang(drag.x, W / 2) - ang(e.clientX, W / 2), turnP = ang(e.clientY, H / 2) - ang(drag.y, H / 2);
    // Bleed any leftover offset while the view is moving anyway: at most a quarter of this move's own turn.
    const bleed = (k, turn) => {
      const step = Math.abs(turn - drag.last[k]) * 0.25, want = -rotOff[k] - drag.bled[k];
      drag.bled[k] += Math.max(-step, Math.min(step, want)); drag.last[k] = turn;
    };
    bleed('h', turnH); bleed('p', turnP);
    const tnow = performance.now(); drag.hist.push([tnow, turnH, turnP]); while (drag.hist.length > 2 && tnow - drag.hist[0][0] > 100) drag.hist.shift();
    liveCam = Object.assign({}, drag.cam, {
      heading: drag.cam.heading + turnH + drag.bled.h,
      pitch: Math.max(-85, Math.min(85, drag.cam.pitch + turnP + drag.bled.p)),
    });
    kick();
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (alignDrag) { alignDrag = null; stopEv(e); saveSettings(); renderPanel(); return; }
    if (onSelUp(e)) return;
    if (walk) { walkDrag = null; if (outsidePanel(e)) stopEv(e); return; }
    if (drag && drag.moved < 4) { // a click on the street steps there: start moving toward it now
      const c = baseCam(), t = e.target;
      if (c && t && t.tagName === 'CANVAS' && t.clientWidth > window.innerWidth * 0.5 && e.button === 0) { // the photo, not the mini-map
        const W = window.innerWidth, H = window.innerHeight, f = (W / 2) / Math.tan((c.fov * Math.PI) / 360), D = Math.PI / 180;
        const yaw = c.heading * D + Math.atan((e.clientX - W / 2) / f), dn = c.pitch * D - Math.atan((e.clientY - H / 2) / f); // angle above the horizon
        if (dn < -0.04) { // on the ground: Google moves to the photo nearest that point, ~10 m on most streets
          // Google's photos sit along the road, so it steps along the road, not to the clicked spot (heading
          // there first moved the scene sideways onto the sidewalk and then back: the "jump" after a click).
          const d = Math.min(12, 2.5 / Math.tan(-dn)) * 0.8, K = 111320, dir = streetDir(c, yaw);
          if (dir != null) predict(Object.assign({}, c, { lat: c.lat + (Math.cos(dir) * d) / K, lon: c.lon + (Math.sin(dir) * d) / (K * Math.cos((c.lat * Math.PI) / 180)) }));
        }
      }
    }
    else if (drag && liveCam) {
      // Coast like Google does: the turn speed of the last ~0.1 s decays over COAST_TAU (corrected by the needle),
      // then hold until the URL reports Google's exact heading, and ease into that.
      const now = performance.now(), hs = drag.hist, a = hs[0], b = hs[hs.length - 1];
      const span = a && b ? (b[0] - a[0]) / 1000 : 0, still = !b || now - b[0] > 80; // pointer stopped before letting go: no coast
      const vH = span > 0.015 && !still ? (b[1] - a[1]) / span : 0, vP = span > 0.015 && !still ? (b[2] - a[2]) / span : 0;
      coast = { t0: now, h: liveCam.heading, p: liveCam.pitch, vH: Math.max(-400, Math.min(400, vH)), vP: Math.max(-200, Math.min(200, vP)), lastN: needleHeading(), lastChange: now, done: false };
      lastRelease = now; kick();
    }
    drag = null;
    // A plain click on the map (not a drag) moves the circle there.
    if (mapClick) {
      const mc = mapClick; mapClick = null;
      if (outsidePanel(e) && Math.hypot(e.clientX - mc.x, e.clientY - mc.y) < 5 && performance.now() - mc.t < 600 && settings.enabled) {
        const v = currentView();
        if (v && v.mode === 'map' && !v.tilted && v.zoom >= 12) {
          state.sel = Object.assign(state.sel || { r: settings.selR }, screenToLatLon(v, e.clientX, e.clientY));
          clearTimeout(showTimer); hiddenAt = 0; draw(); fadeLayers(true);
        }
      }
    }
  }, true);
  // Google Maps also listens to mouse events: keep those away from the circle while it's being moved
  for (const ev of ['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick']) window.addEventListener(ev, (e) => {
    if (selDrag || alignDrag || (ev === 'mousedown' && e.altKey && inSV() && state.result) || (e.target && e.target.getAttribute && e.target.getAttribute('data-sel'))) { e.stopPropagation(); e.stopImmediatePropagation(); if (ev !== 'mousemove') e.preventDefault(); }
  }, true);
  window.addEventListener('wheel', (e) => {
    if (!outsidePanel(e) || walk) return;
    if (!inSV()) { hideUntilUrl(); return; }
    // Street View zooms about the pointer: the point under it stays put (checked on live Street View: one notch
    // took the view from 75 to 68.2 degrees and turned it 2.27 degrees toward the pointer). Do the same now.
    const c = baseCam(); const t = e.target; if (!c || !e.deltaY || !t || t.tagName !== 'CANVAS' || t.clientWidth < window.innerWidth * 0.5) return;
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY;
    const W = window.innerWidth, H = window.innerHeight, D = Math.PI / 180;
    const t0 = Math.tan((c.fov * D) / 2), t1 = Math.max(Math.tan(10 * D), Math.min(Math.tan(50 * D), t0 * Math.pow(0.882, -px / 100)));
    const f0 = (W / 2) / t0, f1 = (W / 2) / t1, ax = (x) => Math.atan(x / f0) - Math.atan(x / f1);
    predict(Object.assign({}, c, { fov: (2 * Math.atan(t1)) / D, heading: c.heading + ax(e.clientX - W / 2) / D,
      pitch: Math.max(-85, Math.min(85, c.pitch - ax(e.clientY - H / 2) / D)) }));
  }, { capture: true, passive: true });

  // ---------- walk mode: leave Google's photo path and walk through the 3D neighborhood (parks, plazas, paths) ----------
  const WALK_KEYS = /^(w|a|s|d|q|e|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Shift|Escape)$/i;
  function stopEv(e) { e.stopPropagation(); e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); }
  function startWalk() {
    const v = inSV(); if (!v || !s3 || !state.result || state.result.verdict !== 'candidate') return;
    walk = Object.assign({}, liveCam || shownCam || withOff(v)); liveCam = null; settle = null; pred = null; fol = null; rotOff = { h: 0, p: 0 };
    s3.setWalk(true); s3canvas.classList.add('wn-walking');
    layers().forEach((l) => { l.style.opacity = ''; });
    let last = performance.now();
    const tick = (now) => {
      if (!walk) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const run = keys.has('shift') ? 4.2 : 1.6, turn = 70;   // m/s walking or hurrying, degrees per second
      let fwd = 0, side = 0;
      if (keys.has('w') || keys.has('arrowup')) fwd += 1;
      if (keys.has('s') || keys.has('arrowdown')) fwd -= 1;
      if (keys.has('d') || keys.has('e')) side += 1;
      if (keys.has('a') || keys.has('q')) side -= 1;
      if (keys.has('arrowleft')) walk.heading -= turn * dt;
      if (keys.has('arrowright')) walk.heading += turn * dt;
      if (fwd || side || keys.has('arrowleft') || keys.has('arrowright')) {
        const h = (walk.heading * Math.PI) / 180, n = Math.hypot(fwd, side) || 1;
        const east = ((Math.sin(h) * fwd + Math.cos(h) * side) / n) * run * dt, north = ((Math.cos(h) * fwd - Math.sin(h) * side) / n) * run * dt;
        walk.lat += north / 111320; walk.lon += east / (111320 * Math.cos((walk.lat * Math.PI) / 180));
        draw();
      }
      walkLoop = requestAnimationFrame(tick);
    };
    walkLoop = requestAnimationFrame(tick);
    renderPanel(); draw();
  }
  function stopWalk() {
    if (!walk) return;
    walk = null; walkDrag = null; keys.clear(); cancelAnimationFrame(walkLoop);
    if (s3) s3.setWalk(false); if (s3canvas) s3canvas.classList.remove('wn-walking');
    renderPanel(); draw();
  }
  window.addEventListener('keydown', (e) => {
    if (!walk || !WALK_KEYS.test(e.key) || /^(INPUT|SELECT|TEXTAREA)$/.test((e.target && e.target.tagName) || '')) return;
    if (e.key === 'Escape') stopWalk(); else keys.add(e.key.toLowerCase());
    stopEv(e);
  }, true);
  window.addEventListener('keyup', (e) => { if (walk && WALK_KEYS.test(e.key)) { keys.delete(e.key.toLowerCase()); stopEv(e); } }, true);
  window.addEventListener('blur', () => keys.clear());

  window.addEventListener('keydown', (e) => {
    if (walk) return;
    if (!/^Arrow|^[+-]$/.test(e.key)) return;
    if (!inSV()) { hideUntilUrl(1500); return; }
    // Street View: the arrow keys step forward and back; start moving now, ease into Google's spot when it reports.
    const c = baseCam();
    if (c && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.repeat && !/^(INPUT|SELECT|TEXTAREA)$/.test((e.target && e.target.tagName) || '') && !(e.target && e.target.isContentEditable)) {
      const d = (e.key === 'ArrowUp' ? 1 : -1) * 8, h = (c.heading * Math.PI) / 180, K = 111320, sd = streetDir(c, h), y = sd == null ? h : sd;
      predict(Object.assign({}, c, { lat: c.lat + (Math.cos(y) * d) / K, lon: c.lon + (Math.sin(y) * d) / (K * Math.cos((c.lat * Math.PI) / 180)) }));
    }
  }, true);
  window.addEventListener('resize', () => draw());

  // Runs on every URL change: from the 100 ms poll, and first thing in draw() so a frame never pairs the new URL
  // with the old offset (that would flash the scene by however far Google's hidden photo coasted).
  function syncUrl() {
    if (location.href === state.lastUrl) return false;
    state.lastUrl = location.href;
    const view = currentView();
    if (walk && (!view || view.mode !== 'sv' || geo.distM(walk, view) > 400)) stopWalk(); // left Street View or jumped away
    clearTimeout(showTimer);
    // The URL now has the settled camera. Ease into it from where the drag left us instead of jumping
    // (Street View keeps turning a little after you let go).
    if (!drag) {
      const from = liveCam || shownCam;
      const sv2 = view && view.mode === 'sv';
      const sameSpot = sv2 && from && from.lat != null && geo.distM(from, view) < 0.3 && Math.abs((from.fov || view.fov) - view.fov) < 0.5;
      if (sameSpot && !pred && coast && !coast.done) {
        // Google's turn ended (or the URL caught up mid-coast): ease the rest of the way from where we are
        rotOff = { h: 0, p: 0 }; if (liveCam) followFrom(liveCam); liveCam = null; coast = null; startSettle();
      } else { rotOff = { h: 0, p: 0 }; if (liveCam) followFrom(liveCam); liveCam = null; coast = null; pred = null; startSettle(); } // the follower eases into it
    }
    if (s3 && view && view.mode === 'sv') { kick(); idlePanel(); } // one render per frame: the next frame draws the new spot
    else { draw(); renderPanel(); } // draw at the new spot first, then fade in
    // After a step or zoom Google's own transition is still running when the URL changes: wait for it to finish.
    if (hiddenAt && performance.now() - hiddenAt < 6000) { hiddenAt = 0; showTimer = setTimeout(() => { draw(); fadeLayers(true); }, 380); }
    else fadeLayers(true);
    // No automatic fetching: the person places the circle and presses Analyze.
    return true;
  }
  setInterval(syncUrl, 100); // check often, so the scene catches up as soon as Street View settles

  // ---------- panel ----------
  const panel = document.createElement('div');
  panel.id = 'wn-panel';
  document.documentElement.appendChild(panel);
  let collapsed = false;

  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function progressText() {
    const p = state.progress || {};
    return { cache: 'Using saved map data', analyze: 'Finding the town center…', draw: 'Drawing the 3D street…', saving: 'Saving map data for next time…',
      download: 'Downloading map data…', retry: 'Servers are busy, trying again…' }[p.stage] || 'Asking the map data server…';
  }
  function progressDetail() {
    const p = state.progress || {}, sec = Math.round((Date.now() - (state.loadStart || Date.now())) / 1000);
    if (p.stage === 'download') return `${(p.bytes / 1048576).toFixed(1)} MB so far · ${sec} s`;
    if (p.stage === 'wait' || p.stage === 'start' || p.stage === 'retry') return `${sec} s${p.servers > 1 ? ` · ${p.servers} servers asked` : ''} · usually 5–30 s the first time in a town, instant after that`;
    return `${sec} s`;
  }
  setInterval(() => { if (state.loading && !collapsed) renderPanel(); }, 1000); // keep the timer moving

  let panelIdle = 0;
  const idlePanel = () => { if (panelIdle) return; const go = () => { panelIdle = 0; renderPanel(); }; panelIdle = window.requestIdleCallback ? requestIdleCallback(go, { timeout: 400 }) : setTimeout(go, 120); };
  function renderPanel() {
    const r = state.result, view = currentView();
    const inSV = view && view.mode === 'sv';
    let body = '';
    if (!settings.enabled) body = '<p>Overlay is off.</p>';
    else if (state.loading) body = `<div class="wn-loading"><span class="wn-spin"></span><div><b>${esc(progressText())}</b>` +
      `<div class="wn-small wn-muted">${esc(progressDetail())}</div></div></div>`;
    else if (state.error && !r) body = `<p class="wn-bad">Couldn't load OpenStreetMap data (${esc(state.error)}). The free server is sometimes busy; try ${inSV ? "“Analyze around me”" : "“Analyze circle”"} again in a minute.</p>`;
    else if (!view) body = '<p class="wn-muted">Open a place or Street View to start.</p>';
    else if (!r && inSV) body = `<p>Pick an area first: on the map, drag the orange circle over a town center and press <b>Analyze circle</b>. Or press <b>Analyze around me</b> to use a ${settings.selR} m circle around where you stand.</p>`;
    else if (!r && view.zoom < 12) body = '<p class="wn-muted">Zoom in to a town or neighborhood, then place the circle.</p>';
    else if (!r) body = '<p>Drag the orange circle over the town center you want, drag its ● handle to make it bigger or smaller, then press <b>Analyze circle</b>.</p>';
    else {
      body += `<h3 class="${r.verdict === 'candidate' ? 'wn-good' : 'wn-muted'}">${esc(r.headline)}</h3><p>${esc(r.reason)}</p>`;
      if (r.score) body += `<p class="wn-muted">Town-center score ${r.score.total}/100</p>`;
      if (r.verdict === 'out_of_scope') body += '<button data-act="scope">Show anyway</button>';
      if (r.verdict === 'rural') body += '<button data-act="force">Show anyway</button>';
      if (r.alreadyDense && r.verdict === 'candidate') body += `<p class="wn-small wn-note">This neighborhood is already dense and walkable. What you see is what it could be at <b>${esc(r.tier.label)}</b>. Slide Density further for taller, or back to 6 for mid-rise.</p>`;
      if (!inSV && state.sel && r.center && (geo.distM(state.sel, r.center) > 5 || (r.tier && Math.abs(state.sel.r - r.tier.radius) > 5))) body += '<p class="wn-small"><b>Circle moved.</b> Press Analyze circle to update.</p>';
      if (r.verdict === 'candidate') {
        const s = r.proposal.stats, h = s.housing || {};
        const mix = ['duplex', 'triplex', 'townhomes', 'apartment'].filter((k) => h[k]).map((k) => `${h[k]} ${analyze.HOUSING[k].label.toLowerCase()}${h[k] > 1 && !/s$/.test(k) ? 's' : ''}`).join(', ');
        body += '<ul class="wn-stats">' +
          `<li><b>~${s.newHomes.toLocaleString()}</b> new homes</li>` +
          `<li><b>~${s.newShops}</b> ground-floor shop and café spaces</li>` +
          (s.parkingAcres ? `<li><b>${s.parkingAcres}</b> acres of surface parking rebuilt</li>` : '') +
          (mix ? `<li>House lots: ${esc(mix)}; <b>${h.single_family || 0}</b> stay single-family</li>` : '') +
          (s.towers ? `<li><b>${s.towers}</b> towers, the tallest <b>${s.tallest}</b> stories</li>` : (s.tallest > 6 ? `<li>Blocks up to <b>${s.tallest}</b> stories</li>` : '')) +
          (s.transit ? '<li>Subway entrances at main intersections and buses at the stops</li>' : '') +
          (s.townSquare ? '<li>A new town square</li>' : '') +
          (r.proposal.pedestrianStreet ? `<li>Car-free stretch of <b>${esc(r.proposal.pedestrianStreet)}</b></li>` : '') +
          '</ul><p class="wn-muted wn-small">Rough estimates from OpenStreetMap; illustrative, not a plan.</p>';
        if (inSV && s3 && s3.lastError) body += s3.lastError === 'memory'
          ? '<p class="wn-bad">This tab ran out of memory drawing the town. Reload the page, or pick a lower Density.</p>'
          : '<p class="wn-bad">Something went wrong drawing the town. Reload the page to try again.</p>';
        if (inSV) {
          const d = geo.distM(r.center, view);
          if (d > r.tier.radius + 50) body += `<p class="wn-small">This spot is outside the walkable core (${Math.round(d)} m from its center), so little changes here. Walk toward the center to see more.</p>`;
          else if (d > r.tier.radius - 90) body += `<p class="wn-small">You're near the edge of the walkable core (${Math.round(d)} of ${r.tier.radius} m from its center), so the side facing away from the center stays mostly as it is today. Walk toward the center for the full picture.</p>`;
          else body += '<p class="wn-small">Hold <b>Before</b> to compare with today.</p>';
          const al = curAlign(), alm = Math.hypot(al.e, al.n);
          body += alm >= 0.05
            ? `<p class="wn-small">Drawing nudged ${alm.toFixed(1)} m to line up with the photo. <button data-act="unalign">Reset</button></p>`
            : '<p class="wn-small">A little off from the photo? Hold <b>Option</b> (Alt) and drag the street to slide the drawing into place.</p>';
        } else {
          if (r.distFromView > 500) body += `<p class="wn-small">The nearest center is ${(r.distFromView / 1000).toFixed(1)} km from the middle of your map.</p>`;
          if (view.tilted) body += '<p class="wn-small">Tilt the map back to flat (2D) to see the plan.</p>';
          if (view.zoom < MIN_ZOOM) body += '<p class="wn-small">Zoom in to see the plan.</p>';
          body += '<p class="wn-small">Drop into Street View inside the circle to see it from the sidewalk.</p>';
          body += '<div class="wn-legend">' + ['mixed_use', 'apartment', 'townhomes', 'triplex', 'duplex', 'keep', 'plaza', 'main_street', 'complete_street', 'slow_street']
            .map((k) => { const c = COLORS[k]; return `<div><i style="background:${c.roof || c.stroke}"></i>${esc(c.label)}</div>`; }).join('') + '</div>';
        }
      }
    }
    if (walk) body = '<p class="wn-walkhint"><b>Walking.</b> W or ↑ forward, S or ↓ back, A and D step sideways, ← → or drag to look around, hold Shift to hurry. Esc goes back to Street View.</p>' + body;
    // the level actually shown: an already-dense place starts at 6 even when the setting is lower
    const shownDensity = Math.max(1, Math.min(10, r && r.tier && r.tier.density ? r.tier.density : +settings.density || 4));
    const styleOpts = styles.ORDER.map((k) => `<option value="${k}" ${settings.style === k ? 'selected' : ''}>${k === 'mixed' ? 'Mix of styles' : esc(styles.STYLES[k].label)}</option>`).join('');
    panel.innerHTML = `
      <div class="wn-head"><span>Walkable Town Preview${state.loading ? '<span class="wn-spin" title="Loading"></span>' : ''}</span>
        <button data-act="collapse" title="Collapse">${collapsed ? '▸' : '▾'}</button></div>
      ${collapsed ? '' : `<div class="wn-body">${body}</div>
      <div class="wn-controls">
        <label class="wn-style">Style <select data-set="style">${styleOpts}</select></label>
        <label class="wn-density" title="${esc(DENSITY_LABEL[shownDensity])}">Density <input type="range" min="1" max="10" step="1" data-set="density" value="${shownDensity}"><small>${esc(DENSITY_LABEL[shownDensity].split(':')[0])}</small></label>
        <button data-act="shuffle" title="Pick a different mix of buildings">Reshuffle</button>
        ${inSV && !walk ? '<button data-act="before" title="Hold to see today">Before</button>' : ''}
        ${inSV && r && r.verdict === 'candidate' ? `<button data-act="walk" title="Walk anywhere in the 3D neighborhood, also where Google has no photos">${walk ? 'Stop walking' : 'Walk'}</button>` : ''}
      </div>
      <div class="wn-controls">
        <label><input type="checkbox" data-set="enabled" ${settings.enabled ? 'checked' : ''}> Overlay</label>
        ${inSV ? '' : `<label><input type="checkbox" data-set="extrude" ${settings.extrude ? 'checked' : ''}> 3D</label>`}
        ${inSV ? `<label class="wn-quality" title="Auto picks the best look your computer can draw smoothly">Look <select data-set="quality">${[['auto', 'Auto'], ['high', 'High'], ['balanced', 'Balanced'], ['light', 'Light']].map(([v, l]) => `<option value="${v}" ${settings.quality === v ? 'selected' : ''}>${l}${v === 'auto' && s3 && settings.quality === 'auto' ? ` (${s3.quality})` : ''}</option>`).join('')}</select></label>` : ''}
        <button data-act="analyze">${inSV ? 'Analyze around me' : 'Analyze circle'}</button>
      </div>`}`;
  }

  panel.addEventListener('click', (e) => {
    const act = e.target.getAttribute('data-act');
    if (act === 'collapse') { collapsed = !collapsed; renderPanel(); }
    if (act === 'walk') { walk ? stopWalk() : startWalk(); }
    if (act === 'unalign') { const k = alignKey(); if (k && settings.aligns) delete settings.aligns[k]; saveSettings(); renderPanel(); kick(); }
    if (act === 'analyze' || act === 'force') analyzeSelection(act === 'force');
    if (act === 'scope') { settings.ignoreScope = true; saveSettings(); analyzeSelection(); }
    if (act === 'shuffle') { settings.seed = (settings.seed % 9973) + 1; saveSettings(); reanalyze(); renderPanel(); draw(); }
  });
  const setBefore = (v) => { if (state.before !== v) { state.before = v; draw(); } };
  panel.addEventListener('pointerdown', (e) => { if (e.target.getAttribute('data-act') === 'before') setBefore(true); });
  window.addEventListener('pointerup', () => setBefore(false));
  panel.addEventListener('change', (e) => {
    const k = e.target.getAttribute('data-set');
    if (!k) return;
    settings[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' ? +e.target.value : e.target.value;
    saveSettings();
    if (k === 'quality' && s3) s3.setQuality(settings.quality);
    if (k === 'density' && state.osm) { // rebuild the proposal with the new mix (no new download needed)
      state.progress = { stage: 'analyze' }; state.loading = true; renderPanel();
      setTimeout(() => { reanalyze(); state.loading = false; renderPanel(); draw(); }, 30);
      return;
    }
    renderPanel(); draw();
  });

  function saveSettings() { try { chrome.storage.local.set({ wnSettings: settings }); } catch (_) { /* outside extension */ } }
  try {
    chrome.storage.local.get('wnSettings', (v) => {
      const saved = (v && v.wnSettings) || {};
      // v0.9.6 spread density over 10 levels: carry an older 1-9 choice over to the level that looks the same
      if (saved.density && !saved.densityScale) saved.density = [0, 2, 3, 0, 5, 5, 7, 8, 9, 10][saved.density] || 0;
      Object.assign(settings, saved, { densityScale: 10 }); if (s3 && s3.setQuality) s3.setQuality(settings.quality); renderPanel(); draw();
    });
  } catch (_) { /* outside extension */ }

  renderPanel();
  window.__wn = { get holes() { return holesKey; }, get coast() { return coast; }, updateHoles, state, settings, draw, runAnalysis, analyzeSelection, currentView, reanalyze, get scene() { return s3; }, get liveCam() { return liveCam; }, get shown() { return shownCam; }, get rotOff() { return rotOff; }, get pred() { return pred; }, get drag() { return drag; }, get walk() { return walk; }, get align() { return curAlign(); }, aligned, renderPanel };
})();
