// Dvojjazyčné texty: skládání a rozbalování dvojic a hlídka, že žádný text nezůstal jen česky.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { transformWithEsbuild, parseAst } from 'vite';
import { t, say, num, plural, fail, setLangCore } from '../src/core/i18n.js';

/** Vrátí [česky, anglicky] pro text, který vznikl v režimu obou jazyků (worker). */
function bothOf(make) {
  setLangCore('both');
  const x = make();
  try { return ['cs', 'en'].map((l) => { setLangCore(l); return say(x); }); } finally { setLangCore('cs'); }
}

test('texty: dvojice přežije vložení do dalšího textu i přepnutí jazyka', () => {
  const inner = () => t(`hladina ${num(512.3, 2)} m`, `level ${num(512.3, 2)} m`);
  assert.deepEqual(bothOf(inner), ['hladina 512,30 m', 'level 512.30 m']);
  assert.deepEqual(bothOf(() => `DMR: ${inner()} – ${t('hotovo', 'done')}`), ['DMR: hladina 512,30 m – hotovo', 'DMR: level 512.30 m – done']);
  assert.deepEqual(bothOf(() => t(`Pozor, ${inner()}.`, `Note, ${inner()}.`)), ['Pozor, hladina 512,30 m.', 'Note, level 512.30 m.']);
  // chyba z workeru: hlášení nese obě verze; v hlavním vlákně se čte v jazyce platném při zobrazení
  assert.deepEqual(bothOf(() => fail(() => t('Chybí data.', 'No data.')).message), ['Chybí data.', 'No data.']);
  const e = fail(() => t('Chybí data.', 'No data.'));
  setLangCore('en');
  assert.equal(e.message, 'No data.');
  assert.equal(say(() => `${t('Chyba', 'Error')}: ${e.message}`), 'Error: No data.');
  setLangCore('cs');
  assert.equal(say(() => `${t('Chyba', 'Error')}: ${e.message}`), 'Chyba: Chybí data.');
  assert.equal(say(undefined), undefined);
  assert.equal(say('beze změny'), 'beze změny');
});

test('texty: čísla a skloňování podle jazyka', () => {
  assert.deepEqual(bothOf(() => num(-0.04, 1)), ['0,0', '0.0']); // žádná „-0,0“
  assert.deepEqual(bothOf(() => num(1234567.5, 1)).map((s) => s.replace(/\s/g, ' ')), ['1 234 567,5', '1,234,567.5']);
  const tiles = (n) => bothOf(() => plural(n, 'dlaždice', 'dlaždice', 'dlaždic', 'tile'));
  assert.deepEqual([1, 3, 5].map(tiles), [['dlaždice', 'tile'], ['dlaždice', 'tiles'], ['dlaždic', 'tiles']]);
});

// ---------------------------------------------------------------- hlídka nad zdrojovými texty
const LETTERS = /\p{L}{2}/u;
const CZECH = /[ěščřžýáíéůúďťňóĚŠČŘŽÝÁÍÉŮÚĎŤŇÓ„]/;
/** Jména, značky a jednotky, které jsou v obou jazycích stejné. */
const SAME = new RegExp([
  'ČÚZK|ČHMÚ|RÚIAN|ČSÚ|VÚV TGM|ČSN|Čeština|English|Jazyk / Language', // instituce, zdroje, jazyky
  'Štěpánková|Říha|Dráb|Horský|Friedmannová|Sætra|Néelz|Hernández|Richard Lipka|Lipka, R\\.', // autoři
  'OpenStreetMap|DIBAVOD|ZABAGED®?|DMR \\dG|Leaflet|three\\.js|React|proj4js|Vite|MIT|BSD-2|CC BY 4\\.0|CORS',
  'https?://\\S+|github\\.com/\\S+|doi:|software|Data|FAV|CSV|Esc|Enter|Backspace|Froehlich 2008',
  '(?<!\\p{L})(km²?|ha|min|max|MB|Qa|Qmax)(?!\\p{L})',
].join('|'), 'gu');
const isCzech = (s) => CZECH.test(s.replace(SAME, ''));
const hasWords = (s) => LETTERS.test(s.replace(SAME, ''));
/** Hodnota atributu v dotazu do ZABAGED – posílá se službě. */
const SERVICE = "druhbud <> 'budova blíže neurčená'";

