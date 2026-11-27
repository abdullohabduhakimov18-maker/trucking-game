/** Lane and road dimensions, in metres. Lateral offset `l` is measured from a road's centreline. */
export const LANE = 3.7;
export const MEDIAN = 2;
export const EDGE = MEDIAN + 3 * LANE; // outer edge of the three highway lanes
export const HALF_WIDTH = 16.6; // half width of the highway's paved surface incl. shoulders
export const BARRIER_HALF = 0.4; // half width of the concrete median barrier at its base

/** Truck and drivetrain. */
export const TRACTOR_MASS = 8000; // kg
export const TRAILER_MASS = 7000; // kg, empty
export const SPEED_LIMITER = 25; // m/s: EU trucks are electronically limited to 90 km/h
export const WHEELBASE = 3.9;
export const WHEEL_RADIUS = 0.53;
export const TRAILER_LENGTH = 11.6; // kingpin to the centre of the trailer's axle group
export const GEAR_RATIOS = [14.9, 11.6, 9.0, 7.0, 5.4, 4.2, 3.4, 2.6, 2.0, 1.56, 1.24, 1.0];
export const FINAL_DRIVE = 2.85;
export const IDLE_RPM = 600;
export const REDLINE_RPM = 2100;
export const CAB_FRONT = 3.2; // metres ahead of the cab origin
export const TRAILER_REAR = 15.6; // metres behind the cab origin
export const HALF_TRUCK_WIDTH = 1.3;
/** Lateral acceleration, in m/s^2, above which the rig starts to scrub and slide wide (dry road). */
export const GRIP_LIMIT = 4.2;
export const GRASS_LIMIT = 46;
export const TREE_LINE = 50;

/** Roadside spacing, in metres along the highway. */
export const STATION_FIRST = 3000;
export const STATION_EVERY = 5000;
export const CAMERA_FIRST = 2200;
export const CAMERA_EVERY = 4000;

export const FUEL_PRICE_PER_PERCENT = 1.8;
export const TOW_FEE = 400;
export const WRECK_FEE = 900;

/** Game time runs this many times faster than real time (a 15-minute drive is about 5 hours). */
export const TIME_SCALE = 20;
/** Driving-time rules (EU style), in game hours. */
export const MAX_DRIVE_BEFORE_BREAK = 4.5;
export const MAX_DRIVE_PER_DAY = 9;

/** Simulation runs at a fixed rate so driving speed never depends on frame rate. */
export const SIM_HZ = 120;
