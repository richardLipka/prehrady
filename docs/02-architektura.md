# Architektura a datové struktury

## Princip: nikdy nepracovat s celou ČR

Celostátní DMR 5G má desítky miliard buněk, celostátní RÚIAN miliony polygonů. Aplikace proto
stahuje **jen okolí řešené hráze**, a to po pevných dlaždicích, které lze cachovat:

| vrstva | kde je | jak se načítá | velikost v paměti |
|---|---|---|---|
| DMR 2/5/10 m | ČÚZK ImageServer (CORS) | dlaždice 1000×1000 px zarovnané na mřížku EPSG:5514, `exportImage?format=bsq` (Float32 + bitová maska) | 4 MB / dlaždici v paměti (LRU); na disku Cache API komprimovaně ~1,3 MB, strop 300 MB (viz níže) |
| budovy, obce, části obcí, toky, hráze | ČÚZK RÚIAN / ZABAGED REST (CORS) | `query` podle obálky zátopy, GeoJSON, stránkování po 2000 | jen zasažená oblast |
| rozvodnice povodí (ČHMÚ) | `public/data/povodi/<tx>_<ty>.json` | dlaždice 20 × 20 km (EPSG:32633), zjednodušeno DP 15 m, celkem 27 MB / 273 souborů; načte se 1 dlaždice | ~100 kB |
| vodoměrné stanice | `public/data/stanice.json` | celé (830 stanic, Qa, M-denní průtoky) | 250 kB |
| denní průtoky | `public/data/prutoky/<stanice>.json` | jen vybraná stanice (1991–2025) | ~100 kB |
| srážky, teploty, výpar | `public/data/klima.json` | měsíční normály stanic ČHMÚ, celé | 90 kB |
| existující nádrže | `public/data/nadrze.json` | celé (141 nádrží) | 60 kB |

## Výpočetní mřížka

`Grid` (src/core/grid.js) – pravidelná mřížka v **EPSG:5514 (S-JTSK / Křovák)**: nativní CRS dat
ČÚZK, metrický → plocha buňky je přesně `res²` (Web Mercator by měl na 50° š. zkreslení plochy ~2,4×).
Zobrazení do mapy se převzorkuje (src/web/overlay.js, kontrolní body po 16 px + bilineární
interpolace transformace).

Paměť pro výpočet zátopy (N buněk oblasti):

| pole | typ | B/buňku |
|---|---|---|
| výšky | Float32Array | 4 |
| úroveň napojení L | Float32Array | 4 |
| stav (nenavštíveno / hráz) | Uint8Array | 1 |
| pořadí zpracování | Int32Array (jen zatopené buňky) | ≤ 4 |

Limit 16 M buněk (≈ 150 MB) = 20 × 20 km při 5 m. Priority-flood ale navštíví jen buňky pod
korunou, takže i velká oblast se spočte za desetiny sekundy; oblast se **zvětšuje adaptivně**
jen ve směru, kde se zátopa dotkla okraje, a při překročení limitu se zhrubne rozlišení
(2 → 5 → 10 → 20 m).

Prioritní fronta: binární halda nad typovanými poli (`Float64Array` klíčů, `Int32Array`
hodnot) s FIFO pro shodné klíče → deterministické šíření po plochých vodních hladinách v DMR.

2D model: `h` (Float32Array N), `qx` ((W+1)·H), `qy` (W·(H+1)), `hmax`, `arrival` → ~24 B/buňku;
6 M buněk ≈ 150 MB. Počítá se jen v obálce mokrých buněk.

## Struktura projektu

