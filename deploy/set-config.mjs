// Runs on the elf. Reads a JSON patch from standard input and folds it into config.json, readable only by this user.
import { dataDir } from '../elf/config.mjs';
import { saveConfig } from '../elf/setup.mjs';

let text = '';
for await (const c of process.stdin) text += c;
const patch = JSON.parse(text);
saveConfig(dataDir(), patch);
console.log(`saved: ${Object.keys(patch).join(', ')}`);
