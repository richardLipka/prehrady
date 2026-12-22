// Minimální úložiště stavu rozhraní: engine (mapa, worker, 3D) do něj zapisuje,
// React komponenty z něj čtou přes useApp(selektor). Selektor má vracet primitivní hodnotu
// nebo referenčně stálý objekt (pole, objekt vytvořený jen při změně).
import { useSyncExternalStore } from 'react';
import { setLangCore, t } from '../core/i18n.js';
import { DAM_TYPES } from '../core/damBody.js';

/** Výchozí jazyk: ?lang= v adrese, uložená volba, jinak podle prohlížeče (cs/sk → čeština). */
function initialLang() {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'cs' || q === 'en') return q;
    const s = localStorage.getItem('lang');
    if (s === 'cs' || s === 'en') return s;
  } catch { /* bez DOM */ }
  const nav = (globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? 'cs']).join(',');
  return /(^|,)(cs|sk)/i.test(nav) ? 'cs' : 'en';
}
/** Nastaví jazyk textů i záhlaví stránky (titulek, popis a atribut lang). */
function setPageLang(l) {
  setLangCore(l);
  if (!globalThis.document) return;
  document.documentElement.lang = l;
  document.title = t('Přehrady ČR – zátopa, plnění a protržení hráze', 'Czech Dams – flooding, filling and failure of dams');
  document.querySelector('meta[name=description]')?.setAttribute('content', t('Interaktivní model přehrad v ČR: zátopa, objem, těleso hráze, plnění, protržení a šíření vlny na mapě i ve 3D – v prohlížeči z otevřených dat ČÚZK, ČHMÚ a DIBAVOD.', 'Interactive model of dams in the Czech Republic: flood extent, volume, dam body, filling, dam failure and wave propagation on the map and in 3D – in the browser from ČÚZK, ČHMÚ and DIBAVOD open data.'));
}
const LANG0 = initialLang();
setPageLang(LANG0);
const readyText = () => t('Připraveno. Nakreslete hráz do mapy, nebo vyberte existující nádrž.', 'Ready. Draw a dam on the map or pick an existing reservoir.');

function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      const p = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...p };
      for (const l of listeners) l();
    },
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
  };
}

export const DEFAULT_PARAMS = {
  // hráz
  damType: 'fill', height: 20, freeboard: 1.5, res: 5, side: 'auto',
  // nádrž
  sharp: true,
  // plnění
  station: -1, area: '', mzp: '', rain: '', evap: '',
  // protržení
  mode: 'overtopping', res2d: 20, km: 12, hours: 4, view: 'hmax', showVel: false,
  // 3D a přehrávač
  v3exag: 2, v3base: 'ZTM', v3water: 'auto', v3rivers: true, speed: 600, loop: false,
};
/** Meze číselných parametrů [od, do]. */
export const LIMITS = { height: [2, 150], freeboard: [0, 10], rain: [0, 3000], evap: [0, 2000], km: [2, 60], hours: [0.5, 48] };
/** Povolená hodnota parametru: mimo meze → nejbližší mez, prázdná, nečíselná nebo neznámý typ hráze → výchozí. */
export function validParam(k, v) {
  if (k === 'damType') return DAM_TYPES.includes(v) ? v : DEFAULT_PARAMS.damType;
  if (!LIMITS[k]) return v;
  const [lo, hi] = LIMITS[k], x = String(v ?? '').trim() === '' ? NaN : +v;
  return isFinite(x) ? Math.min(hi, Math.max(lo, x)) : DEFAULT_PARAMS[k];
}

/** Text sondy hloubky, dokud kurzor nebyl nad mapou. */
export const probeHint = () => t('Najeďte kurzorem na nádrž nebo údolí.', 'Hover over the reservoir or the valley.');

export const store = createStore({
  params: { ...DEFAULT_PARAMS },
  lang: LANG0,
  status: { text: readyText, kind: 'info' }, // text smí být funkce – složí se až při vykreslení (say)
  tab: 'new',             // 'new' = navržená hráz, 'existing' = existující nádrž
  streams: { map: false, rivers: false }, // jsou v mapě toky (legenda), je zapnutá vrstva všech toků
  drawing: false, nPts: 0,
  profile: null,          // { prof, an, fixed } nebo { error }
  nadrze: null,           // seznam existujících nádrží (A05), null = načítá se
  existingPending: false, // existující nádrž se připravuje
  computing: false,
  axis: '',               // nakreslená osa; když se liší od res.axis, výsledky platí pro předchozí
  heights: null,          // volba výšky hráze: { loading } | { error } | { data }
  res: null,              // souhrn spočtené nádrže pro UI
  level: null,
  sharpInfo: null,        // { area, dmr5g }
  warnings: [],
  impacts: null, breakImpacts: null, // { loading } | { error } | { data }
  ws: null, wsError: null, analogs: [], clim: null, fill: null, fillBusy: false,
  trib: null,             // { loading } | { error } | { …souhrn }
  tribSel: null,
  breakState: 'idle', breakT: null, outflow: null,
  breakInfo: null,        // parametry průlomu, nastavení běhu (opt), síť, spočtený čas a voda za mezí (left)
  legend: null, shown: null, // co je v mapě: 'reservoir' = nádrž, 'wave' = vlna
  probeHtml: probeHint, probeMode: false, nProbes: 0,
  v3: { open: false, info: '', probeHtml: '' },
  player: { visible: false, t0: 0, t1: 0, t: 0, playing: false },
  cache: null,
  about: false,
});

export const useApp = (sel) => useSyncExternalStore(store.subscribe, () => sel(store.get()));
export const P = () => store.get().params;
export function setParam(k, v) { store.set((s) => ({ params: { ...s.params, [k]: v } })); }
export const setStatus = (text, kind = 'info') => store.set({ status: { text, kind } });
/** Přepne jazyk rozhraní a zapamatuje si ho. */
export function applyLang(l) {
  setPageLang(l);
  try { localStorage.setItem('lang', l); } catch { /* soukromý režim */ }
  store.set({ lang: l });
}
