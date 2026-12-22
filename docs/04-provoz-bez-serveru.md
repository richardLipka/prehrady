# Provoz jen v prohlížeči, bez Node.js serveru (20. 12. 2026)

**Stav 22. 12. 2026:** zvolena varianta A, aplikace běží na GitHub Pages:
<https://richardlipka.github.io/prehrady/>. Každý push do `main` ji po úspěšných testech znovu zveřejní.

Otázka: lze aplikaci provozovat bez `npm run dev` (Node.js / Vite)? Nejdřív rozbor, poté
provedené úpravy (oddíl *Stav po úpravách* na konci).

## Závěr

**Ano, už teď téměř beze změn.** Všechny výpočty (zátopa, plnění, 2D model protržení, 3D)
běží v prohlížeči a ve Web Workeru, server nic nepočítá. Node.js je potřeba jen při
**vývoji a sestavení** (`vite build`), Python jen k **přípravě dat** (`tools/prepare_data.py`).
Výsledek sestavení `dist/` je čistě statický web (125 MB, téměř vše data) a stačí mu
libovolný statický hosting.

Jediná funkce závislá na Node je **proxy na ČHMÚ** (`/chmi` ve `vite.config.js`), a to jen
jako záloha pro denní průtoky stanic, které nejsou předpřipravené. Po úpravách se proxy
používá jen při vývoji (`import.meta.env.DEV`).

Ověřeno: `dist/` servírovaný obyčejným `python -m http.server` – načtení Pastvin, zátopa
za 5 s, povodí ČHMÚ, síť přítoků, 6 analogových stanic, ostrý okraj z DMR 5G. Vše funguje.

## Co za běhu potřebuje síť

| zdroj | odkud | CORS | bez Node |
|---|---|---|---|
| DMR 5G/4G (ImageServer `exportImage`) | ags.cuzk.gov.cz | ✅ vrací `Access-Control-Allow-Origin` pro libovolný původ | funguje |
| ZABAGED, RÚIAN (REST `query`) | ags.cuzk.gov.cz | ✅ | funguje |
| podkladové mapy, vrstevnice, ZTM/ortofoto pro 3D | ags.cuzk.gov.cz, OSM | ✅ (dlaždice obrázků CORS nepotřebují, textura 3D ano – má ho) | funguje |
| síť toků DIBAVOD, povodí, stanice, nádrže | `public/data` (statické JSON, 26+27 MB + drobné) | stejný původ | funguje |
| osa hráze a vodní plochy existujících nádrží (ZABAGED) | `public/data/nadrze/<id>.json` (33 MB, 141 nádrží); mimo pokrytí živý dotaz | stejný původ | funguje, bez ČÚZK vektorů |
| vodní toky v mapě | vrstva „Vodní toky DIBAVOD“ z `public/data/toky` (WMS ZABAGED zůstává jako volba) | stejný původ | funguje |
| denní průtoky – 564 předpřipravených stanic | `public/data/prutoky` (39 MB) | stejný původ | funguje |
| denní průtoky přímo z ČHMÚ | opendata.chmi.cz | ❌ **bez CORS** (preflight 405, odpověď bez hlavičky) | nefunguje – proto předpřipravená data |

Pozn.: aplikace nabízí jen stanice s charakteristikami Qa (588 z 831). Původní odhad
„286 chybějících stanic“ byl nadsazený – chybělo 43 a ČHMÚ pro ně v letech 1991–2025
denní průtoky nezveřejňuje (39 má řadu jen před rokem 1991, 3 jen vodní stavy, 1 nic).

## Varianty provozu

### A) Statický hosting (doporučeno)
GitHub Pages, Netlify, Cloudflare Pages, školní/firemní web, IIS, nebo lokálně
`python -m http.server` v `dist/`.
- Build má relativní cesty (`base: './'`), takže funguje v libovolném podadresáři
  (GitHub Pages `/<repo>/`) bez přestavění.
- HTTPS je nutné pro Cache API (mezipaměť DMR) – hostingy ho mají, `localhost` je výjimka.
- Limity hostingů: GitHub Pages ≤ 1 GB repozitář, soubory ≤ 100 MB – data (124 MB, největší
  soubor `toky/sit.bin` 6 MB) vyhoví.

### B) Otevření `index.html` dvojklikem (`file://`)
**Nefunguje** a bez větší přestavby fungovat nebude (ověřeno – mapa i seznam nádrží se nenačtou):
- ES moduly a modulový Web Worker se z `file://` nenačtou (původ `null`).
- `fetch` na lokální JSON z `file://` prohlížeče blokují.
- Cache API a Service Worker vyžadují zabezpečený kontext.
Obejít by to šlo jen sloučením do jednoho HTML (vite-plugin-singlefile, worker jako blob)
a načítáním dat přes `<input type="file">` / File System Access API nebo jejich vložením
(124 MB do HTML je nepraktické). Nedoporučuji.

