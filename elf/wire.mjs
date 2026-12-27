// Puts the real parts together. Tests and the local simulator swap parts through the same config.
import fs from 'node:fs';
import path from 'node:path';
import { Store } from './db.mjs';
import { Checker } from './checker.mjs';
import { createReset } from './adapters/reset.mjs';
import { httpScout } from './adapters/scout-http.mjs';
import { findGateway, pushover } from './adapters/pushover.mjs';
import { claudeCode } from './adapters/claude.mjs';

export function wire(config) {
  config.pushover ??= {};
  fs.mkdirSync(config.dir, { recursive: true, mode: 0o700 });
  const store = new Store(path.join(config.dir, 'wantnote.db'));
  const claude = claudeCode(config.claude);
  const resetConfig = { ...config.reset };
  if (resetConfig.scoutUrl) { const u = resetConfig.scoutUrl; resetConfig.urlFor = () => u; }
  const reset = createReset(resetConfig, { ledger: { get: () => store.getMeta('fork_left') ?? '', set: (v) => store.setMeta('fork_left', v) }, exec: config.reset.exec });
  const notifier = pushover(config.pushover);
  const checker = new Checker({
    store, config,
    reset,
    sendJob: httpScout(),
    notifier,
    reader: (want, excerpt) => claude.readPrice(want, excerpt),
    log: (...a) => console.error(new Date().toISOString(), ...a),
  });
  const setupParts = { notifier, findConnector: () => (config.pushover.base ? Promise.resolve() : findGateway('pushover')), scoutHealth: () => reset.check() };
  return { store, checker, claude, setupParts };
}
