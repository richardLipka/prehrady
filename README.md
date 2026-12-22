# Přehrady ČR – zátopa, plnění a protržení hráze

**Aplikace běží na <https://richardlipka.github.io/prehrady/>** – nic se neinstaluje.

Webová aplikace (React + Leaflet + three.js, vše běží v prohlížeči) pro vizualizaci hypotetických
i existujících přehrad v České republice z otevřených dat. Rozhraní je **česky i anglicky** (přepínač CZ/EN v záhlaví, nebo `?lang=en`
v adrese); dokumentace v `docs/` je česky.

*Czech Dams – a browser application for flooding, filling and failure of hypothetical and existing dams
in the Czech Republic, built on open data (ČÚZK, ČHMÚ, DIBAVOD). Draw an embankment, a concrete wall or an
arch and get the reservoir, the size and mass of the dam, the affected buildings, the filling time and the
flood wave after a failure, on the map and in 3D. The interface is available in Czech and
English (CZ/EN switch in the header or `?lang=en`); the documentation in `docs/` is in Czech.*

1. **Nakreslíte osu hráze** do mapy, zvolíte typ (sypaný val, betonová zeď, betonová klenba)
   a výšku → aplikace stáhne digitální model reliéfu
   ČÚZK (DMR 4G/5G) jen pro okolí a spočte **zátopu, hladinu, objem a čáru zatopených ploch
   a objemů**, upozorní na obtékání hráze nebo přeliv sedlem.
   Navrhne i **těleso hráze**: tloušťku u paty, objem a hmotnost stavby, půdorys v mapě a model
   ve 3D. Jde o předběžný návrh podle základních vzorců ověřený na českých hrázích, ne o statický posudek.
   Body osy jde v mapě **přetáhnout**. **Porovnání výšek** ukáže objem nádrže, zatopenou plochu, objem hráze
   a množství vody na 1 m³ hráze pro nižší i vyšší hráze v téže ose.
   U **existujících nádrží** (141 z DIBAVOD A05) se dno pod hladinou dopočte jako syntetická
   batymetrie: údaje A05 s fyzikální kontrolou výkladu prostorů, dno nejhlubší v ose toku
   ZABAGED a bez uzavřených prohlubní, parametry z dávkového zpracování.
2. **Co se zaplaví:** budovy z RÚIAN (typ, počet bytů → odhad obyvatel), silnice I.–III. třídy
   a železnice s délkou pod vodou (mosty nad hladinou a tunely se nepočítají) a plocha v obcích.
   Budovy se stahují jen pro dlaždice 1 × 1 km zasažené vodou (souběžně, s časovým limitem
   a průběhem), takže výpočet zvládne i údolí s městem (tisíce budov).
3. **Plnění:** plocha povodí z rozvodnic ČHMÚ, průtoky stanice, která tok nádrže opravdu měří
   (v povodí nebo pod hrází), denní řada 1991–2025 (u zrušených stanic posledních 35 let měření) → rozdělení doby naplnění s ohledem na minimální zůstatkový průtok, déšť a výpar.
   Když tok žádná stanice neměří, Qa je součet odtoku toků nad hrází z vodních útvarů ČHMÚ.
   Průměrné srážky a výpar v místě se předvyplní z měření ČHMÚ a dají se přepsat; průměrná bilance řekne,
   zda se nádrž naplní, nebo na jaké hladině se ustálí.
4. **Protržení hráze:** parametry průlomu (Froehlich 2008), regresní kulminace a 2D model
   šíření vlny (local inertial, LISFLOOD-FP) – animace hloubek, max. hloubky, čas prvního
   zaplavení, výtok z nádrže a pokles hladiny, průběžně sledované zasažené budovy a významné
   objekty (škola, hasiči, zdravotnictví…) s časem zaplavení a hloubkou, obce. U existující
   hráze se průlom prořízne celým tělesem, jak ho zachytil DMR, a ve 3D je vidět, jak se otevírá.
   Zadaný dosah vlnu nezadrží: voda přes něj i přes státní hranici odtéká dál údolím a aplikace
   ukáže, kolik a kdy.
5. **Ohrožení a nejistota:** mapy max. rychlosti, kulminace, doby zaplavení a tříd ohrožení
   H1–H6 (AIDR 7-3), šipky rychlosti proudění, průběh hloubky a rychlosti v připnutém bodě,
   přerušené silnice a železnice s časem, pásmo nejistoty ze dvou mezních scénářů průlomu
   a drsnosti (Wahl 2004).
6. **3D pohled:** skutečný terén s mapou nebo ortofotem, klidná hladina s hladkou břehovou čárou,
   navržená i existující hráz s průlomem a přehrávání vlny.
