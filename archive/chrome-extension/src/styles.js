/*
 * Architecture styles. The top-level fields drive the simple 2D fallback renderer; `d3` drives the 3D scene.
 * Sources for the style features: This Old House "American house styles", Texas Historical Commission
 * residential style guide, Wikipedia (Georgian, Italianate, Palazzo style, Terraced house), Londonist.
 *
 * d3 fields:
 *  wall / base: material for upper floors / shop floor (see src3d/pbr.js); walls[] tints tintable materials
 *  win: { w, h, sill, panes:[cols,rows], top: flat|arch|segment, crown: none|lintel|pediment|hood|keystone|brickarch,
 *         frame, railing: none|iron|glass, shutters }
 *  door: { color, top: transom|fanlight|flat|arch, surround: none|pediment|pilasters|portico }
 *  roof: flat|gable|hip|mansard|frontgable|stepgable|mission|pueblo|deco; roofMat, pitch (degrees)
 *  cornice: none|simple|bracketed|heavy|deco|eaves; string: none|ground|all; quoins; porch; bayWindow; turret;
 *  vigas; setback; piers; shopfront: classic|modern|arcade|deco; balcony: none|paris|some|modern|loggia
 *  joke: saucer|blob   (joke styles are never picked by "Mix of styles")
 */
