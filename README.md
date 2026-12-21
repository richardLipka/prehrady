# Přehrady ČR – zátopa, plnění a protržení hráze

Webová aplikace (React + Leaflet, vše běží v prohlížeči) pro vizualizaci hypotetických přehrad v České
republice z otevřených dat:

1. **Nakreslíte osu hráze** do mapy a zadáte výšku → aplikace stáhne digitální model reliéfu
   ČÚZK (DMR 4G/5G) jen pro okolí a spočte **zátopu, hladinu, objem a čáru zatopených ploch
   a objemů**, upozorní na obtékání hráze nebo přeliv sedlem.
2. **Co se zaplaví:** budovy z RÚIAN (typ, počet bytů → odhad obyvatel) a plocha v obcích.
3. **Plnění:** plocha povodí z rozvodnic ČHMÚ, analogová vodoměrná stanice, denní průtoky
   1991–2025 (u zrušených stanic posledních 35 let měření) → rozdělení doby naplnění s ohledem na minimální zůstatkový průtok a výpar.
4. **Protržení hráze:** parametry průlomu (Froehlich 2008), regresní kulminace a 2D model
   šíření vlny (local inertial, LISFLOOD-FP) – animace hloubek, max. hloubky, čas prvního
   zaplavení, výtok z nádrže a pokles hladiny, průběžně sledované zasažené budovy a významné
   objekty (škola, hasiči, zdravotnictví…) s časem zaplavení a hloubkou, obce.
5. **Ohrožení a nejistota:** mapy max. rychlosti, kulminace, doby zaplavení a tříd ohrožení
   H1–H6 (AIDR 7-3), šipky rychlosti proudění, průběh hloubky a rychlosti v připnutém bodě,
   přerušené silnice a železnice s časem, pásmo nejistoty ze dvou mezních scénářů průlomu
   a drsnosti (Wahl 2004).
6. **Sdílení:** scénář (hráz, parametry, hladina, body, simulace) v odkazu `#n=…`/`#d=…`,
   uložení a načtení jako JSON.

Podrobnosti: [docs/01-reserse.md](docs/01-reserse.md) (data, algoritmy, literatura, validace),
[docs/02-architektura.md](docs/02-architektura.md) (struktura, datové struktury, paměť),
[docs/03-analyza-kodu.md](docs/03-analyza-kodu.md) (výkon a kvalita),
[docs/05-vlna-ohrozeni-nejistoty.md](docs/05-vlna-ohrozeni-nejistoty.md) (modely vlny, ohrožení, nejistota, formát odkazu).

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
node tools/prepare-nadrze.mjs   # ZABAGED hráze a vodní plochy existujících nádrží
```

## Nasazení jako statický web

Aplikace nepotřebuje žádný server – vše počítá prohlížeč. Node.js slouží jen k sestavení:

```powershell
npm run build      # → dist/ (statické soubory, ~125 MB včetně dat)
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
npm run validate   # srovnání s oficiálními parametry existujících nádrží
node tools/existing-dams.mjs Pastviny Seč   # syntetické dno existujících nádrží vs. DIBAVOD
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
