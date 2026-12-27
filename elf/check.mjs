// What the schedule runs: look at every wish that is due, then exit so the Sprite can sleep.
import { loadConfig } from './config.mjs';
import { wire } from './wire.mjs';

const { store, checker } = wire(loadConfig());
let result;
for (let i = 0; i < 12; i++) {
  result = await checker.runDue((p) => console.log(JSON.stringify(p)));
  if (!result.busy) break;
  await new Promise((r) => setTimeout(r, 15_000)); // someone pressed "Look now": wait for them
}
console.log(JSON.stringify({ step: 'done', ...result }));
store.close();
process.exit(result.scout_down || result.busy ? 1 : 0);