```
prehrady/
├─ index.html                 webová aplikace (Vite)
├─ vite.config.js             dev server + proxy /chmi → opendata.chmi.cz (ČHMÚ nemá CORS)
├─ src/
│  ├─ core/                   čisté výpočty bez DOM – běží v prohlížeči, workeru i v Node
│  │  ├─ grid.js              rastrová mřížka EPSG:5514
│  │  ├─ crs.js               proj4: WGS84 ↔ S-JTSK
│  │  ├─ heap.js              min-halda nad typovanými poli
│  │  ├─ rasterize.js         supercover rasterizace osy hráze, scanline vyplnění polygonů, staničení osy
│  │  ├─ reservoir.js         ★ zátopa (minimax priority-flood), čára H–A–V, přeliv, geometrie hráze
│  │  ├─ autoReservoir.js     adaptivní zvětšování oblasti a volba rozlišení
│  │  ├─ impacts.js           zasažené budovy, obyvatelé, plocha v obcích
│  │  ├─ inflow.js            výběr stanice na toku, MZP, vodní bilance, simulace plnění
│  │  ├─ climate.js           průměrné srážky a výpar v místě ze stanic ČHMÚ
│  │  ├─ breach.js            Froehlich 2008, regresní Qmax, hydrogram průlomu (Fread)
│  │  ├─ inertial.js          2D local-inertial model (LISFLOOD-FP), obálky v, h·v, kulminace
│  │  ├─ openEdges.js         kudy voda z 2D modelu odtéká: kraj sítě a údolí přes státní hranici
│  │  ├─ hazard.js            třídy ohrožení AIDR 7-3, intenzita IP, průběh v bodě
│  │  ├─ lineTracker.js       přerušení silnic a železnic vlnou (> 0,3 m) a jejich délka v trvalé zátopě
│  │  ├─ damBreak.js          sestavení 2D úlohy: nádrž + hráz + průlom (u existující celým tělesem)
│  │  ├─ damBody.js           těleso nové hráze: příčný řez, osa klenby, objem a hmotnost (docs/01, 4.6)
│  │  ├─ damHeights.js        volba výšky: nádrž a hráz pro nižší i vyšší koruny (docs/01, 4.7)
│  │  ├─ damShape.js          tvar tělesa v terénu: půdorys do mapy a síť pro 3D i s průlomem
│  │  ├─ breachTerrain.js     průlom v terénu 3D u existující hráze, jejíž těleso je v DMR
│  │  ├─ valley.js            kde hráz přetíná údolí (střed průlomu, nejhlubší místo dna), odvodnění terénu
│  │  ├─ damProfile.js        profil terénu pod osou hráze, kontrola tvaru (lomy, zavázání)
│  │  ├─ riverNet.js          říční síť: úsek pod hrází, povodí proti proudu, strom přítoků
│  │  ├─ shoreline.js         zpřesnění okraje zátopy na DMR 5G 2 m, břehová čára (marching squares),
│  │  │                       síť hladiny a zjemněný terén u břehu pro 3D
│  │  ├─ waveSurface.js       hladina vlny na vrcholech terénu 3D (okraj ve vrstevnici, u hráze po její osu)
│  │  ├─ bathymetry.js        syntetické dno nádrže (vzdálenosti, kalibrace na objem)
│  │  ├─ existingDam.js       existující nádrž: hráz a hladina ze ZABAGED, dno, zátopa
│  │  ├─ a05.js               výklad objemů prostorů DIBAVOD A05 (fyzikální kontrola)
│  │  ├─ waterLevel.js        zarovnání hladiny v DMR (bloky jiné hladiny, obnažené dno, snížená nádrž: břehová izočára, rovinná voda)
│  │  ├─ buildingTracker.js   průběžně sledované budovy a objekty při protržení
│  │  ├─ i18n.js              jazyk rozhraní: t('česky', 'English'), čísla a chyby podle jazyka
│  │  ├─ codeLists.js         číselníky s oběma jazyky: využití a druh budov, silnice, tratě, typ hráze
│  │  └─ damFromWater.js      osa hráze rybníka z vodní plochy a DMR (když v ZABAGED chybí)
│  ├─ data/
│  │  ├─ demProvider.js       dlaždicový DMR z ČÚZK ImageServeru, opakování stahování
│  │  ├─ staticVector.js      předpřipravené vektory ZABAGED nádrží, záloha na živý dotaz
│  │  ├─ tileCache.js         komprimovaná mezipaměť dlaždic DMR (Cache API, strop, LRU)
│  │  ├─ cuzkVector.js        RÚIAN/ZABAGED dotazy podle obálky (stránkování, časový limit, zrušení)
│  │  ├─ hydro.js             povodí, stanice, denní průtoky (předpřipravená data)
│  │  └─ riverData.js         načítání sítě toků DIBAVOD (topologie + dlaždice geometrie)
│  └─ web/
│     ├─ engine.js            mapa (Leaflet), kreslení hráze, worker, 3D, přehrávač – bez formulářů
│     ├─ store.js             stav rozhraní (useSyncExternalStore): parametry, výsledky, stav
│     ├─ ui/                  React komponenty: App (rozvržení, mapa, 3D, přehrávač, zápatí),
│     │                       panels (kroky 1–5), common (graf, pole, sekce), About (zdroje, algoritmy)
│     ├─ worker.js            výpočty mimo hlavní vlákno
│     ├─ overlay.js           převzorkování rastru 5514 → mapa, barevné škály
│     ├─ view3d.js           3D pohled (three.js, načítá se až na vyžádání)
│     ├─ charts.js            SVG grafy (H–A–V, výtok, histogram plnění)
│     ├─ arrows.js            vrstva šipek rychlosti proudění (canvas)
│     └─ style.css
├─ public/data/               předpřipravená celostátní data (malá, servírovaná webem)
├─ data/raw/                  stažená zdrojová data (DIBAVOD, ČHMÚ gpkg) – mimo git
├─ data/cache/                cache DMR dlaždic pro skripty v Node – mimo git
├─ tools/
│  ├─ download_data.sh        stažení zdrojových dat
│  ├─ prepare_data.py         raw → public/data (nádrže, stanice, povodí, denní průtoky)
│  ├─ prepare-odtok.mjs       Qa vodních útvarů ČHMÚ → odtok po úsecích říční sítě
│  ├─ prepare_klima.py        normály srážek a teplot a výpar stanic ČHMÚ → public/data/klima.json
│  ├─ analyze.mjs             analýza lokality z příkazové řádky (stejné jádro)
│  ├─ validate-reservoirs.mjs validace zátopy na existujících nádržích (DIBAVOD A05)
│  ├─ verify-dam-body.mjs   model tělesa hráze proti skutečným hrázím v DMR 5G (docs/01, 4.6)
│  ├─ verify-level.mjs      nezávislé ověření hladiny, objemu a odtoku průlomem (docs/06, kap. 7)
│  ├─ existing-dams.mjs     validace syntetického dna existujících nádrží
│  ├─ batch-reservoirs.mjs  dávkové zpracování všech nádrží → public/data/nadrze-tvar.json
│  ├─ prepare-nadrze.mjs    vektory ZABAGED k nádržím → public/data/nadrze/<id>.json
│  └─ nodeFetch.mjs           diskově cachovaný fetch pro Node
├─ test/                      node:test – analytické údolí, zachování hmoty, průlom, plnění, úplnost překladu
└─ docs/                      rešerše, architektura
```

