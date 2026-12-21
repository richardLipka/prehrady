// Jazyk rozhraní (čeština / angličtina). Texty se píší přímo v kódu jako dvojice
// t('česky', 'English') – nemůže se tak stát, že klíč chybí nebo se rozejde s překladem.
// Modul je bez závislostí na DOM, používá ho hlavní vlákno, Web Worker i testy v node
// (výchozí čeština); jazyk workeru nastavuje engine zprávou { type: 'lang' }.
let lang = 'cs';
export const LANGS = ['cs', 'en'];
export const getLang = () => lang;
export function setLangCore(l) { lang = LANGS.includes(l) ? l : 'cs'; }
/** Text v aktuálním jazyce; anglická varianta chybí → česká. */
export const t = (cs, en) => (lang === 'en' && en != null ? en : cs);
/** Locale pro formátování čísel. */
export const locale = () => (lang === 'en' ? 'en-GB' : 'cs-CZ');
/** České skloňování podle počtu (1 / 2–4 / 5+), v angličtině jednotné a množné číslo. */
export const plural = (n, one, few, many, enOne, enMany) =>
  lang === 'en' && enOne != null ? (n === 1 ? enOne : enMany ?? `${enOne}s`) : n === 1 ? one : n > 1 && n < 5 ? few : many;