### C) Offline aplikace (PWA)
Nad variantou A lze přidat Service Worker: aplikace se nainstaluje a funguje offline pro
již navštívená území (DMR dlaždice už se ukládají do Cache API). Data `public/data` by se
přednačetla (124 MB) nebo ukládala při prvním použití. Online zůstává nutný DMR pro nová území.

## Co je třeba vyřešit

1. **Průtoky ČHMÚ bez proxy** (jediná blokující věc):
   - a) předpřipravit všech 831 stanic (`prepare_data.py`; ~+20 MB) – nejjednodušší, bez závislosti na ČHMÚ za běhu; **doporučeno**;
   - b) periodicky stahovat GitHub Action do statických dat;
   - c) malá proxy (Cloudflare Worker / Netlify Function) – už to ale není „bez serveru“;
   - d) veřejné CORS proxy – nespolehlivé, nedoporučuji.
   Dnes se u chybějící stanice tiše vrátí prázdná řada; v UI by mělo být vidět, že data chybí.
2. **Velikost dat** (124 MB): prohlížeč stahuje jen potřebné dlaždice (toky/povodí po čtvercích),
   takže první načtení je malé. Komprese na hostingu (gzip/brotli) JSON zmenší asi 3,5× (soubor průtoků 67 kB → 20 kB gzip).
3. **SharedArrayBuffer** (návrh P6 v `03-analyza-kodu.md`) vyžaduje hlavičky COOP/COEP;
   GitHub Pages je nastavit neumí (obchází se Service Workerem `coi-serviceworker`). Při
   statickém hostingu proto spíš předávat data přes transferables.
4. **Závislost na ČÚZK**: aplikace volá ČÚZK přímo z prohlížeče uživatele. CORS je dnes
   otevřený, ale není to garantované rozhraní; při změně politiky by bez vlastního serveru
   nebyla náhrada. Mezipaměť DMR to částečně tlumí.
5. **Podmínky užití**: veřejná aplikace by generovala zátěž na služby ČÚZK – ověřit podmínky
   (otevřená data ČÚZK jsou pod CC BY 4.0, služby mají fair-use) a uvádět zdroje (už je v hlavičce).

## Doporučení

Varianta **A** (statický hosting) + bod **1a** (předpřipravit průtoky všech stanic) + volitelně
**C** (PWA). Node.js pak zůstane jen vývojovým nástrojem pro sestavení; uživatel nepotřebuje nic
kromě prohlížeče.

## Stav po úpravách

- **Mezipaměť DMR** (`src/data/tileCache.js`): komprimovaně ~1,3 MB/dlaždice místo 4,1 MB
  (výšky na mm), strop 300 MB s mazáním nejdéle nepoužitých, stará 1 GB cache smazána, velikost
  a „vymazat“ v patičce panelu. Načtení Pastvin z disku 1,5 s místo 9,2 s ze sítě.
- **Odolnost stahování**: DMR i vektorové dotazy ČÚZK opakují celé stažení včetně čtení těla
  odpovědi – při zkoušce na statickém serveru přenos z ČÚZK dvakrát spadl uprostřed
  („Failed to fetch“) a dřív to výpočet ukončilo. DMR má i časový limit 90 s na pokus.
- **Průtoky**: `prepare_data.py daily` u zrušených stanic bere posledních 35 let měření
  (19 stanic navíc, řady od 1929–1966) a zapisuje `prutoky/index.json`; stanice bez řady se
  v nabídce označí „(bez denní řady)“ a simulace plnění řekne proč. Proxy jen při vývoji.
- **Existující nádrže** (`tools/prepare-nadrze.mjs`, `src/data/staticVector.js`): linie hráze
  (±1,5 km) a vodní plochy ZABAGED v obálce nádrže + 1,5 km, u 57 nádrží se dnem podle osy
  toku i vodní toky, zjednodušené na 1 m (37 MB). Worker je filtruje lokálně; když výpočet
  potřebuje obálku mimo pokrytí, dotáže se živě. Ověřeno: všech 141 nádrží se spočte bez
  jediného živého dotazu. 53 ze 141 nádrží (hlavně rybníky) nemá linii hráze ve vrstvě
  ZABAGED „Přehradní hráz, jez“ – osa se odvodí z břehu vodní plochy a DMR (docs/02).
- **Vodní toky**: vrstva „Vodní toky DIBAVOD (místní data, od zoomu 10)“ – jen dlaždice ve
  výřezu, drobné toky (nižší Strahlerův řád) až při přiblížení, název toku v popisku.
- **Build**: relativní `base`, `public/.nojekyll`, `npm run preview`, workflow
  `.github/workflows/pages.yml` (testy → build → GitHub Pages).
- **Ověřeno**: `dist/` servírovaný `python -m http.server` z podadresáře `/dist/` – zátopa,
  plnění (425 simulací, medián 42 dní), protržení se záznamem 61 snímků, přehrávač, 3D.
