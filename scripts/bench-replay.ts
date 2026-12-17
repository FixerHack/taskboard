// Симуляція: генерує ~10 000 подій і вимірює час повного replay.
import { generateDemo } from '../src/domain/demo';
import { replay } from '../src/domain/reducer';

let events = generateDemo({ tasks: 2000, days: 180, seed: 1 });
const now = Date.now();
// Доповнюємо оновленнями до 10 000 подій
let i = 0;
while (events.length < 10_000) {
  const id = `task-${(i % 2000) + 1}`;
  events.push({
    id: `ZZ${String(i).padStart(10, '0')}`,
    ts: now + i,
    actor: 'lead',
    type: 'task.update',
    entity: id,
    payload: { priority: (i % 4) as 0 },
    v: 1,
  });
  i++;
}
events = events.slice(0, 10_000);
const runs: number[] = [];
let state;
for (let r = 0; r < 5; r++) {
  const t = performance.now();
  state = replay(events);
  runs.push(performance.now() - t);
}
runs.sort((a, b) => a - b);
console.log(
  `events: ${events.length}, tasks: ${Object.keys(state!.tasks).length}, rejected: ${state!.rejected.length}`,
);
console.log(
  `replay median: ${runs[2]!.toFixed(1)} ms (min ${runs[0]!.toFixed(1)}, max ${runs[4]!.toFixed(1)})`,
);
if (runs[2]! > 300) {
  console.error('FAIL: replay > 300 ms');
  process.exit(1);
}
