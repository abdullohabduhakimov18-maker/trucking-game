# Long Haul

A 3D highway trucking game written in TypeScript with three.js.

## Run it

```bash
npm install
npm run dev        # opens a local dev server with hot reload
npm run build      # type-checks, then writes a production build to dist/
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
| F | Rest (45-minute break or 9-hour sleep) at a truck stop or depot yard |
| Enter | Drop the trailer in the depot yard instead of docking (20% fee) |
| H / M / P / R | Horn / sound / pause / recover or call a tow |
| F1 | All controls |

## How it plays

Pick a delivery to a depot at the end of a side road. Drive Highway 9, signal, and turn left or right at the right junction (traffic lights included). At the depot, reverse the trailer onto the assigned loading dock and set the parking brake. The trailer is stable going forward and unstable in reverse, so it can jack-knife.

Real-world systems: a 12-speed automated gearbox with a manual mode, torque curve, 90 km/h limiter, engine brake, air brakes with pressure, a parking brake, cargo weight and hills, day and night with headlights, rain and wet roads with less grip, speed limits and cameras, red lights, signalling and wrong-way fines, EU-style driving hours, and tiredness. Game time runs 20 times faster than real time.

## Code layout

```
src/
  main.ts               entry point
  game.ts               game loop, state machine, camera rig, job flow
  core/
    config.ts           tuning constants
    road.ts             road network: highway, junctions, side roads, speed limits
    network.ts          spatial index of nearby roads
    ground.ts           terrain height beside any road
    depot.ts            depot yard and loading-dock layout
    environment.ts      game clock, sun, weather
    jobs.ts             job offers, deadlines, payouts
    gfx.ts              mesh and canvas-texture helpers
    math.ts             small numeric and formatting utilities
  vehicles/
    truck.ts            tractor and trailer model, driving physics, gearbox
    traffic.ts          car-following and lane-change AI, collisions
  world/
    roadMesh.ts         streamed road surface, median barrier, lamps
    forest.ts           instanced roadside trees
    props.ts            fuel station, depot, speed camera, guide signs
    sky.ts              physical sky, day/night lighting, clouds, stars, rain, fog
    terrain.ts          streamed hilly terrain and distant mountains
    localRoads.ts       side roads and depots
    junctions.ts        crossroads, traffic lights, direction signs
  ui/
    hud.ts              DOM HUD, menus, results
    input.ts            keyboard and touch input
    audio.ts            synthesised engine, engine brake, horn, indicators, air brakes, rain
    minimap.ts          heading-up GPS map
    styles.css
```

`scripts/build-static.mjs` builds a copy that needs no bundler: compiled ES modules plus an import map that loads three.js from a CDN.
