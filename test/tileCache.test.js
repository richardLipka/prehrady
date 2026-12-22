import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeHeights, decodeHeights, compress, decompress } from '../src/data/tileCache.js';
import { fetchWithRetry, decodeBsq } from '../src/data/demProvider.js';
import { planarMask } from '../src/core/waterLevel.js';

test('kódování výšek: mm přesnost, NaN, okraje', async () => {
  const w = 37, h = 23, d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = 250 + Math.sin(i / 7) * 30 + (i % w) * 0.013;
  d[0] = NaN; d[5] = NaN; d[w] = NaN; d[w * 3] = NaN; d[d.length - 1] = NaN; d[100] = 1603.21; d[101] = -2.5;
  const back = decodeHeights(await decompress(await compress(encodeHeights(d, w))));
  assert.equal(back.length, d.length);
  for (let i = 0; i < d.length; i++) {
    if (Number.isNaN(d[i])) assert.ok(Number.isNaN(back[i]), `NaN ${i}`);
    else assert.ok(Math.abs(back[i] - d[i]) <= 0.00051, `${i}: ${d[i]} vs ${back[i]}`);
  }
});

test('mezipaměť vrátí přesně to, co první stažení, a hladina v ní zůstane rovinná', async () => {
  // odpověď ImageServeru: šikmá hladina mezi snímkovými bloky (Rozkoš), jedna buňka bez dat
  const w = 40, n = w * w, buf = new ArrayBuffer(n * 4 + n / 8), dv = new DataView(buf);
  for (let i = 0; i < n; i++) dv.setFloat32(i * 4, 276.4 + (i % w) * 0.0137 + Math.floor(i / w) * 0.0071, true);
  for (let k = 0; k < n / 8; k++) dv.setUint8(n * 4 + k, 0xff);
  dv.setFloat32(0, -9999, true);
  const first = decodeBsq(buf, n);
  const later = decodeHeights(await decompress(await compress(encodeHeights(first, w))));
  assert.ok(Number.isNaN(first[0]));
  assert.deepEqual(later, first, 'do posledního bitu stejné');
  const planar = planarMask(later, new Uint8Array(n).fill(1), w);
  let k = 0;
  for (const v of planar) k += v;
  assert.equal(k, (w - 2) ** 2 - 1, 'rovinné jsou všechny vnitřní buňky kromě sousedky buňky bez dat');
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
