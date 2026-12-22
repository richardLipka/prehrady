// Průměrné srážky a výpar v místě a vodní bilance nádrže.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { climateAt, skyRadiation, oudin, interpolate, TYPICAL } from '../src/core/climate.js';
import { waterBalance, monthly, simulateFilling } from '../src/core/inflow.js';

const K = JSON.parse(readFileSync(new URL('../public/data/klima.json', import.meta.url)));
const sum = (a) => a.reduce((s, v) => s + v, 0);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b}`);
const YEAR = 365.25 * 86400;

test('záření nad atmosférou podle tabulky FAO-56 (50° s. š.)', () => {
  near(skyRadiation(50, 0), 9.4, 0.5); near(skyRadiation(50, 5), 41.5, 0.6); near(skyRadiation(50, 11), 7.5, 0.5);
  assert.equal(oudin(50, 0, -8), 0, 'v mrazu nic');
});

test('interpolace vystihne lineární závislost na výšce', () => {
  const st = [200, 400, 600, 800, 500].map((z, i) => ['s', 15 + i / 20, 50, z, Array(12).fill(10 + z / 100)]);
  near(interpolate(st, { lon: 15.1, lat: 50.02, alt: 700 }, { n: 5, slope: () => 0.01, trust: 1e4 }).months[3], 17, 1e-6);
});

test('klima v místě: měřené stanice vynechané z výpočtu', () => {
  const e = { rain: [], evap: [] };
  for (const s of K.srazky) { const c = climateAt({ ...K, srazky: K.srazky.filter((q) => q !== s) }, { lon: s[1], lat: s[2], alt: s[3] }); e.rain.push(Math.abs(c.rainMm / sum(s[4]) - 1)); }
  for (const s of K.vypar) { const c = climateAt({ ...K, teploty: K.teploty.filter((q) => q[0] !== s[0]) }, { lon: s[1], lat: s[2], alt: s[3] }); e.evap.push(Math.abs(sum(c.evap.slice(4, 9)) / sum(s[4].slice(4, 9)) - 1)); }
  assert.ok(sum(e.rain) / e.rain.length < 0.07, 'srážky');
  assert.ok(sum(e.evap) / e.evap.length < 0.09, 'výpar');
  near(sum(TYPICAL.rain), sum(K.srazky.map((s) => sum(s[4]))) / K.srazky.length, 10);
});

// nádrž se svislými stěnami nad 100 m: plocha roste od 0 do 1 km² na 10 m
const curve = { h: [100, 105, 110], area: [0, 5e5, 1e6], volume: [0, 1.25e6, 5e6] };

test('bilance: bez ztrát je doba plnění objem / přítok, jinak se nádrž ustálí', () => {
  const a = waterBalance({ curve, level: 110, qa: 1, release: 0.2 });
  assert.ok(a.fills); near(a.days, 5e6 / 0.8 / 86400, 1e-6); assert.equal(a.maxArea, Infinity);
  // ztráta 1000 mm/rok, přítok udrží právě 0,5 km²
  const b = waterBalance({ curve, level: 110, qa: 5e5 / YEAR, evapMm: 1500, rainMm: 500 });
  assert.equal(b.fills, false); near(b.level, 105, 1e-6); near(b.volume, 1.25e6, 1); assert.ok(b.net < 0);
  assert.equal(waterBalance({ curve, level: 110, qa: 0.1, release: 0.2 }).level, null);
});

test('bilance: déšť na hladinu se nepočítá dvakrát', () => {
  // výpar z hladiny stejný jako dřívější výpar z půdy (srážky − odtok) → nádrž na bilanci nic nemění
  const basin = 2e7, runoff = 200, qa = runoff / 1000 * basin / YEAR;
  const b = waterBalance({ curve, level: 110, qa, basin, rainMm: 700, evapMm: 500 });
  near(b.net, b.supply, 1e-12); near(b.days, 5e6 / qa / 86400, 1e-6);
});

test('denní simulace souhlasí s průměrnou bilancí', () => {
  const basin = 2e7, qa = 0.1, areaOf = (V) => 1e6 * Math.sqrt(V / 5e6);
  const fine = { h: [], area: [], volume: [] };
  for (let i = 0; i <= 100; i++) { const x = i / 100; fine.h.push(100 + 10 * x); fine.area.push(1e6 * x); fine.volume.push(5e6 * x * x); }
  const b = waterBalance({ curve: fine, level: 110, qa, release: 0.01, basin, rainMm: 600, evapMm: 700 });
  const s = simulateFilling({ q: Array(9000).fill(qa), start: 0, target: 5e6, areaOf, release: 0.01, basin, rain: monthly(600, TYPICAL.rain), evap: monthly(700, TYPICAL.evap) });
  near(s.days / b.days, 1, 0.03);
  near(sum(monthly(600, TYPICAL.rain)), 600, 1e-9); near(monthly(600)[4], 50, 1e-9);
});
