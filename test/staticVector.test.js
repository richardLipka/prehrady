import test from 'node:test';
import assert from 'node:assert/strict';
import { vectorProvider, bboxOfCoords } from '../src/data/staticVector.js';

const poly = (x0, y0, s) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0]]] } });

test('předpřipravené vektory: lokálně uvnitř pokrytí, jinak živý dotaz', async () => {
  const data = { vodniPlocha: { bbox: [0, 0, 1000, 1000], features: [poly(10, 10, 50), poly(800, 800, 100)] } };
  let liveCalls = 0;
  const v = vectorProvider(data, async () => { liveCalls++; return { features: ['živě'] }; });
  assert.equal((await v('vodniPlocha', [0, 0, 100, 100])).features.length, 1);   // jen první polygon
  assert.equal((await v('vodniPlocha', [55, 55, 850, 850])).features.length, 2); // průnik obálek
  assert.deepEqual((await v('vodniPlocha', [-10, 0, 100, 100])).features, ['živě']); // mimo pokrytí
  assert.deepEqual((await v('hraz', [0, 0, 10, 10])).features, ['živě']);          // vrstva chybí
  assert.equal(liveCalls, 2);
  assert.deepEqual(v.stats, { local: 2, live: 2 });
  assert.deepEqual(bboxOfCoords(poly(5, 7, 3).geometry.coordinates), [5, 7, 8, 10]);
});

test('dotaz ČÚZK: zaseklé spojení skončí po časovém limitu chybou, ne nekonečným čekáním', async () => {
  const { queryLayer } = await import('../src/data/cuzkVector.js');
  let calls = 0;
  const hang = (url, init) => new Promise((_, rej) => { calls++; init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))); });
  const t0 = Date.now();
  await assert.rejects(queryLayer('obec', [0, 0, 1, 1], { fetchFn: hang, timeoutMs: 50 }), /bez odpovědi/);
  assert.equal(calls, 4, 'tři opakování');
  assert.ok(Date.now() - t0 < 10000);
  // zrušení zvenku (nová hráz) se neopakuje
  const ac = new AbortController();
  const p = queryLayer('obec', [0, 0, 1, 1], { fetchFn: hang, timeoutMs: 60000, signal: ac.signal });
  ac.abort();
  await assert.rejects(p);
});
