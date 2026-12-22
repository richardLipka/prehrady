# Rešerše: data, algoritmy a literatura pro modelování hypotetických přehrad v ČR

Stav k 20. 12. 2026. Všechny uvedené webové služby byly v tento den ověřeny dotazem (HTTP 200,
u služeb pro prohlížeč i hlavička CORS).

---

## 1. Výškopis (DMR)

| Zdroj | Rozlišení / přesnost | Přístup | Pro prohlížeč |
|---|---|---|---|
| **ČÚZK DMR 5G** (digitální model reliéfu 5. generace, LLS 2009–2013, aktualizace) | grid 2 m z TIN; střední chyba výšky ~0,18 m v odkrytém a ~0,3 m v zalesněném terénu | ArcGIS ImageServer `https://ags.cuzk.gov.cz/arcgis2/rest/services/dmr5g/ImageServer`; ATOM soubory LAZ po mapových listech SM5 | **ano** – `exportImage` vrací surová Float32 data (`format=bsq`), CORS povolen, max. 15000 × 4100 px na dotaz |
| **ČÚZK DMR 4G** | grid 5 × 5 m; ~0,3 m / ~1 m (les) | `…/arcgis2/rest/services/dmr4g/ImageServer` | **ano** (totéž) |
| ČÚZK DMP 1G (povrch vč. budov a vegetace) | 2 m | `…/arcgis2/rest/services/dmp1g/ImageServer` | ano – vhodné pro vizualizaci, ne pro zátopu |
| Copernicus DEM GLO-30 | 30 m, DSM (vč. vegetace) | AWS Open Data, COG `copernicus-dem-30m.s3.amazonaws.com` | ano (CORS u S3 nutno ověřit pro Range požadavky) |
| AWS Terrain Tiles (Terrarium PNG) | proměnné, v ČR ~30 m (SRTM/GMTED) | `s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`, CORS `*` | ano – rychlý náhled, pro výpočet objemů hrubé |

**Doporučení:** výpočet zátopy z **DMR 4G (5 m)**, pro malé nádrže DMR 5G (2 m); oba lze stahovat
**přímo z prohlížeče po dlaždicích** jen pro řešené území – žádná lokální kopie celé ČR (stovky GB) není potřeba.

**Omezení DMR pro nádrže:**
- Laserové skenování neproniká vodou → existující nádrže, rybníky i koryta větších řek mají v DMR
  **vodní hladinu z doby snímkování**, ne dno. Objem pod touto hladinou (stálé nadržení existujících
  nádrží, koryto řeky) DMR nezachytí. Pro hypotetické přehrady na menších tocích je chyba malá
  (koryto je zlomek zátopy), na velkých řekách nutno doplnit batymetrii koryta (např. lichoběžníkový
  profil z šířky toku ZABAGED).
- Mosty a propustky jsou v DMR odstraněny (terén pod nimi), náspy silnic a železnic zůstávají –
  v 2D modelu vlny se proto chovají jako hráze (realisticky, dokud nejsou přelity).

## 2. Vodstvo, povodí a hydrologie

| Data | Obsah | Přístup |
|---|---|---|
| **DIBAVOD** (VÚV TGM) | A01/A02 vodní toky (síť s ID toků), A05 vodní nádrže + **tabulka 186 velkých nádrží s kótami, objemy, plochami a výškou hráze**, A07/A08 povodí IV./III. řádu, A11 povodí vodoměrných stanic, D03 záplavová území Q100, E04 vodoměrné stanice, I01 jezy | ZIP/SHP `https://www.dibavod.cz/data/download/dib_*.zip` (staženo do `data/raw/dibavod`) |
| **ČHMÚ – otevřená data hydrologie** | metadata ~830 vodoměrných stanic (souřadnice, plocha povodí), **denní průtoky od roku 1919** (`historical/data/daily/H_<stanice>_DQ_<rok>.json`), **M-denní průtoky a Qa** za 1991–2020 (`characteristic/…/CHAR_MDQ_*.json`), N-leté kulminace (`annual_peakflow`), měrné křivky, **Qa pro všechny vodní útvary** (`product/data/characteristic/vodni_utvary_Qa_1991-2020_*.json`) | `https://opendata.chmi.cz/hydrology/` – **bez CORS** → předpřipraveno (`tools/prepare_data.py`) nebo proxy ve `vite.config.js` |
| **ČHMÚ – otevřená data klimatologie** | měsíční srážky (SRA) a teploty (T) stanic, **denní výpar z výparoměrů** (VY, 55 stanic) | `https://opendata.chmi.cz/meteorology/climate/historical_csv/` → normály 1991–2020 v `public/data/klima.json` (`tools/prepare_klima.py`) |
| **ČHMÚ – rozvodnice** (`watersheds.gpkg`, 700 MB) | povodí 1.–4. řádu a „4. řádu plus“ (rozdělená i u hrází VD a vodoměrných stanic) s **kumulativní plochou povodí `asum_km2` a odkazem na recipienta** | `…/hydrology/product/data/gis_layer/watersheds.gpkg` (EPSG:32633) → dlaždice 20 km v `public/data/povodi` |
| ZABAGED – vodstvo | vodní toky (s CHP), vodní plochy, **přehradní hráze a jezy** (osa), břehové čáry | ArcGIS REST s CORS (viz kap. 3) |
| **Mapa vodní sítě ČÚZK** (ZABAGED, WMS) | vodní toky (vrstva 50) a vodní plochy (12) jako obraz pro podklad mapy; kreslí se až od ~1 : 190 000 (zoom 11). DATA250 (vrstvy 8, 18–20) od 1 : 380 000. | `https://ags.cuzk.gov.cz/arcgis/services/ZABAGED_POLOHOPIS/MapServer/WMSServer` – v aplikaci jako překryvná vrstva „Vodní síť ZABAGED“ |
| HEIS VÚV – WMS | záplavová území Q5–Q500, aktivní zóny, útvary povrchových vod (ne celá síť toků) | `https://heis.vuv.cz/data/webmap/wms.dll` (vrstvy `isvs_*`) |
| Generel LAPV (MZe) | lokality chráněné pro akumulaci povrchových vod (65 lokalit; aktualizace 2020 přidala 21) | **není publikován jako strojově čitelná geodata** – jen PDF (MZe, VÚV HEIS). Lze digitalizovat ručně jako seznam kandidátních profilů. |

**Přítoky do nádrže (síť DIBAVOD A02).** Veřejná mapa ČÚZK je jen obraz bez topologie a
od měřítka 1 : 190 000, na přehled celého povodí nestačí. Pro seznam toků se proto používá
**DIBAVOD A02 „Vodní tok – jemné úseky“** (250 tis. úseků, 111 tis. km, S-JTSK): každý úsek má
`UTOKJN_ID` = následující úsek po proudu a `TOK_ID` (název a recipient z A01 CEVT).
Postup (`src/core/riverNet.js`):
1. úsek, který osa hráze kříží (při více tocích ten s největším povodím);
2. všechny úseky proti proudu (BFS po obrácené topologii, ~ms);
3. plocha povodí po úsecích: plocha povodí IV. řádu (A07) rozdělená mezi jeho úseky podle
   délky a sečtená proti proudu – u Opavy nad Novými Heřminovy 239,1 km² proti 233,4 km² ČHMÚ;
4. strom přítoků (tok → kam ústí) s délkou v povodí, plochou v ústí, podílem na celku a
   Qa z odtoku vodních útvarů (viz níže); Strahlerův řád pro šířku čar;
5. vodoměrné stanice ČHMÚ ležící na tocích povodí (do 250 m, při shodě jména toku 600 m) –
   nabídnou se pro plnění.
Plocha z A07 pokrývá jen území ČR; u toků přitékajících ze zahraničí je třeba vzít plochu ČHMÚ.

**Odhad průtoku v profilu hráze.** Profil obvykle není stanicí. Standardní postup (ČSN 75 1400,
hydrologická analogie) se používá jen se stanicí, která tok nádrže opravdu měří:
1. plocha povodí k profilu `A` z rozvodnic ČHMÚ („4. řád plus“: `asum − a + f·a`);
2. stanice v povodí nádrže nebo na témže toku pod hrází, plocha povodí nejvýš 3× větší nebo menší
   (nejbližší stanice na cizím toku se nepoužije);
3. přenos Qa, M-denních průtoků i celé denní řady přes specifický odtok `q = Q/A`;
4. když taková stanice není, Qa je **součet odtoku toků nad hrází** a simulace z denní řady se nenabízí.

**Odtok toků** (`tools/prepare-odtok.mjs` → `public/data/toky/odtok.bin`): ČHMÚ udává Qa a plochu povodí pro
1 044 vodních útvarů (`vodni_utvary_Qa_1991-2020_tekouci.json`), 1 020 z nich jde přiřadit k rozvodnicím. Rozdíl proti
útvarům výš po toku dá odtok z vlastního území útvaru a ten dostanou všechny jeho úseky v síti DIBAVOD.
Ve 42 útvarech rozdíl nevychází jako přirozený odtok (0,8–45 l/s/km²), třeba kvůli odběrům a převodům vody;
tam platí průměr celého povodí útvaru omezený na tyto meze a zbytek se odečte nebo přičte bodově. Součet proti proudu pak dává Qa každého přítoku i profilu hráze.

| Porovnání s měřeným Qa 525 stanic | medián odchylky | 90 % do |
|---|---|---|
| součet toků | 4 % | 42 % |
| součet toků, povodí do 50 km² | 19 % | 97 % |
| dřívější nejbližší podobná stanice | 18 % | 115 % |

