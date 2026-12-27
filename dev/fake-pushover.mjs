// Stands in for the connector gateway: http://sprite.internal/v1/gateway/pushover/<id>
import http from 'node:http';

export function createFakePushover(state = {}) {
  Object.assign(state, { received: [], mode: 'ok', ...state });
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const out = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (state.mode === 'down') return out(502, { error: 'provider_unreachable' });
    if (state.mode === 'denied') return out(403, { error: 'connection denies all sprites by default' });
    const j = JSON.parse(body);
    if (req.url !== '/v1/gateway/pushover/conn_test/1/messages.json' || !j.user || !j.message || 'token' in j) return out(400, { status: 0, errors: ['bad'] });
    if ([...j.message].length > 1024 || [...(j.title ?? '')].length > 250) return out(400, { status: 0, errors: ['too long'] });
    state.received.push(j);
    out(200, { status: 1, request: 'test' });
  });
  return { server, state, base: () => `http://127.0.0.1:${server.address().port}/v1/gateway/pushover/conn_test` };
}
