import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profilePoints, analyzeDamProfile } from '../src/core/damProfile.js';

// údolí ve tvaru V podél osy x: z = 100 + |x| / 10 (svahy 1:10)
const terrain = (x) => 100 + Math.abs(x) / 10;
const prof = (line) => profilePoints(line, 5).map((p) => ({ ...p, z: terrain(p.x) }));

test('přímá hráz zavázaná do svahů – bez chyb', () => {
  const line = [[-400, 0], [400, 0]];
  const an = analyzeDamProfile(line, prof(line), { damHeight: 20 });
  assert.equal(an.zFoot, 100);
  assert.equal(an.crestLevel, 120);
  assert.ok(Math.abs(an.crestLength - 400) < 10);
  assert.equal(an.warnings.filter((w) => w.level === 'error').length, 0);
});

test('krátká hráz – konce pod korunou a koruna nad terénem', () => {
  const line = [[-100, 0], [100, 0]];
  const an = analyzeDamProfile(line, prof(line), { damHeight: 20 });
  assert.ok(an.warnings.some((w) => /nejvyšší bod terénu/.test(w.text)));
  const line2 = [[-100, 0], [400, 0]];
  const an2 = analyzeDamProfile(line2, prof(line2), { damHeight: 20 });
  assert.ok(an2.warnings.some((w) => /^Začátek hráze/.test(w.text)));
});

test('lomená hráz – úhel lomu, překřížení, segment podél údolí', () => {
  const line = [[-400, 0], [0, 0], [0, 400], [400, 400]];
  const an = analyzeDamProfile(line, prof(line), { damHeight: 20 });
  assert.equal(Math.round(an.vertices[1].angle), 90);
  assert.ok(an.warnings.some((w) => /Lom 1 o 90°/.test(w.text)));
  assert.ok(an.warnings.some((w) => /Segment 2 .*podél údolí/.test(w.text)));
  const zig = [[-400, 0], [400, 0], [0, -100], [0, 100]];
  const an2 = analyzeDamProfile(zig, prof(zig), { damHeight: 20 });
  assert.ok(an2.warnings.some((w) => /kříží/.test(w.text)));
  assert.ok(an2.warnings.some((w) => /vrací se téměř zpět/.test(w.text)));
});
