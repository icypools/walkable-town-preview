# Walkable Town Preview (prototype)

## Web app: Liveable City

**<https://icypools.github.io/walkable-town-preview/>**

Type any town or address in the US or Canada and see its center in 3D, today and rebuilt for walking. Nothing to install. The source is in [`app/`](app/). The Chrome extension described below is the earlier version.

A Chrome extension that, on Google Maps and in Street View, shows how a town center or suburban core could
become a walkable neighborhood: 3–6 story mixed-use buildings, a mix of housing types, a town square,
a car-free main street, and calmer, bike-friendly streets.


![Rice Boulevard in Houston's Rice Village, redrawn as a walkable main street](docs/showcase/02-houston-proposal-with-panel.jpg)

## Use cases

- **Planning conversations:** stand in Street View on a real suburban arterial or small-town main street and see what
  3–6 story mixed-use buildings, wider sidewalks, bike lanes and a town square would look like there.
- **Compare before and after:** hold **Before** to see today's street, let go to see the proposal.
- **Try densities and styles:** from gentle infill to city density, in a dozen architectural styles.
- **Map overview:** on the map, the panel draws the proposed core, its blocks and its housing mix.

## Gallery: a walkthrough in Rice Village, Houston

| | |
|---|---|
| ![](docs/showcase/00-houston-pick-area-circle.jpg) | **1.** Pick an area on the map with the orange circle (Rice Village, Houston) |
| ![](docs/showcase/09-houston-plan-view-map.jpg) | **2.** The plan drawn on the map, with numbers and a legend |
| ![](docs/showcase/01-houston-rice-village-today.jpg) | **3.** Rice Boulevard in Street View today, a strip of shops behind parking |
| ![](docs/showcase/02-houston-proposal-with-panel.jpg) | **4.** The same spot redrawn, with the panel's summary (about 9,300 new homes, 22.6 acres of parking rebuilt) |
| ![](docs/showcase/03-houston-main-street-mixed.jpg) | **5.** Shops below and homes above, street trees, mixed styles |
| ![](docs/showcase/04-houston-style-spanish-colonial.jpg) | **6.** The same street in Spanish Colonial |
| ![](docs/showcase/05-houston-style-paris.jpg) | **7.** The same street as Haussmann Paris |
| ![](docs/showcase/06-houston-density-gentle.jpg) | **8.** Gentle density, 2 stories, most houses kept |
| ![](docs/showcase/07-houston-density-high-rise.jpg) | **9.** High-rise density, towers up to 31 stories, subway entrances |
| ![](docs/showcase/08-houston-joke-style-saucerpunk.jpg) | **10.** The joke style: Retro-Rocket Saucerpunk |
| ![](docs/showcase/10-houston-empty-lot-today.jpg) | **11.** An empty lot and parking on Chaucer Dr today |
| ![](docs/showcase/11-houston-lot-becomes-shop-street.jpg) | **12.** The same spot as a shop street with parking and trees |

Screenshots include Google Street View imagery and map data (c) Google, shown for illustration. This project is not affiliated with Google.

## Build

```
npm install
npm run build      # bundles the 3D scene into dist/
npm test           # optional: unit and render tests (needs Google Chrome)
```

Then load the folder unpacked (below). `dist/` is checked in, so the extension also loads without building.

## Credits

The cars, bus and people are realistic models by their authors on Sketchfab, used under CC BY 4.0 (one taxi is
CC0); the photo textures are CC0. Authors, links and what was changed are listed in
[models/CREDITS.md](models/CREDITS.md) and [textures/CREDITS.md](textures/CREDITS.md). Map data © OpenStreetMap
contributors (ODbL). The extension draws over Google Maps in your own browser; it is not affiliated with Google.

## Install (2 minutes)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this folder (the one with `manifest.json`).
4. Open Google Maps, search a town (try "Mason, TX" or "Stevens Creek Blvd & De Anza Blvd, Cupertino"), zoom to street level.

A panel appears at the top right. After the map stops moving, it reads OpenStreetMap data
(5–40 seconds the first time; cached for a week after that) and draws the proposal.

## Street View

Drop the yellow pegman (or click a Street View photo) anywhere inside the circle. The extension builds the
whole walkable core as a 3D scene (WebGL, three.js) and draws it over the photo from the Street View camera:

- **All around you.** Every block in the core is built, so you can turn a full 360° and look up and down.
  While you drag, the scene stays under your pointer, and when you let go it stops exactly there. (Google's photo
  underneath keeps turning a little and reports it about 1.4 s later; the scene doesn't chase that, it keeps the
  difference and quietly evens it out during your next drag or step. `node test/release.js` checks it.)
  Stepping forward or back keeps everything in place,
  because the scene lives in real-world coordinates; it only hides during Google's step animation.
- **The street is repainted** inside the core: narrower lanes, green bike lanes with bike symbols and
  buffers, crosswalks and stop bars, curbs, wide paved sidewalks, sharrows on slow streets, and a brick-paved
  car-free main street. The ground fades back into the photo at the edge of the core.
- **Street life:** street trees, lamps, benches, bike racks, planters, café tables with bistro chairs and people
  sitting at them, people walking (some with dogs), standing (some on their phones); people have real
  proportions, faces, hair styles and everyday outfits (T-shirts, jackets, dresses, skirts, shorts), all built in
  code (about 2,000 triangles each, drawn instanced, so hundreds cost a few draw calls), cyclists, a town square with a fountain, courtyard gardens and playgrounds
  (swings, slide tower, climbing dome, sandbox).
- **Materials** are generated in the browser (no image files): brick in running and Flemish bond, London
  stock brick, limestone, rusticated stone, brownstone, stucco, adobe, clapboard, fish-scale and cedar shingles,
  half-timbering, terracotta, metal panels; slate, clay tile, asphalt shingle, zinc and gravel roofs; asphalt,
  concrete slabs, brick pavers, granite setts, green bike-lane paint and grass. Each has relief (normal map) and
  roughness, so light and shadow pick out mortar joints, shingles and stone courses.
- **Buildings** have 3D windows (frames, glazing bars, sills, lintels, pediments, hoods, shutters, iron
  railings) with reflective glass that shows a room behind it (sheer or drawn curtains, blinds, a lamp); shopfronts you can see into (café, boutique, grocer, bookshop), with signs and awnings; cornices with brackets,
  string courses, quoins, balconies, doors with fanlights and transoms, stoops, porches, dormers, bay windows,
  turrets, chimneys, and the roof form of each style. Shop floors are 5 m tall and upper floors 3.3 m.
- **Styles** (panel dropdown): Mix of styles (neighborhoods of about 150 m share a few compatible styles),
  Brick main street, Federal, Colonial Revival, London Georgian terrace, Queen Anne, Italianate, Italian hill
  town (arcades, tile roofs), Haussmann Paris, New York brownstone, Spanish Colonial / Mission, Pueblo Revival,
  Craftsman, Art Deco, Amsterdam canal house, Tudor Revival, Scandinavian, Contemporary. Two joke styles, only
  when picked by name: **Retro-Rocket Saucerpunk** (flying-saucer discs and spiraling needle spires) and
  **Martian Mollusk Moderne** (pastel pods, tentacles and a large curious eye).
- **Reshuffle** picks a different random mix of housing. **Before** (hold) shows today's photo.
- Buildings that stay (civic buildings, the single-family homes that aren't redeveloped) are drawn in 3D too,
  on their real footprint and height, in the chosen style. Nothing of today's photo ever shows through the scene;
  hold **Before** to see it. `npm run check` proves it: it renders hundreds of Street View cameras over a bright
  magenta "photo" (360°, flat and hilly ground, gentle and densest) and fails on a single magenta pixel. It also
  checks that Google's own controls (the info card with the exit X, zoom) stay visible: the scene is drawn inside
  Google's page right above the photo and below its controls, so they sit on the new neighborhood as they sit on
  the photo. Stepping, turning and zooming never drop back to the plain photo; the scene glides to the new view.
- Speed: windows and cars far from you are drawn simplified, the town is split into 160 m tiles so whatever is
  behind you isn't drawn, and the view renders at lower resolution while it moves. `node test/perf.js` measures it.

## Choosing the area

Nothing is fetched until you ask. On the map, an orange dashed circle marks the area that will be analyzed:
click anywhere on the map to move it there (or drag its rim or center dot), drag the ● handle on the rim to make it bigger or smaller
(150–1500 m), then press **Analyze circle**. In Street View, **Analyze around me** uses a circle of the same
size around where you stand. Only the data for that circle (plus a 300 m margin) is downloaded. If the area
looks rural, **Show anyway** draws the proposal regardless.

The street design continues about 290 m past the edge of the circle along every street, so looking down a long
road you see the new street rather than today's traffic. Buildings out there stay as they are.

## Density

The **Density** slider has ten levels, spread so each one adds roughly 1.5–2× the floor space of the one before.
It changes the whole layout, not just heights, and rebuilds at once without downloading again.

| Level | Name | What you see |
|---|---|---|
| 1 | Gentle | Today's suburb with light infill: most houses stay, some duplexes and lawns, 2-story shops on part of the main street |
| 2 | Light | Up to 3 stories: houses, duplexes, triplexes behind front yards |
| 3 | Moderate | Up to 4 stories: townhomes and small apartments |
| 4 | Medium (default) | Up to 5 stories, close to the sidewalk |
| 5 | Dense | Apartments up to 6 stories, side by side at the sidewalk |
| 6 | Mid-rise city | Continuous 5–8 story blocks (Paris), subway and buses |
| 7 | Big-city blocks | 7–12 stories (Brooklyn, Manhattan avenues) |
| 8 | High-rise city | Towers up to ~30 stories on 4-story podiums (Vancouver, Manhattan) |
| 9 | Hong Kong density | Slender towers up to ~60 stories, packed close, over shops |
| 10 | Extreme density | Towers past 100 stories, almost every lot built up |

Heights depend only on the level, not on the size of the town. `test/run.js` checks that each level has more
floor space, homes and coverage than the one before.

Towers are drawn as textured shafts (glass curtain wall, concrete grid, brick, white bands, or Hong Kong style
tiles with small windows, AC units and laundry), set back from the podium edge, with a step-back near the top of
the tallest, rooftop plant rooms and the odd spire. At levels 6–10 a subway runs under the main streets: stairwell
entrances with railings, green globe lamps and a sign at main intersections (a station about every 300 m, 220 m
from level 8), and buses pulled in at about half the bus stops. Buildings that already reach 6 / 9 / 14 / 20
stories (levels 6–9) are kept.

**Already dense places** (buildings averaging 3.5+ stories over 35%+ of the land, e.g. most of Brooklyn) are no
longer skipped: the panel says "Already dense and walkable" and shows what the neighborhood could become, starting
at level 6 even if the slider is lower.

## Walking, parks and hills

- **Walk** (Street View panel) lets you leave Google's photo path and walk through the 3D neighborhood: W or ↑
  forward, S or ↓ back, A and D sideways, ← → or drag to look around, Shift to hurry, Esc to return. Use it to
  go into parks, plazas and footpaths that Google never photographed.
- **Parks, playgrounds, sports fields and footpaths** that exist today (from OpenStreetMap) are drawn in 3D: paths,
  trees, benches, bins, lamps, playground equipment and field markings.
- **Hills:** ground height comes from the open AWS Terrain Tiles, so streets, buildings and trees follow the slope.
- An opaque sky and ground fill every gap, so today's street never shows through. Hold **Before** to see today.

## What it does

1. **Uses your circle.** The proposal fills the circle you picked; stories go up to 4 for small circles,
   5 from 350 m and 6 from 500 m.
2. **Decides if it fits** (town-center score 0–100: shops, buildings, street grid, named town nearby).
   - Rural / no center → "No town center nearby", nothing drawn.
   - Already dense (avg 3.5+ stories) → "Already dense and walkable", drawn at big-city blocks (level 7+).
   - Outside the US/Canada → note plus "Show anyway".
3. **Sizes it to the place.** Small towns (under ~10,000 people or few shops): 275 m radius, 4 stories max.
   Town centers: 400 m, 5 stories. Suburban cores: 550 m, 6 stories. Heights step down toward the edge.
4. **Draws the proposal** (pseudo-3D):
   - Orange: surface parking, big single-story commercial, and gaps along the main street become mixed-use
     (shops below, homes above).
   - Oranges and tans: house lots get a seeded random mix. Closer to the center and main roads, more become
     townhomes and 4–5 story apartments; farther out, most stay single-family, with duplexes and triplexes mixed in.
   - Beige: a new town square on the biggest central parking lot, and a car-free stretch of the main street.
   - Grey: kept (civic buildings, churches, schools, historic or already 3+ stories).
   - Pink main street, blue protected bike lanes on arterials, green narrow shared streets.
5. **Estimates** new homes, shop spaces and acres of parking rebuilt. These are rough.

## Known limits / guesses (marked `GUESS` in the code)

- Street View: camera height 2.5 m, and the URL's field of view is treated as horizontal. Alignment looked right in
  Mason, TX; check other places. Street trees and poles in the photo don't hide the new buildings.
- The ground is assumed flat. On hills the repainted street will float or sink.
- Heights of kept buildings come from OpenStreetMap levels when mapped, else ~6.5 m.
- Drag tracking assumes 1 px = field of view ÷ window width. If Street View coasts after you let go, the
  scene catches up when the view settles.
- Buildings are clean architectural models, not photoreal.

- Thresholds (40 shops = clearly a center, 70% lot coverage, 90 m² per home, 25% of houses redeveloping
  over 20 years) are first guesses to tune.
- OpenStreetMap has no parcels, so "gaps along the main street" means "no mapped building nearby".
  In places with few mapped buildings (many small towns), it may infill where something already stands.
- The overlay follows the map after you stop dragging (it hides while you drag). It's only shown in the flat
  2D view, not in tilted 3D or Street View.
- The overlay draws on top of Google's left info panel.
- It uses free public Overpass servers, which are sometimes busy. The extension asks the last server that
  worked first, adds a backup server every 6 seconds until one starts answering, and reuses saved data from
  within 350 m for a week. The panel shows a spinner with the current step, time and megabytes downloaded.
- Materials are photo-scanned CC0 textures from Poly Haven (textures/, see textures/CREDITS.md), with a real sky
  HDRI for lighting and reflections. If the folder is missing, the scene falls back to drawn (procedural) textures.
- Streets get one of several designs per street: road diets with a centre turn lane and parking, parking-protected
  bike lanes, two-lane arterials with parking, main streets with parking, and quiet yield streets. Parked cars,
  hydrants, trash and recycling bins, parking pay stations, bus shelters, stop signs and tree pits line them.
- Larger courtyards become small parks: a looping gravel path, benches facing in, lamps, bins, flower beds,
  picnic tables and a gazebo, fountain or flower bed in the middle.
- Carports, roofs and sheds are not treated as buildings that stay. Open lawns get groves of trees and a few benches.
- Main street is picked as the through street with the most shops along it; sometimes it picks a side street.

## Files

- `src/geo.js` – projection and geometry helpers
- `src/analyze.js` – center detection, scoring, proposal (pure JS, unit-tested)
- `src/content.js`, `src/overlay.css` – overlay and panel on Google Maps
- `src/blocks.js`, `src/city.js` – street blocks from OSM, and the full build-out of every block in the core
- `src3d/` – the Street View 3D scene (`scene.js`), buildings by style (`building.js`), procedural PBR materials (`pbr.js`) and street-life models (`models.js`). `npm install && npm run build`
  bundles it into `dist/scene3d.js` (already built and included)
- `src/streetview.js`, `src/styles.js` – camera math, the older 2D fallback renderer, architecture styles
- `src/background.js` – fetches OpenStreetMap data from Overpass, with cache and retries
- `test/` – `npm test` runs the tests on synthetic towns; `npm run render` renders 3D screenshots in headless Chrome

Map data © OpenStreetMap contributors (ODbL).