## Říční síť v prohlížeči

`public/data/toky/` (z DIBAVOD A02/A01/A07, `python tools/prepare_data.py toky`):

| soubor | obsah | velikost |
|---|---|---|
| `sit.bin` | po úsecích typovaná pole: `next` (index po proudu), `tok`, délka, vlastní plocha povodí, střed (5514) | 6 MB |
| `odtok.bin` | specifický odtok úseků z Qa vodních útvarů ČHMÚ a bodové odběry a převody (`tools/prepare-odtok.mjs`) | 0,5 MB |
| `toky.json` | 118 tis. toků: TOK_ID, název, recipient | 2,7 MB |
| `<tx>_<ty>.json` | geometrie úseků v dlaždicích 10 × 10 km (Douglas–Peucker 5 m, delta-kódované celé metry) | 884 dlaždic, celkem 17 MB |

Topologie celé ČR se načte jednou (~40 ms na odvození ploch povodí a Strahlerova řádu
Kahnovým algoritmem). Geometrie se stahuje jen pro dlaždice úseků v povodí; u velkých povodí
se kreslí jen toky od takového Strahlerova řádu, aby v mapě bylo nejvýš 40 000 úseků
(canvas renderer).

## 3D pohled

Tlačítko „3D“ v mapě vezme aktuální výřez (nejvýš 30 × 30 km) a rozlišení DMR zvolí tak,
aby síť měla nejvýš ~500 tis. vrcholů (2–40 m). Podklad (ZTM nebo ortofoto) se stáhne
z ArcGIS `MapServer/export` ČÚZK **přímo v S-JTSK** se stejnou obálkou jako mřížka DMR,
takže textura sedí bez přepočtu. Převýšení je jen měřítko osy z celé scény – posuvník
nic nepřepočítává. U existující nádrže se do terénu vloží syntetické dno. Přítoky a osa
existující hráze se kreslí nad terén. three.js (~140 kB gzip) se načítá dynamickým importem až při prvním otevření.