Porovnání není zcela nezávislé, ČHMÚ odvozuje Qa útvarů i z těchto stanic. U 38 nádrží bez vhodné stanice se součet
liší od Qa uvedeného u nádrže v mediánu o 30 %. Největší chyby jsou u náhonů a potoků s převodem vody.
Q330 a Q355 útvary nemají; bez stanice se odhadují jako 23,5 % a 15,6 % Qa (medián 588 stanic, mezi toky
se liší i několikanásobně), proto jde MZP přepsat.

**Plocha povodí malého toku:** rozvodnice ČHMÚ dávají plochu pro řeku, která dílčím povodím protéká. Leží-li
hráz na potoku, jehož celé povodí je uvnitř, bere se plocha ze sítě toků.

**Minimální zůstatkový průtok** (MZP) při plnění: nařízení vlády č. 401/2015 Sb. – podle Q355
(Q330, (Q330+Q355)/2, Q340, (Q340+Q355)/2).

### Srážky a výpar z hladiny

| Zdroj | Co nabízí | Závěr |
|---|---|---|
| **ČHMÚ, stanice** | přímá měření srážek, teplot i výparu, stejné období jako Qa (1991–2020), otevřená data | **použito** |
| VÚV TGM, stanice Hlasivo u Tábora | výpar z vodní plochy 20 m² od roku 1957, květen–říjen; regresní vztahy | jen jedno místo, volně stažitelnou řadu jsme nenašli |
| Melišová et al. (2021) | modely výparu pro nádrže ČR; květen–říjen u 24 stanic 459–760 mm | potřebují vlhkost, záření a vítr; slouží jako srovnání |
| CHELSA, WorldClim | mřížka 1 km | modelové hodnoty, velké soubory; stanice jsou v ČR dost husté |
| ERA5-Land, Open-Meteo | mřížka asi 10 km, dotaz za běhu | v horách příliš hrubé a závislé na cizí službě |

**Srážky:** normály 708 stanic s aspoň 20 lety měření. Pro místo nádrže se vezme 10 nejbližších, váha
klesá se čtvercem vzdálenosti, a místní přímkou se přepočtou na nadmořskou výšku hladiny. Sklon se přitahuje
k obvyklým 7 % na 100 m, aby několik stanic v podobné výšce nedalo nesmysl. Když se stanice z výpočtu
vynechá, odhad se od ní liší v průměru o 5 % (90 % stanic do 11 %, nejvíc 33 %).

**Výpar:** výparoměry s dost dlouhou řadou má jen 28 stanic a měří se od dubna do října. Proto se výpar
počítá z teploty vzduchu a záření nad atmosférou (Oudin et al. 2005): `E = Re/2,45 · (T + 5)/100` [mm/den],
a násobí se měsíčním koeficientem, mediánem poměru k měření: IV 0,97, V 0,84, VI 0,80, VII 0,84, VIII 0,92,
IX 0,98, X 1,06. V zimě se neměří; vzorec tam dává jen 30–65 mm za pět měsíců a nechává se bez úpravy. Úhrn
za květen až září se liší od měření v průměru o 7 %; nejvíc v Praze-Karlově (+35 %, stanice
uprostřed města) a v Peci pod Sněžkou (+25 %).
Výsledek: asi 620 mm za rok na jihu Moravy, 540–560 mm ve středních polohách, 440–480 mm na horách.

**Omezení:** výparoměr je malá nádoba. Velká hluboká nádrž se na jaře ohřívá pomaleji a na podzim déle
vydává teplo, větru vystavená hladina může vypařit víc. Přepočet z výparoměru na nádrž se proto nedělá
a hodnoty jdou v aplikaci přepsat. Srážkoměr naopak při větru a sněžení zachytí o něco méně.

## 3. Zástavba, obce, obyvatelé

| Data | Obsah | Přístup |
|---|---|---|
| **RÚIAN** (ČÚZK) | **stavební objekty jako polygony** s kódem využití (rodinný dům, bytový dům, …), počtem bytů, podlaží; adresní místa; hranice obcí, katastrů, ZSJ | ArcGIS REST `https://ags.cuzk.gov.cz/arcgis/rest/services/RUIAN/MapServer` (vrstvy 1, 3, 12…), dotaz podle obálky, výstup GeoJSON, **CORS povolen** |
| **ZABAGED polohopis** | budovy (plochy), **definiční body částí obcí s počtem obyvatel**, silnice, železnice, využití území (les, orná, louky – vhodné pro Manningovo n), chráněná území | `https://ags.cuzk.gov.cz/arcgis/rest/services/ZABAGED_POLOHOPIS/MapServer`, **CORS povolen** |
| ČÚZK RÚIAN – SHP celostátně | hranice všech územních prvků (250 MB) | `https://services.cuzk.gov.cz/shp/stat/epsg-5514/1.zip` – nepotřebné, služba stačí |
| ČSÚ, SLDB 2021 | počty obyvatel a průměrná obsazenost bytu | ČSÚ (pro koeficient osob/byt) |
| OSM (Overpass API) | budovy, využití území | alternativa mimo ČR (příhraniční údolí) |

**Odhad zasažených obyvatel:** Σ bytů zasažených obytných budov (RÚIAN `pocetbytu`, rodinný dům = 1)
× průměrná obsazenost bytu (parametr, výchozí 2,3). Alternativně podíl budov v části obce
× `poc_obyv` z ZABAGED.

**Budova v zátopě:** voda zasáhne kteroukoli buňku půdorysu (u malých budov těžiště nebo první
vrchol); hloubka a čas prvního zaplavení jsou maximum, resp. minimum přes tyto buňky.

**Stahování budov (implementace).** Služba RÚIAN vrací nejvýš 2 000 prvků na stránku. Jediný
dotaz na obálku zátopy by u údolí s městem znamenal desítky tisíc budov, většinou mimo vodu
(nádrž na Berounce pod Berounem: obálka 33 × 17 km, 33 968 budov, 17 stránek za sebou).
Proto se stahují jen **dlaždice 1 × 1 km, ve kterých je aspoň jedna zaplavená buňka**
(126 dlaždic, 8 526 zasažených budov za 6 s), nejvýš 4 souběžně, s odstraněním duplicit podle
kódu stavebního objektu. Každá stránka má **časový limit 30 s** a tři opakování s prodlevou;
nedostupné dlaždice se ohlásí a výsledek se zobrazí bez nich. Stažené dlaždice zůstávají
v paměti (jiná hladina = jen přepočet), nová hráz rozpracované dotazy zruší. Při protržení se
dlaždice dotahují průběžně podle rozlivu vlny (každá jen jednou), geometrie obce se stahuje
jen jednou pro celou simulaci. Tisíce budov se kreslí na canvas (ne jako SVG prvky).

**Silnice a železnice v zátopě.** S budovami se pro obálku zátopy stáhnou linie ZABAGED: silnice
I.–III. třídy (vrstva 79), železniční tratě (75), mosty (73) a tunely (74). Linie se vzorkují po
polovině buňky a sečte se délka, kde je terén pod hladinou (`floodedLines` v `lineTracker.js`).
DMR zachycuje terén pod mostem, ne mostovku, takže by se každý most přes nádrž hlásil jako
zatopený. Úsek na mostě se proto počítá jako suchý, když terén **u obou konců mostu** leží nad
hladinou; tunel se nepočítá nikdy. Úseky kratší než 20 m a dvě buňky jsou pod přesností dat
a vynechají se. Kontrola na Orlíku při 351,2 m n. m.: přes nádrž a její zátoky vede 62 mostů
(i Žďákovský) a nezbyl žádný falešný úsek delší než 26 m. Délka přeložek z výsledku neplyne,
místní a polní cesty se nesledují.

## 4. Algoritmy

### 4.1 Zátopa za hrází, čára zatopených ploch a objemů (H–A–V)

**Problém:** daná osa hráze a kóta koruny → které buňky DMR jsou pod hladinou a zároveň
**hydraulicky spojeny** s nádrží (nesmí se zaplavit sníženiny za hřebenem ani území pod hrází).

**Zvolená metoda – „minimax priority-flood“.** Odvozeno z rodiny algoritmů pro vyplňování
bezodtokých sníženin (Soille & Gratin 1994; Planchon & Darboux 2002; Wang & Liu 2006;
**Barnes, Lehman & Mulla 2014 – Priority-Flood**). Hráz se rasterizuje (supercover,
Amanatides & Woo 1987) jako nepropustná bariéra, ze semínka nad hrází se šíří prioritní fronta
s klíčem

    L(soused) = max(z(soused), L(aktuální))

což je nejnižší hladina, při které je buňka spojena se semínkem (minimax cesta). Protože fronta
vydává buňky v neklesajícím pořadí L, jediný průchod O(N log N) dá:

- zátopu pro **libovolnou** hladinu: `{c : L(c) ≤ h}` – posuvník hladiny v UI je okamžitý;
- **celou čáru H–A–V** prefixovými součty: `A(h) = n(h)·a`, `V(h) = (n(h)·h − Σz)·a`.
  Uzly jsou po 0,25 m; kde plocha v kroku vzroste o víc než 1 %, krok se půlí až na 1 cm.
  Vodní plocha existující nádrže je totiž v DMR rovina a celá přibude v jediném centimetru –
  přímka mezi uzly po 0,25 m by plochu i objem kolem hladiny zkreslila;
