# Liveable City

See a real town center or suburban core rebuilt as a walkable neighborhood. Type any town or address in the US or Canada, and the app reads open map data, works out a plan, and builds both versions in 3D: today, and walkable.

## Open it

**<https://icypools.github.io/walkable-town-preview/>**

Type a town, an address, coordinates or a Google Maps link. Places you add stay in your browser's list. There is no server code and no key: the page reads open map data directly.

## Move around

- From above: drag to move, right-drag to turn, scroll to zoom. Double-click a street to stand there.
- On foot: arrow keys or W A S D, Shift to go faster, drag to look, Esc to rise up.
- T switches between today and the walkable plan.

## How it works

| Step | Where | What it does |
| --- | --- | --- |
| Data | `src/data` | Reads buildings, streets, shops, parks and trees from Overture Maps (straight from its public storage) and ground heights from Terrain Tiles on AWS. Places are remembered in the browser for 30 days. |
| Plan | `src/plan` | Checks that the spot is a town or suburban core and how big the core is, then redesigns streets, adds walking streets and a square, and fits houses, duplexes, triplexes, townhomes, apartments and mixed-use buildings of up to six stories. Rural spots are refused. |
| 3D | `src/render` | Builds everything with three.js from parts modeled in Blender, photo textures, and real sun and sky light. |
| Models | `tools/kit.py`, `tools/trees.mjs` | The Blender script for the building parts and street furniture, and the tree generator. |

Counts of homes, people, shops and parking are estimates from open map data.

## Work on it

```
npm install --legacy-peer-deps
npm run dev      # open it while you edit
npm test         # check the plan on five real places
npm run build    # writes dist/, copy it to ../docs/ to update the web page
npm run examples # refresh the saved example places
```

Blender parts: `pip install bpy`, then `python tools/kit.py public/kit/kit.glb`.

Credits are in the app under "Sources and credits", in `public/models/CREDITS.md` and in `public/tex/CREDITS.md`.
