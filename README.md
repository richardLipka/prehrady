# Přehrady ČR

**Aplikace běží na <https://richardlipka.github.io/prehrady/>**, nic se neinstaluje.

Nakreslete v mapě hráz a uvidíte, jaká nádrž za ní vznikne, co zaplaví, jak dlouho se bude plnit a co by
způsobilo její protržení. Totéž jde vyzkoušet na 141 existujících českých nádržích. Vše počítá prohlížeč
z otevřených dat, na mapě i ve 3D, česky a anglicky.

![Navržená nádrž na Svitavě nad Bílovicemi: zátopa, břehová čára, objem a rozměry hráze](docs/img/nadrz.jpg)

*Czech Dams is a browser application built on Czech open data. Draw a dam on the map to get the reservoir, the size
and mass of the dam, the flooded buildings and roads, the filling time and the flood wave after a failure, on
the map and in 3D. It also covers 141 existing reservoirs. Switch to English with CZ/EN in the header or open
[the English version](https://richardlipka.github.io/prehrady/?lang=en). The documentation is in Czech.*

## Co umí

### Návrh hráze a nádrže

Typ hráze je sypaný val, betonová zeď, nebo betonová klenba. Aplikace spočte zátopu, objem, čáru ploch
a objemů a rozměry a hmotnost tělesa. Osu jde v mapě přetahovat. Porovnání výšek ukáže, kolik vody přinese
nižší a vyšší hráz. Panel vypíše i zaplavené budovy, obyvatele, silnice, železnice a obce.

![Klenbová hráz ve 3D na skutečném terénu](docs/img/hraz-3d.jpg)

### Vodní toky podle síly

Barva a šířka čáry ukazují průměrný průtok, od potoků po Labe. Na prázdné mapě toky vyniknou nejlépe.

![Hlavní toky České republiky na prázdné mapě, barva a šířka podle průtoku](docs/img/toky-cr.jpg)

Stejně se kreslí i ve 3D.

![Toky ve 3D na terénu bez mapového podkladu](docs/img/toky-3d.jpg)

### Přítok a plnění

Strom přítoků nad hrází s délkou, povodím a průtokem. Přítok do nádrže je skutečný průtok toku v místě
hráze, ne součet přítoků. Z denních průtoků ČHMÚ, deště a výparu vyjde, jak dlouho se nádrž plní, nebo na
jaké hladině se ustálí.

![Povodí Svitavy nad hrází se stanicemi a stromem přítoků](docs/img/pritoky.jpg)

### Protržení hráze

2D model spočte postup vlny údolím: hloubky, rychlosti, čas příchodu, třídy ohrožení H1–H6, zasažené budovy
a přerušené silnice. Dva mezní scénáře ukážou nejistotu. Vlnu lze přehrát na mapě i ve 3D.

![Největší hloubka vlny a zasažené budovy v Brně](docs/img/vlna.jpg)

![Vlna ve 3D pět minut po protržení](docs/img/vlna-3d.jpg)

Celý scénář jde sdílet odkazem nebo uložit do souboru.

## Upozornění

Orientační model pro vizualizaci a výuku, **ne projekční ani havarijní podklad**. Dno existujících nádrží je
odhad, tvar hráze předběžný návrh a parametry průlomu mají velkou nejistotu. Jak model počítá a jak přesně,
popisuje [docs/model.md](docs/model.md).

## Spuštění

Je potřeba Node.js 22.

```powershell
npm install
npm run dev        # http://localhost:5176
npm test           # testy
npm run build      # statický web do dist/
npm run preview    # kontrola sestaveného webu, http://localhost:5177
```

Složku `dist/` stačí nahrát na libovolný statický hosting, funguje i v podadresáři. Push do `main` ji
zveřejní na GitHub Pages. Strukturu kódu, formáty dat a odkaz na scénář popisuje
[docs/architektura.md](docs/architektura.md).

## Příprava dat

Data v `public/data` jsou součástí projektu. Obnovit je jde takto (Python 3 a asi 1 GB stažených dat):

```powershell
bash tools/download_data.sh
pip install -r requirements.txt
python tools/prepare_data.py nadrze stanice povodi toky daily
node tools/prepare-odtok.mjs              # průtoky toků; --overeni jen vypíše přesnost
python tools/prepare_klima.py             # srážky, teploty a výpar (stáhne asi 270 MB)
node tools/prepare-nadrze.mjs             # hráze a vodní plochy existujících nádrží
node tools/prepare-nadrze.mjs --doplnit   # jejich rozšíření o toky a potřebné okolí
```

## Příkazová řádka

```powershell
node tools/analyze.mjs --obec "Nové Heřminovy" --tok Opava --vyska 25 --typ zed --pulka 1100 --protrzeni --hodin 2
npm run validate                   # nezávislé ověření hladiny, objemu a průlomu u 141 nádrží
node tools/verify-dam-body.mjs     # rozměry tělesa proti skutečným hrázím
node tools/batch-reservoirs.mjs    # tvar dna všech nádrží → public/data/nadrze-tvar.json
```

## Autor a licence

© 2026 [Richard Lipka](https://home.zcu.cz/~lipka/), Katedra informatiky a výpočetní techniky,
Fakulta aplikovaných věd, Západočeská univerzita v Plzni. Zdrojový kód je pod licencí [MIT](LICENSE).
Loga KIV a FAV jsou majetkem ZČU.

Data © ČÚZK (CC BY 4.0), ČHMÚ, VÚV TGM (DIBAVOD), ČSÚ a přispěvatelé OpenStreetMap; úplný přehled je
v aplikaci v okně „O aplikaci, zdroje dat a algoritmy“.
