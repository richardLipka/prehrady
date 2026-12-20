import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeHeights, decodeHeights, compress, decompress } from '../src/data/tileCache.js';
import { fetchWithRetry } from '../src/data/demProvider.js';

test('kódování výšek: cm přesnost, NaN, okraje', async () => {
  const w = 37, h = 23, d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = 250 + Math.sin(i / 7) * 30 + (i % w) * 0.013;
  d[0] = NaN; d[5] = NaN; d[w] = NaN; d[w * 3] = NaN; d[d.length - 1] = NaN; d[100] = 1603.21; d[101] = -2.5;
  const back = decodeHeights(await decompress(await compress(encodeHeights(d, w))));
  assert.equal(back.length, d.length);
  for (let i = 0; i < d.length; i++) {
    if (Number.isNaN(d[i])) assert.ok(Number.isNaN(back[i]), `NaN ${i}`);
    else assert.ok(Math.abs(back[i] - d[i]) <= 0.0051, `${i}: ${d[i]} vs ${back[i]}`);
  }
});

test('stahování: opakuje 5xx a přerušený přenos, neopakuje 404', async () => {
  let n = 0;
  const flaky = async () => (++n < 3 ? { ok: false, status: 503 } : { ok: true, status: 200, arrayBuffer: async () => 'ok' });
  assert.equal(await fetchWithRetry('x', { delay: 1, fetchFn: flaky }), 'ok');
  assert.equal(n, 3);
  // přerušené tělo odpovědi se také opakuje
  n = 0;
  const broken = async () => ({ ok: true, status: 200, arrayBuffer: async () => { if (++n < 2) throw new TypeError('Failed to fetch'); return 'ok'; } });
  assert.equal(await fetchWithRetry('x', { delay: 1, fetchFn: broken }), 'ok');
  assert.equal(n, 2);
  n = 0;
  await assert.rejects(fetchWithRetry('x', { delay: 1, fetchFn: async () => { n++; return { ok: false, status: 404 }; } }), /404/);
  assert.equal(n, 1);
});