**Klidná hladina** (`updatePool`, `setPool`) má tutéž břehovou čáru jako mapa. Zdroj je
nejjemnější mřížka, kterou aplikace má: DMR 5G 2 m načtený pro ostrý okraj, síť zátopy, nebo
terén 3D.
- `waterMesh`: vodorovná síť oříznutá břehovou čárou. Celé vodní plochy skládá z pásů, u břehu
  z trojúhelníků marching squares. Vrcholy sdílí, takže nemá trhliny (Klíčava 18,5 tis.
  trojúhelníků).
- `shoreBand`: čtverce terénu, kterými čára prochází, se nahradí jemnými výškami; v prstenci
  kolem se jemné výšky plynule mění v hrubé, takže pás navazuje beze spár. Stínování a podklad
  přebírá z hrubého terénu. Strop je 800 tis. trojúhelníků.
- Hloubku ukazuje textura (nejvýš 2048 px), ne barvy vrcholů.
- Celý přepočet při změně hladiny trvá ~90 ms (Klíčava, 2 m), u celého Orlíku ~130 ms.

**Těleso nové hráze** (`damParts`, `damMesh` v `damShape.js`, `setDam`). Příčný řez se vede podél osy
po 3 m a v každé stanici líce klesají, dokud nenarazí na terén; tam je pata. Síť je uzavřená
a zasahuje pod terén: beton k základové spáře, násyp 1,5 m.
- V ostrém lomu osy se řez otáčí na místě po 10°. Na vnější straně vznikne kužel, na vnitřní se
  tělesa obou úseků překryjí.
- Povrch mají na starosti textury v měřítku: tráva, štěrková cesta, kámen, beton s bloky po 15 m
  a pracovními spárami po 2 m.
- Při protržení se v tělese otevírá průlom. Je to tentýž lichoběžník jako v 2D modelu
  (`breachBottom`) v čase přehrávače.
- Stejné stanice dávají půdorys pro mapu (`damOutline`).
- Tlačítko „Na hráz“ postaví kameru na vzdušní stranu tak, aby se vešla celá koruna i vzdušní líc
  a terén z hráze zakrýval co nejméně (`lookAt`). Když je načtený jiný nebo hrubší výřez, stáhne
  nejdřív okolí hráze, aspoň 1,2 × 1,2 km v síti 2 m, u hrází nad 0,5 km v hrubší. Výřez mapy se nemění.
  U protržené hráze zabere jen okolí průlomu: 500 m koruny, u širokého průlomu trojnásobek jeho šířky.
- Po novém výpočtu zátopy se otevřený 3D pohled obnoví se stejným výřezem a kamerou; načtení jiného
  odkazu nebo scénáře ho zavře.

**Průlom v existující hrázi** (`terrainBreach`, `setBreach`). Těleso je součástí DMR, takže se průlom
ukáže snížením vrcholů terénu. Čára vyznačuje osu hráze v úrovni koruny a zůstane i nad průlomem.
- Místo, šířka, hloubka a sklon stěn jsou stejné jako v 2D modelu (`breachProfile`). Otevírá se stejně
  rychle (`breachOpen`), a to v čase přehrávače.
- Jiná je délka po vodě. Model na hrubé síti prohloubí i dno nádrže až do trojnásobku výšky hráze, aby
  voda měla kudy odtéct (docs/01, 4.3). Ve 3D by z toho byly jámy daleko od hráze, průlom tu proto
  končí s jejím tělesem.
- Pata líce je první místo aspoň v polovině hloubky průlomu, kde sklon terénu klesne pod 12 %. V ose
  údolí ji udává `valleyCrossing`. Za patou se dno průlomu vrací k terénu ve sklonu 1 : 2.
- Při okamžitém porušení zmizí celá hráz a odkryje se spojnice pat obou líců. Zbytky užší než tři
  vrcholy (vtokové věže, pilíře) se srovnají s okolím, jinak by čněly jako jehly.
- Odkrytá plocha má povrch zeminy, u postupného průlomu betonové nebo zděné hráze betonu.
- Prochází jen body souvislé s průlomem v koruně, takže trvá do 0,1 s, a to jednou pro každou simulaci.
  Vyzkoušeno na všech 141 hrázích, pro obvyklé porušení i pro přelití.