- **přelivnou úroveň**: první L, při které fronta dosáhne terénu níže než pata hráze
  (obtékání hráze, nezavázaný konec, sedlo do sousedního údolí) → maximální využitelná hladina,
  místo přelivu a zpětným průchodem cesty vody i sedlo, přes které voda odtéká;
- **dotyk okraje výpočetní oblasti** → oblast se automaticky zvětší (načtou se další dlaždice).

Strana nádrže se určí automaticky: na straně pod hrází voda „uteče“ pod úroveň paty téměř
okamžitě, na straně nádrže až při vysoké hladině.

Validace (`npm run validate`, DIBAVOD A05, plochy a objemy mezi kótami zásobního a
ovladatelného retenčního prostoru, DMR 4G 5 m):

| nádrž | plocha (DMR / oficiální) | objem mezi kótami (DMR / oficiální) |
|---|---|---|
| Hracholusky | 383,7 / 392 ha (−2,1 %); 400,2 / 410,4 ha (−2,5 %) | 2,35 / 2,41 mil. m³ (−2,4 %) |
| Les Království | 74,8 / 77,2 ha (−3,2 %) | 4,54 / 4,52 mil. m³ (+0,5 %) |
| Hamry | 63,0 / 65,7 ha (−4,2 %) | 1,13 / 1,16 mil. m³ (−2,0 %) |
| Pastviny | 69,3 / 81 ha (−14,5 %) | 1,30 / 1,25 mil. m³ (+3,7 %) |
| Chřibská | 13,1 / 13,1 ha (−0,4 %) | 0,208 / 0,220 mil. m³ (−5,4 %) |

U Žlutic, Lučiny a Římova validace selhala na tom, že DMR obsahuje bezpečnostní přeliv
(voda nad jeho přelivnou hranou fyzikálně odtéká), případně ZABAGED vrátil jinou linii než hráz.
Analytický test (údolí `z = z0 + 0.01·y + 0.1·|x|`, `A = 1000 d²`, `V = 1000 d³/3`) vychází s chybou < 3 %.

**Nezávislé ověření** na všech 141 existujících nádržích (`tools/verify-level.mjs`, docs/06, kap. 7),
hladiny: kóty A05, hladina při skenování, maximum a střed rozsahu:

| kontrola | výsledek |
|---|---|
| zátopa prostým šířením po buňkách ze semínka proti priority-floodu | plocha i objem shodné (0,000 %) |
| objem z čáry H–A–V proti přímému součtu hloubek přes buňky | medián 0 %, nejvýš 0,05 % |
| plocha z čáry (mezi uzly interpolovaná) proti přímému součtu | medián 0,01 %, nejvýš 0,5 % |
| čára roste s hladinou | 141 ze 141 |
| okraj na mřížce 2 m (kap. 4.4) proti síti 5 m, 9 nádrží | objem do 1 %, plocha většinou do 0,7 % |

**Alternativy, které nebyly zvoleny:**
- prosté prahování `z < h` + souvislá komponenta (flood fill) – nutno opakovat pro každou hladinu;
- výpočet z vrstevnic (planimetrování ploch mezi vrstevnicemi, lichoběžníkové/kuželové pravidlo
  objemu) – klasická metoda projekce nádrží (ČSN 75 2410), s DMR zbytečně hrubá;
- TIN (Delaunay) a přesné řezy trojúhelníků – přesnější pro malé nádrže, výrazně složitější.

### 4.2 Plnění nádrže

Denní bilance `dV/dt = Q_přítok·(1 − A/A_profil) − Q_odtok + (P − E)·A`, přítok = denní řada stanice na toku
×(A_profil/A_stanice), odtok = MZP, A = plocha hladiny, P a E = srážky a výpar z hladiny po měsících (oddíl 2).
Člen `A/A_profil` odečítá odtok z půdy, která je teď pod hladinou: přenesený přítok ho obsahuje, a bez toho
by se déšť na hladině počítal dvakrát.
Simuluje se start v každém měsíci celé řady (1991–2025) → rozdělení doby plnění
(medián, 90% kvantil, extrémy). 

**Průměrná bilance:** na 1 m² hladiny se ztrácí `z = E − P + Qa/A_profil`. Přítok po odečtení MZP udrží
nejvýš plochu `A_max = (Qa − MZP) / z`. Je-li plocha plné nádrže menší, nádrž se naplní za
`t = ∫ dV / (Qa − MZP − z·A)`; jinak se ustálí na hladině, kde `A = A_max` (odečte se z čáry ploch).
Je-li `z ≤ 0` (déšť na hladinu ztráty vyrovná), plocha omezená není. Kontrola: podle bilance se naplní všech 121 existujících nádrží
se známým Qa a plochou povodí. Nejblíž hranici je Rozkoš (přítok stačí na 4,9násobek
plochy) a Nesyt (9,5násobek); u obou jde o malé vlastní povodí proti velké hladině.

### 4.3 Protržení hráze

**a) Parametry průlomu (empirické regrese z databází historických porušení):**
- **Froehlich (2008)** – průměrná šířka `B = 0.27·Ko·Vw^0.32·hb^0.04`, doba vzniku
  `tf = 63.2·√(Vw/(g·hb²))`, Ko = 1,3 přelití / 1,0 vnitřní eroze; sklon stěn 1:1 / 1:0,7.
- MacDonald & Langridge-Monopolis (1984), Von Thun & Gillette (1990), Xu & Zhang (2009);
  přehled a nejistoty: Wahl (1998, USBR DSO-98-004), Wahl (2004).
- **Kulminační průtok** (kontrola): Froehlich 1995 `Qp = 0.607·Vw^0.295·hw^1.24`;
  MacDonald & L.-M. 1984 `Qp = 1.154·(Vw·hw)^0.412`; USBR `Qp = 19.1·hw^1.85`;
  Webby 1996 `Qp = 0.0443·√g·Vw^0.367·hw^1.40`; Froehlich 2016 (nelineární modely, 41 případů).
- Betonové tížné hráze: okamžité (blokové) porušení – celá šířka nebo bloky během minut.

**b) Hydrogram výtoku:** Fread (DAMBRK 1984, BREACH 1988) – průlom jako lichoběžníkový
přeliv s časově rostoucí šířkou a klesajícím dnem, spřažený s bilancí nádrže přes čáru H–A–V:
`Q = 1.7·b·(H−zb)^1.5 + 1.35·z·(H−zb)^2.5`. Implementováno (`breachHydrograph`) pro kontrolu.

**c) Šíření vlny – 2D model.** Hierarchie metod:

| metoda | rovnice | vhodnost | výkon |
|---|---|---|---|
| analytické | Ritter (1892) suché dno, Stoker (1957) mokré dno | verifikace | okamžité |
| 1D Saint-Venant | DAMBRK, HEC-RAS 1D, MIKE 11 | hluboká údolí, dlouhé úseky; potřeba příčných profilů | rychlé |
| **2D „local inertial“** | Bates et al. 2010; de Almeida et al. 2012 (LISFLOOD-FP) | rozlivy v nivách, raster DMR bez síťování; podceňuje nadkritické proudění v blízkosti průlomu | **velmi rychlé, ideální pro JS/GPU** |
| 2D plné SWE – konečné objemy | Godunov + HLL/HLLC (Toro 2001), hydrostatická rekonstrukce (Audusse et al. 2004), Kurganov & Petrova (2007) | referenční pro dam-break (rázy, nadkritické proudění) | 3–10× dražší |
| celulární automaty | WCA2D (Guidolin et al. 2016), CADDIES | rychlé odhady rozlivu | rychlé, méně fyzikální |
| GPU 2D SWE | Brodtkorb et al. 2012; HiPIMS (Xia et al. 2019); TRITON (Morales-Hernández et al. 2021) | velké oblasti v reálném čase | 50–100× CPU |

**Zvoleno:** local inertial (LISFLOOD-FP) s θ-stabilizací (de Almeida), explicitně, CFL
`Δt = 0.7·Δx/√(g·h_max)`, výpočet jen v obálce mokrých buněk. Nádrž je ve 2D modelu
přímo jako voda nad terénem, hráz je vypálena do DMR a průlom snižuje korunu na patu během
`tf` – hydrogram tedy vzniká fyzikálně (spřažení nádrž–průlom–údolí). Na mřížce 1000×1000
(20 m) běží 2 h simulace v JS za ~10 s. Benchmarky pro další ověření: UK Environment Agency
(Néelz & Pender 2013, test 5 „valley flooding“ a test 4), Malpasset 1959 (projekt CADAM).

**Průlom existující hrází** (`src/core/damBreak.js`). U nakreslené hráze je v DMR jen osa
zvednutá na korunu, u existující hráze celé těleso (koruna, návodní a vzdušní líc). Snížení
samotné osy proto odtok neotevřelo: voda narazila na líc vedle ní.
- Střed průlomu leží tam, kde hráz přetíná údolí (`valleyCrossing`): v pásu pod hrází je to místo,
  které se odvodňuje nejníž. Ke stejnému místu vede i nejhlubší dno nádrže (kap. 4.5).
- `damBodyCut` prořízne lichoběžník průlomu celým příčným řezem tělesa. Od osy vede po
  normálách paprsky a buňky nad profilem průlomu sníží na jeho kótu.
