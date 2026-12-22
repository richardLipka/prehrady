# Architektura

Statická webová aplikace bez serveru: React kreslí panely, Leaflet mapu, three.js 3D pohled a výpočty běží
ve Web Workeru. Co se počítá, popisuje [model.md](model.md).

## Struktura

```
src/core/      výpočty bez DOM; běží v prohlížeči, ve workeru i v Node
  grid, crs, heap, rasterize       mřížka, souřadnice, fronta, rasterizace osy
  reservoir, autoReservoir         zátopa, čára ploch a objemů, volba oblasti a rozlišení
  shoreline                        zpřesněný okraj, břehová čára, hladina a břeh pro 3D
  damProfile, damBody, damShape    profil osy, rozměry tělesa, jeho půdorys a síť pro 3D
  damHeights                       porovnání výšek hráze
  riverNet                         síť toků, průtok, povodí proti proudu, strom přítoků
  inflow, climate                  průtok v profilu, plnění, srážky a výpar
  existingDam, a05, waterLevel, bathymetry, damFromWater, valley     existující nádrže a jejich dno
  breach, damBreak, breachTerrain  průlom, sestavení 2D úlohy, průlom v terénu 3D
  inertial, openEdges, waveSurface řešič vlny, odtok přes kraj sítě, hladina vlny pro 3D
  hazard, impacts, buildingTracker, lineTracker    ohrožení, budovy, silnice a železnice
  i18n, codeLists                  čeština a angličtina, číselníky
src/data/      načítání: DMR (demProvider, tileCache), ČÚZK (cuzkVector, staticVector),
               hydrologie (hydro, riverData)
src/web/       engine.js – mapa, kreslení, worker, 3D a přehrávač; store.js – stav rozhraní
               streams.js – barvy a šířky toků; view3d.js, overlay.js, arrows.js, charts.js, worker.js
  ui/          App (rozvržení), panels (kroky 1–5), common, About
tools/         příprava dat, ověření, příkazová řádka
public/data/   předpřipravená data (130 MB), součást webu
test/          node:test
```

## Data v `public/data`

| soubor | obsah | vytváří |
|---|---|---|
| `nadrze.json`, `stanice.json`, `povodi/`, `prutoky/` | nádrže A05, stanice, rozvodnice po dlaždicích 20 km, denní průtoky | `prepare_data.py nadrze stanice povodi daily` |
| `toky/sit.bin`, `toky/toky.json`, `toky/<x>_<y>.json` | topologie 250 tis. úseků, názvy toků, geometrie po dlaždicích 10 km | `prepare_data.py toky` |
| `toky/odtok.bin`, `toky/hlavni.json` | odtok po úsecích a známé průtoky; toky nad 1 m³/s pro malá měřítka | `prepare-odtok.mjs` |
| `klima.json` | normály srážek, teplot a výparu | `prepare_klima.py` |
| `nadrze/<id>.json`, `nadrze-tvar.json` | hráz a vodní plocha ZABAGED; parametry dna | `prepare-nadrze.mjs`, `batch-reservoirs.mjs` |

`odtok.bin`: počet úseků N (int32), N × odtok v setinách l/s/km² (uint16), počet známých míst (int32)
a pro každé číslo úseku (int32), Qa v m³/s a plocha v km² (float32).

Statický web nemá proxy, proto jsou data ČHMÚ (bez CORS) připravená předem. Služby ČÚZK se volají přímo
z prohlížeče; dotazy mají časový limit a opakují se.

## Průběh výpočtu

1. Osa hráze se převede do S-JTSK a worker stáhne dlaždice DMR. Oblast se zvětšuje jen tam, kde se zátopa
   dotkla okraje; při překročení 16 mil. buněk se zhrubne rozlišení.
2. Posuvník hladiny jen prochází seřazené buňky, nic nepřepočítává.
3. Dopady, plnění, přítoky a protržení se počítají na vyžádání, každé jako samostatná úloha.
4. Každý běh má číslo. Zprávy workeru a dokončené dotazy z dřívějšího běhu se zahodí, takže lze kdykoli
   přejít na jinou hráz.