**Přehrávání vlny.** Hlavní vlákno ukládá každý snímek simulace řídce (indexy mokrých buněk
+ hloubka v cm jako Uint16; Pastviny 1 h po 30 s = 121 snímků, 3,2 MB; strop 400 MB, pak se
ředí). Interval snímků se volí tak, aby jich na celou simulaci bylo ~240 (min. 30 s).
Jeden přehrávač (▶/⏸, mezerník, časová osa, rychlost 1–30 min/s, smyčka) řídí 2D mapu
(zobrazení „animace“) i 3D pohled; mezi snímky lineárně interpoluje hloubky.
Ve 2D se převzorkování mřížky 5514 do pixelů mapy spočte jednou (`gridPixelMap`) a každý
krok jen přebarví `<canvas>` vrstvy (`CanvasOverlay`, bez kódování PNG) – ~30 ms na snímek
(1400 px). Sonda a připnuté body ukazují hloubku v čase přehrávače; dno v průlomu se přitom
snižuje stejně jako v modelu (`modelBed`). Vlna má ve 3D pevné
vrcholy (terénní síť), při každém kroku se přepíší jen jejich výšky, barvy a seznam trojúhelníků.
Hladinu na vrcholech počítá `waveSurface` bilineárně ze sítě modelu a u břehu ji protáhne
vodorovně pod terén, aby okraj ležel ve vrstevnici → ~3 ms na snímek u 226 tis. vrcholů.
Buňka modelu (20 m) bývá širší než betonová hráz. Dokud hráz stojí, bere proto hladinu u ní jen ze
stejné strany osy (`atDam`), jinak by voda prosvítala skrz zeď.
Kreslí se jen trojúhelníky, kde voda aspoň v jednom vrcholu vystupuje nad terén (`waveTriangles`);
suchá část sítě by jinak na vzdálených svazích terénem prosvítala.

## Rozhraní (React)

Leaflet, worker a 3D zůstávají imperativní v `engine.js`; React (`src/web/ui`) vykresluje jen
panely a ovládání. Obě strany sdílí malé úložiště `store.js`: engine do něj zapisuje výsledky
(souhrn nádrže, přítoky, stav simulace, legenda, přehrávač, stav aplikace) a čte z něj
parametry; komponenty se přihlašují selektory přes `useSyncExternalStore` a akce volají
`engine.*`. Velká pole (mřížky, snímky vlny) ve store nejsou – drží je engine.

Postup je rozdělen do pěti kroků (hráz → nádrž → dopady → přítok a plnění → protržení);
kroky 2–5 jsou zamčené, dokud není spočtená zátopa, po výpočtu se panel sám přepne na nádrž.

### Jazyk (čeština / angličtina)

Texty se píší přímo v kódu jako dvojice `t('česky', 'English')` (`src/core/i18n.js`) – žádné
klíče, které by se mohly rozejít s překladem. Tabulky (číselníky, literatura, zdroje dat) mají
dvojice `['česky', 'English']`. Úplnost hlídá `test/i18n.test.js`: projde celý `src/` a selže, když
text nebo popisek překlad nemá nebo je anglická polovina česky.
Výchozí jazyk určí `?lang=cs|en` v adrese, uložená volba (`localStorage`) a jinak jazyk
prohlížeče (cs/sk → čeština). Přepínač CZ/EN v záhlaví volá `engine.setLang`:

- nastaví jazyk v `i18n.js` i ve store (`lang`) a záhlaví stránky – React překreslí celé
  rozhraní, grafy mají jazyk v závislostech, čísla se formátují podle jazyka (`fmt` → `num`);
- přestaví přepínač mapových vrstev, obnoví sondu, popisky bodů a seznam objektů.

Přeloží se i to, co už na obrazovce je:

- hlášení, varování a legenda jsou ve store jako funkce `() => tr(…)`; text z nich složí `say()` až
  při vykreslení, popisky v mapě Leaflet až při najetí. Chyby se vyhazují jako
  `fail(() => tr(…))`, jejich `message` se čte v aktuálním jazyce;
- Web Worker jazyk nezná: běží v režimu `both`, ve kterém `t()` vrací obě verze zapsané v jednom
  řetězci. Ten smí být vložený do dalších textů, projde zprávou i chybou a rozbalí ho `say()`.

Z dat se překládají číselníky (`codeLists.js`): využití budov RÚIAN, druhy objektů, silnic a tratí
ZABAGED a typ hráze z A05. Jména obcí, toků, nádrží a institucí zůstávají česky.

## Strana nádrže

Volba „automaticky“: nejdřív **směr toku ze sítě DIBAVOD** – úsek, který osa hráze kříží,
se zorientuje podle napojení na následující úsek (`UTOKJN_ID`), u posledního úseku před
hranicí podle přítoků; nádrž je na straně bodu ~60 m proti proudu od křížení
(`flowAcross` v `riverNet.js`). Když osa žádný tok nekříží, rozhodne terén: na straně pod
hrází voda při hladině paty + 3 m „uteče“ níž; při nerozhodném výsledku (velmi plochá
řeka, chybějící DMR za hranicí – např. Labe u Hřenska) výše položený terén 100–400 m od paty.