- Paprsek končí, když terén klesne pod profil průlomu, ve vzdálenosti 10 m + 3 × (koruna − dno
  průlomu), nebo na patě vzdušního líce (sklon terénu pod 12 %). Přírodní terén pod hrází se
  neprohlubuje. V ose údolí je pata známá, takže řez dojde až k ní i přes lavičku na líci.
- Buňky na ose průlomu se od dna nádrže až k patě sníží na dno všechny. Voda teče jen přes hrany
  buněk a úzký průlom šikmo k síti by se jinak dotýkal jen rohy.
- Původní údolí pod hrází neznáme: dno průlomu stoupá od paty lineárně ke koruně na koncích osy.
- 3D pohled ukazuje tentýž průlom v jemném terénu (`breachTerrain.js`), jen ho ukončí s tělesem hráze
  (docs/02, 3D pohled).
- `settleShore` srovná na hrubé síti okraj nádrže. Buňky břehu, které jsou na ní pod hladinou,
  mají vodu od začátku. Jinak do nich natekla v první minutě a výtok z nádrže ukázal falešnou
  kulminaci.
- Souš, kterou chrání hráz užší než buňka (boční hráz, hráze kolem rybníka), naopak zůstane
  suchá: `settleShore` zvedne buňku hned u vody na kótu, při které by ji voda na jemné síti
  zaplavila. Jinak voda z nádrže odtékala i bez průlomu, za 2 minuty 122 tis. m³ u Josefova Dolu
  i Bezdrevu a asi 100 tis. m³ u dolní nádrže Nové Mlýny. Kontrola všech 141 nádrží s průlomem,
  který se neotevírá: nejvýš 3 tis. m³ (0,02 % objemu).

Srovnání při hladině zásobního prostoru (`Qp` = kulminace, hladina na začátku → na konci):

| nádrž | síť, doba | původně: průlom jen v ose | nyní | vzorce `Qp` |
|---|---|---|---|---|
| Hostivař (zemní, 13 m) | 20 m, 4 h | 914 m³/s v 1. min (falešná, pak do 11 m³/s); 248,60 → 248,44 | 938 m³/s ve 34. min; → 238,54 | 997–2 023 |
| Žlutice (zemní, 27 m) | 20 m, 4 h | 1 556 m³/s ve 28. min; 507,10 → 502,11 | 4 045 m³/s ve 41. min; → 492,56 | 3 440–6 598 |
| Klíčava (betonová, 37 m) | 20 m, 4 h | 4 703 m³/s ve 2. min; 293,70 → 276,07 | 14 294 m³/s ve 2. min; → 270,75 | 3 489–12 788 |
| Orlík (betonová, 81,5 m) | 40 m, 2 h | 63 618 m³/s v 1. min; 351,20 → 341,94 | 87 990 m³/s ve 2. min; → 337,32 | 29 563–103 732 |

Vzorce: Froehlich 1995, MacDonald & L.-M. 1984, USBR 1988, Webby 1996. Klíčava je nad jejich
rozsahem, protože betonová hráz mizí okamžitě v celé šířce; při takovém průlomu dávají i úplné
rovnice mělké vody 2,4–2,8násobek Froehlichova vztahu (docs/05, kap. 1).

Samotný řez tělesem nestačil tam, kde dno nádrže k hrázi stoupalo nebo kde průlom nevyšel do
údolí: 30 nádrží si po otevření průlomu nechalo přes polovinu vody. Kulminace při hladině, se
kterou aplikace nádrž otevře (síť 20 m):

| nádrž | jen řez tělesem | i dno a místo průlomu podle údolí | vzorce `Qp` |
|---|---|---|---|
| Kružberk (betonová, 34,5 m) | 52 m³/s | 15 009 m³/s | 5 507–10 125 |
| Brno (betonová, 23,5 m) | 681 m³/s | 8 642 m³/s | 3 904–5 827 |
| Horusický (zemní, 11 m) | 21 m³/s | 868 m³/s | 692–1 435 |
| Rožmberk (zemní, 11 m) | 3 m³/s | 825 m³/s | 1 053–2 032 |
| Svět (zemní, 8 m) | 66 m³/s | 433 m³/s | 260–1 020 |
| Vlkovický (zemní, 6 m) | 1 m³/s | 275 m³/s | 178–647 |
| Žehuňský (zemní, 7 m) | 0 m³/s | 274 m³/s | 176–921 |

Průlom u všech 141 nádrží (síť 20 m, výchozí typ porušení):
- 111 hrází s postupným průlomem: u 90 je kulminace v rozpětí vzorců (jen s řezem tělesem u 38).
  Medián je 1,12násobek Froehlichova vztahu, 80 % hrází leží mezi 0,74 a 1,44. Pod rozpětím jsou
  hlavně nádrže v plochém údolí (Nové Mlýny, Pohořelice, Chmelař) nebo s hrdlem uvnitř (Skalka).
- 30 betonových a zděných hrází s okamžitým průlomem: medián je 2,5násobek Froehlichova vztahu
  a 16 jich leží nad rozpětím vzorců.

Kolik vody po otevření průlomu zůstane, kontroluje `tools/verify-level.mjs` (docs/06, kap. 7).

### 4.4 Okraj zátopy: vrstevnice vs. DMR

**ZABAGED® Výškopis – Vrstevnice** (ČÚZK): 3D vrstevnice v základním intervalu 1 m (v rovinatém
terénu doplňkové 0,5 m) **odvozené z DMR 5G** a generalizované pro kartografii. Dostupné
jako ArcGIS REST/WFS/WMS s CORS (`ags.cuzk.gov.cz/arcgis/rest/services/ZABAGED_VRSTEVNICE`,
pole `VYSKA`, `TYP_K`; kreslí se až do 1 : 10 000). Metadata ČÚZK výslovně uvádějí, že nejsou
určeny pro analýzy terénu – k tomu má sloužit DMR 4G/5G.

Pro zostření okraje nádrže proto vrstevnice **nepřinášejí novou informaci** (jsou to izočáry
téhož DMR 5G, navíc vyhlazené a jen po 1 m – hladina nádrže obecně na celé metry nepadá).
Lepší je postup, který vrstevnici „spočítá“ přímo pro libovolnou hladinu:
1. zátopa (priority-flood) na hrubé mřížce 5 m určí, co je souvisle spojeno s nádrží;
2. v obálce zátopy se načte DMR 5G v rozlišení 2 m (6,25× jemnější, ~3,4 mil. buněk
   u 120 ha nádrže);
3. jemné buňky pod hladinou se zatopí, pokud jejich hrubá buňka je zatopená nebo s ní
   sousedí a jsou s jádrem nádrže spojené (flood-fill) – nezatopí se jiné prohlubně;
4. **břehová čára** = izočára hloubky 0 metodou marching squares s lineární interpolací
   mezi středy buněk (subpixelová přesnost, uzavřené lomené čáry). Nakreslená hráz v DMR není,
   voda i čára proto končí přesně na její ose.
Zpřesnění se počítá jen pro zobrazení a sondu (H–A–V zůstává z 5 m mřížky); rozdíl plochy
je obvykle do 1 % (Opava 25 m: +0,5 %, Pastviny: −0,1 % proti 5 m, A05 72 ha / model 72,6 ha).
Vrstevnice ZABAGED jsou v aplikaci jako překryvná WMS vrstva pro vizuální kontrolu.

**Existující nádrž** (`fineBed`). Jemný DMR má na vodě jen interpolovanou hladinu, dno zná jen
síť zátopy. Hranicí mezi dnem a změřeným břehem je polygon vodní plochy ZABAGED: uvnitř se
dno interpoluje jen ze sousedních buněk dna, vně platí jemný DMR. Dřív rozhodovala hrubá buňka
a na strmém břehu (Orlík, síť 20 m) měla čára zuby kolem 10 m.

**Tatáž čára ve 3D.** Klidná hladina je vodorovná síť oříznutá břehovou čárou (`waterMesh`)
a terén se v pásu podél ní zjemní na mřížku, z níž čára vznikla (`shoreBand`), takže ho voda
protíná v téže vrstevnici jako v mapě. Vlna se kreslí na vrcholech terénu (`waveSurface`):
hladina pokračuje vodorovně kousek do břehu pod terén a okraj vznikne jejich průnikem; k souši
níž než voda (čelo vlny) klesá na terén.

### 4.5 Existující nádrže: objem vody a dno pro simulaci protržení

Letecký laserový DMR (DMR 4G/5G) **neproniká vodou**: hladina existující nádrže je v něm
plochá (resp. interpolovaná – rozptyl 1–3,5 m v úzkých údolích) na kótě v době skenování
a dno chybí. Bez dna by 2D model pracoval jen s vodou nad touto hladinou.

**Dohledané zdroje o dně a objemu:**

