// Dialog „O aplikaci“: autor, licence, zdroje dat a použité algoritmy (česky i anglicky).
import { useEffect, useRef, useState } from 'react';
import { useApp, store } from '../store.js';
import { LITERATURE, refUrl } from '../refs.js';
import { t as tr } from '../../core/i18n.js';

const A = ({ href, children }) => <a href={href} target="_blank" rel="noopener">{children}</a>;
const BASE = import.meta.env.BASE_URL;

/** Zdroje dat: [skupina, [[název, užití, licence, URL, citace], …]] – každý text jako [cs, en]. */
const SOURCES = [
  [['Výškopis', 'Elevation'], [
    [[<><b>ČÚZK – DMR 5G</b> (grid 2 m, střední chyba ~0,18 m) a <b>DMR 4G</b> (5 m)</>, <><b>ČÚZK – DMR 5G</b> (2 m grid, RMSE ~0.18 m) and <b>DMR 4G</b> (5 m)</>],
      ['služba ImageServer, surová výšková data; zátopa, profil hráze, okraj zátopy, 3D', 'ImageServer service, raw elevations; flood extent, dam profile, flood edge, 3D'], 'CC BY 4.0', 'https://ags.cuzk.gov.cz/arcgis2/rest/services/dmr5g/ImageServer',
      ['ČÚZK: Digitální model reliéfu České republiky 5. generace (DMR 5G) a 4. generace (DMR 4G). Praha: Český úřad zeměměřický a katastrální.', 'ČÚZK: Digital Terrain Model of the Czech Republic, 5th generation (DMR 5G) and 4th generation (DMR 4G). Prague: Czech Office for Surveying, Mapping and Cadastre.']],
    [[<><b>ČÚZK – stínovaný reliéf DMR 5G</b></>, <><b>ČÚZK – DMR 5G hillshade</b></>], ['podkladová vrstva mapy', 'base map layer'], 'CC BY 4.0', 'https://geoportal.cuzk.cz/',
      ['ČÚZK: Stínovaný model reliéfu DMR 5G. Praha: Český úřad zeměměřický a katastrální.', 'ČÚZK: Hillshade of DMR 5G. Prague: Czech Office for Surveying, Mapping and Cadastre.']],
  ]],
  [['Mapové podklady', 'Base maps'], [
    [[<><b>ČÚZK – Základní topografická mapa, Ortofoto ČR</b></>, <><b>ČÚZK – Base topographic map, Orthophoto of the Czech Republic</b></>], ['podklad 2D mapy a textura 3D terénu', '2D base map and 3D terrain texture'], 'CC BY 4.0', 'https://geoportal.cuzk.cz/',
      ['ČÚZK: Základní topografická mapa ČR; Ortofoto České republiky. Praha: Český úřad zeměměřický a katastrální.', 'ČÚZK: Base topographic map of the Czech Republic; Orthophoto of the Czech Republic. Prague: Czech Office for Surveying, Mapping and Cadastre.']],
    [[<><b>OpenStreetMap</b></>, <><b>OpenStreetMap</b></>], ['alternativní podklad', 'alternative base map'], 'ODbL', 'https://www.openstreetmap.org/copyright', ['© přispěvatelé OpenStreetMap.', '© OpenStreetMap contributors.']],
  ]],
  [['Vodstvo a hydrologie', 'Water and hydrology'], [
    [[<><b>ČÚZK – ZABAGED</b>: přehradní hráze, vodní plochy, osy vodních toků, vrstevnice</>, <><b>ČÚZK – ZABAGED</b>: dams, water bodies, stream axes, contours</>],
      ['osa hráze existujících nádrží, hladina a tvar dna (osa toku), podkladové vrstvy', 'dam axis of existing reservoirs, water level and bed shape (stream axis), map layers'], 'CC BY 4.0', 'https://geoportal.cuzk.cz/',
      ['ČÚZK: Základní báze geografických dat České republiky (ZABAGED®). Praha: Český úřad zeměměřický a katastrální.', 'ČÚZK: Fundamental Base of Geographic Data of the Czech Republic (ZABAGED®). Prague: Czech Office for Surveying, Mapping and Cadastre.']],
    [[<><b>VÚV TGM – DIBAVOD</b>: A02 vodní toky (jemné úseky), A05 vodní nádrže, A07 povodí IV. řádu</>, <><b>VÚV TGM – DIBAVOD</b>: A02 streams (fine reaches), A05 reservoirs, A07 4th-order catchments</>],
      ['síť toků a přítoky, směr toku, kóty a objemy nádrží (A05 s fyzikální kontrolou výkladu prostorů)', 'stream network and tributaries, flow direction, reservoir levels and volumes (A05 with a physical check of the pool interpretation)'], ['volně šiřitelná data VÚV TGM', 'open data of VÚV TGM'], 'https://www.dibavod.cz/',
      ['VÚV TGM: Digitální báze vodohospodářských dat (DIBAVOD). Praha: Výzkumný ústav vodohospodářský T. G. Masaryka, v. v. i.', 'VÚV TGM: Digital Base of Water Management Data (DIBAVOD). Prague: T. G. Masaryk Water Research Institute.']],
    [[<><b>ČHMÚ – otevřená data hydrologie</b>: vodoměrné stanice, Qa a M-denní průtoky 1991–2020, denní průtoky, rozvodnice</>, <><b>ČHMÚ – hydrology open data</b>: gauging stations, Qa and M-day flows 1991–2020, daily flows, catchment divides</>],
      ['plocha povodí k profilu, průtoky stanic a toků, simulace plnění', 'catchment area at the profile, flows of stations and streams, filling simulation'], 'CC BY 4.0', 'https://opendata.chmi.cz/hydrology/',
      ['ČHMÚ: Otevřená data – hydrologie (stanice, denní průtoky, M-denní průtoky 1991–2020). Praha: Český hydrometeorologický ústav.', 'ČHMÚ: Open data – hydrology (stations, daily flows, M-day flows 1991–2020). Prague: Czech Hydrometeorological Institute.']],
    [[<><b>ČHMÚ – otevřená data klimatologie</b>: měsíční srážky a teploty 1991–2020, denní výpar z výparoměrů</>, <><b>ČHMÚ – climate open data</b>: monthly precipitation and temperature 1991–2020, daily pan evaporation</>],
      ['průměrný déšť a výpar z hladiny v místě nádrže', 'mean rain and evaporation from the surface at the reservoir'], ['otevřená data ČHMÚ, s uvedením zdroje', 'ČHMÚ open data, source attribution required'], 'https://opendata.chmi.cz/meteorology/climate/',
      ['ČHMÚ: Otevřená data – historická klimatologická data stanic. Praha: Český hydrometeorologický ústav.', 'ČHMÚ: Open data – historical climate data of stations. Prague: Czech Hydrometeorological Institute.']],
  ]],
  [['Zástavba, doprava a obce', 'Buildings, transport and municipalities'], [
    [[<><b>ČÚZK – RÚIAN</b>: stavební objekty (polygony, využití, číslo domovní, počet bytů), obce</>, <><b>ČÚZK – RÚIAN</b>: buildings (polygons, use, house number, number of dwellings), municipalities</>],
      ['zasažené budovy, odhad obyvatel, zatopená plocha v obcích; stahováno po dlaždicích 1 × 1 km zasažených vodou', 'affected buildings, estimated residents, flooded area by municipality; fetched in 1 × 1 km tiles touched by water'], 'CC BY 4.0', 'https://ags.cuzk.gov.cz/arcgis/rest/services/RUIAN/MapServer',
      ['ČÚZK: Registr územní identifikace, adres a nemovitostí (RÚIAN). Praha: Český úřad zeměměřický a katastrální.', 'ČÚZK: Register of Territorial Identification, Addresses and Real Estate (RÚIAN). Prague: Czech Office for Surveying, Mapping and Cadastre.']],
    [[<><b>ČÚZK – ZABAGED</b>: budovy (druh, název), silnice I.–III. třídy, železnice, mosty a tunely</>, <><b>ČÚZK – ZABAGED</b>: buildings (type, name), class I–III roads, railways, bridges and tunnels</>],
      ['významné objekty (škola, zdravotnictví, hasiči…), komunikace v zátopě a přerušené při protržení', 'important objects (school, healthcare, fire station…), roads and railways in the reservoir and those cut in a dam break'], 'CC BY 4.0', 'https://ags.cuzk.gov.cz/arcgis/rest/services/ZABAGED_POLOHOPIS/MapServer',
      ['ČÚZK: ZABAGED® – polohopis. Praha: Český úřad zeměměřický a katastrální.', 'ČÚZK: ZABAGED® – planimetry. Prague: Czech Office for Surveying, Mapping and Cadastre.']],
    [[<><b>ČSÚ – SLDB 2021</b></>, <><b>ČSÚ – Census 2021</b></>], ['průměrná obsazenost bytu (2,3 osoby)', 'average dwelling occupancy (2.3 persons)'], ['otevřená data ČSÚ', 'ČSÚ open data'], 'https://www.czso.cz/',
      ['ČSÚ: Sčítání lidu, domů a bytů 2021. Praha: Český statistický úřad.', 'ČSÚ: Population and Housing Census 2021. Prague: Czech Statistical Office.']],
  ]],
];

