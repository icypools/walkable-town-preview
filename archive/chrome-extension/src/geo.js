/* Geometry helpers shared by the content script and the Node tests. */
(function (root) {
  const EARTH_R = 6378137;
  const DEG = Math.PI / 180;

  /** Equirectangular local projection in meters around (lat0, lon0). Accurate enough for ~2 km. */
  function makeLocal(lat0, lon0) {
    const k = Math.cos(lat0 * DEG);
    return {
      toXY: (lat, lon) => ({ x: (lon - lon0) * DEG * EARTH_R * k, y: (lat - lat0) * DEG * EARTH_R }),
      toLatLon: (x, y) => ({ lat: lat0 + y / (DEG * EARTH_R), lon: lon0 + x / (DEG * EARTH_R * k) }),
    };
  }

  function distM(a, b) {
    const dLat = (b.lat - a.lat) * DEG, dLon = (b.lon - a.lon) * DEG;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_R * Math.asin(Math.sqrt(s));
  }

  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

  function polygonArea(pts) {
    let s = 0;
    for (let i = 0, n = pts.length; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      s += p.x * q.y - q.x * p.y;
    }
    return Math.abs(s) / 2;
  }

  function centroid(pts) {
    let x = 0, y = 0;
    for (const p of pts) { x += p.x; y += p.y; }
    return { x: x / pts.length, y: y / pts.length };
  }

  /** Web Mercator world pixel coordinates at a (possibly fractional) zoom, 256 px tiles. */
  function worldPx(lat, lon, zoom) {
    const size = 256 * Math.pow(2, zoom);
    const s = Math.min(Math.max(Math.sin(lat * DEG), -0.9999), 0.9999);
    return { x: ((lon + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
  }

  function metersPerPixel(lat, zoom) {
    return (156543.03392 * Math.cos(lat * DEG)) / Math.pow(2, zoom);
  }

  /**
   * Reads the camera from a Google Maps URL.
   *   .../@37.3230,-122.0322,17z         -> zoom 17
   *   .../@37.3230,-122.0322,17.5z       -> zoom 17.5
   *   .../@37.3230,-122.0322,850m/data=  -> satellite view; "m" is roughly the visible height in meters (GUESS)
   */
  function parseMapsUrl(url, viewportHeight) {
    const h = viewportHeight || 800;
    const m = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+(?:\.\d+)?)([zma])((?:,[\d.]+[yht])*)/.exec(url);
    if (!m) return null;
    const lat = parseFloat(m[1]), lon = parseFloat(m[2]), v = parseFloat(m[3]);
    let zoom = v, tilted = false;
    if (m[4] !== 'z') {
      // "850m" (satellite) or "500a,35y,40t" (3D camera / Street View): meters of view height. GUESS.
      zoom = Math.log2((156543.03392 * Math.cos(lat * DEG) * h) / Math.max(v, 1));
      const t = /,([\d.]+)t/.exec(m[5] || '');
      tilted = m[4] === 'a' && !!(t && parseFloat(t[1]) > 1);
    }
    return { lat, lon, zoom, tilted };
  }

  const api = { makeLocal, distM, dist2, polygonArea, centroid, worldPx, metersPerPixel, parseMapsUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WN = Object.assign(root.WN || {}, { geo: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
