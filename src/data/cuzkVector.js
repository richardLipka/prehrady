// Vektorová data ČÚZK na vyžádání (ArcGIS REST "query" s CORS) – jen pro obálku
// řešeného území. Výsledek je GeoJSON v požadovaném souřadnicovém systému.
//
// RÚIAN:   https://ags.cuzk.gov.cz/arcgis/rest/services/RUIAN/MapServer
// ZABAGED: https://ags.cuzk.gov.cz/arcgis/rest/services/ZABAGED_POLOHOPIS/MapServer

import { t as tr, fail } from '../core/i18n.js';

const BASE = 'https://ags.cuzk.gov.cz/arcgis/rest/services';

/** Vybrané vrstvy (id podle služby, ověřeno 12/2026). */
export const LAYERS = {
  // RÚIAN
  stavebniObjekt: { svc: 'RUIAN', id: 3, fields: 'kod,typstavebnihoobjektukod,zpusobvyuzitikod,cisladomovni,castobce,pocetbytu,pocetpodlazi' },
  adresniMisto: { svc: 'RUIAN', id: 1, fields: 'kod,cislodomovni,stavebniobjekt' },
  obec: { svc: 'RUIAN', id: 12, fields: 'kod,nazev' },
  // ZABAGED
  castObceBod: { svc: 'ZABAGED_POLOHOPIS', id: 3, fields: 'kod_cob,nazev,poc_obyv,kod_lau2' },
  hraz: { svc: 'ZABAGED_POLOHOPIS', id: 22, fields: 'jmeno,nazevtoku,typvod_p' },
  budova: { svc: 'ZABAGED_POLOHOPIS', id: 99, fields: 'jmeno,druhbud' },
  vodniTok: { svc: 'ZABAGED_POLOHOPIS', id: 93, fields: 'jmeno,chp,typtoku_k' },
  vodniPlocha: { svc: 'ZABAGED_POLOHOPIS', id: 132, fields: 'jmeno,typ_vp_p' },
  silnice: { svc: 'ZABAGED_POLOHOPIS', id: 79, fields: 'silnice,typsil_p' },
  most: { svc: 'ZABAGED_POLOHOPIS', id: 73, fields: 'silnice,kod_zelez' },
  tunel: { svc: 'ZABAGED_POLOHOPIS', id: 74, fields: 'jmeno' },
  zeleznice: { svc: 'ZABAGED_POLOHOPIS', id: 75, fields: 'jmeno,kod_zelez' },
};

/**
 * Dotaz na vrstvu v obálce. Stránkuje (maxRecordCount ZABAGED = 2000).
 * @param {keyof LAYERS|{svc:string,id:number,fields:string}} layer
 * @param {number[]} bbox [xmin,ymin,xmax,ymax] v EPSG:5514
 * @param {object} [o]
 * @param {number} [o.outSR=5514]
 * @param {number} [o.maxFeatures=50000]
 * @param {string} [o.where='1=1']
 * @param {number} [o.timeoutMs=30000] jedna stránka déle → přerušit a opakovat (jinak by
 *   zaseklé spojení blokovalo výpočet dopadů donekonečna)
 * @param {AbortSignal} [o.signal] zrušení celého dotazu (nová hráz, nový výpočet)
 */
export async function queryLayer(layer, bbox, { outSR = 5514, maxFeatures = 50000, where = '1=1', fetchFn = fetch, timeoutMs = 30000, signal, returnGeometry = true } = {}) {
  const L = typeof layer === 'string' ? LAYERS[layer] : layer;
  const features = [];
  const page = 2000;
  for (let offset = 0; offset < maxFeatures; offset += page) {
    const p = new URLSearchParams({
      where,
      geometry: bbox.join(','), geometryType: 'esriGeometryEnvelope', inSR: '5514',
      spatialRel: 'esriSpatialRelIntersects',
      outFields: L.fields, returnGeometry: String(returnGeometry), outSR: String(outSR),
      resultOffset: String(offset), resultRecordCount: String(page),
      f: 'geojson',
    });
    // opakuje se celé stažení včetně čtení těla (přenos se může přerušit uprostřed)
    const fc = await retry(async () => {
      if (signal?.aborted) throw new DOMException(tr('zrušeno', 'cancelled'), 'AbortError');
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      const onAbort = () => ac.abort();
      signal?.addEventListener('abort', onAbort);
      try {
        const resp = await fetchFn(`${BASE}/${L.svc}/MapServer/${L.id}/query?${p}`, { signal: ac.signal });
        if (!resp.ok) throw new Error(`ČÚZK ${L.svc}/${L.id}: HTTP ${resp.status}`);
        return await resp.json();
      } catch (e) {
        if (signal?.aborted) throw e;
        if (e.name === 'AbortError') throw fail(() => tr(`ČÚZK ${L.svc}/${L.id}: bez odpovědi do ${timeoutMs / 1000} s`, `ČÚZK ${L.svc}/${L.id}: no response within ${timeoutMs / 1000} s`));
        if (e instanceof TypeError) throw fail(() => tr(`ČÚZK ${L.svc}/${L.id}: spojení selhalo`, `ČÚZK ${L.svc}/${L.id}: connection failed`)); // fetch: síť nedostupná
        throw e;
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
    }, 3, signal);
    if (fc.error) throw new Error(`ČÚZK ${L.svc}/${L.id}: ${fc.error.message}`);
    features.push(...(fc.features ?? []));
    if (!fc.features || fc.features.length < page) break;
  }
  return { type: 'FeatureCollection', features };
}

async function retry(fn, n = 3, signal) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= n || signal?.aborted) throw e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
}
