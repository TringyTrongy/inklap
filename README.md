# Inklap

**Draw a circuit. Watch the fastest lap work itself out.**

[Try it](https://tringytrongy.github.io/inklap/) (works on a phone too)

![A formula car on a circuit drawn in Inklap, with the solved line painted on the road](public/preview.jpg)

Scribble one closed loop on the map. It becomes a 3D race track over rolling hills, with kerbs, barriers and a bridge wherever you crossed your own line. A lap time simulator then finds the fastest way round it while you watch, and a car drives the result. After that you can get in and try to match it.

Everything runs in the browser. There is no server, no game engine, no pre-computed tracks and no 3D model files. The only runtime dependency is three.js for drawing.

![The racing line being solved. Pale strands are the lines it tried on the way.](docs/solving.jpg)

## What to look for

- **The line is not drawn by rules.** Nobody told it to go wide, clip the apex and run out to the kerb. It does that because it is quicker.
- **The faint car** has the same engine and the same tyres, but it stays in the middle of the road. The gap between them is what the line alone is worth, usually 6 to 10 seconds a lap in the formula car.
- **Change the car or make it rain** and the line is solved again from scratch physics, not recoloured.
- **Drive it yourself** with the keyboard, a touch screen, a gamepad or a racing wheel. Your car uses the solver's own grip, drag and power numbers. Get inside 107% of the solved lap and you would have made the grid under the old Formula 1 rule.
- **Copy link** puts the whole circuit in the address, about 400 characters, along with your best time for someone else to beat.

## How it works

**1. Scribble to circuit** ([`src/sim/track.js`](src/sim/track.js)). The stroke is closed, smoothed, opened up wherever a corner is tighter than a 12 m road can follow, and pushed apart where two stretches run too close. Where the loop crosses itself, one road climbs and the other dips until there is room for a bridge.

**2. Lap time** ([`src/sim/lap.js`](src/sim/lap.js)). The car is a point mass with a friction ellipse, downforce, drag, a power limit and a brake limit. Working in v squared turns a lap into three sweeps along the line: the speed each point allows in cornering, then a forward pass for acceleration, then a backward pass for braking. Hills count twice: gravity along the slope, and extra or missing load over dips and crests.

**3. Gradient** (same file). Those three sweeps are also run in reverse to get the exact derivative of lap time with respect to every point on the line. It costs about as much as one more lap, however many points there are. It is hand-written reverse-mode differentiation, checked against finite differences to better than one part in 10,000.

**4. Descent** ([`src/sim/optimise.js`](src/sim/optimise.js)). The line is a cubic B-spline of sideways offsets. Each step smooths the gradient along the track, scales it corner by corner, and takes a shrinking step. 3,000 laps take well under two seconds on one CPU core. The animation is slowed down so you can see it; the numbers in it are the real ones.

## Is it any good?

The same solver, with one formula car setup, on the real geometry of 17 Grand Prix circuits, against the fastest qualifying laps of 2019:

| Circuit | Simulated | 2019 pole | Difference |
| --- | --- | --- | --- |
| Circuit of the Americas | 1:31.558 | 1:32.029 | -0.5% |
| Hungaroring | 1:16.769 | 1:14.572 | +2.9% |
| Barcelona | 1:16.259 | 1:15.406 | +1.1% |
| Hockenheim | 1:12.582 | 1:11.767 | +1.1% |
| Albert Park | 1:20.813 | 1:20.486 | +0.4% |
| Mexico City | 1:13.681 | 1:15.024 | -1.8% |
| Montreal | 1:11.180 | 1:10.240 | +1.3% |
| Monza | 1:17.762 | 1:19.307 | -1.9% |
| Bahrain | 1:27.007 | 1:27.866 | -1.0% |
| Interlagos | 1:08.142 | 1:07.508 | +0.9% |
| Shanghai | 1:30.834 | 1:31.547 | -0.8% |
| Silverstone | 1:23.777 | 1:25.093 | -1.5% |
| Sochi | 1:32.713 | 1:31.628 | +1.2% |
| Spa | 1:40.968 | 1:42.519 | -1.5% |
| Red Bull Ring | 1:05.180 | 1:03.003 | +3.5% |
| Suzuka | 1:25.271 | 1:27.064 | -2.1% |
| Yas Marina | 1:36.456 | 1:34.779 | +1.8% |

The mean difference is 1.5% and the largest is 3.5%. Run `npm run validate` to reproduce it. The circuit data is downloaded from TUM's [racetrack-database](https://github.com/TUMFTM/racetrack-database) (LGPL-3.0) and is not included here. Pole times are from [formula1.com](https://www.formula1.com/en/results/2019/awards/pole-positions).

To be clear about what that shows: the car's numbers are round figures chosen by hand for that era, and drag was adjusted once after a first comparison. It is evidence that the model is sensible, not a prediction tool.

`npm test` also checks that:

- a circle gives the textbook cornering speed;
- very different starting lines end within 0.3 s of each other;
- 1,500 random nudges cannot find a clearly better line;
- a separate time-stepped driver following the line gets within 3% of the solved lap and never beats it.

## What is simplified

- The car is a point. No weight transfer, suspension, tyre temperature, fuel or tyre wear, gear changes take no time, and there is no differential.
- One friction coefficient per car. Real tyres lose grip coefficient as load rises.
- Quasi-steady state: the car is always in balance, so quick direction changes are a little optimistic.
- Roads have no camber or banking, and height does not vary across the road.
- Rain is only 32% less grip. Real drivers also leave the dry line to find rougher tarmac.
- Descent finds a very good line, not a proven best one.
- In the real-circuit check, tracks are flat and at sea level.

## Run it

```bash
npm install
npm run dev
```

`npm test` runs the checks above and `npm run build` makes the static site in `dist`.

Built with help from Claude Code. Fonts are Sofia Sans and Libre Caslon Text (SIL Open Font License).

MIT licence. The circuits, cars and colours are invented; this has no connection with Formula 1 or any team.
