// Pushover through the Sprites connector gateway. The app token stays in the connector; this Sprite never sees it.
import { execFile } from 'node:child_process';

const clip = (s, n) => { const a = [...String(s ?? '')]; return a.length > n ? `${a.slice(0, n - 1).join('')}…` : a.join(''); };

// `settings` is the live pushover part of the config: the user key may arrive after the start.
export function pushover(settings, { fetchImpl = fetch, discover = findGateway, retryMs = settings.retryMs ?? 5_500 } = {}) {
  let gateway = settings.base ?? null;
  const post = (body) => fetchImpl(`${gateway.replace(/\/$/, '')}/1/messages.json`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  return {
    // 'sent', 'rejected' (never retried: repeated 4xx can get the shared address blocked), or 'pending' (try on the next wake)
    async send(n) {
      const { user } = settings;
      if (!user) return { status: 'pending', reason: 'no user key' };
      try { gateway ??= await discover('pushover'); } catch { return { status: 'pending', reason: 'connector not found' }; }
      const body = { user, title: clip(n.title, 250), message: clip(n.message, 1024) };
      if (n.link && n.link.length <= 512) Object.assign(body, { url: n.link, url_title: 'See the evidence' });
      for (let turn = 0; turn < 2; turn++) {
        try {
          const r = await post(body);
          const j = await r.json().catch(() => null);
          if (r.ok && j?.status === 1) return { status: 'sent' };
          // 401/403 come from the gateway's own policy: fixable in the dashboard, so keep the message.
          if (r.status === 401 || r.status === 403 || r.status === 429) return { status: 'pending', reason: `gateway said ${r.status}` };
          if (r.status >= 400 && r.status < 500) return { status: 'rejected', reason: JSON.stringify(j?.errors ?? j) };
        } catch { /* network trouble: one more try */ }
        if (turn === 0) await new Promise((x) => setTimeout(x, retryMs));
      }
      return { status: 'pending', reason: 'no answer' };
    },
  };
}

export function findGateway(provider) {
  const env = { ...process.env, PATH: `/.sprite/bin:${process.env.PATH}` };
  return new Promise((resolve, reject) => {
    execFile('sprite-env', ['connectors', 'find', provider], { env, timeout: 20_000 }, (err, stdout) => {
      if (err) return reject(err);
      try {
        const j = JSON.parse(stdout);
        if (j.match !== 'connected') throw new Error(`connector is ${j.match}`);
        resolve(j.connector.gateway_base_url);
      } catch (e) { reject(e); }
    });
  });
}
