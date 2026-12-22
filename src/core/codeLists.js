// Číselníky zdrojových dat v obou jazycích: RÚIAN (využití staveb), ZABAGED (druh budovy, typ
// silnice) a DIBAVOD A05 (typ hráze). Služby vracejí jen české názvy; hodnota, která v číselníku
// chybí, se ukáže tak, jak přišla.
import { t as tr } from './i18n.js';

/** RÚIAN – způsob využití stavebního objektu (doména pole zpusobvyuzitikod, ČÚZK 12/2026). */
const BUILDING_USE = {
  1: ['průmyslový objekt', 'industrial building'],
  2: ['zemědělská usedlost', 'farmstead'],
  3: ['objekt k bydlení', 'residential building'],
  4: ['objekt lesního hospodářství', 'forestry building'],
  5: ['objekt občanské vybavenosti', 'civic amenity building'],
  6: ['bytový dům', 'apartment building'],
  7: ['rodinný dům', 'family house'],
  8: ['stavba pro rodinnou rekreaci', 'recreational cottage'],
  9: ['stavba pro shromažďování osob', 'assembly building'],
  10: ['stavba pro obchod', 'retail building'],
  11: ['stavba ubytovacího zařízení', 'accommodation building'],
  12: ['stavba pro výrobu a skladování', 'production and storage building'],
  13: ['zemědělská stavba', 'agricultural building'],
  14: ['stavba pro administrativu', 'office building'],
  15: ['stavba občanského vybavení', 'public facility building'],
  16: ['stavba technického vybavení', 'technical facility'],
  17: ['stavba pro dopravu', 'transport building'],
  18: ['garáž', 'garage'],
  19: ['jiná stavba', 'other building'],
  20: ['víceúčelová stavba', 'multi-purpose building'],
  21: ['skleník', 'greenhouse'],
  22: ['přehrada', 'dam'],
  23: ['hráz přehrazující vodní tok', 'dam across a stream'],
  24: ['protipovodňová hráz', 'flood levee'],
  25: ['hráz umělé nádrže', 'reservoir dam'],
  26: ['jez', 'weir'],
  27: ['stavba k plavebním účelům', 'navigation structure'],
  28: ['vodní elektrárna', 'hydropower plant'],
  29: ['odkaliště', 'tailings pond'],
  30: ['rozestavěné jednotky', 'units under construction'],
};
/** Využití budovy podle kódu RÚIAN; budova bez kódu nebo s neznámým kódem je prostě „budova“. */
export const buildingUse = (k) => tr(...(BUILDING_USE[k] ?? ['budova', 'building']));

// ZABAGED: hodnoty pole druhbud (vrstva Budova, ověřeno 12/2026); budova jich může mít víc
const BUILDING_KIND = new Map([
  ['budova blíže neurčená', 'building'],
  ['cizí zastupitelský úřad', 'diplomatic mission'],
  ['čerpací stanice pohonných hmot', 'petrol station'],
  ['další zdravotní a sociální zařízení', 'health or social facility'],
  ['divadlo', 'theatre'],
  ['dřevozpracující a papírenský průmysl', 'wood and paper industry'],
  ['garážový dům', 'multi-storey car park'],
  ['hangár, sklad', 'hangar, warehouse'],
  ['hasičská stanice, zbrojnice', 'fire station'],
  ['hutnický průmysl', 'metallurgical industry'],
  ['hvězdárna', 'observatory'],
  ['chemický průmysl', 'chemical industry'],
  ['chov hospodářských zvířat', 'livestock farm'],
  ['kaple', 'chapel'],
  ['kasárny a vojenské objekty', 'barracks and military buildings'],
  ['klášter', 'monastery'],
  ['kostel', 'church'],
  ['krytý bazén', 'indoor swimming pool'],
  ['kulturní objekt ostatní', 'cultural building'],
  ['meteorologická stanice', 'weather station'],
  ['muzeum', 'museum'],
  ['nemocnice', 'hospital'],
  ['obchodní středisko bez potravin', 'shopping centre without groceries'],
  ['obchodní středisko s potravinami', 'shopping centre with groceries'],
  ['ostatní, nerozlišený průmysl', 'other industry'],
  ['policejní služebna', 'police station'],
  ['polygrafický průmysl', 'printing industry'],
  ['pošta', 'post office'],
  ['potravinářský průmysl', 'food industry'],
  ['průmysl skla, keramiky a stavebních hmot', 'glass, ceramics and building-materials industry'],
  ['přečerpávací stanice produktovodu', 'product-pipeline pumping station'],
  ['rozvodna, transformovna', 'electrical substation'],
  ['správní a soudní budova', 'administrative or court building'],
  ['sportovní hala', 'sports hall'],
  ['strojírenský průmysl', 'engineering industry'],
  ['synagoga', 'synagogue'],
  ['škola', 'school'],
  ['školské zařízení', 'educational facility'],
  ['textilní, oděvní a kožedělný průmysl', 'textile, clothing and leather industry'],
  ['věznice', 'prison'],
  ['vodojem zemní', 'ground-level water tank'],
  ['zábavní park', 'amusement park'],
  ['zemědělský podnik ostatní', 'agricultural business'],
]);
/** Druh budovy ze ZABAGED; každý druh jen jednou („sportovní hala; sportovní hala“). */
export const buildingKind = (s) => [...new Set(s.split('; '))].map((k) => tr(k, BUILDING_KIND.get(k))).join('; ');

// ZABAGED: hodnoty pole typsil_p = třída komunikace a případně část křižovatky
const ROAD_CLASS = new Map([
  ['dálnice I.třídy', 'class I motorway'],
  ['dálnice II.třídy', 'class II motorway'],
  ['silnice pro motorová vozidla', 'expressway'],
  ['silnice I. třídy', 'class I road'],
  ['silnice II. třídy', 'class II road'],
  ['silnice III. třídy', 'class III road'],
]);
const ROAD_PART = new Map([['větev', 'ramp'], ['paprsek', 'junction arm']]);
export function roadType(s) {
  const part = [...ROAD_PART.keys()].find((k) => s.endsWith(` ${k}`)), cls = part ? s.slice(0, -part.length - 1) : s;
  const en = ROAD_CLASS.get(cls);
  return tr(s, en && (part ? `${en}, ${ROAD_PART.get(part)}` : en));
}

// DIBAVOD A05: typ hráze, u některých nádrží dva za sebou
const DAM_TYPE = new Map([
  ['zemní', 'earthfill'],
  ['kamenitá', 'rockfill'],
  ['tížná betonová', 'concrete gravity'],
  ['tížná z lomového zdiva', 'masonry gravity'],
  ['oblouková', 'arch'],
  ['pilířová', 'buttress'],
]);
/** Typ hráze podle A05; prázdný údaj → prázdný text. */
export const damType = (s) => (s ? s.split(', ').map((k) => tr(k, DAM_TYPE.get(k))).join(', ') : '');