/** Algoritmy: [[název cs, en], [popis cs, en]]. */
const ALGOS = [
  [['Zátopa a čára H–A–V', 'Flood extent and the H–A–V curve'], [
    <>Hráz se rasterizuje do DMR a zátopa se počítá <b>minimax priority-flood</b> (Barnes, Lehman &amp; Mulla 2014; Wang &amp; Liu 2006): pro každou buňku se najde nejnižší hladina, při níž se spojí s nádrží. Jedním průchodem tak vznikne celá čára zatopených ploch a objemů. Uzavřené prohlubně v okolí (lomy, boční údolí) se zaplaví, jakmile k nim hladina dosáhne; přeliv se hlásí jen tehdy, když voda odtéká mimo nádrž (obtékání hráze, sedlo do jiného údolí).</>,
    <>The dam is rasterised into the DEM and the flood is computed by <b>minimax priority-flood</b> (Barnes, Lehman &amp; Mulla 2014; Wang &amp; Liu 2006): each cell gets the lowest water level at which it joins the reservoir. A single pass yields the whole area–volume curve. Closed depressions nearby (quarries, side valleys) are flooded as soon as the level reaches them; a spill is reported only when water escapes from the reservoir (around the dam or over a saddle into another valley).</>]],
  [['Strana nádrže', 'Reservoir side'], [
    <>Podle směru toku v síti DIBAVOD A02, kterou osa hráze kříží; jinak z terénu (strana, kam voda neodteče).</>,
    <>From the flow direction of the DIBAVOD A02 network crossed by the dam axis; otherwise from the terrain (the side water cannot drain from).</>]],
  [['Okraj zátopy', 'Flood edge'], [
    <>Zpřesnění na DMR 5G (2 m) jen v pásu podél okraje; <b>břehová čára</b> jako izočára nulové hloubky metodou <b>marching squares</b> s lineární interpolací. U existující nádrže je hranicí mezi dnem a změřeným břehem polygon vodní plochy ZABAGED. Tatáž čára ořezává hladinu i ve <b>3D</b> pohledu.</>,
    <>Refined with DMR 5G (2 m) only in a band along the edge; the <b>shoreline</b> is the zero-depth isoline traced by <b>marching squares</b> with linear interpolation. For an existing reservoir the ZABAGED water-body polygon separates the bed from the measured shore. The same line clips the water surface in the <b>3D</b> view.</>]],
  [['Těleso nové hráze', 'Body of a new dam'], [
    <>Rozměry plynou z výšky hráze a šířky údolí. <b>Sypaný val</b>: líce 1 : 3 a 1 : 2,25, u vysokých hrází 1 : 1,75. <b>Betonová zeď</b> drží vlastní tíhou: u paty má tloušťku 0,8 výšky nad základem. <b>Klenba</b> přenáší tlak vody do svahů: tloušťka u paty plyne z rovnováhy prstence <i>t = γ · y · r / σ</i>, osa je parabola vyklenutá proti vodě a zátopa se počítá až k ní. Objem je součet ploch řezů podél osy, hmotnost používá 2,0 t/m³ pro násyp a 2,4 t/m³ pro beton. Rozměry odpovídají mediánům 84 českých hrází změřených v DMR 5G, zveřejněné objemy se od modelu liší o desítky procent. Ve 3D těleso sedí na skutečném terénu a při protržení se v něm otevírá průlom. Je to předběžný návrh, <b>ne statické posouzení</b>.</>,
    <>The dimensions follow from the dam height and the valley width. <b>Embankment</b>: faces 1 : 3 and 1 : 2.25, or 1 : 1.75 for high dams. <b>Concrete wall</b>: it holds by its own weight, so its base is 0.8 of the height above the foundation. <b>Arch</b>: it carries the water pressure into the valley sides; the base thickness follows from the equilibrium of a ring, <i>t = γ · y · r / σ</i>, the axis is a parabola curved against the water and the flood is computed up to it. The volume is the sum of cross-sections along the axis; the mass uses 2.0 t/m³ for fill and 2.4 t/m³ for concrete. The dimensions match the medians of 84 Czech dams measured in DMR 5G; published volumes differ from the model by tens of percent. In 3D the body sits on the real terrain and the breach opens in it. This is a preliminary layout, <b>not a structural assessment</b>.</>]],
  [['Existující nádrže – hladina a údaje A05', 'Existing reservoirs – water level and A05 data'], [
    <>Laserový DMR nevidí pod hladinu. Stav při skenování určí <b>břehová izočára</b> – DMR na hranici vodní plochy ZABAGED, tedy hladina, při níž byla plocha zmapována. Leží-li blízko mediánu DMR uvnitř plochy, byla nádrž plná: plocha se zarovná na medián (bloky skenované při jiné hladině se srovnají, obnažené dno stoupající ke břehu zůstane terénem). Leží-li o víc než 0,8 m výš, byla nádrž při skenování <b>snížená</b>: vodou jsou jen <b>rovinné plochy</b> DMR (od vody se laser nevrací a DMR je tam rovinná interpolace, obnažené dno je drsné), hladina je nejčastější výška vody u hráze a zarovná se i voda spojená s ní přes práh nejvýš 1 m (priority-flood). Obnažené dno mezi vodou a břehem je změřený terén – nezarovná se ani nevyhlubuje. Objemy prostorů v A05 nejsou zapsané jednotně (přírůstek, celkový objem při kótě, celkový objem u zásobního prostoru) – platí výklad, při němž přírůstek objemu mezi kótami odpovídá ploše hladiny; body, které tuto <b>fyzikální kontrolu</b> poruší, se ke kalibraci nepoužijí. Objem, který ke své kótě patřit nemůže (víc by měla už vrstva vody mezi hladinou v DMR a kótou), se vyřadí také.</>,
    <>The laser DEM cannot see below the water surface. The state at scanning is given by the <b>shore isoline</b> – the DEM along the boundary of the ZABAGED water body, i.e. the level at which it was mapped. If it lies close to the DEM median inside the body, the reservoir was full: the body is levelled to the median (blocks scanned at another level are levelled too, exposed bed rising to the shore remains terrain). If it lies more than 0.8 m higher, the reservoir was <b>drawn down</b> at scanning: only <b>planar areas</b> of the DEM are water (the laser gets no return from water and the DEM is a planar interpolation there, while exposed bed is rough), the level is the most frequent water height at the dam, and water connected to it over a sill of at most 1 m is levelled too (priority-flood). The exposed bed between the water and the shore is measured terrain – it is neither levelled nor carved. Pool volumes in A05 are not recorded consistently (increment, total volume at the level, total volume at the conservation pool) – the interpretation in which the volume increment between levels matches the surface area wins; points failing this <b>physical check</b> are not used for calibration. A volume that cannot belong to its level (the layer of water between the DEM level and that level alone would hold more) is discarded as well.</>]],
  [['Existující nádrže – syntetické dno', 'Existing reservoirs – synthetic bed'], [
    <>Hloubka <i>d = Dd · t<sup>a</sup> · s<sup>b</sup></i>: podélně podle vzdálenosti od hráze uvnitř vodní plochy, příčně buď ke středu vodní plochy, nebo k <b>ose toku ZABAGED</b> (původní koryto je skutečné dno a nejnižší bod nádrže). Nejhlubší místo vede údolnicí až tam, kde hráz přetíná <b>údolí</b> pod ní; líc hráze se za břeh nepočítá. Příčný tvar je <b>odvodnitelný</b> (maximin šíření: žádná buňka není hlubší než nejužší místo cesty ke korytu), takže v dně nevznikají uzavřené prohlubně. Objem při referenční kótě se splní parametrem <i>b</i> (u 140 ze 141 nádrží do 1 %); další spolehlivé body A05 určí exponent <i>a</i> a hloubku u hráze <i>Dd</i> (nejvýš výška hráze). U snížené nádrže se dno dotváří jen pod vodou při skenování a nejvýš k základu hráze nebo k údolí pod ní; nevejde-li se objem, plní se podélný tvar (<i>a</i> &lt; 1). Pojme-li změřený terén nad vodou sám víc než objem A05 při kótě, kalibruje se dno na nižší kótu A05. Parametry 141 nádrží předpočítá dávkové zpracování (<code>tools/batch-reservoirs.mjs</code>) a aplikace je načte s nádrží. U rybníků bez hráze v ZABAGED se osa odvodí z břehu vodní plochy a DMR.</>,
    <>Depth <i>d = Dd · t<sup>a</sup> · s<sup>b</sup></i>: longitudinally by the distance from the dam inside the water body, transversally either towards the centre of the water body or towards the <b>ZABAGED stream axis</b> (the original channel is the true bed and the lowest point of the reservoir). The deepest line follows the valley to where the dam crosses it; the dam face does not count as shore. The cross-section is <b>drainable</b> (maximin propagation: no cell is deeper than the narrowest point on its path to the channel), so the bed has no closed pits. The volume at the reference level is matched by <i>b</i> (within 1 % for 140 of 141 reservoirs); further reliable A05 points determine the exponent <i>a</i> and the depth at the dam <i>Dd</i> (at most the dam height). For a drawn-down reservoir the bed is added only under the water at scanning and at most down to the dam foundation or the valley floor below the dam; if the volume does not fit, the longitudinal profile is filled (<i>a</i> &lt; 1). If the measured terrain above the water alone holds more than the A05 volume at the level, the bed is calibrated to a lower A05 level. Parameters for 141 reservoirs are precomputed by batch processing (<code>tools/batch-reservoirs.mjs</code>) and loaded with the reservoir. For ponds without a dam in ZABAGED, the axis is derived from the water body shore and the DEM.</>]],
  [['Toky a jejich průtok', 'Streams and their flow'], [
    <>Přítoky se hledají proti proudu v síti úseků DIBAVOD; plochy povodí jsou z A07. Průměrný průtok <b>Qa</b> je známý v uzávěrech 932 vodních útvarů ČHMÚ a u 533 stanic. Tam platí změřená nebo zveřejněná hodnota toku a <b>přítoky se k ní nepřičítají</b>; mezi těmito místy přibývá jen odtok z vlastního území. Na vynechaných stanicích se odhad liší v mediánu o 5 %, u povodí do 50 km² o 18 %. Barva a šířka čáry ukazují sílu toku v osmi třídách Qa, stejně v mapě, ve stromu přítoků i ve 3D.</>,
    <>Tributaries are found upstream in the DIBAVOD reach network; catchment areas come from A07. The mean flow <b>Qa</b> is known at the outlets of 932 ČHMÚ water bodies and at 533 stations. There the measured or published flow of the stream applies and <b>its tributaries are not added to it</b>; between these places only the runoff of the local area is added. At left-out stations the estimate differs by 5 % in the median, by 18 % for catchments under 50 km². Line colour and width show stream strength in eight classes of Qa, the same on the map, in the tributary tree and in 3D.</>]],
  [['Plnění nádrže', 'Reservoir filling'], [
    <>Přítok je <b>průtok toku v profilu hráze</b> (viz výše). Měří-li tok nádrže stanice ČHMÚ (v povodí nebo pod hrází), její denní řada určí průběh v čase a přepočte se na tento průměr (hydrologická analogie, ČSN 75 1400). Stanice z cizích toků se nepoužívají. Odtok MZP podle Q355 (NV 401/2015 Sb.), déšť na hladinu a výpar z ní po měsících; simulace se startem v každém měsíci řady → rozdělení doby plnění. <b>Průměrná bilance</b> z Qa řekne, zda se nádrž naplní, nebo na které hladině se přítok a ztráty vyrovnají. Od přítoku se odečítá odtok z půdy pod hladinou, aby se déšť nepočítal dvakrát.</>,
    <>The inflow is the <b>flow of the stream at the dam</b> (see above). If a ČHMÚ station gauges the reservoir stream (in the basin or below the dam), its daily series gives the variation in time and is scaled to this mean (hydrological analogy, ČSN 75 1400). Stations on other streams are not used. Minimum residual flow from Q355 (Government Regulation 401/2015), monthly rain on the surface and evaporation from it; a simulation started in every month of the series → distribution of the filling time. The <b>mean balance</b> from Qa tells whether the reservoir fills, or at which level inflow and losses even out. Runoff from the land now under water is subtracted from the inflow so that rain is not counted twice.</>]],
  [['Srážky a výpar v místě', 'Precipitation and evaporation at the site'], [
    <>Průměry 1991–2020 z 10 nejbližších stanic ČHMÚ, vážené vzdáleností a přepočtené na nadmořskou výšku hladiny (708 srážkoměrných, 182 teplotních stanic). Výpar se počítá z teploty a slunečního záření vzorcem <b>Oudin et al. (2005)</b> a násobí měsíčními koeficienty podle měření 28 výparoměrů. Na vynechaných stanicích se odhad liší v průměru o 5 % u srážek a o 7 % u výparu (květen–září). Obě hodnoty lze přepsat.</>,
    <>Means for 1991–2020 from the 10 nearest ČHMÚ stations, weighted by distance and adjusted to the elevation of the water level (708 precipitation and 182 temperature stations). Evaporation is computed from temperature and solar radiation with the formula of <b>Oudin et al. (2005)</b> and multiplied by monthly coefficients from 28 evaporation pans. At left-out stations the estimate differs on average by 5 % for precipitation and 7 % for evaporation (May–September). Both values can be overwritten.</>]],
  [['Volba výšky hráze', 'Choosing the dam height'], [
    <>Zátopa pro nejvyšší hráz, která se do osy vejde, dá jednou čárou ploch a objemů i nádrže všech nižších hrází. Těleso se spočte pro každou výšku zvlášť. <b>Voda na 1 m³ hráze</b> je objem nádrže dělený objemem hráze: kde klesá, přináší další metr na stavbu méně vody než dosavadní průměr. Rozsah končí tam, kde by koruna nesahala do svahů nebo by voda přetekla mimo hráz.</>,
    <>The flood behind the highest dam that fits the axis gives, in a single area–volume curve, the reservoirs of all lower dams too. The dam body is computed for each height separately. <b>Water per 1 m³ of dam</b> is the reservoir volume divided by the dam volume: where it falls, a further metre brings less water for the structure than the average so far. The range ends where the crest would no longer reach the slopes or the water would spill around the dam.</>]],
  [['Silnice a železnice v zátopě', 'Roads and railways in the reservoir'], [
    <>Sčítá se délka silnic I.–III. třídy a železnic ZABAGED, kde terén leží pod hladinou. DMR nevidí mostovku, proto se <b>most</b> počítá jako suchý, když terén u obou jeho konců leží nad hladinou; tunel se nepočítá. Délka přeložek z toho neplyne.</>,
    <>The length of ZABAGED class I–III roads and railways is summed where the terrain lies below the water level. The DEM does not show bridge decks, so a <b>bridge</b> counts as dry when the terrain at both its ends lies above the water; tunnels are not counted. The length of relocated roads does not follow from this.</>]],
  [['Zasažené budovy', 'Affected buildings'], [
    <>Budova je zasažená, když voda zasáhne kteroukoli buňku jejího půdorysu (u malých budov těžiště); maximální hloubka a čas prvního zaplavení se berou z těchto buněk. Obyvatelé = byty v obytných budovách × 2,3. Budovy RÚIAN se stahují jen pro <b>dlaždice 1 × 1 km, které voda skutečně zasahuje</b> (ne celou obálku zátopy), nejvýš čtyři souběžně, každý dotaz s časovým limitem 30 s a třemi opakováními; nedostupné dlaždice se ohlásí a výsledek se zobrazí i bez nich. Stažené dlaždice zůstávají v paměti, jiná hladina se jen přepočítá. Při protržení se dlaždice dotahují průběžně podle rozlivu vlny, každá jen jednou, a doplní se druh a název objektu ze ZABAGED (významné objekty). Budovy se kreslí na canvas.</>,
    <>A building is affected when water reaches any cell of its footprint (the centroid for small buildings); the maximum depth and time of first flooding come from those cells. Residents = dwellings in residential buildings × 2.3. RÚIAN buildings are fetched only for the <b>1 × 1 km tiles actually touched by water</b> (not the whole flood envelope), at most four at a time, each request with a 30 s timeout and three retries; unavailable tiles are reported and the result is shown without them. Fetched tiles stay in memory, so another level only recomputes. In a dam break, tiles are fetched progressively as the wave spreads, each only once, and the object type and name are added from ZABAGED (important objects). Buildings are drawn on a canvas.</>]],
  [['Průlom hráze', 'Dam breach'], [
    <>Šířka a doba vzniku průlomu podle <b>Froehlicha (2008)</b>; kontrola kulminace regresemi Froehlich 1995, MacDonald &amp; Langridge-Monopolis 1984, USBR 1988 a Webby 1996; průlom je lichoběžník, který se během této doby otevírá, a výtok z nádrže počítá 2D model. U existující hráze se průlom prořízne <b>celým tělesem</b> zachyceným v DMR (koruna i oba líce až k patě), ne jen osou, a jeho střed leží v místě, kde hráz přetíná údolí. Ve 3D je průlom vidět tak, jak je otevřený v čase přehrávače; při okamžitém porušení zmizí celá hráz.</>,
    <>Breach width and formation time after <b>Froehlich (2008)</b>; the peak is checked against the regressions of Froehlich 1995, MacDonald &amp; Langridge-Monopolis 1984, USBR 1988 and Webby 1996; the breach is a trapezoid that opens over this time and the outflow is computed by the 2D model. For an existing dam the breach cuts through the <b>whole dam body</b> captured in the DEM (the crest and both faces down to the toe), not just the axis, and is centred where the dam crosses the valley. The 3D view shows the breach as far open as it is at the time set in the player; in an instant failure the whole dam disappears.</>]],
  [['Šíření vlny', 'Wave propagation'], [
    <>2D model mělké vody ve formulaci <b>local-inertial</b> (Bates et al. 2010; de Almeida et al. 2012, LISFLOOD-FP) přímo na rastru DMR, s Manningovým odporem; výsledkem je okamžitá a maximální hloubka a čas příchodu vlny. Dosah určuje jen to, kam až se vlna ukazuje: na mezi ji nic nezadrží. Počítá se i skrytý pás 2–3 km za ní a z něj voda odtéká dál rovnoměrným proudem ve sklonu údolí; stejně odtéká přes státní hranici, kde výšková data končí.</>,
    <>A 2D shallow-water model in the <b>local-inertial</b> formulation (Bates et al. 2010; de Almeida et al. 2012, LISFLOOD-FP) directly on the DEM raster with Manning friction; it yields the current and maximum depth and the wave arrival time. The reach only sets how far the wave is shown: nothing holds it back at the limit. A hidden strip of 2–3 km beyond it is computed too, and from there the water flows on as uniform flow at the slope of the valley; it leaves the same way across the state border, where the elevation data end.</>]],
  [['Kulminace a rychlost', 'Peak and velocity'], [
    <>Řešič za běhu ukládá v každé buňce obálky: max. hloubku a <b>čas kulminace</b> (nejvyšší stav, po němž hladina klesá), max. rychlost se směrem, max. součin h·v a dobu zaplavení nad 10 cm. Rychlost v buňce je průměr toků na hranách dělený hloubkou (pro h &gt; 5 cm). Local-inertial vynechává advekční člen, a proto v nadkritickém proudění (strmá údolí, blízko průlomu) rychlost čela vlny jen odhaduje (Neal et al. 2012; Cozzolino et al. 2019); max. hloubky a rozliv jsou spolehlivější než časy příchodu.</>,
    <>During the run the solver stores per-cell envelopes: max. depth and the <b>time of peak</b> (the highest level, after which the water recedes), max. velocity with direction, max. product h·v and the duration of flooding above 10 cm. The cell velocity is the mean of the edge fluxes divided by the depth (for h &gt; 5 cm). Local-inertial omits the advection term, so in supercritical flow (steep valleys, near the breach) the wave-front speed is only an estimate (Neal et al. 2012; Cozzolino et al. 2019); max. depths and extent are more reliable than arrival times.</>]],
  [['Mapa ohrožení', 'Hazard map'], [
    <>Třídy <b>H1–H6</b> podle AIDR Guideline 7-3 (2017) z obálek hloubky, rychlosti a h·v (meze 0,3 / 0,6 / 1,0 / 4,0 m²/s, hloubky 0,3 / 0,5 / 1,2 / 2,0 / 4,0 m, rychlosti 2 a 4 m/s). V sondě se uvádí i <b>intenzita povodně</b> IP podle české metodiky map povodňového nebezpečí (VÚV TGM 2023): IP = h pro v ≤ 1 m/s, jinak h·v.</>,
    <>Classes <b>H1–H6</b> after AIDR Guideline 7-3 (2017) from the depth, velocity and h·v envelopes (limits 0.3 / 0.6 / 1.0 / 4.0 m²/s, depths 0.3 / 0.5 / 1.2 / 2.0 / 4.0 m, velocities 2 and 4 m/s). The probe also shows the <b>flood intensity</b> IP of the Czech flood hazard mapping methodology (VÚV TGM 2023): IP = h for v ≤ 1 m/s, otherwise h·v.</>]],
  [['Doprava', 'Transport'], [
    <>Silnice I.–III. třídy a železnice ZABAGED se dotahují po dlaždicích podle zaplaveného území; úsek je přerušen, když hloubka překročí 0,3 m (mez bezpečnosti vozidel, H1). Sleduje se čas přerušení, délka zaplaveného úseku a max. hloubka.</>,
    <>Class I–III roads and railways from ZABAGED are fetched in tiles following the flooded area; a section is cut when the depth exceeds 0.3 m (vehicle safety limit, H1). The cut time, flooded length and max. depth are tracked.</>]],
  [['Pásmo nejistoty', 'Uncertainty band'], [
    <>Dvě další simulace s mezními parametry: šířka průlomu ×10<sup>±1/3</sup>, doba vzniku ×10<sup>∓2/3</sup> (pásma predikce Froehlichových regresí, Wahl 2004) a Manningův součinitel 0,035 / 0,065 místo 0,045. U náhlého protržení se mění jen drsnost. Výsledkem je rozpětí výtoku, rozlivu, počtu budov a časů příchodu, nikoli pravděpodobnost.</>,
    <>Two more simulations with limiting parameters: breach width ×10<sup>±1/3</sup>, formation time ×10<sup>∓2/3</sup> (prediction bands of the Froehlich regressions, Wahl 2004) and a Manning coefficient of 0.035 / 0.065 instead of 0.045. For an instant failure only the roughness changes. The result is a range of outflow, extent, building counts and arrival times, not a probability.</>]],
  [['Scénář a odkaz', 'Scenario and link'], [
    <>Hráz (id nádrže A05 nebo body osy ve WGS84), parametry, hladina, připnuté body a příznak simulace se ukládají do části adresy za #. Odkaz po otevření scénář sám přepočítá; totéž lze uložit a načíst jako JSON. Jazyk rozhraní lze předat parametrem <code>?lang=en</code>.</>,
    <>The dam (A05 reservoir id or axis points in WGS84), parameters, level, pinned points and the simulation flag are stored in the part of the address after #. Opening the link recomputes the scenario; the same can be saved and loaded as JSON. The interface language can be set with <code>?lang=en</code>.</>]],
  [['Data v prohlížeči', 'Data in the browser'], [
    <>Vše běží v prohlížeči (Web Worker), bez serveru. Výškové dlaždice se ukládají na disk komprimované (výšky v mm, odchylka od sousedů, deflate, asi 3× menší) s omezením velikosti a vyřazováním nejdéle nepoužitých. Dotazy na služby ČÚZK mají časový limit a opakují se s prodlevou, takže zaseklé spojení nezastaví výpočet.</>,
    <>Everything runs in the browser (Web Worker), without a server. Elevation tiles are stored on disk compressed (heights in mm, difference from neighbours, deflate, about 3× smaller) with a size limit and least-recently-used eviction. Requests to ČÚZK services have a timeout and are retried with a delay, so a stalled connection does not block the computation.</>]],
];

/** Dvojice [česky, anglicky] v jazyce rozhraní; text stejný v obou jazycích zůstane. */
const L2 = (x) => (Array.isArray(x) ? tr(x[0], x[1]) : x);

export function About() {
  const open = useApp((s) => s.about);
  useApp((s) => s.lang);
  const [tab, setTab] = useState('src');
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const close = () => store.set({ about: false });
  return (
    <dialog ref={ref} className="about" onClose={close} onClick={(e) => { if (e.target === ref.current) close(); }}>
      <header>
        <h2>{tr('Přehrady ČR', 'Czech Dams')}</h2>
        <button className="ghost x" onClick={close} aria-label={tr('Zavřít', 'Close')}>✕</button>
      </header>
      <p>
        {tr(<>Interaktivní model hypotetických i existujících přehrad v České republice: zátopa a objem nádrže,
          rozměry a hmotnost navržené hráze, zasažené budovy, přítoky a doba plnění, protržení hráze a šíření povodňové vlny, na mapě i ve 3D. Slouží
          k vizualizaci a výuce – <b>není projekčním podkladem</b> a výsledky mají nejistotu danou daty i modely.</>,
        <>An interactive model of hypothetical and existing dams in the Czech Republic: flood extent and reservoir volume,
          dimensions and mass of a designed dam, affected buildings, tributaries and filling time, dam failure and flood-wave propagation, on the map and in 3D. It is meant for
          visualisation and teaching – <b>it is not a basis for design</b> and the results carry the uncertainty of the data and models.</>)}
      </p>
      <div className="tabs">
        {[['src', tr('Zdroje dat', 'Data sources')], ['alg', tr('Algoritmy', 'Algorithms')], ['lit', tr('Literatura', 'References')], ['lic', tr('Autor a licence', 'Author and licence')]].map(([k, t]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      <div className="about-body">
        {tab === 'src' && SOURCES.map(([g, rows]) => (
          <section key={g[0]}>
            <h3>{L2(g)}</h3>
            <ul className="src-list">
              {rows.map(([name, use, lic, url, cite], i) => (
                <li key={i}><A href={url}>{L2(name)}</A><div className="hint">{L2(use)} · <i>{L2(lic)}</i></div>
                  <div className="cite">{L2(cite)} {tr('Dostupné z:', 'Available at:')} <A href={url}>{url}</A></div></li>
              ))}
            </ul>
          </section>
        ))}
        {tab === 'src' && <p className="hint">{tr('Data ČHMÚ (bez CORS), DIBAVOD, výřezy ZABAGED a parametry dna pro existující nádrže jsou předpřipravena v aplikaci; ostatní se stahují přímo ze služeb ČÚZK podle potřeby.', 'ČHMÚ data (no CORS), DIBAVOD, ZABAGED extracts and bed parameters of existing reservoirs are bundled with the application; everything else is fetched from ČÚZK services on demand.')}</p>}
        {tab === 'alg' && (
          <dl className="algos">
            {ALGOS.map(([t, d]) => <div key={t[0]}><dt>{L2(t)}</dt><dd>{L2(d)}</dd></div>)}
          </dl>
        )}
        {tab === 'alg' && <p className="hint">{tr('Podrobná rešerše, literatura a ověření na existujících nádržích jsou v ', 'A detailed review, references and validation on existing reservoirs are in the ')}<A href="https://github.com/richardLipka/prehrady/tree/main/docs">{tr('dokumentaci projektu', 'project documentation')}</A>{tr('.', ' (in Czech).')}</p>}
        {tab === 'lit' && LITERATURE.map(([g, rows]) => (
          <section key={g[0]}>
            <h3>{L2(g)}</h3>
            <ol className="lit-list">
              {rows.map(([au, title, src, link], i) => (
                <li key={i}>{L2(au)}: <i>{L2(title)}</i>. {L2(src)}.{link && <> <A href={refUrl(link)}>{/^https?:/.test(link) ? tr('odkaz', 'link') : `doi:${link}`}</A></>}</li>
              ))}
            </ol>
          </section>
        ))}
        {tab === 'lic' && (
          <>
            <p><b>{tr('Autor', 'Author')}:</b> <A href="https://home.zcu.cz/~lipka/">Richard Lipka</A><br />
              {tr('Katedra informatiky a výpočetní techniky, Fakulta aplikovaných věd, Západočeská univerzita v Plzni', 'Department of Computer Science and Engineering, Faculty of Applied Sciences, University of West Bohemia in Pilsen')}</p>
            <p><b>{tr('Licence', 'Licence')}:</b> {tr('zdrojový kód je šířen pod ', 'the source code is distributed under the ')}<A href={`${BASE}LICENSE.txt`}>{tr('licencí MIT', 'MIT licence')}</A>. {tr('Zdrojový kód', 'Source code')}: <A href="https://github.com/richardLipka/prehrady">github.com/richardLipka/prehrady</A>.</p>
            <p><b>{tr('Citace aplikace', 'How to cite')}:</b> <span className="cite">Lipka, R. (2026): {tr('Přehrady ČR – zátopa, plnění a protržení hráze', 'Czech Dams – flooding, filling and failure of dams')} [software]. {tr('Západočeská univerzita v Plzni. Dostupné z:', 'University of West Bohemia in Pilsen. Available at:')} <A href="https://richardlipka.github.io/prehrady/">https://richardlipka.github.io/prehrady/</A></span></p>
            <p><b>Data</b> {tr('podléhají licencím svých poskytovatelů (viz Zdroje dat); při dalším užití uveďte zdroj, např. „© ČÚZK, ČHMÚ, VÚV TGM (DIBAVOD)“.', 'are subject to the licences of their providers (see Data sources); when reusing them, credit the source, e.g. “© ČÚZK, ČHMÚ, VÚV TGM (DIBAVOD)”.')}</p>
            <p><b>{tr('Knihovny', 'Libraries')}:</b> <A href="https://leafletjs.com/">Leaflet</A> (BSD-2), <A href="https://threejs.org/">three.js</A> (MIT), <A href="https://react.dev/">React</A> (MIT), <A href="https://proj4js.org/">proj4js</A> (MIT), <A href="https://vite.dev/">Vite</A> (MIT).</p>
            <div className="logos big">
              <A href="https://www.kiv.zcu.cz/"><span className="logo-kiv"><img src={`${BASE}img/kiv-logo.svg`} alt="FAV" /><img src={`${BASE}img/kiv-department.svg`} alt={tr('Katedra informatiky a výpočetní techniky', 'Department of Computer Science and Engineering')} /></span></A>
              <A href="https://fav.zcu.cz/"><img src={`${BASE}img/fav-logo.svg`} alt={tr('Fakulta aplikovaných věd ZČU', 'Faculty of Applied Sciences, University of West Bohemia')} /></A>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