| zdroj | obsah | dostupnost / použití |
|---|---|---|
| **DIBAVOD A05 – doplňující charakteristiky** | 186 velkých nádrží: kóty stálého nadržení, zásobního a ovladatelného retenčního prostoru, objemy prostorů, zatopené plochy, výška a délka hráze, typ hráze | open data, **použito** (`public/data/nadrze.json`, 141 nádrží s úplnými údaji) |
| DIBAVOD A05 – polygony | 70 tis. nádrží a rybníků, u části `OBJEM`, `HLOUBKA`, kóty | open data; pro malé nádrže (zatím nevyužito) |
| **ZABAGED** – přehradní hráz, vodní plocha | osa hráze, polygon hladiny při běžném stavu | ArcGIS REST s CORS, **použito** |
| Manipulační řády VD (Povodí s. p.) | čára zatopených ploch a objemů (H–A–V) z batymetrie | nejsou otevřená data; na vyžádání u správce povodí |
| Batymetrická měření Povodí / univerzit | echolot (ADCP, sonar) z člunu; např. měřicí člun Povodí Vltavy, datová sada ČZU pro program prevence zanášení nádrží (OPŽP), diplomové práce (Újezd, Strnad) | jednotlivé nádrže, většinou neveřejné rastry |
| **GLOBathy** (Khazaei et al. 2022) | batymetrické rastry 1″ a křivky H–A–V pro 1,4 mil. jezer a nádrží (HydroLAKES), max. hloubka odhadnutá strojovým učením | open data (Figshare, NCAR, Google Earth Engine); vhodné jako nezávislá kontrola tvaru dna |
| HydroLAKES (Messager et al. 2016), GRanD (Lehner et al. 2011) | objem, průměrná hloubka, výška hráze velkých nádrží | open data, globální, hrubší |

**Zvolený postup – syntetická batymetrie kalibrovaná na oficiální objem**
(`src/core/bathymetry.js`, `src/core/existingDam.js`):
1. osa hráze ze ZABAGED u souřadnic nádrže z A05, vodní plocha ze ZABAGED (polygon u hráze,
   jehož hladina v DMR leží v rozsahu kót nádrže – vylučuje řeku pod hrází);
2. polygon hladiny se v DMR zarovná **přesně** na medián hladiny `zs` – nahoru i dolů
   (`src/core/waterLevel.js`, viz „Rovinnost hladiny“ níže); pás ±15 m kolem osy hráze
   a část polygonu za hrází se nemění. U nádrže snímkované **za snížené hladiny** (břehová
   izočára polygonu leží v DMR výrazně nad mediánem) je hladinou rovinná voda při skenování
   a obnažené dno mezi ní a břehem zůstane změřeným terénem (viz „Nádrž snímkovaná za
   snížené hladiny“ níže);
3. zátopa nad DMR do `zs + 2 m` → maska vodní plochy (jen souvislá část s hrází, bez
   ponechaného obnaženého dna – to je změřený terén a nevyhlubuje se);
4. hloubka `d = Dd·(1 − ℓ/ℓmax)^a·min(1, δ/W(ℓ))^b`, kde ℓ je geodetická vzdálenost od hráze
   uvnitř vodní plochy, δ vzdálenost od břehu (líc hráze břehem není), W(ℓ) polovina šířky
   v daném příčném pásu, `Dd = zs − (koruna − výška hráze)`, `a = 1` (dno údolí klesá k hrázi
   lineárně); nejhlubší místo vede údolnicí až tam, kde hráz přetíná údolí (`valleyShape`);
5. exponent tvaru příčného řezu `b` se dopočte bisekcí tak, aby objem při kótě zásobního
   prostoru odpovídal A05 (stálé nadržení + zásobní prostor); když to nejde, upraví se `Dd`;
6. dno se do DMR vloží jako „záplata“ (`DemProvider.patches`) – použije ji zátopa i 2D model;
   hladinu omezuje přeliv zjištěný v DMR (bezpečnostní přeliv); pod tělesem hráze se pro
   průlom předpokládá údolí ve tvaru V od dna u paty ke koruně v místech zavázání;
7. objem nad vyhloubeným terénem se přepočte zátopou a nejvýš třemi kroky dorovná na údaj A05
   (odchylka je u 140 ze 141 nádrží do 1 %, u prázdného Janova 1,8 %).

Podobné principy (hloubka z tvaru plochy a vzdálenosti od břehu) používají Hollister et al.
(2011) a GLOBathy; novinkou je kalibrace na oficiální objem a podélný sklon k hrázi.

**Ověření** (finální dávka, docs/06; jednotlivě `node tools/existing-dams.mjs`): kalibruje se jen
objem při kótě zásobního prostoru; plocha při téže kótě a objem při kótě ovladatelného retenčního
prostoru (celkový objem A05) jsou nezávislé kontroly.

| nádrž | typ hráze | plocha model / A05 | V(kóta ovl.) model / A05 |
|---|---|---|---|
| Hracholusky | zemní | 383,8 / 392 ha (−2,1 %) | 41,87 / 41,92 mil. m³ (−0,1 %) |
| Pastviny | zděná tížná | 72,5 / 72 ha (+0,7 %) | 8,73 / 8,77 (−0,5 %) |
| Les Království | zděná tížná | 39,4 / 41,6 ha (−5,4 %) | 7,79 / 7,98 (−2,4 %) |
| Hamry | zemní | 40,3 / 42,3 ha (−4,8 %) | 2,49 / 2,50 (−0,4 %) |
| Seč | zděná tížná | 161,8 / 166,8 ha (−3,0 %) | 18,99 / 19,00 (−0,1 %) |
| Tatrovice | zemní | 22,7 / 22,8 ha (−0,4 %) | 1,56 / 1,56 (−0,3 %) |
| Husinec | zděná tížná | 37,0 / 38,6 ha (−4,1 %) | 5,58 / 5,64 (−1,1 %) |
| Morávka | zemní | 51,6 / 54,1 ha (−4,7 %) | 10,70 / 10,65 (+0,5 %) |
| Bedřichov | zděná tížná | 37,0 / 37,4 ha (−1,0 %) | 1,98 / 1,98 (−0,2 %) |
| Souš | zemní | 63,8 / 68,0 ha (−6,1 %) | 6,36 / 6,35 (+0,1 %) |
| Mšeno | zděná tížná | 27,6 / 34,8 ha (**−21 %**) | 2,53 / 2,69 (−6,0 %) |
| Orlík | betonová tížná | 2453,7 / 2468,2 ha (−0,6 %) | 715,2 / 716,5 (−0,2 %) |
| Slapy | betonová tížná | 1324,4 / 1162,6 ha (+13,9 %; polygon ZABAGED 1303 ha) | – (kalibrační kóta) |
| Rozkoš | zemní | 860,5 / 893 ha (−3,6 %) | – (přeliv v DMR pod kótou) |
| Lipno I | zemní | 4721,2 / 4774,7 ha (−1,1 %) | 307,0 / 309,5 (−0,8 %) |
| Lipno II | zemní / betonová | 38,7 / 45 ha (−13,9 %) | – (kalibrační kóta) |

**Rovinnost hladiny** (`node tools/check-flat.mjs 5 <nádrže>` – percentily DMR v polygonu
vodní plochy podle vzdálenosti od břehu a podél nádrže). Plochá je hladina jen u části nádrží
(Lipno I, Žlutice: ±0,1–0,2 m). Jinde DMR obsahuje:
- šum a interpolaci přes vodu (Pastviny ±0,9 m i v DMR 5G 2 m);
- **mozaiku snímkových bloků z různých dnů** s jinou hladinou (Orlík 348,2 / 349,8 / 344,5 m,
  Rozkoš 276,4 / 278,2 m);
- obnažený břeh, kde polygon ZABAGED vymezuje vodu při vyšší hladině než při skenování
  (Rozkoš, okraj o 2–3 m výš).

Chyby, které to v modelu způsobilo, a jejich oprava:
- zarovnání jen snižovalo (`min(z, zs)`), takže bloky s nižší hladinou zůstaly a zátopa je
  brala jako přeliv pod nádrž (z < zs − 3 m) → max. hladina = hladina skenování;
- polygon ZABAGED přesahuje přes těleso hráze (Orlík, Slapy) a zarovnání vyřízlo zářez
  v koruně; na hrubé síti (10–20 m) navíc leží osa hráze ZABAGED kousek pod korunou
  a vzdušní líc před osou vypadal jako přeliv → pás kolem osy se nezarovná a prohlubně
  do 30 m od osy přeliv nehlásí;
- dlouhé nádrže jsou v ZABAGED rozdělené na víc polygonů → přeliv už na hladině skenování
  nemůže být skutečný, zarovná se i polygon v místě přelivu a výpočet se zopakuje;
- na hrubé mřížce smíšené buňky břehu převzorkované z níže položené vody → buňky do jedné
  buňky od zarovnané vody, které leží pod hladinou, se zvednou na hladinu;
- výběr polygonu (Lipno II) bral tok pod hrází, protože kontroloval jen výšku u hráze →
  medián celého polygonu musí ležet v rozsahu kót nádrže.

Před opravou: Orlík plocha −79 % a dno 296 m pod hladinou, Slapy −99 %, Lipno II hladina
457 m místo 562 m; ostatní nádrže beze změny (rozdíly do 1,5 p. b.).

**Nádrž snímkovaná za snížené hladiny.** Část nádrží byla při leteckém laserovém skenování
snížená nebo vypuštěná (opravy, odbahnění). Polygon ZABAGED pak vymezuje vodu při běžné
hladině, ale v DMR je uvnitř něj kus obnaženého dna. Medián DMR v polygonu potom není
hladinou. Příklad Hostivař (kóta stálého nadržení 246,6 m):

| veličina | výška |
|---|---|
| voda v DMR (rovná, 9,7 ha u hráze) | 242,40 m |
| medián DMR v polygonu | 243,58 m |
| DMR na hranici polygonu (medián) | 246,6 m |

Zarovnání na medián proto zvedlo skutečnou vodu o 1,2 m a zarovnalo asi metr změřeného
dna. Na hranici zarovnání vznikl schod (zs + 1 m). Maska `zs + 2 m` navíc vyhloubila
i obnažené dno, které zůstalo terénem. Hlášení „hladina není plochá“ měla v dávce 51 ze
141 nádrží.