## Sonda hloubky

Ovládací prvek „Sonda“ v mapě ukazuje pod kurzorem hloubku a kóty dna/hladiny nádrže
(z jemné 2 m mřížky, je-li načtena, jinak 5 m) a po spuštění simulace i aktuální a maximální
hloubku vlny, hladinu a čas příchodu. Text se obnoví i bez pohybu kurzoru: při přehrávání, změně
hladiny a jazyka. Režim „Připínat body“ ukládá body s popiskem, který se
aktualizuje při změně hladiny i s každým snímkem simulace; kliknutím na bod se smaže.

## Osa hráze bez ZABAGED (rybníky)

Hráz se nejdřív hledá ve vrstvě ZABAGED „Přehradní hráz, jez“ do 1,5 km od bodu A05; hráz
pojmenovaná po nádrži má přednost před jezy a jinými hrázemi. Bod A05 ale u velkých nádrží
leží i kilometry od hráze (Švihov, Nýrsko), proto se při neúspěchu hledá **hráz se jménem
nádrže do 5 km**.

51 ze 141 nádrží A05 (hlavně rybníky) linii hráze v ZABAGED nemá a jiná vrstva hrází tam není.
`damFromWater.js` ji odvodí: vybere polygon vodní plochy (shoda jména do 3 km, jinak největší
u bodu A05; koryta řek – „ostatní vodní plocha“ – mají nejnižší přednost), navzorkuje obvod
po 5 m, změří hladinu (medián DMR 10–20 m uvnitř) a nejnižší terén 25–90 m vně. Úseky břehu,
kde je venku terén pod hladinou (≥ 20 m, pokles ≥ 0,8 m), jsou hráze; osa je jeden oblouk
obvodu, který je pokryje všechny, posunutý na korunu (nejvyšší DMR 0–30 m vně). Výsledek nese
upozornění, ať uživatel osu zkontroluje. Polygon, hladina i semínko zátopy se převezmou z odvození
(u dlouhých os leží okolí středu osy často v rákosí nad hladinou – Velký Tisý).

**Obvodové hráze rybníků.** Okolí rybníků (mokřady, louky) leží často jen decimetry nad
hladinou a vodu drží nízké hráze, které DMR 5 m nezachytí. Když se voda při referenční hladině
rozlije na víc než 1,3× vodní plochy ZABAGED, nebo v DMR odteče pod referenční hladinou
(či pod hladinou ze skenu) mimo odvozenou osu, doplní se po obvodu polygonu pás terénu na kótu hladiny + 0,3 m (záplata DMR
`raise`, aplikovaná až po syntetickém dnu, aby ji vyhloubení navazujících vodních ploch
neprorazilo). Novozámecký rybník: plocha při kótě zásobního prostoru 187 → 79 ha (A05 80 ha).

**Nekonzistentní údaje A05.** U rybníků A05 často uvádí zásobní prostor včetně stálého
nadržení (zásobní = celkový objem) nebo stálé nadržení ≥ celkový objem – pak se kalibruje na
celkový objem. Když kóta A05 leží tak vysoko nad hladinou v DMR, že by už vrstva vody nad
vodní plochou měla víc než uvedený objem (Svět, Káňov), objem se vztáhne k hladině v DMR.
Když plocha A05 neodpovídá vodní ploše ZABAGED (poměr nad 1,6), kontroluje se plocha proti
ZABAGED. Ověření: `node tools/check-ponds.mjs` – spočteno 51/51, medián |ΔA| 6,8 %, do 20 % 28 z 33
nádrží s porovnatelnou plochou; objem do ±11 % u všech.

## Mezipaměť DMR na disku

