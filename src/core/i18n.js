// Jazyk rozhraní (čeština / angličtina). Texty se píší přímo v kódu jako dvojice
// t('česky', 'English') – nemůže se tak stát, že klíč chybí nebo se rozejde s překladem
// (úplnost hlídá test/i18n.test.js). Modul je bez závislostí na DOM, používá ho hlavní
// vlákno, Web Worker i testy v node (výchozí čeština).
//
// Texty, které vzniknou dřív, než se ukážou (hlášení, varování a chyby z workeru), nesou obě
// verze: v režimu 'both' vrací t() dvojici zapsanou v jednom řetězci, který se smí vkládat do
// dalších textů a projde zprávou i chybou. Rozhraní ho při vykreslení rozbalí přes say(), takže
// přepnutí jazyka přeloží i to, co už je na obrazovce.
let lang = 'cs';
export const LANGS = ['cs', 'en'];
const OPEN = '\uE000', SEP = '\uE001', CLOSE = '\uE002'; // znaky pro vlastní užití, v textech se nevyskytují
export const getLang = () => lang;
export function setLangCore(l) { lang = l === 'both' || LANGS.includes(l) ? l : 'cs'; }
/** Text v aktuálním jazyce; anglická varianta chybí → česká. */
export const t = (cs, en) => (en == null ? cs : lang === 'both' ? OPEN + cs + SEP + en + CLOSE : lang === 'en' ? en : cs);

/** Text k zobrazení: funkci zavolá (skládá se až při vykreslení), dvojice rozbalí do jazyka rozhraní. */
export function say(x) {
  const s = typeof x === 'function' ? x() : x;
  if (typeof s !== 'string' || !s.includes(OPEN)) return s;
  const want = lang === 'en' ? 1 : 0, half = []; // ve které polovině které (vnořené) dvojice jsme
  let out = '';
  for (const c of s) {
    if (c === OPEN) half.push(0);
    else if (c === SEP) half[half.length - 1] = 1;
    else if (c === CLOSE) half.pop();
    else if (half.every((k) => k === want)) out += c;
  }
  return out;
}

/** Chyba s hlášením v jazyce platném při čtení `message`, takže i na obrazovce přežije přepnutí. */
export function fail(text) {
  const e = new Error(text());
  Object.defineProperty(e, 'message', { get: text });
  return e;
}

/** Locale pro formátování čísel. */
export const locale = () => (lang === 'en' ? 'en-GB' : 'cs-CZ');
const formats = new Map();
const format = (loc, v, d) => {
  const k = loc + d;
  if (!formats.has(k)) formats.set(k, new Intl.NumberFormat(loc, { minimumFractionDigits: d, maximumFractionDigits: d }));
  return formats.get(k).format(Math.abs(v) < 0.5 / 10 ** d ? 0 : v); // bez „-0“
};
/** Číslo s daným počtem desetinných míst podle jazyka (desetinná čárka / tečka). */
export const num = (v, d = 0) => (lang === 'both' ? t(format('cs-CZ', v, d), format('en-GB', v, d)) : format(locale(), v, d));

/** České skloňování podle počtu (1 / 2–4 / 5+), v angličtině jednotné a množné číslo. */
export const plural = (n, one, few, many, enOne, enMany) =>
  t(n === 1 ? one : n > 1 && n < 5 ? few : many, enOne && (n === 1 ? enOne : enMany ?? `${enOne}s`));
