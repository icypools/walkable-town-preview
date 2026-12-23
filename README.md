# Liveable City

**Open it: <https://icypools.github.io/walkable-town-preview/>**

See a real town center or suburban core in 3D as it is today, then rebuilt for walking: homes above shops, narrower streets, protected bike lanes, trees, squares and car-free main streets. It works in the US and Canada and runs in your browser. There is nothing to install.

| Today | Rebuilt for walking |
| --- | --- |
| ![Cupertino, California today: a wide road crossing with parking lots](pictures/cupertino-today.jpg) | ![The same crossing with new buildings, street trees and a bike path in the median](pictures/cupertino-walkable.jpg) |

*De Anza Boulevard and Stevens Creek Boulevard in Cupertino, California.*

## What you can do

- **Add a place.** Type a town, a street address, coordinates or a Google Maps link. Places you add stay in your browser's list.
- **Compare.** Switch between Today and Walkable, from above or standing on the street.
- **Choose how much changes.** Gentle fills gaps with buildings of up to 3 stories, Balanced goes up to 4 or 5, and Bold goes up to 6.
- **Choose the architecture,** from Chicago brick to contemporary, or a mix that suits the region.
- **See the numbers.** The panel counts homes, people housed, shops, trees and parking turned into places.
- **Tell old from new.** One switch marks the buildings that stay, and another shows street and building names.

![Uptown, Chicago with the buildings that stay marked in yellow](pictures/uptown-kept-buildings.jpg)

*Uptown, Chicago. The yellow buildings stand there today and stay.*

![One street corner in nine architecture styles](pictures/nine-styles.jpg)

*One corner in nine architecture styles.*

![Mason, Texas rebuilt, seen from above](pictures/mason-from-above.jpg)

*Mason, Texas, a small town, on Balanced.*

## How it works

1. The page reads buildings, streets, shops, parks and trees from [Overture Maps](https://overturemaps.org), and ground heights from Terrain Tiles on AWS.
2. It checks that the spot is a town center or suburban core. Rural places are left as they are.
3. It plans new streets, squares and buildings inside the core. Existing tall and civic buildings stay.
4. It builds both versions in 3D with three.js, using building parts modeled in Blender.

All of this happens in your browser. There is no server and no key.

## What to keep in mind

- This is an idea of what a place could become, not an approved plan. The counts are estimates.
- Existing buildings follow their mapped shape and height. The map rarely records colors or materials, so their walls and windows are a best guess.
- Shop names on new buildings are made up.

## Work on it

```
cd app
npm install --legacy-peer-deps
npm run dev      # open it while you edit
npm test         # check the plan and the buildings
npm run build    # writes app/dist/
```

To update the web page, copy the contents of `app/dist/` over `docs/`, which GitHub Pages serves. [app/README.md](app/README.md) explains how the code is laid out.

| Folder | What is in it |
| --- | --- |
| [`app/`](app/) | The web app's source |
| [`docs/`](docs/) | The built web page |
| [`pictures/`](pictures/) | Pictures for this page |
| [`archive/chrome-extension/`](archive/chrome-extension/) | The first version, a Chrome extension for Google Maps and Street View. Archived and no longer worked on. |

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), Overture Maps Foundation and its sources. The town list is from [GeoNames](https://www.geonames.org) (CC BY 4.0).

The cars, bus and people are models by their authors on Sketchfab, used under CC BY 4.0, plus one CC0 taxi: see [models](app/public/models/CREDITS.md). Photo textures are from [Poly Haven](https://polyhaven.com) (CC0): see [textures](app/public/tex/CREDITS.md). Trees were grown with EZ-Tree (MIT). The full list is in the app under "Sources and credits".
