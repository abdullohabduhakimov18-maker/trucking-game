# Long Haul

A 3D trucking career game written in TypeScript with three.js.

A short flyover introduces the map, then your rig waits in the logistmate.uz hub. Pick a load on the job board, pull out of the gate and follow the turn-by-turn GPS to the destination depot. Park the whole rig inside the numbered bay and set the parking brake to deliver. Every destination is a fenced depot with a warehouse and numbered bays.

## The map

- **Denver**: an 8×8 grid of streets with traffic lights, traffic, pedestrians and four depots.
- **Commerce City**: refinery and rail-yard town east along Highway 85.
- **Fort Lupton**: a farm town up I-25, past the junction.
- **Loveland Pass**: a steep, snowy Rocky Mountain pass up to the ski area.
- **Lake Dillon**: a frozen lake crossed on a plowed ice road with very little grip. Winter tyres help.

Cargo depends on the destination: electronics and frozen food in the city, steel coils and chemicals to Commerce City, feed and diesel to Fort Lupton, timber and heating oil up the pass, salt and fuel across the ice. The cargo sets the trailer: box, reefer, flatbed (timber, steel coils or pipes), tanker or container.

## Career

You earn money and XP for each delivery and get up to five stars. Stars drop for lateness, damage and fines. As your level rises, farther and harder destinations unlock: Fort Lupton at level 2, Lake Dillon at 3 and Loveland Pass at 4. Spend money in the garage on engine remaps, brake upgrades and winter tyres. Progress is saved in your browser.

## Run it

```bash
npm install
npm run dev        # local dev server with hot reload
npm run build      # type-check, then a production build in dist/
```

## On a phone

Hold the phone sideways. Drag the steering wheel at the bottom left, or tap **Tilt** to steer by turning the phone like a wheel. Hold **GAS** and **BRAKE** at the bottom right; hold BRAKE when stopped to reverse. The buttons along the top are signals, hazards, parking brake, engine brake, lights, horn, camera, recover and pause. The game goes full screen where the browser allows it, uses lighter graphics, and the phone buzzes on a crash.

## Controls

| Key | Action |
| --- | --- |
| W / S | Gas / brake (hold S when stopped to engage reverse; then S drives back, W brakes) |
| A / D | Steer |
| Q / E / X | Left indicator / right indicator / hazards |
| Space | Parking brake on or off |
| B | Engine brake on or off (use it on the mountain descent) |
| G | Automatic or manual gearbox |
| Shift / Z | Shift up / down (manual) |
| L | Headlights: off, dipped, main beam |
| V | Mirrors on or off |
| C | Camera: chase, cab (with dashboard), high |
| H / M / P / R | Horn / sound / pause / recover onto the road |
| − / = | Volume |
| 1–6 | Take a load from the job board |
| Enter | Skip the intro |
| F1 | All controls |

## Rules of the road

The game uses US units: mph, miles and feet, and pounds. The truck is governed to 65 mph. The speed limits are:

| Where | Limit |
| --- | --- |
| Depot yards | 5 mph |
| City | 30 mph |
| Highways | 55 mph |
| Towns and the mountain pass | 35 mph |
| Ice road | 20 mph |

You are fined for running red lights, turning without signalling, speeding, driving on the pavement and driving on the wrong side of the road. Collisions damage the cargo and cost repairs.

## Code layout

```
src/
  main.ts               entry point
  game.ts               game loop, intro, jobs, rules, camera and mirrors
  core/
    city.ts             street grid, names, blocks, buildings, city depots, signals, routing
    region.ts           country roads, elevation, terrain, the lake, towns, depots, grip and limits
    depot.ts            depot layout: warehouse, yard, gate, fences, numbered bays
    navigator.ts        turn-by-turn GPS across city streets and country roads
    jobs.ts             cargo by destination, offers, payouts and stars
    career.ts           money, XP, levels and garage upgrades (saved locally)
    config.ts           dimensions and tuning
    environment.ts      game clock, sun, weather
    gfx.ts              materials, canvas textures, geometry helpers
    math.ts, noise.ts   utilities
  vehicles/
    truck.ts            tractor and trailer: drivetrain, air brakes, slopes, sway, steering, trailer kinematics, cab interior
    trailers.ts         box, reefer, flatbed, tanker and container trailer bodies and loads
    traffic.ts          city traffic: lanes, turns at intersections, lights, giving way
    roadTraffic.ts      country-road traffic
    models.ts           truck, car and van models
  world/
    cityMesh.ts         streets, crossings, pavements, buildings, lamps, trees, signals
    depots.ts           depot meshes
    terrain.ts          streamed landscape around the camera
    countryside.ts      road surfaces, ice, signs, towns and villages, forests
    pedestrians.ts      people on the pavements
    marker.ts           the destination bay and its beacon
    sky.ts              physical sky, day and night, clouds, stars, rain, fog
    horizon.ts          distant mountains
    vegetation.ts       tree geometry
  ui/
    hud.ts, styles.css  on-screen display, intro, job board, garage, results
    minimap.ts          heading-up GPS map (zooms out on country roads)
    input.ts            keyboard and analogue input
    touch.ts            phone controls: steering wheel or tilt, pedals, buttons
    audio.ts            engine (sampled combustion pulses), turbo, engine brake, horn, indicators, air brakes, rain
```

`scripts/build-static.mjs` builds a copy that needs no bundler: compiled ES modules plus an import map that loads three.js from a CDN.