Oprava (`src/core/waterLevel.js`):

- **Břehová izočára.** DMR se navzorkuje po hranici polygonu ZABAGED, bez pásu hráze. To je
  hladina, při níž byla plocha zmapována. Nádrž je snížená, když 25% kvantil izočáry leží
  víc než 0,8 m nad mediánem DMR uvnitř polygonu.
  - Plné nádrže: −0,1 až +0,5 m (Pastviny, Nechranice, Slapy, Lipno).
  - Snížené nádrže:

    | nádrž | rozdíl |
    |---|---|
    | Brno | 1,0 m |
    | Morávka | 1,5 m |
    | Hostivař | 2,7 m |
    | Rozkoš | 3,2 m |
    | Šance | 7,3 m |
    | Křímov | 10,5 m |
    | Janov | 13,4 m |

- **Voda = rovinné plochy DMR.** Od vodní hladiny se laser nevrací, DMR je tam rovinná
  interpolace (TIN). Míra rovinnosti je `max |z[i−d] + z[i+d] − 2 z[i]|` ve čtyřech směrech.
  - Voda má medián 1–4 mm, obnažené dno 0,1–0,2 m. Práh je 1 cm.
  - Výšky se proto nesmějí zaokrouhlit na cm: 2. diference tím změní až o 2 cm. Mezipaměť
    prohlížeče ukládá mm (dřív cm – Rozkoš měla po načtení z ní hladinu 278,27 místo 276,40 m).
  - Šikmé interpolované plochy mezi bloky různé hladiny jsou rovinné, a proto jsou také
    vodou.
  - Hladina je nejčastější výška (modus) největší vodní plochy u hráze.
  - Bez rovinné vody (Janov) byla nádrž prázdná a hladinou je tok u hráze.
- **Souvislost** (priority-flood po polygonu). Zarovná se voda, kterou s hlavní vodou spojuje
  obnažený práh nejvýš 1 m nad hladinou (Skalka: dvě části vody za prahem 0,34 m).
  Ostatní buňky polygonu jsou obnažené dno, které se nezarovná ani nevyhlubuje.
- **Rampa u hráze** obnažené dno není: DMR přes vodu spojí hladinu s korunou mírným svahem
  (Kružberk: 7 m na 170 m). Svah do 12 %, který od vody souvisle stoupá až k hrázi, se vrátí vodě.
- **Syntetické dno** se u snížené nádrže dotváří jen pod vodou při skenování a nejvýš
  k základu hráze (výška hráze v A05 se měří od základové spáry), nebo k úrovni údolí pod
  hrází, když výška z A05 nesahá ani tam (Hracholusky o 5 m). Nevejde-li se objem, plní se
  podélný tvar (`a < 1`).
  - Pojme-li změřený terén nad vodou sám víc než objem A05 při kótě (Plumlov: 3,22 proti
    3,08 mil. m³ při 274 m), kalibruje se dno na nižší kótu A05.
- **Hladina vyhloubeného dna** se už nepočítá znovu z mediánu masky. Ten se u rozdělených
  vodních ploch lišil od zarovnané vody, takže mezi vodou a dnem vznikal schod:
  - Káňov: o 1,6 m;
  - Vrkoč: o 3,1 m; objem při kótě zásobního prostoru se tím zlepšil z +154 % na 0 %.

Celkový objem tedy sedí; **rozložení vody v nádrži (a tím tvar hydrogramu v první fázi) je
odhad** – kde je k dispozici čára objemů z manipulačního řádu nebo batymetrie, je třeba ji
použít místo modelu.

**Česká praxe:** pro vodní díla kategorie I–III se zpracovává **„zvláštní povodeň“**
(vodní zákon č. 254/2001 Sb.; vyhláška č. 590/2002 Sb.; ČSN 75 2935 Posuzování
bezpečnosti vodních děl při povodních) – výsledkem jsou mapy rozlivu, hloubek a časů příchodu
vlny, tedy přesně výstupy této aplikace (zde jen orientačně).


Dávkové ověření všech 141 nádrží, výklad údajů A05, odvodnitelné dno podle osy toku a zbývající anomálie popisuje [06-davkove-zpracovani-nadrzi.md](06-davkove-zpracovani-nadrzi.md).

### 4.6 Těleso nové hráze: tloušťka u paty, objem a hmotnost

U nakreslené hráze se volí jeden ze tří typů: sypaný val, přímá betonová zeď (tížná hráz), nebo
betonová klenba, tedy skořepina vyklenutá proti vodě. Rozměry plynou z největší výšky nad terénem
`H` a z rozpětí `L` (vzdálenost míst, kde koruna vybíhá do svahů). Je to předběžný návrh, který
ukazuje velikost stavby, **ne statické posouzení**. Výpočet je v `src/core/damBody.js`.

| | sypaný val | betonová zeď | betonová klenba |
|---|---|---|---|
| založení pod terénem | 0 | nejvýš 7 m a nejvýš 0,4·H | jako zeď |
| koruna | 1,65·∛(H + 1,5), aspoň 3 m | 0,14·y, v mezích 4–8 m | 0,01·(y + 1,2·L), aspoň 4 m |
| návodní líc | 1 : 3 | svislý | svislý |
| vzdušní líc | 1 : 2,25 | 1 : 0,8 | šikmý podle tloušťky u paty |
| **tloušťka u paty** | koruna + 5,25·H | 0,8·y | γ·y·r/σ, nejvýš 0,8·y |
| objemová hmotnost | 2,0 t/m³ | 2,4 t/m³ | 2,4 t/m³ |
| údolí 100 m široké, 25 m hluboké, dno 30 m | u paty 136 m; 95 tis. m³; 191 tis. t | 25,6 m; 24 tis. m³; 58 tis. t | 4,5 m; 10 tis. m³; 24 tis. t |

`y` je výška nad základovou spárou. Sklony valu platí do výšky 30 m (zemní hráz) a k 60 m plynule
přecházejí na 1 : 1,75 na obou stranách (kamenitá hráz).

**Sypaný val.** Pro malé nádrže se podle zeminy doporučuje návodní líc 1 : 3,0–3,7 a vzdušní
1 : 2,0–2,2 (ČSN 75 2410; David). Vzorec pro korunu se uvádí pro hráze nad 30 m (Anupoju), českým
hrázím ale odpovídá v celém rozsahu výšek (tabulka níže). Vzorec H/5 + 3 pro nízké hráze by dal
korunu o 1,7 m širší, než mají.

**Betonová zeď** drží vlastní tíhou. Trojúhelníkový řez s vodou po korunu potřebuje u paty tloušťku
(Al-Shadeedi a Hamdi 2017)

    b = y / √(S − C)          aby u návodní paty nevznikl tah,
    b = y / (μ·(S − C))       aby voda hráz neposunula,

