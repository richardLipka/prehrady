// Minimální úložiště stavu rozhraní: engine (mapa, worker, 3D) do něj zapisuje,
// React komponenty z něj čtou přes useApp(selektor). Selektor má vracet primitivní hodnotu
// nebo referenčně stálý objekt (pole, objekt vytvořený jen při změně).
import { useSyncExternalStore } from 'react';
import { setLangCore, t } from '../core/i18n.js';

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
const LANG0 = initialLang();
setLangCore(LANG0);
export const docTitle = () => t('Přehrady ČR – zátopa, plnění a protržení hráze', 'Czech Dams – flooding, filling and failure of dams');
if (globalThis.document) { document.documentElement.lang = LANG0; document.title = docTitle(); }
export const readyText = () => t('Připraveno. Nakreslete hráz do mapy, nebo vyberte existující nádrž.', 'Ready. Draw a dam on the map or pick an existing reservoir.');

export function createStore(initial) {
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
  height: 20, freeboard: 1.5, res: 5, side: 'auto',
  // nádrž
  sharp: true,
  // plnění
  station: 0, area: '', mzp: '', evap: 600,
  // protržení
  mode: 'overtopping', res2d: 20, km: 12, hours: 4, view: 'hmax', showVel: false,
  // 3D a přehrávač
  v3exag: 2, v3base: 'ZTM', v3water: 'auto', v3rivers: true, speed: 600, loop: false,
};

export const store = createStore({
  params: { ...DEFAULT_PARAMS },
  lang: LANG0,
  status: { text: readyText(), kind: 'info' },
  tab: 'new',             // 'new' = navržená hráz, 'existing' = existující nádrž
  drawing: false, nPts: 0,
  profile: null,          // { prof, an, fixed } nebo { error }
  nadrze: null,           // seznam existujících nádrží (A05), null = načítá se
  existingPending: false, // existující nádrž se připravuje
  computing: false,
  res: null,              // souhrn spočtené nádrže pro UI
  level: null,
  sharpInfo: null,        // { area, src }
  warnings: [],
  impacts: null, breakImpacts: null, // { loading } | { error } | { data }
  ws: null, wsError: null, analogs: [], fill: null, fillBusy: false,
  trib: null,             // { loading } | { error } | { …souhrn }
  tribSel: null,
  breakState: 'idle', breakInfo: null, breakT: null, outflow: null,
  legend: null,
  probeHtml: t('Najeďte kurzorem na nádrž nebo údolí.', 'Hover over the reservoir or the valley.'), probeMode: false, nProbes: 0,
  v3: { open: false, info: '', probeHtml: '' },
  player: { visible: false, t0: 0, t1: 0, t: 0, playing: false },
  cache: null,
  about: false,
});

export const useApp = (sel) => useSyncExternalStore(store.subscribe, () => sel(store.get()));
export const P = () => store.get().params;
export function setParam(k, v) { store.set((s) => ({ params: { ...s.params, [k]: v } })); }
export const setStatus = (text, kind = 'info') => store.set({ status: { text, kind } });
