import { JOB_PATH, LIMITS } from '../../shared/contract.mjs';

// Sends one job over the private network between the two Sprites. The connection itself wakes the scout.
export function httpScout({ fetchImpl = fetch, timeoutMs = 45_000 } = {}) {
  return async (baseUrl, job) => {
    const res = await fetchImpl(baseUrl + JOB_PATH, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job),
      signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
    });
    if (res.status !== 200) { await res.body?.cancel(); throw new Error(`status ${res.status}`); }
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > LIMITS.responseBytes) { await reader.cancel(); throw new Error('answer too large'); }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  };
}