kde `S` = 2,4 je hustota betonu vůči vodě, `C` součinitel vztlaku a `μ` součinitel tření. Pro
y = 30 m, C = 1 a μ = 0,75 vychází 25,4 a 28,6 m, tedy 0,85 a 0,95 výšky. Drenáž základu vztlak
snižuje a vzdušní líce se v praxi navrhují ve sklonu 0,7–0,8 m na metr výšky (tamtéž); model bere
0,8. Pro korunu se uvádí 14 % výšky vody
([Palaka, přednáška, snímek 33](https://www.slideshare.net/slideshow/gravity-dam-79855030/79855030)).

**Klenba** přenáší tlak vody do boků údolí. Tloušťka plyne z rovnováhy prstence pod tlakem
(„kotlový vzorec“, AAiT): `t = γ·y·r/σ`, kde `r` je poloměr oblouku a `σ` dovolené namáhání
betonu. Učební příklady počítají s 5 MPa. Model bere 3,5 MPa, protože tak vychází jediná česká
klenba: Vrchlice (r = 66,5 m, y = 40,8 m) má podle vzorce 7,6 m, ve skutečnosti 7,85 m. Tloušťka
koruny je podle USBR (Abraham 2007).
- Půdorysem osy je parabola se vzepětím `L/4`: ve vrcholu má poloměr `L/2` a do svahů se opírá pod
  úhlem 45°. Parabolické oblouky se u klenbových hrází používají (Pourbakhshian et al. 2016).
- Klenba se hodí do údolí nejvýš pětkrát širšího, než je výška hráze, a u paty má být tenčí než 0,6
  výšky (definice ICOLD, Varghese et al. 2014). Jinak aplikace upozorní, že údolí je moc široké.

**Objem a hmotnost.** Podél osy (u klenby vyklenuté) se v každém kroku vezme výška koruny nad
terénem `h` a plocha řezu; objem je jejich součet, hmotnost objem krát objemová hmotnost:

    A = koruna·y + (sklon₁ + sklon₂)·(y − n)²/2,   y = h + založení,  n = výška svislé části pod korunou

**Ověření na skutečných hrázích** (`node tools/verify-dam-body.mjs`). V DMR 5G jsou podél os ze
ZABAGED změřené koruny a vzdušní líce; návodní líc je pod vodou. Mediány:

| hráze | počet | koruna DMR / model | vzdušní líc 1 : x DMR (střední polovina) / model |
|---|---|---|---|
| sypané do 20 m | 26 | 4,7 / 4,2 m | 2,28 (1,89–2,53) / 2,25 |
| sypané 20–40 m | 15 | 4,3 / 5,1 m | 2,24 (1,84–2,41) / 2,25 |
| sypané nad 40 m | 11 | 6,8 / 6,2 m | 1,97 (1,79–2,26) / 1,89 |
| betonové a zděné | 32 | 6,0 / 4,7 m | 0,84 (0,70–1,15) / 0,80 |

Hráze se zveřejněnými rozměry (Povodí Labe, Wikipedie):

| hráz | typ | šířka v patě model / skutečná | objem model / skutečný |
|---|---|---|---|
| Vrchlice | klenba | 7,3 / 7,85 m | 33 / 33 tis. m³ (0 %) |
| Orlík | tížná | – | 972 / 1 000 tis. m³ (−3 %) |
| Mšeno | tížná | – | 39 / 43 tis. m³ (−9 %) |
| Kružberk | tížná | – | 83 / 93 tis. m³ (−11 %) |
| Pařížov | tížná | – | 28 / 35 tis. m³ (−19 %) |
| Bedřichov | tížná | – | 24 / 42 tis. m³ (−43 %) |
| Vranov | tížná | 43,2 / 41 m | – |
| Šance | sypaná | 234 / 195 m | 1 466 / 1 340 tis. m³ (+9 %) |
| Rozkoš | sypaná | – | 190 / 258 tis. m³ (−26 %) |
| Slezská Harta | sypaná | 234 / 285 m | 1 836 / 2 528 tis. m³ (−27 %) |

Objem je tedy odhad na desítky procent. Model nezná místní poměry: Rozkoš je založená 7,4 m pod
terénem, Slezská Harta má pozvolnější a Šance strmější líce. U Bedřichova je osa v ZABAGED (282 m)
kratší než koruna (340 m).

**Vliv na zátopu a protržení.** Nádrž sahá k ose hráze: u betonu k návodnímu líci, u valu ke středu
koruny. Vodu, kterou vytlačí návodní polovina valu, panel nádrže uvádí zvlášť (když je to přes
0,5 % objemu). Klenba se vyklenutím posune do nádrže, zátopa se pro ni proto počítá s vyklenutou
osou. V 2D modelu je nová hráz jako dosud řada buněk osy zvednutých na korunu a průlom se otevírá
v nich; tvar tělesa vlnu neovlivní. Podle typu se jen nabídne obvyklé porušení: val přelitím, beton
naráz.

### 4.7 Volba výšky hráze

Porovnání ukazuje, co by v téže ose přinesla nižší nebo vyšší hráz (`src/core/damHeights.js`).
Priority-flood dá v jednom běhu čáru H–A–V až po korunu, takže stačí **jedna zátopa pro nejvyšší
hráz**; nádrže všech nižších hrází se z ní jen odečtou. Těleso se spočte pro každou výšku znovu.

- **Rozsah**: dvojnásobek spočtené výšky (aspoň o 20 m víc), nejvýš 150 m. Dřív skončí tam, kde by
  koruna na některé straně nesahala do svahu, kde by voda přetekla mimo hráz, nebo na okraji DMR.
- **Hladina** je vždy o zadané převýšení pod korunou.
- **Voda na 1 m³ hráze** je objem nádrže dělený objemem hráze. Kde tento poměr klesá, přináší další
  metr na stavbu méně vody než dosavadní průměr. V českých údolích často roste až ke stropu daném svahy.
- **Klenba** se s výškou posouvá do nádrže. Z objemu se proto odečte voda mezi nakreslenou osou
  a obloukem, který k dané výšce patří.

Kontrola na 9 osách v údolích Opavy, Moravy, Svratky, Svitavy, Berounky, Sázavy (dvakrát), Bečvy
a Jizery (DMR 10 m): 22 výšek se spočetlo i samostatně celým výpočtem. U valu a zdi vyšel objem
nádrže, plocha i objem hráze stejně, u klenby se objem nádrže lišil nejvýš o 0,9 %. Desátá osa,
v ploché nivě Otavy, do svahů nesahala a porovnání ji správně odmítlo.

## 5. Literatura

Seznam se generuje ze `src/web/refs.js` (`node tools/gen-literatura.mjs`); stejný seznam ukazuje aplikace v dialogu „O aplikaci → Literatura“.

### Zátopa, terén a vizualizace

- Barnes R., Lehman C., Mulla D. (2014): *Priority-flood: An optimal depression-filling and watershed-labeling algorithm for digital elevation models*. Computers & Geosciences 62, 117–127. [doi:10.1016/j.cageo.2013.04.024](https://doi.org/10.1016/j.cageo.2013.04.024)
- Wang L., Liu H. (2006): *An efficient method for identifying and filling surface depressions in digital elevation models for hydrologic analysis and modelling*. International Journal of Geographical Information Science 20(2), 193–213. [doi:10.1080/13658810500433453](https://doi.org/10.1080/13658810500433453)
- Planchon O., Darboux F. (2002): *A fast, simple and versatile algorithm to fill the depressions of digital elevation models*. Catena 46(2–3), 159–176. [doi:10.1016/S0341-8162(01)00164-3](https://doi.org/10.1016/S0341-8162(01)00164-3)
- Soille P., Gratin C. (1994): *An efficient algorithm for drainage network extraction on DEMs*. Journal of Visual Communication and Image Representation 5(2), 181–189. [doi:10.1006/jvci.1994.1017](https://doi.org/10.1006/jvci.1994.1017)
- Strahler A. N. (1957): *Quantitative analysis of watershed geomorphology*. Transactions, American Geophysical Union 38(6), 913–920. [doi:10.1029/TR038i006p00913](https://doi.org/10.1029/TR038i006p00913)
- Lorensen W. E., Cline H. E. (1987): *Marching cubes: A high resolution 3D surface construction algorithm*. ACM SIGGRAPH Computer Graphics 21(4), 163–169. [doi:10.1145/37402.37422](https://doi.org/10.1145/37402.37422)
- Amanatides J., Woo A. (1987): *A fast voxel traversal algorithm for ray tracing*. Eurographics ’87, 3–10.
- Stocks M., Stocks R., Lu B., Cheng C., Blakers A. (2021): *Global atlas of closed-loop pumped hydro energy storage*. Joule 5(1), 270–284. [doi:10.1016/j.joule.2020.11.015](https://doi.org/10.1016/j.joule.2020.11.015)
- ČÚZK (2022): *ZABAGED® Výškopis – Vrstevnice, technická zpráva*. Český úřad zeměměřický a katastrální. <https://geoportal.cuzk.gov.cz/Dokumenty/TECHNICKA_ZPRAVA_ZABAGED-Vyskopis-Vrstevnice.pdf>

### Batymetrie a objemy nádrží

- Khazaei B., Read L. K., Casali M., Sampson K. M., Yates D. N. (2022): *GLOBathy, the global lakes bathymetry dataset*. Scientific Data 9, 36. [doi:10.1038/s41597-022-01132-9](https://doi.org/10.1038/s41597-022-01132-9)
- Messager M. L., Lehner B., Grill G., Nedeva I., Schmitt O. (2016): *Estimating the volume and age of water stored in global lakes using a geo-statistical approach*. Nature Communications 7, 13603. [doi:10.1038/ncomms13603](https://doi.org/10.1038/ncomms13603)
- Lehner B. et al. (2011): *High-resolution mapping of the world’s reservoirs and dams for sustainable river-flow management*. Frontiers in Ecology and the Environment 9(9), 494–502. [doi:10.1890/100125](https://doi.org/10.1890/100125)
- Hollister J. W., Milstead W. B., Urrutia M. A. (2011): *Predicting maximum lake depth from surrounding topography*. PLoS ONE 6(9), e25764. [doi:10.1371/journal.pone.0025764](https://doi.org/10.1371/journal.pone.0025764)

### Těleso hráze

- Al-Shadeedi M. B., Hamdi E. J. (2017): *Stability evaluation of small concrete gravity dams*. Journal of Engineering and Sustainable Development 21(5), 15–38. <https://jeasd.uomustansiriyah.edu.iq/index.php/jeasd/article/download/517/409>
- AAiT: *Concrete dams (lecture notes, chapter 3)*. Addis Ababa Institute of Technology. <https://aaitcivil.wordpress.com/wp-content/uploads/2013/06/chapter-3_2.pdf>
- Abraham S. (2007): *Finite element method in the context of arch dams – a critical study*. disertace, University of Calicut. <https://scholar.uoc.ac.in/server/api/core/bitstreams/c6ae55cc-cbed-4f42-bf60-3e474acfda12/content>
- Varghese B., Saju A., John S. (2014): *Finite element analysis of arch dam*. International Journal of Research in Engineering and Technology 3(7), 180–193. [doi:10.15623/ijret.2014.0307032](https://doi.org/10.15623/ijret.2014.0307032)
- Pourbakhshian S., Ghaemian M., Joghataie A. (2016): *Shape optimization of concrete arch dams considering stage construction*. Scientia Iranica 23(1), 21–35. [doi:10.24200/sci.2016.2094](https://doi.org/10.24200/sci.2016.2094)
- Anupoju S.: *Design of earthfill dam components*. The Constructor. <https://theconstructor.org/water-resources/design-earthfill-dam-components/2301/>
- David V.: *Hráze malých vodních nádrží*. přednáška, ČVUT v Praze, Fakulta stavební. <https://storm.fsv.cvut.cz/data/files/p%C5%99edm%C4%9Bty/RSDT/Predn_VD_02_Hraze.pdf>
- Povodí Labe: *Vodní dílo Vrchlice*. informační list. <http://www.pla.cz/planet/public/vodnidila/prehrada_vrchlice.pdf>

### Průlom hráze

- Froehlich D. C. (1995): *Peak outflow from breached embankment dam*. Journal of Water Resources Planning and Management 121(1), 90–97. [doi:10.1061/(ASCE)0733-9496(1995)121:1(90)](https://doi.org/10.1061/(ASCE)0733-9496(1995)121:1(90))
- Froehlich D. C. (2008): *Embankment dam breach parameters and their uncertainties*. Journal of Hydraulic Engineering 134(12), 1708–1721. [doi:10.1061/(ASCE)0733-9429(2008)134:12(1708)](https://doi.org/10.1061/(ASCE)0733-9429(2008)134:12(1708))
- Froehlich D. C. (2016): *Predicting peak discharge from gradually breached embankment dam*. Journal of Hydrologic Engineering 21(11), 04016041. [doi:10.1061/(ASCE)HE.1943-5584.0001424](https://doi.org/10.1061/(ASCE)HE.1943-5584.0001424)
- MacDonald T. C., Langridge-Monopolis J. (1984): *Breaching characteristics of dam failures*. Journal of Hydraulic Engineering 110(5), 567–586. [doi:10.1061/(ASCE)0733-9429(1984)110:5(567)](https://doi.org/10.1061/(ASCE)0733-9429(1984)110:5(567))
- Webby M. G. (1996): *Discussion of „Peak outflow from breached embankment dam“*. Journal of Water Resources Planning and Management 122(4), 316–317. [doi:10.1061/(ASCE)0733-9496(1996)122:4(316)](https://doi.org/10.1061/(ASCE)0733-9496(1996)122:4(316))
- Wahl T. L. (1998): *Prediction of embankment dam breach parameters – a literature review and needs assessment*. U.S. Bureau of Reclamation, DSO-98-004. <https://damsafety.org/content/prediction-embankment-dam-breach-parameters-literature-review-and-needs-assessment>
- Wahl T. L. (2004): *Uncertainty of predictions of embankment dam breach parameters*. Journal of Hydraulic Engineering 130(5), 389–397. [doi:10.1061/(ASCE)0733-9429(2004)130:5(389)](https://doi.org/10.1061/(ASCE)0733-9429(2004)130:5(389))
- Xu Y., Zhang L. M. (2009): *Breaching parameters for earth and rockfill dams*. Journal of Geotechnical and Geoenvironmental Engineering 135(12), 1957–1970. [doi:10.1061/(ASCE)GT.1943-5606.0000162](https://doi.org/10.1061/(ASCE)GT.1943-5606.0000162)
- Fread D. L. (1984): *DAMBRK: The NWS dam-break flood forecasting model*. National Weather Service, NOAA.
- Fread D. L. (1988): *BREACH: An erosion model for earthen dam failures*. National Weather Service, NOAA.

### Mělká voda a šíření vlny

- Bates P. D., Horritt M. S., Fewtrell T. J. (2010): *A simple inertial formulation of the shallow water equations for efficient two-dimensional flood inundation modelling*. Journal of Hydrology 387(1–2), 33–45. [doi:10.1016/j.jhydrol.2010.03.027](https://doi.org/10.1016/j.jhydrol.2010.03.027)
- de Almeida G. A. M., Bates P., Freer J. E., Souvignet M. (2012): *Improving the stability of a simple formulation of the shallow water equations for 2-D flood modeling*. Water Resources Research 48, W05528. [doi:10.1029/2011WR011570](https://doi.org/10.1029/2011WR011570)
- Audusse E., Bouchut F., Bristeau M.-O., Klein R., Perthame B. (2004): *A fast and stable well-balanced scheme with hydrostatic reconstruction for shallow water flows*. SIAM Journal on Scientific Computing 25(6), 2050–2065. [doi:10.1137/S1064827503431090](https://doi.org/10.1137/S1064827503431090)
- Kurganov A., Petrova G. (2007): *A second-order well-balanced positivity preserving central-upwind scheme for the Saint-Venant system*. Communications in Mathematical Sciences 5(1), 133–160. [doi:10.4310/CMS.2007.v5.n1.a6](https://doi.org/10.4310/CMS.2007.v5.n1.a6)
- Brodtkorb A. R., Sætra M. L., Altinakar M. (2012): *Efficient shallow water simulations on GPUs: Implementation, visualization, verification, and validation*. Computers & Fluids 55, 1–12. [doi:10.1016/j.compfluid.2011.10.012](https://doi.org/10.1016/j.compfluid.2011.10.012)
- Guidolin M. et al. (2016): *A weighted cellular automata 2D inundation model for rapid flood analysis*. Environmental Modelling & Software 84, 378–394. [doi:10.1016/j.envsoft.2016.07.008](https://doi.org/10.1016/j.envsoft.2016.07.008)
- Morales-Hernández M. et al. (2021): *TRITON: A multi-GPU open source 2D hydrodynamic flood model*. Environmental Modelling & Software 141, 105034. [doi:10.1016/j.envsoft.2021.105034](https://doi.org/10.1016/j.envsoft.2021.105034)
- Xia X., Liang Q., Ming X. (2019): *A full-scale fluvial flood modelling framework based on a high-performance integrated hydrodynamic modelling system (HiPIMS)*. Advances in Water Resources 132, 103392. [doi:10.1016/j.advwatres.2019.103392](https://doi.org/10.1016/j.advwatres.2019.103392)
- Néelz S., Pender G. (2013): *Benchmarking the latest generation of 2D hydraulic modelling packages*. Environment Agency, report SC120002. <https://www.gov.uk/government/publications/benchmarking-the-latest-generation-of-2d-hydraulic-flood-modelling-packages>
- Toro E. F. (2001): *Shock-capturing methods for free-surface shallow flows*. Wiley, Chichester.
- Stoker J. J. (1957): *Water waves: The mathematical theory with applications*. Interscience, New York.
- Ritter A. (1892): *Die Fortpflanzung der Wasserwellen*. Zeitschrift des Vereines Deutscher Ingenieure 36(33), 947–954.
- Neal J., Villanueva I., Wright N., Willis T., Fewtrell T., Bates P. (2012): *How much physical complexity is needed to model flood inundation?*. Hydrological Processes 26(15), 2264–2282. [doi:10.1002/hyp.8339](https://doi.org/10.1002/hyp.8339)
- Cozzolino L., Cimorelli L., Della Morte R., Pugliano G., Piscopo V., Pianese D. (2019): *Flood propagation modeling with the Local Inertia Approximation: Theoretical and numerical analysis of its physical limitations*. Advances in Water Resources 133, 103422. [doi:10.1016/j.advwatres.2019.103422](https://doi.org/10.1016/j.advwatres.2019.103422)
- Ponce V. M., Taher-shamsi A., Shetty A. V. (2003): *Dam-breach flood wave propagation using dimensionless parameters*. Journal of Hydraulic Engineering 129(10), 777–782. [doi:10.1061/(ASCE)0733-9429(2003)129:10(777)](https://doi.org/10.1061/(ASCE)0733-9429(2003)129:10(777))

### Ohrožení a nejistota

- AIDR (2017): *Managing the floodplain: a guide to best practice in flood risk management in Australia, Guideline 7-3: Flood hazard*. Australian Institute for Disaster Resilience. <https://knowledge.aidr.org.au/media/3518/adr-guideline-7-3.pdf>
- Drbal K., Štěpánková P., Říha J., Dráb A., Satrapa L., Horský M., Friedmannová L. (2023): *Metodika tvorby map povodňového nebezpečí a povodňových rizik*. VÚV TGM pro MŽP, Brno.

### Hydrologie, normy a předpisy

- Oudin L. et al. (2005): *Which potential evapotranspiration input for a lumped rainfall–runoff model? Part 2*. Journal of Hydrology 303(1–4), 290–306. [doi:10.1016/j.jhydrol.2004.08.026](https://doi.org/10.1016/j.jhydrol.2004.08.026)
- Allen R. G., Pereira L. S., Raes D., Smith M. (1998): *Crop evapotranspiration: Guidelines for computing crop water requirements*. FAO Irrigation and Drainage Paper 56. <https://www.fao.org/4/x0490e/x0490e00.htm>
- Melišová E., Vizina A., Hanel M., Pavlík P., Šuhájková P. (2021): *Evaluation of evaporation from water reservoirs in local conditions at Czech Republic*. Hydrology 8(4), 153. [doi:10.3390/hydrology8040153](https://doi.org/10.3390/hydrology8040153)
- ČSN 75 1400: *Hydrologické údaje povrchových vod*. ÚNMZ.
- ČSN 75 2410: *Malé vodní nádrže*. ÚNMZ.
- ČSN 75 2935: *Posuzování bezpečnosti vodních děl při povodních*. ÚNMZ.
- Nařízení vlády č. 401/2015 Sb.: *o ukazatelích a hodnotách přípustného znečištění povrchových vod… (minimální zůstatkový průtok)*. Sbírka zákonů. <https://www.zakonyprolidi.cz/cs/2015-401>
- Zákon č. 254/2001 Sb.: *o vodách (vodní zákon)*. Sbírka zákonů. <https://www.zakonyprolidi.cz/cs/2001-254>
- MZe (2011, aktualizace 2020): *Generel lokalit pro akumulaci povrchových vod*. Ministerstvo zemědělství; VÚV TGM – socioekonomické dopady LAPV. <https://heis.vuv.cz/>
