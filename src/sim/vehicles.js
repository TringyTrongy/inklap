// Vehicle parameters. Every car is a point mass with a friction ellipse,
// aerodynamic downforce and drag, and a power limit.
//
//   mass     kg      car + driver
//   power    W       at the wheels
//   mu       -       tyre friction coefficient (lateral and longitudinal)
//   ClA      m^2     downforce area
//   CdA      m^2     drag area
//   traction -       share of total grip the driven axle can put down
//   brakeMax m/s^2   brake system limit, before drag is added
//   width    m       overall width, keeps the car inside the white lines
//   gears    -       top speed of each gear in m/s (HUD and engine note only)

export const VEHICLES = {
  formula: {
    id: 'formula',
    name: 'Formula car',
    note: '750 kg, 960 hp, huge downforce',
    mass: 750, power: 716e3, mu: 1.72, ClA: 4.6, CdA: 1.5,
    traction: 0.62, brakeMax: 58, width: 2.0,
    gears: [26, 36, 46, 56, 66, 76, 86, 100],
  },
  gt: {
    id: 'gt',
    name: 'GT racer',
    note: '1,330 kg, 540 hp, some downforce',
    mass: 1330, power: 403e3, mu: 1.5, ClA: 2.2, CdA: 1.05,
    traction: 0.6, brakeMax: 26, width: 2.0,
    gears: [24, 34, 45, 57, 70, 86],
  },
  hatch: {
    id: 'hatch',
    name: 'Family hatchback',
    note: '1,300 kg, 130 hp, road tyres',
    mass: 1300, power: 88e3, mu: 0.95, ClA: 0, CdA: 0.68,
    traction: 0.58, brakeMax: 10.5, width: 1.8,
    gears: [13, 24, 35, 47, 60],
  },
};

export const WET_GRIP = 0.68;

/** Turn a vehicle description into the per-unit-mass numbers the solver uses. */
export function compile(vehicle, { wet = false } = {}) {
  const rho = 1.2;
  const mu = vehicle.mu * (wet ? WET_GRIP : 1);
  return {
    mu,
    aero: (0.5 * rho * vehicle.ClA) / vehicle.mass,
    drag: (0.5 * rho * vehicle.CdA) / vehicle.mass,
    roll: 0.12,
    power: vehicle.power / vehicle.mass,
    traction: vehicle.traction,
    brakeMax: vehicle.brakeMax,
    halfWidth: vehicle.width / 2,
    uMax: 110 * 110,
  };
}
