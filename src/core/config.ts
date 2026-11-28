/** City layout, in metres. The city is a square grid of streets centred on the origin. */
export const BLOCKS = 8; // blocks per side
export const PITCH = 130; // distance between neighbouring street centrelines
export const LANE_W = 4.2; // generous lanes so a 16.5 m rig can turn
export const ROAD_HALF = 2 * LANE_W; // two lanes each way
export const SIDEWALK = 4.5;
export const BUILD_LINE = ROAD_HALF + SIDEWALK; // building frontage, from the street centreline
/** Stop lines sit this far from an intersection's centre (crossings lie between). */
export const STOP_LINE = 11;
export const CURB_HEIGHT = 0.15;

/** Truck and drivetrain. */
export const TRACTOR_MASS = 8000; // kg
export const TRAILER_MASS = 7000; // kg, empty
export const SPEED_LIMITER = 33.6; // m/s: governed to 75 mph
export const WHEELBASE = 5.6; // American conventional: front axle set forward under the hood
export const WHEEL_RADIUS = 0.53;
/** A 10.4 m city semi-trailer (a full-length 13.6 m trailer is unwieldy in town). */
export const TRAILER_BOX_LENGTH = 10.4;
export const TRAILER_LENGTH = 8.5; // kingpin to the centre of the trailer's axle group
export const GEAR_RATIOS = [14.9, 11.6, 9.0, 7.0, 5.4, 4.2, 3.4, 2.6, 2.0, 1.56, 1.24, 1.0];
export const FINAL_DRIVE = 2.85;
export const IDLE_RPM = 600;
export const REDLINE_RPM = 2100;
export const HALF_TRUCK_WIDTH = 1.3;
/** Lateral acceleration, in m/s^2, above which the rig starts to scrub and slide wide (dry road). */
export const GRIP_LIMIT = 4.2;

/** Truck speed limit in the city, mph. */
export const CITY_LIMIT = 50;
export const FUEL_PRICE_PER_PERCENT = 1.8;

/** Game time runs this many times faster than real time. */
export const TIME_SCALE = 12;

/** Simulation runs at a fixed rate so driving speed never depends on frame rate. */
/** Phones and tablets: lighter rendering and touch controls. */
export const MOBILE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Diesel the rig's two saddle tanks hold, US gallons. */
export const TANK_GALLONS = 200;

/** Physics steps per second (fewer on phones; rendering interpolates between them). */
export const SIM_HZ = MOBILE ? 60 : 120;