5. Vlna běží ve workeru po dávkách asi 100 ms, jde ji pozastavit, prodloužit i zrušit. Snímky se ukládají
   řídce (mokré buňky, hloubka v cm) a přehrávač mezi nimi interpoluje.

Velká pole drží `engine.js` a worker, ve `store.js` je jen stav pro React (`useSyncExternalStore`).

## Výkon

Čas výpočtu tvoří hlavně řešič vlny. Pro každý řádek sítě si drží rozsah mokrých buněk a suché vynechává.
Nové Heřminovy (hráz 25 m, vlna 2 h, 20 m) trvají i se zátopou a dopady asi 14 s. Síť toků celé
republiky se načte jednou (asi 40 ms), strom přítoků i u největšího povodí do 0,2 s.

Výšky se ukládají do mezipaměti prohlížeče (`tileCache.js`): zaokrouhlené na mm, komprimované asi na
1,3 MB na dlaždici, nejvýš 300 MB; nejdéle nepoužité se mažou. Přesnost na mm je potřeba, vodní hladina
se v DMR pozná podle odchylek pod 1 cm. Velikost a tlačítko „vymazat“ jsou v zápatí.

## Mapa a toky

Vrstva toků je v každém měřítku: do zoomu 9 `hlavni.json`, od zoomu 10 dlaždice s podrobností podle měřítka.
Styl určuje jediné místo, `streams.js`. Podklad „Prázdná mapa“ je bez dlaždic a toky zapne sám.

## 3D pohled

- Načítá se až při otevření. Terén má nejvýš asi 500 tis. vrcholů, podklad se stahuje přímo v S-JTSK.
- Toky leží na terénu jako čáry s šířkou v pixelech (`LineSegments2`); přes vlnu se zeslabí.
- Hladina je síť oříznutá břehovou čárou, terén se podél ní zjemní.
- Těleso nové hráze je uzavřená síť usazená do terénu a průlom se v ní otevírá podle přehrávače.
  U existující hráze se snižují vrcholy terénu.
- Převýšení je jen měřítko svislé osy.

## Jazyk

Texty se píší jako dvojice `t('česky', 'English')`, bez klíčů. Úplnost hlídá `test/i18n.test.js`. Hlášení
a popisky jsou funkce, takže se při přepnutí přeloží i to, co už je na obrazovce; worker posílá obě verze.
Jazyk určí `?lang=cs|en`, uložená volba, nebo jazyk prohlížeče.

## Odkaz na scénář

```
#n=414004&r2=40&km=8&hrs=1&p=50.0907,16.5876&sim=1           existující nádrž (id A05)
#d=49.81,13.10;49.812,13.104&h=20&dt=arch&lvl=412.5&sim=1    nakreslená hráz (šířka, délka)
```

| klíč | význam | klíč | význam |
|---|---|---|---|
| `n` | nádrž | `m` | režim průlomu |
| `d` | body osy hráze | `r2` | síť 2D modelu [m] |
| `dt` | typ: `fill`, `gravity`, `arch` | `km` | dosah od hráze [km] |
| `h`, `fb` | výška a převýšení [m] | `hrs` | délka simulace [h] |
| `r`, `sd` | rozlišení a strana nádrže | `p`, `v` | připnuté body, výřez mapy |
| `lvl` | hladina [m n. m.] | `sim=1` | spustit protržení |

Co v odkazu chybí, má obvyklou hodnotu. Uložený JSON obsahuje totéž.

## Vydání

Push do `main` spustí `.github/workflows/pages.yml`: testy, sestavení a zveřejnění na GitHub Pages. Číslo
verze v zápatí je z `package.json` a vede na vydání `v<verze>`; při zvýšení verze je proto třeba vytvořit
i stejnojmenný tag.