7. **Sdílení:** scénář (hráz, parametry, hladina, body, simulace) v odkazu `#n=…`/`#d=…`,
   uložení a načtení jako JSON.

Podrobnosti: [docs/01-reserse.md](docs/01-reserse.md) (data, algoritmy, literatura, validace),
[docs/02-architektura.md](docs/02-architektura.md) (struktura, datové struktury, paměť),
[docs/03-analyza-kodu.md](docs/03-analyza-kodu.md) (výkon a kvalita),
[docs/04-provoz-bez-serveru.md](docs/04-provoz-bez-serveru.md) (statický provoz),
[docs/05-vlna-ohrozeni-nejistoty.md](docs/05-vlna-ohrozeni-nejistoty.md) (modely vlny, ohrožení, nejistota, formát odkazu),
[docs/06-davkove-zpracovani-nadrzi.md](docs/06-davkove-zpracovani-nadrzi.md) (dávkové zpracování 141 nádrží, výklad A05, tvar dna).

## Spuštění

```powershell
npm install
npm run dev        # http://localhost:5176
npm test           # jednotkové testy
```

Předpřipravená data v `public/data` jsou součástí projektu. K jejich obnovení:

```powershell
bash tools/download_data.sh
pip install -r requirements.txt
python tools/prepare_data.py nadrze stanice povodi toky daily
node tools/prepare-odtok.mjs    # průměrný odtok toků z Qa vodních útvarů ČHMÚ
python tools/prepare_klima.py   # průměrné srážky, teploty a výpar stanic ČHMÚ (stáhne si asi 2 300 souborů, 270 MB)
node tools/prepare-nadrze.mjs   # ZABAGED hráze a vodní plochy existujících nádrží
node tools/prepare-nadrze.mjs --doplnit   # rozšíření o toky a oblasti, které výpočet opravdu potřebuje
```

## Nasazení jako statický web

Aplikace nepotřebuje žádný server – vše počítá prohlížeč. Node.js slouží jen k sestavení:

```powershell
npm run build      # → dist/ (statické soubory, ~130 MB včetně dat)
npm run preview    # kontrola sestaveného webu na http://localhost:5177
```

Složku `dist/` stačí nahrát na libovolný statický hosting (GitHub Pages, Netlify, IIS…),
cesty jsou relativní, takže funguje i v podadresáři. Pro GitHub Pages je připraven
workflow `.github/workflows/pages.yml` (Settings → Pages → Source: GitHub Actions).
Otevření `index.html` přímo ze souboru (`file://`) nefunguje – prohlížeče tak nepovolí
moduly ani načítání dat. Podrobnosti: [docs/04-provoz-bez-serveru.md](docs/04-provoz-bez-serveru.md).

## Příkazová řádka

```powershell
node tools/analyze.mjs --obec "Nové Heřminovy" --tok Opava --vyska 25 --pulka 1100 --protrzeni --hodin 2
node tools/analyze.mjs --obec "Nové Heřminovy" --tok Opava --vyska 25 --pulka 1100 --typ zed   # val, zed, klenba
npm run validate   # srovnání s oficiálními parametry existujících nádrží
node tools/existing-dams.mjs Pastviny Seč   # syntetické dno existujících nádrží vs. DIBAVOD
node tools/batch-reservoirs.mjs             # dávkové zpracování všech nádrží → public/data/nadrze-tvar.json
node tools/verify-level.mjs                 # nezávislé ověření hladiny, objemu a odtoku průlomem u všech nádrží
node tools/verify-dam-body.mjs              # model tělesa hráze proti rozměrům skutečných hrází
```

## Upozornění

Orientační model pro vizualizaci a studijní účely, **nikoli projekční ani havarijní podklad**.
DMR nezachycuje dno existujících vodních ploch, 2D model zanedbává konvektivní člen,
parametry průlomu jsou empirické s velkou nejistotou (±50 % i více).

Data © ČÚZK (CC BY 4.0), ČHMÚ, VÚV TGM (DIBAVOD), © přispěvatelé OpenStreetMap.

## Autor a licence

© 2026 [Richard Lipka](https://home.zcu.cz/~lipka/), Katedra informatiky a výpočetní techniky,
Fakulta aplikovaných věd, Západočeská univerzita v Plzni. Zdrojový kód pod licencí
[MIT](LICENSE); data podléhají licencím svých poskytovatelů (přehled v aplikaci, dialog
„O aplikaci, zdroje dat a algoritmy“). Loga KIV a FAV jsou majetkem ZČU.
