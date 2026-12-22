// Přegeneruje oddíl „Literatura“ v docs/model.md ze src/web/refs.js (jediný zdroj).
// Použití: node tools/gen-literatura.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { LITERATURE, refUrl } from '../src/web/refs.js';

const p = new URL('../docs/model.md', import.meta.url);
const s = readFileSync(p, 'utf8');
const i = s.indexOf('## Literatura');
if (i < 0) throw new Error('oddíl „## Literatura“ nenalezen');
const cs = (x) => (Array.isArray(x) ? x[0] : x); // dvojice [česky, anglicky] → česky
const body = LITERATURE.map(([g, rows]) => `### ${cs(g)}\n\n` + rows.map(([au, t, src, l]) => {
  const link = l ? ` ${/^https?:/.test(l) ? `<${l}>` : `[doi:${l}](${refUrl(l)})`}` : '';
  return `- ${cs(au)}: *${cs(t)}*. ${cs(src)}.${link}`;
}).join('\n')).join('\n\n');
writeFileSync(p, `${s.slice(0, i)}## Literatura\n\nSeznam se generuje ze \`src/web/refs.js\` (\`node tools/gen-literatura.mjs\`); stejný seznam ukazuje aplikace v dialogu „O aplikaci → Literatura“.\n\n${body}\n`);
console.log('ok', LITERATURE.reduce((a, [, r]) => a + r.length, 0), 'položek');
