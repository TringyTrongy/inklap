// Runs the optimiser off the main thread and streams back the best line so far.
import { Optimiser, simulate } from './optimise.js';

// report often at first, when the line is moving most
const chunk = (i) => (i < 60 ? 3 : i < 300 ? 10 : 40);
let current = 0;

onmessage = async ({ data }) => {
  const { id, track, car, controls } = data;
  current = id;
  const centre = simulate(track, car, new Float64Array(track.n));
  postMessage({ id, type: 'centre', centre });

  const solver = new Optimiser(track, car, { controls });
  while (!solver.done) {
    for (let i = chunk(solver.iteration); i > 0 && !solver.done; i--) solver.step();
    postMessage({ id, type: 'line', iteration: solver.iteration, total: solver.total, line: solver.snapshot() });
    await new Promise((r) => setTimeout(r));
    if (current !== id) return; // a newer circuit arrived
  }
  postMessage({ id, type: 'done', iteration: solver.iteration, line: solver.snapshot() });
};