(function (root) {
  const W = (o) => Object.assign({ w: 1.1, h: 1.75, sill: 0.85, panes: [2, 2], top: 'flat', crown: 'none', frame: '#f4f1ea', railing: 'none', shutters: false }, o);
  const S = (base, d3) => Object.assign({ cornice: 0.4, ground: 'storefront', awnings: [], balcony: false, roof: 'flat', bay: 3.4, winW: 0.42, winH: 0.62, glass: '#33414d' }, base, { d3 });

  const STYLES = {
    mainstreet: S({ label: 'Brick main street (Victorian commercial)', walls: ['#9c4a35', '#a8553b', '#8a3f2f', '#b5653f', '#7d4a3a'], trim: '#efe6d6', cornice: 0.7,
      awnings: ['#2f5d50', '#7a1f2b', '#1f3b5c', '#c48a2c'] },
    { wall: 'brick_red', bay: 3.4, win: W({ w: 1.05, h: 2.0, panes: [1, 2], top: 'segment', crown: 'brickarch', frame: '#efe6d6' }),
      cornice: 'bracketed', string: 'ground', shopfront: 'classic', awning: true, roof: 'flat' }),

    federal: S({ label: 'Federal (red brick, 1780–1830)', walls: ['#8f3d2c'], trim: '#f6f2ea', cornice: 0.4, roof: 'gable', roofColor: '#3f444b' },
    { wall: 'brick_flemish', bay: 3.0, win: W({ w: 1.0, h: 1.85, panes: [3, 4], crown: 'lintel', frame: '#f6f2ea', shutters: true }), shutter: '#1d2521',
      door: { color: '#1d2a22', top: 'fanlight', surround: 'pilasters' }, roof: 'gable', roofMat: 'slate', pitch: 38, cornice: 'simple', dormers: true, shopfront: 'classic' }),

    colonial: S({ label: 'Colonial Revival (clapboard, shutters)', walls: ['#f4f2ec', '#e9e3d3', '#d8dfe2', '#e8d9b8', '#c9d3c0'], trim: '#ffffff', roof: 'gable', roofColor: '#3d3a37' },
    { wall: 'clapboard', bay: 2.8, win: W({ w: 0.95, h: 1.7, panes: [3, 4], frame: '#ffffff', shutters: true, crown: 'lintel' }), shutter: '#2b3a33',
      door: { color: '#7a1f1f', top: 'transom', surround: 'pediment' }, roof: 'gable', roofMat: 'shingle', pitch: 40, cornice: 'simple', porch: 'colonial', dormers: true, shopfront: 'classic' }),

    georgian: S({ label: 'London Georgian terrace', walls: ['#c9b27f'], trim: '#f7f4ec', cornice: 0.3, ground: 'stoop' },
    { wall: 'brick_stock', base: 'rustic', baseTint: '#ece7dc', bay: 2.9, win: W({ w: 1.0, h: 2.1, panes: [3, 4], crown: 'none', frame: '#ffffff', railing: 'none' }),
      door: { color: '#111', top: 'fanlight', surround: 'pilasters' }, roof: 'flat', cornice: 'simple', parapet: true, string: 'ground', railings: true, balcony: 'iron1', shopfront: 'classic', houseBase: true }),

    queenanne: S({ label: 'Queen Anne Victorian', walls: ['#6e8f8a', '#b65b47', '#d9b04a', '#7b6a96', '#5f7f5a'], trim: '#f3ead6', roof: 'gable', roofColor: '#4a3f3a' },
    { wall: 'clapboard', upper: 'fishscale', bay: 2.6, win: W({ w: 0.95, h: 1.9, panes: [1, 2], crown: 'hood', frame: '#f3ead6' }),
      door: { color: '#5a2a1f', top: 'transom', surround: 'none' }, roof: 'frontgable', roofMat: 'shingle_red', pitch: 50, cornice: 'eaves', porch: 'victorian', bayWindow: true, turret: true, shopfront: 'classic', accent: true }),

    italianate: S({ label: 'Italianate (bracketed cornice)', walls: ['#d8c7a6', '#c9b28d', '#b89f80', '#e3d6bd'], trim: '#efe7d6', cornice: 0.9 },
    { wall: 'stucco_smooth', bay: 2.9, win: W({ w: 0.95, h: 2.3, panes: [1, 2], top: 'segment', crown: 'hood', frame: '#efe7d6' }),
      door: { color: '#3b2a20', top: 'arch', surround: 'pilasters' }, roof: 'flat', cornice: 'bracketed', quoins: true, string: 'all', shopfront: 'classic', awning: true }),

    italian: S({ label: 'Italian hill town', walls: ['#d9a05b', '#c98d57', '#e3b77a', '#b8644a', '#e8cf9c'], trim: '#f1e6cf', roof: 'tile', roofColor: '#b0532f', cornice: 0 },
    { wall: 'stucco', bay: 3.0, win: W({ w: 0.95, h: 1.9, panes: [2, 3], frame: '#e9e2d0', shutters: true, crown: 'lintel' }), shutter: '#3e5e3c',
      door: { color: '#5b3b22', top: 'arch', surround: 'none' }, roof: 'hip', roofMat: 'clay', pitch: 20, cornice: 'eaves', shopfront: 'arcade', balcony: 'some', awning: true }),

    parisian: S({ label: 'Haussmann Paris', walls: ['#e8dcc4', '#efe5d0', '#e2d3b7'], trim: '#f7f2e6', roof: 'mansard', roofColor: '#5c6670', cornice: 0.5, balcony: true, ironwork: true,
      awnings: ['#7a1f2b', '#1f3b5c', '#2f5d50'] },
    { wall: 'limestone', base: 'rustic', bay: 2.8, win: W({ w: 1.15, h: 2.45, sill: 0.15, panes: [2, 4], crown: 'lintel', frame: '#f2ede2', railing: 'iron' }),
      roof: 'mansard', roofMat: 'zinc', cornice: 'heavy', string: 'all', balcony: 'paris', shopfront: 'classic', awning: true }),

    rowhouse: S({ label: 'Brownstone (New York)', walls: ['#6e4b3a', '#7b5643', '#5e4034'], trim: '#d9cdb8', cornice: 0.8, ground: 'stoop' },
    { wall: 'brownstone', bay: 2.7, win: W({ w: 1.0, h: 2.1, panes: [1, 2], crown: 'pediment', frame: '#e9e1d2' }),
      door: { color: '#3a2417', top: 'transom', surround: 'pediment' }, stoop: 1.6, roof: 'flat', cornice: 'bracketed', shopfront: 'classic', railings: true }),

    spanish: S({ label: 'Spanish Colonial / Mission', walls: ['#f3ece0', '#efe2c8', '#f6ead6', '#e9d3b0'], trim: '#6b3e22', roof: 'tile', roofColor: '#b5532f', cornice: 0, ground: 'arcade', arched: true, balcony: true },
    { wall: 'stucco', bay: 3.2, win: W({ w: 0.9, h: 1.7, panes: [2, 3], top: 'arch', frame: '#5a3a22', railing: 'iron' }),
      door: { color: '#5a3a22', top: 'arch', surround: 'none' }, roof: 'mission', roofMat: 'clay', pitch: 22, cornice: 'none', shopfront: 'arcade', balcony: 'some', woodBalcony: true }),

    pueblo: S({ label: 'Pueblo Revival (Santa Fe)', walls: ['#b98a64', '#c49a72', '#a9785a', '#caa47e'], trim: '#3f7f86', cornice: 0 },
    { wall: 'adobe', bay: 3.4, win: W({ w: 0.9, h: 1.4, panes: [2, 2], frame: '#3f7f86', crown: 'lintelwood' }),
      door: { color: '#3f7f86', top: 'flat', surround: 'none' }, roof: 'pueblo', cornice: 'none', vigas: true, setback: true, rounded: true, shopfront: 'portal' }),

    craftsman: S({ label: 'Craftsman bungalow', walls: ['#7d8a6a', '#8a6f52', '#5f6f73', '#a3865e', '#6d5a4b'], trim: '#efe6d2', roof: 'gable', roofColor: '#4a443d', cornice: 0 },
    { wall: 'cedar', upper: 'cedar', bay: 2.6, win: W({ w: 1.2, h: 1.5, panes: [3, 1], frame: '#efe6d2', crown: 'lintel' }),
      door: { color: '#6b4426', top: 'flat', surround: 'none' }, roof: 'gable', roofMat: 'shingle', pitch: 26, cornice: 'eaves', rafters: true, porch: 'craftsman', shopfront: 'classic', tintCedar: true }),

    artdeco: S({ label: 'Art Deco', walls: ['#efe4cf', '#e6d6bb', '#d9cbb7', '#f0e8d8'], trim: '#2f5d6b', cornice: 0.3 },
    { wall: 'terracotta', bay: 2.6, win: W({ w: 1.1, h: 1.8, panes: [2, 3], frame: '#3c4a4f' }), spandrel: '#2f5d6b',
      door: { color: '#2b2b2b', top: 'flat', surround: 'pilasters' }, roof: 'deco', cornice: 'deco', piers: true, setback: true, shopfront: 'deco' }),

    amsterdam: S({ label: 'Amsterdam canal house', walls: ['#4f2e25', '#6a3a2c', '#3d2a24', '#8a5a40', '#2f3436'], trim: '#ffffff', roof: 'gable', roofColor: '#3b3f44', cornice: 0, splitFacades: true },
    { wall: 'brick_dark', bay: 1.9, win: W({ w: 1.15, h: 2.1, panes: [2, 4], frame: '#ffffff', crown: 'none' }), maxWidth: 7,
      door: { color: '#1f3a2a', top: 'transom', surround: 'none' }, roof: 'stepgable', roofMat: 'slate_dark', pitch: 55, cornice: 'none', shopfront: 'classic', hoist: true }),

    tudor: S({ label: 'Tudor Revival', walls: ['#efe8d8', '#e8dcc2'], trim: '#3b2a1f', roof: 'gable', roofColor: '#4b3a31' },
    { wall: 'brick_red', upper: 'timber', bay: 2.6, win: W({ w: 1.2, h: 1.4, panes: [3, 3], frame: '#3b2a1f' }),
      door: { color: '#4a2f1f', top: 'arch', surround: 'none' }, roof: 'frontgable', roofMat: 'slate_dark', pitch: 52, cornice: 'eaves', shopfront: 'classic', jetty: true }),

    nordic: S({ label: 'Scandinavian', walls: ['#d9b44a', '#c8553d', '#3f7d6e', '#e7dfcf', '#5b7fa8', '#d98a6b'], trim: '#fbfaf6', roof: 'gable', roofColor: '#3b3f44', cornice: 0, splitFacades: true },
    { wall: 'siding_wide', bay: 2.6, win: W({ w: 1.1, h: 1.6, panes: [2, 2], frame: '#fbfaf6' }),
      door: { color: '#22333d', top: 'flat', surround: 'none' }, roof: 'gable', roofMat: 'zinc', pitch: 38, cornice: 'eaves', shopfront: 'modern' }),

    modern: S({ label: 'Contemporary', walls: ['#e9e7e2', '#d8d6d0', '#3d4146', '#b88a5e', '#8d9399'], trim: '#2b2e31', cornice: 0.2, balcony: true },
    { wall: 'panel', alt: 'brick_white', bay: 3.6, win: W({ w: 2.4, h: 2.5, sill: 0.2, panes: [2, 1], frame: '#2b2e31', railing: 'glass' }),
      door: { color: '#2b2e31', top: 'flat', surround: 'none' }, roof: 'flat', cornice: 'none', setback: true, shopfront: 'modern', balcony: 'modern' }),

    // ---- joke styles ----
    saucer: S({ label: 'Retro-Rocket Saucerpunk (joke)', walls: ['#d8dde3', '#c7ced6', '#e6e9ee'], trim: '#ff5a36', cornice: 0 },
    { wall: 'metal', metallic: true, bay: 3.0, win: W({ w: 1.3, h: 1.3, sill: 1.0, panes: [1, 1], top: 'round', frame: '#ff5a36' }),
      door: { color: '#ff5a36', top: 'arch', surround: 'none' }, roof: 'flat', cornice: 'none', joke: 'saucer', shopfront: 'modern' }),
    blob: S({ label: 'Martian Mollusk Moderne (joke)', walls: ['#9be3c5', '#c7a6f2', '#f2a6d4', '#a6d8f2'], trim: '#4b2a6b', cornice: 0 },
    { wall: 'stucco_smooth', bay: 3.0, win: W({ w: 1.2, h: 1.2, sill: 1.0, panes: [1, 1], top: 'round', frame: '#4b2a6b' }),
      door: { color: '#4b2a6b', top: 'arch', surround: 'none' }, roof: 'flat', cornice: 'none', joke: 'blob', shopfront: 'modern' }),
  };
  // "Mix of styles" picks among the real ones; joke styles only when chosen in the menu.
  const ORDER = ['mixed', 'mainstreet', 'federal', 'colonial', 'georgian', 'queenanne', 'italianate', 'italian', 'parisian', 'rowhouse',
    'spanish', 'pueblo', 'craftsman', 'artdeco', 'amsterdam', 'tudor', 'nordic', 'modern', 'saucer', 'blob'];
  const JOKES = ['saucer', 'blob'];
  // Regional mixes for "Mix of styles": what plausibly fits US/Canadian towns, weighted.
  const MIX = ['mainstreet', 'mainstreet', 'federal', 'colonial', 'georgian', 'queenanne', 'italianate', 'italian', 'parisian', 'rowhouse',
    'spanish', 'pueblo', 'craftsman', 'craftsman', 'artdeco', 'amsterdam', 'tudor', 'nordic', 'modern', 'modern'];
  const api = { STYLES, ORDER, JOKES, MIX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WN = Object.assign(root.WN || {}, { styles: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
