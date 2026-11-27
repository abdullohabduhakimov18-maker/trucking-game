# Long Haul

A 3D city trucking game written in TypeScript with three.js.

You start in the Long Haul warehouse yard with a loaded semi-trailer. Pick a delivery, pull out of the gate, and follow the turn-by-turn GPS through a city of streets and buildings: left and right turns, traffic lights, other traffic and pedestrians. Stop the whole rig inside the yellow loading zone at the address and set the parking brake to complete the delivery.

## Run it

```bash
npm install
npm run dev        # local dev server with hot reload
npm run build      # type-check, then a production build in dist/
```

## Controls

| Key | Action |
| --- | --- |
| W / S | Gas / brake (hold S when stopped to engage reverse; then S drives back, W brakes) |
| A / D | Steer |
| Q / E / X | Left indicator / right indicator / hazards |
| Space | Parking brake on or off |
| B | Engine brake on or off |
| G | Automatic or manual gearbox |
| Shift / Z | Shift up / down (manual) |
| L | Headlights: off, dipped, main beam |
| V | Mirrors on or off |
| C | Camera: chase, cab, high |
| H / M / P / R | Horn / sound / pause / recover onto the street |
| F1 | All controls |

## Rules of the road

The city limit for trucks is 50 km/h (10 km/h in the yard). You are fined for running red lights, turning without signalling, speeding, driving on the pavement and driving on the wrong side of the road. Collisions damage the cargo and cost repairs.

## Code layout

```
src/
  main.ts               entry point
  game.ts               game loop, jobs, rules, GPS guidance, camera and mirrors
  core/
    city.ts             street grid, names, blocks, buildings, warehouse, signals, routing, addresses
    config.ts           dimensions and tuning
    environment.ts      game clock, sun, weather
    jobs.ts             delivery offers and payouts
    gfx.ts              materials, canvas textures, geometry helpers
    math.ts, noise.ts   utilities
  vehicles/
    truck.ts            tractor and trailer: drivetrain, air brakes, steering, trailer kinematics, lights
    traffic.ts          city traffic: lanes, turns at intersections, lights, giving way
    models.ts           truck, car and van models
  world/
    cityMesh.ts         streets, crossings, pavements, buildings, lamps, trees, signals, warehouse
    pedestrians.ts      people on the pavements
    marker.ts           the active loading zone, beacon and business sign
    sky.ts              physical sky, day and night, clouds, stars, rain, fog
    horizon.ts          countryside and distant mountains
    vegetation.ts       tree geometry
  ui/
    hud.ts, styles.css  on-screen display and menus
    minimap.ts          heading-up GPS map
    input.ts            keyboard and touch
    audio.ts            engine (sampled combustion pulses), turbo, engine brake, horn, indicators, air brakes, rain
```

`scripts/build-static.mjs` builds a copy that needs no bundler: compiled ES modules plus an import map that loads three.js from a CDN.
