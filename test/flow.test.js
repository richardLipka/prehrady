import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, flowAcross } from '../src/core/riverNet.js';

// tok teče na sever (y roste); úsek 1 je digitalizován proti proudu a nemá další úsek
// (tok opouští území dat) – orientace se odvodí z přítoku
test('směr toku přes osu hráze z topologie DIBAVOD', () => {
  const net = derive({
    N: 2, next: Int32Array.from([1, -1]), area: Float32Array.from([1, 1]), tok: Int32Array.from([0, 0]),
    tokName: ['Řeka'], mx: Int32Array.from([0, 0]), my: Int32Array.from([50, 200]), len: Float32Array.from([100, 200]),
  });
  const geoms = new Map([[0, [[0, 0], [0, 100]]], [1, [[0, 300], [5, 220], [0, 100]]]]);
  for (const dam of [[[-50, 200], [50, 200]], [[50, 200], [-50, 200]]]) {
    const f = flowAcross(net, geoms, 1, dam, 30);
    assert.ok(f.crossing);
    assert.ok(f.up[1] < 200 && f.down[1] > 200, JSON.stringify(f));
    assert.equal(f.name, 'Řeka');
  }
  // s dalším úsekem: úsek 0 je správně orientovaný podle navázání na úsek 1
  const f0 = flowAcross(net, geoms, 0, [[-50, 50], [50, 50]], 20);
  assert.ok(f0.up[1] < 50 && f0.down[1] > 50);
});