`tileCache.js`: výšky se zaokrouhlí na mm, zakódují jako odchylka od gradientové predikce
(levý + horní − levý horní soused, zigzag varint) a zkomprimují `CompressionStream('deflate-raw')`.
Dlaždice 4,1 MB → ~1,3 MB (medián 39 dlaždic, 10–90 %: 0,84–1,55 MB), dekódování ~20 ms.
Na mm se zaokrouhlují i čerstvě stažené výšky (`decodeBsq`), takže první výpočet, výpočet
z mezipaměti i skripty v Node dávají přesně totéž. S přesností na cm (~0,8 MB) to neplatilo:
vodní hladina se v DMR pozná podle 2. diferencí do 1 cm a zaokrouhlení ji rozbilo.
Každý záznam nese v hlavičkách čas použití a velikost; po zápisu se nejdéle nepoužité
záznamy mažou pod strop 300 MB (Web Locks serializují úklid mezi hlavním vláknem
a workerem). Starší cache (`dem-tiles-v1`, `dem-v2`) se při prvním spuštění smažou.
Velikost a tlačítko „vymazat“ jsou v patičce panelu. Stahování z ČÚZK se při chybě 5xx/429
nebo výpadku spojení opakuje (0,5 / 1,5 / 4,5 s).

## Nová hráz = úplný reset

Nakreslení hráze, výběr existující nádrže, nový výpočet zátopy i „Smazat“ volají `resetAll()`:
zahodí výsledky a vrstvy mapy, vyprázdní panely, zastaví a smaže simulaci i její záznam,
zavře 3D, smaže sondy a legendu a pošle workeru `clear` (zahodí nádrž, simulaci
a syntetické dno). Každý běh má číslo `S.runId`: posílá se s požadavky workeru, worker ho
vrací ve všech odpovědích a hlavní vlákno zprávy jiných běhů zahodí. Výpočet předchozího
běhu ve workeru se přeruší při nejbližším hlášení stavu. Asynchronní úlohy v hlavním
vlákně (plnění, přítoky, stanice, dopady) po každém `await` kontrolují, že běh trvá.
Tlačítka proto zůstávají aktivní i během výpočtu – lze kdykoli přejít na jinou hráz.

**Posun osy výsledky nemaže.** Body nové hráze jsou tažitelné značky (`axisHandle`, zachytit jde
okolí 26 px, i prstem); při tažení se přepočítává profil a těleso. Liší-li se osa nebo nastavení od
spočtené zátopy (`isStale`), ukáže panel dole lištu s tlačítky „Přepočítat zátopu“ a „Vrátit změny“.
Za běhu simulace a u existující nádrže body posouvat nejde.

**Porovnání výšek** (`compareHeights`) počítá worker zprávou `heights` vedle zobrazené nádrže, kterou
nechá být. Po přepočtu na jinou výšku v téže ose, straně a rozlišení porovnání zůstane zobrazené.

## Simulace protržení – řízení

Worker drží stav řešiče (`sim`) a počítá po dávkách ~100 ms; mezi nimi zpracuje zprávy
`stop` (pozastavit – stav zůstává, lze `resume`), `reset` (zahodit vodu a vrátit zobrazení
nádrže) i nový výpočet. Zastavení tak reaguje do ~0,3 s i při jemné mřížce. Zrušit jde i příprava
2D modelu (stahování DMR): každá má pořadí `prep` a při dalším hlášení stavu skončí, když už není
poslední.

Tlačítka v kroku 5 odpovídají stavu simulace (`breakState`):

| stav | tlačítka |
|---|---|
| `idle` | Spustit simulaci |
| `running` | Pozastavit, Zrušit |
| `paused` | Pokračovat, Spustit znovu, Smazat vlnu |
| `done` | Pokračovat do X h (když je zadaná délka větší než spočtená), Spustit znovu, Smazat vlnu |

`breakInfo.opt` drží nastavení, se kterým je vlna spočtená. Když se od něj formulář nebo hladina
liší, panel to napíše a nové hodnoty platí až po dalším spuštění. Číselná pole hlídá `validParam`
(meze `LIMITS` ve `store.js`), a to i v odkazu a v načteném scénáři.

Síť řešiče je o 2–3 km na každou stranu větší než zobrazená oblast (docs/05). Worker proto všechna
pole před odesláním ořízne na výřez `view` a ke každému snímku přidá `left`: kdy vlna došla k mezi
dosahu a ke státní hranici a kolik vody za ně odteklo (`departures`).

Snímky přehrávání (řídké, hloubky v cm) nesou i složky rychlosti (Int16, cm/s), takže
průběh v připnutém bodě i šipky v libovolném čase jdou bez nového výpočtu. Po dokončení
lze zprávou `ensemble` spustit mezní scénáře nejistoty; worker je počítá postupně
na stejné oblasti a vrací jen obálky (`hmax`, `arrival`, `vmax`, `hvmax`, `tPeak`)
a řadu výtoku. Stav aplikace se zrcadlí do `location.hash` (`updateUrl`) a při načtení
se obnoví (`applyScenario`), viz docs/05.