const walk = (dir) => readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}${e.name}/`) : /\.jsx?$/.test(e.name) ? [`${dir}${e.name}`] : []));
const isTr = (n) => n?.type === 'CallExpression' && ['tr', 't', 'plural'].includes(n.callee.name);
const children = (n) => (Array.isArray(n) ? n : Object.entries(n).filter(([k]) => k !== 'type').map(([, v]) => v)).filter((v) => v && typeof v === 'object');
/** Texty v podstromu; vnořená volání překladu se hlídají zvlášť. */
const textsIn = (n) => (!n || isTr(n) ? []
  : n.type === 'Literal' ? (typeof n.value === 'string' ? [n.value] : [])
    : n.type === 'TemplateElement' ? [n.value.cooked ?? ''] : children(n).flatMap(textsIn));
/** Texty, které výraz přímo vykreslí (řetězec, šablona, podmínka, spojení, funkce bez bloku). */
const shown = (n) => ({
  Literal: () => (typeof n.value === 'string' ? [n.value] : []),
  TemplateLiteral: () => [...n.quasis.map((q) => q.value.cooked ?? ''), ...n.expressions.flatMap(shown)],
  ConditionalExpression: () => [...shown(n.consequent), ...shown(n.alternate)],
  LogicalExpression: () => [...shown(n.left), ...shown(n.right)],
  BinaryExpression: () => (n.operator === '+' ? [...shown(n.left), ...shown(n.right)] : []),
  ArrowFunctionExpression: () => shown(n.body),
}[n?.type]?.() ?? []);

test('texty: všechno, co uživatel vidí, má českou i anglickou verzi', async () => {
  const wrong = [];
  let pairs = 0;
  for (const f of walk('../src/')) {
    const bad = (why, s) => wrong.push(`${f.slice(3)}: ${why}: ${String(s).trim().slice(0, 90)}`);
    /** Anglická polovina nesmí chybět ani být česky (kromě citace původního názvu). */
    const pair = (cs, en) => {
      pairs++;
      const c = cs.flatMap(textsIn).join(' '), all = en.flatMap(textsIn).join(' '), e = all === c ? all : all.replace(c, '');
      if (hasWords(c) && !e.trim()) bad('chybí angličtina', c);
      if (isCzech(e)) bad('angličtina obsahuje češtinu', e);
      visitNested([...cs, ...en]);
    };
    const visitNested = (n) => { if (isTr(n)) visit(n); else if (n) children(n).forEach(visitNested); };
    const words = (why, list) => list.filter(hasWords).forEach((s) => bad(why, s));
    const visit = (n) => {
      if (isTr(n) && n.arguments[0]?.type !== 'SpreadElement') { // tr(...dvojice): hlídá se ta dvojice
        const a = n.arguments;
        if (n.callee.name === 'plural') { visit(a[0]); pair(a.slice(1, 4), a.slice(4)); } else pair([a[0]], a.slice(1));
        return;
      }
      // dvojice ['česky', 'English'] v tabulkách (číselníky, literatura, zdroje dat)
      if (n.type === 'ArrayExpression' && n.elements.length === 2 && n.elements.every((e) => e && e.type !== 'ArrayExpression')
        && (n.elements.every((e) => e.callee?.name === '__el') || textsIn(n.elements[0]).some(isCzech))) { pair([n.elements[0]], [n.elements[1]]); return; }
      if (n.type === 'CallExpression' && n.callee.name === '__el') { // prvek JSX: obsah a popisky
        words('text bez překladu', n.arguments.slice(2).flatMap(shown));
        for (const p of n.arguments[1]?.properties ?? []) if (/^(title|aria-label|placeholder|alt|label|help)$/.test(p.key?.name ?? p.key?.value)) words('popisek bez překladu', shown(p.value));
      } else if (n.type === 'CallExpression' && (n.callee.name === 'status' || n.callee.property?.name === 'bindTooltip')) words('hlášení bez překladu', shown(n.arguments[0]).map((s) => s.replace(/<[^>]*>/g, '')));
      if (n.type === 'Literal' && typeof n.value === 'string' && isCzech(n.value) && n.value !== SERVICE) bad('jen česky', n.value);
      if (n.type === 'TemplateElement' && isCzech(n.value.cooked ?? '')) bad('jen česky', n.value.cooked);
      children(n).forEach(visit);
    };
    // JSX jako volání __el(typ, vlastnosti, …obsah), aby šel přečíst běžným parserem
    const { code } = await transformWithEsbuild(readFileSync(new URL(f, import.meta.url), 'utf8'), f, { loader: 'jsx', jsx: 'transform', jsxFactory: '__el', jsxFragment: '__frag', target: 'esnext', sourcemap: false });
    visit(parseAst(code).body);
  }
  assert.deepEqual(wrong, []);
  assert.ok(pairs > 700, `hlídka prošla jen ${pairs} dvojic`);
});
