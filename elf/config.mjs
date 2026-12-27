// Settings live in one file on the elf, outside the code folder and never in the repository.
import fs from 'node:fs';
import path from 'node:path';

export function dataDir() { return process.env.WN_DATA ?? path.join(process.env.HOME ?? '.', 'wantnote-data'); }

export function loadConfig(dir = dataDir()) {
  let file = {};
  try { file = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`config.json can't be read: ${e.message}`); }
  return {
    port: Number(process.env.PORT ?? 8080),
    publicUrl: '', timeZone: 'Asia/Taipei', hour: 8,
    confirmMs: 60_000, budgetMs: 8 * 60_000,
    reset: { method: 'grant' }, pushover: { user: '', base: null }, claude: { bin: 'claude', model: null },
    keepAwake: true,
    ...file,
    dir,
  };
}
