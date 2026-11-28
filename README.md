# Long Haul

A 3D trucking career game written in TypeScript with three.js.

A short flyover introduces the map, then your rig waits in the logistmate.uz hub. Pick a load on the job board, pull out of the gate and follow the turn-by-turn GPS to the destination depot. Park the whole rig inside the numbered bay and set the parking brake to deliver. Every destination is a fenced depot with a warehouse and numbered bays.

## The map

A scaled-down version of the real country around Denver (about 1:25), with interstates in every direction:

- **North on I-25:** Fort Lupton, Fort Collins, then across the line to **Cheyenne, Wyoming**.
- **East on I-76 / I-70:** Commerce City, then the long haul over the plains to **North Platte, Nebraska**, or **Goodland, Kansas**.
- **South on I-25:** Colorado Springs and Pueblo, then over Raton Pass to **Santa Fe, New Mexico**.
- **West on I-70:** up into the Rockies, past Loveland Pass and frozen Lake Dillon (an ice road), through Glenwood Canyon to Grand Junction and **Green River, Utah**.

The South Platte, Arkansas and Colorado rivers and their creeks cut valleys that the highways cross on bridges (the longest over 500 m), with railings you can't drive through. Every destination is a fenced depot with a warehouse and numbered bays. "Welcome to …" signs mark the state lines.

## Driving assist

Press **K** (⏩ on a phone) to cycle through the modes:

1. **Cruise:** holds your current speed. Hold the gas to go faster, and the new speed sticks when you let go.
2. **Follow limit:** tracks the posted speed limit.
3. **Autopilot:** on highways it also steers in the right-hand lane.

All modes slow for traffic ahead, for bends and (in town) for red lights. Braking turns assist off. Autopilot hands back the steering before junctions, towns, truck stops and the ice, or as soon as you steer yourself.

## Fuel

The tanks hold 200 gallons. The gauge shows gallons and the miles they will last at your recent rate of use. When fuel is low the game names the nearest truck stop. To refuel, stop beside a pump at a truck stop (red squares on the map) and hold **F** (⛽ on a phone). You pay the station's price per gallon. If you run dry, press **R** for roadside delivery of 40 gallons ($350).

## Crashes

Cars you hit are thrown and spun, crumple where they were struck, crack their glass and sit with hazards flashing. Debris scatters and radiators steam. Wrecks can shunt other cars, and traffic queues behind them until the tow truck takes them away. Trees are solid. Causing a collision costs a $250 fine on top of the damage.

## The city

Downtown Denver has traffic lights on mast arms, walk signals, and people who cross at the corners when their light is green (traffic waits for them). Service alleys run through the blocks to car parks behind the buildings.

## Loads

The job board posts ten loads spread across every direction out of Denver: north on I-25, east on I-76 and I-70, south on I-25, west on I-70 into the Rockies, and across town. Each card shows the direction and highway, where the load is picked up and where it goes. About half are loaded where you are. The rest wait at another depot in town or out in another town, so the run starts with a drive there: park in the pickup bay and set the parking brake to hook up the loaded trailer, then deliver it.

## Career

You earn money and XP for each delivery and get up to five stars. Stars drop for lateness, damage and fines. Every load is open from the start, wherever it goes. Levels go up with XP as a measure of your career. Spend money in the garage on engine remaps, brake upgrades and winter tyres. Progress is saved in your browser.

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
| N | Engine sound on or off (other sounds stay) |
| − / = | Volume |
| 1–0 | Take a load from the job board |
| F | Hold at a pump to refuel |
| K | Driving assist: cruise → follow the speed limit → autopilot (highways) → off |
| J (twice) | Drop this load and choose another |
| Enter | Skip the intro |
| F1 | All controls |

## Rules of the road

The game uses US units: mph, miles and feet, and pounds. The truck is governed to 75 mph. The speed limits are:

| Where | Limit |
| --- | --- |
| Depot yards | 20 mph |
| City | 50 mph |
| Interstates and highways | 75 mph |
| Towns and the mountain pass | 45 mph |
| Ice road | 30 mph |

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
    truck.ts            American conventional tractor and trailer: drivetrain, air brakes, slopes, sway, steering, trailer kinematics, cab interior
    trailers.ts         box, reefer, flatbed, tanker and container trailer bodies and loads
    traffic.ts          city traffic: lanes, turns at intersections, lights, giving way
    wreck.ts            crash physics and damage for traffic vehicles
    roadTraffic.ts      country-road traffic
    models.ts           truck, car and van models
  world/
    cityMesh.ts         streets, crossings, pavements, buildings, lamps, trees, signals
    depots.ts           depot meshes
    terrain.ts          streamed landscape around the camera
    countryside.ts      road surfaces, ice, signs, towns and villages, forests
    houses.ts           American houses: siding, shingles, porches, garages, fences
    pedestrians.ts      people on the pavements and crosswalks
    debris.ts           crash debris, steam and smoke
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