## Tok výpočtu

1. Uživatel nakreslí osu hráze (WGS84) → převod do 5514.
2. Worker: `computeReservoirAuto` – obálka hráze + okraj → dlaždice DMR → priority-flood →
   při dotyku okraje zvětšit → výsledek (výšky, úrovně, pořadí, H–A–V, přeliv, geometrie hráze).
3. Hlavní vlákno: posuvník hladiny = průchod pořadím do `L ≤ h` (bez přepočtu), vykreslení.
4. Dopady: obálka zátopy → RÚIAN budovy + obce → vzorkování hloubek ve footprintu; silnice,
   železnice, mosty a tunely ZABAGED → délka pod hladinou. Po změně hladiny panel upozorní, pro
   kterou hladinu výsledek platí.
5. Plnění: povodí ČHMÚ v bodě paty → plocha; síť DIBAVOD → stanice na toku nádrže, jinak Qa ze součtu toků; srážky a výpar v místě → průměrná bilance
   (naplní se, nebo se ustálí na nižší hladině); denní řada → simulace. Výsledek simulace platí jen pro vstupy, ze kterých vznikl;
   paralelně síť DIBAVOD → úsek pod hrází → přítoky, stanice v povodí → mapa a strom toků.
6. Protržení: worker sestaví 2D úlohu na hrubší mřížce (10–40 m, u velkého dosahu i 80 m) pro
   nádrž + údolí pod hrází až po zvolený dosah (`modelArea`) a kus za ním, posílá snímky hloubek
   a řadu [čas, výtok z nádrže, hladina]; hladina se počítá z objemu vody v buňkách nádrže přes
   čáru objemů (objem 2D sítě přepočtený na objem čáry při výchozí hladině).
   Na konci max. hloubky a časy prvního zaplavení (hloubka > 10 cm) → dopady stejně jako v bodě 4,
   navíc nejdřívější zaplavení každé budovy a obce. Buňky nádrže (počáteční voda a napojené buňky
   s terénem pod hladinou – hrubá síť nezachytí břeh přesně) se z dopadů i mapy zaplavení vyřazují.
7. Zasažené objekty při protržení (`buildingTracker.js`): hlavní vlákno po každém snímku vede
   pro buňky průběžnou max. hloubku a čas prvního zaplavení a značí dlaždice 1 × 1 km, kam voda
   nově dotekla. Jednou za sekundu se pro tyto dlaždice stáhnou budovy RÚIAN, obce a budovy
   ZABAGED se známým druhem (škola, hasiči, zdravotnictví, rozvodna…); každá dlaždice jen
   jednou, nejvýš 3 současně. Stav budovy (čas zasažení, max. a okamžitá hloubka) se počítá
   z polí po buňkách, takže později stažená budova nic nezmešká. Panel ukazuje průběžné počty,
   seznam objektů (filtr významné / obytné / vše, export CSV, klik = mapa) a při přehrávání stav
   v zobrazeném čase; po konci se souhrn dopadů spočte z týchž budov bez dalšího stahování.

## Další kroky (návrh)

- **WebGPU** port `inertial.js` (compute shader, stejná schémata) – 50–100× rychlejší, umožní 5 m
  rozlišení pro desítky km údolí.
- Plné SWE (HLLC + hydrostatická rekonstrukce) pro blízké okolí průlomu; srovnání s inertial.
- Drsnost (Manning n) z využití území ZABAGED (les 0,10, louka 0,035, zástavba 0,08…).
- Batymetrie koryta: zahloubení koryta podle šířky toku ZABAGED a Qa (režimové vztahy).
- Čáry objemů z manipulačních řádů (kde je správce poskytne) místo syntetického dna;
  porovnání tvaru dna s GLOBathy; malé nádrže a rybníky z polygonů A05 (`OBJEM`, `HLOUBKA`).
- Kaskády nádrží: protržení horní nádrže a průchod vlny dolní nádrží (síť DIBAVOD dává pořadí).
- Seznam kandidátních profilů z Generelu LAPV (ruční digitalizace PDF) a automatické hledání
  profilů (maximalizace V/objem hráze, à la Stocks et al. 2021).
- Export hloubek a obálek vlny do GeoTIFF/GeoPackage (dnes jen CSV a GeoJSON zátopy).
