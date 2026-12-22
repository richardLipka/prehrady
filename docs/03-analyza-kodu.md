# Analýza kódu – výkon a kvalita (rozbor z 20. 12. 2026)

**Stav 22. 12. 2026:** asi 14 000 řádků JavaScriptu včetně nástrojů a testů, 132 jednotkových testů.
Vyřešené položky mají ✅. Otevřené zůstávají hlavně plynulejší posun hladiny (P2, P3), kopírování výsledku
z workeru (P4) a testy rozhraní (Q4). Text níže popisuje stav v době rozboru.

Rozsah: 5 500 řádků (JS 4 900, Python 420), 18 jednotkových testů (jádro), build Vite.
Měřeno v prohlížeči na nádržích Pastviny a Hracholusky.

## Shrnutí

Jádro (`src/core`) je dobře oddělené od UI, bez závislosti na DOM, testované a běží
v prohlížeči, workeru i v Node. Algoritmy mají správnou složitost (priority-flood
O(N log N), 2D model jen v obálce mokrých buněk, říční síť v typovaných polích).
Slabiny jsou hlavně **na okrajích**: neomezená cache DMR v prohlížeči, opakované
převzorkování rastrů při posunu hladiny, kopírování velkých polí mezi workerem
a hlavním vláknem, a `main.js` (1 200 řádků), který drží veškerý stav a UI.

## Výkon

| # | místo | zjištění (měřeno) | dopad | návrh |
|---|---|---|---|---|
| P1 | ✅ *vyřešeno (`tileCache.js`: 0,75 MB/dlaždice, strop 300 MB)* – `demProvider.js` – Cache API | dlaždice DMR se ukládají jako surové Float32 (4,1 MB) a **nikdy se nemažou**: po pár hodinách práce **1,09 GB / 264 dlaždic** v úložišti prohlížeče | zaplnění kvóty, prohlížeč může smazat celé úložiště | ukládat komprimovaně (Int16 v cm + `CompressionStream('gzip')` → ~0,5–1 MB) a LRU strop (např. 300 MB) s mazáním nejstarších |
| P2 | posun hladiny – `drawReservoir` | při každém posunu se znovu počítá převzorkování 5514 → mapa (**64 ms** pro 844×1625) + kódování PNG | trhaný posuvník u velkých nádrží | `gridPixelMap` spočítat jednou pro obálku max. zátopy a kreslit do `CanvasOverlay` (jako přehrávač) → ~10 ms |
| P3 | ostrý okraj – `drawSharp` | `refineFlood` **44 ms** + břehová čára **31 ms** + převzorkování 2 m mřížky (až 2 600 px) + PNG; alokuje ~37 MB nových polí při každé hladině | GC, prodleva ~0,6 s | cache polí `z`, `core` mezi hladinami, `gridPixelMap` jednou; břehovou čáru jen po uvolnění posuvníku |
| P4 | worker → hlavní vlákno | výsledek zátopy se posílá kopií (`grid.data`, `levels`, `order`): u 11 M buněk **~135 MB kopie** a stejná pole dvakrát v paměti | špička paměti, ~100–300 ms kopírování | předávat jako *transferable* (worker si nechá jen to, co potřebuje pro 2D model) |
| P5 | ✅ *vyřešeno (transfer bufferu)* – snímky vlny | `postMessage({h: s.h.slice()})` – kopie se pak ještě strukturovaně klonuje | 2× kopie 2–4 MB na snímek | `postMessage(msg, [h.buffer])` |
| P6 | dva DMR v paměti | hlavní vlákno (40 dlaždic) i worker (48) dekódují stejné dlaždice zvlášť – až **~350 MB** | paměť | profil a 3D brát z workeru, nebo `SharedArrayBuffer` |
| P7 | 2D model (`inertial.js`) | čistý JS, ~10 s na 2 h simulace 1000×1000 (20 m) | jemné rozlišení (5 m) nepoužitelné | WebGPU compute shader (plánováno), nebo aspoň dlaždicové aktivní oblasti |
| P8 | záznam vlny | strop 400 MB řídkých snímků | velké simulace mohou zabrat hodně paměti | strop podle `navigator.deviceMemory`, kvantizace do Uint8 (log. škála) |
| P9 | 3D | přehrávání ~4 ms/snímek, sonda (krokování paprsku) < 1 ms; chunk three.js 560 kB se načítá až na vyžádání | v pořádku | – |

## Kvalita a správnost

| # | zjištění | riziko | návrh |
|---|---|---|---|
| Q1 | ✅ *vyřešeno (`resetAll`, `S.runId`)* – **Souběh asynchronních úloh**: `setupFilling` / `analyzeTributaries` po `await` nekontrolují, zda mezitím nevznikla nová nádrž; výsledky pak mohou patřit ke staré hrázi. Zostření okraje a 3D už pořadová čísla (`seq`) mají. | chybný seznam přítoků / stanic po rychlé změně | jednotný „token výpočtu“ (`S.runId`) kontrolovaný po každém `await` |
| Q2 | ✅ *vyřešeno (React, v mapě `esc()`)* – `innerHTML` s texty z externích dat (názvy toků, stanic, nádrží, obcí z RÚIAN) – 29 míst | nízké (otevřená státní data), ale formálně XSS | funkce `esc()` pro všechny vkládané řetězce, nebo `textContent` |
| Q3 | ✅ *vyřešeno přechodem na React: `engine.js` + `store.js` + komponenty `ui/`* – `main.js` 1 200 řádků: globální objekt `S` s ~40 vlastnostmi, UI i logika dohromady | těžko se testuje a mění, skryté závislosti (např. `refreshProbes` obnovuje i 3D) | rozdělit na moduly: `reservoirView`, `filling`, `tributaries`, `dambreak`, `player`, `probe`, `view3dCtl`; stav jako malé objekty se změnovými událostmi |
| Q4 | *částečně (132 testů, i úplnost překladu a mezipaměť; rozhraní a worker dál bez testů)* – testy pokrývají jen `src/core` (18 testů); UI, worker a datové vrstvy bez testů; validační skripty běží proti živým službám | regresní chyby v UI (např. přepsání vrstev, přehrávač) | Playwright smoke test (načíst Pastviny, zátopa, protržení, přehrávání); u datových vrstev testy s uloženými odpověďmi |
| Q5 | tiché polykání chyb (`catch {}` v `existingDam.js`, `hydro.js`) | ztráta diagnostiky | aspoň `console.warn` + upozornění do výsledku (u ZABAGED už je) |
| Q6 | magická čísla v UI (limity buněk 9e6, 700 vrcholů, 400 MB, prahy 0,05 m) roztroušená | ladění a konzistence | soubor `config.js` |
| Q7 | ✅ *repozitář na GitHubu, testy a zveřejnění po každém pushi (`pages.yml`); linter dál chybí* – žádný linter/formatter; **repozitář nemá ani jeden commit** | ztráta práce, nekonzistentní styl | první commit, ESLint + Prettier, GitHub Actions s `npm test` a buildem |
| Q8 | typy jen v JSDoc (částečně) | chyby v rozhraních mezi moduly | `// @ts-check` + `tsc --noEmit` nad JSDoc, bez přepisu do TS |
| Q9 | ✅ *částečně (opakování stahování DMR, hlášení stanic bez řady)* – závislost na veřejných službách ČÚZK/ČHMÚ bez zpětné vazby uživateli při výpadku (kromě chybové hlášky) | nefunkční části bez vysvětlení | stav služeb v UI, opakování s backoffem (v `cuzkVector` je, v DMR není) |
| Q10 | ✅ *vyřešeno* – `tools/prepare_data.py` – na Windows potřeba `PYTHONIOENCODING=utf-8` | drobnost | `sys.stdout.reconfigure(encoding='utf-8')` v hlavičce |

## Co je v pořádku

- Jádro bez DOM: stejný kód v prohlížeči, workeru i Node (`tools/analyze.mjs`, validace).
- Paměťově úsporné struktury: dlaždicový DMR s LRU, typovaná pole, CSR topologie sítě toků,
  řídké snímky vlny, 3D voda s pevnou topologií.
- Výpočty mimo hlavní vlákno, přerušitelné (stop/reset do ~0,3 s).
- Validace proti oficiálním datům (A05) a analytickým řešením v testech.
- Dokumentace postupů a zdrojů (`docs/01`, `docs/02`).

## Doporučené pořadí

1. **P1** (cache DMR) – jediná položka, která aplikaci časem reálně rozbije.
2. **Q1** (souběh) a **Q7** (commit, CI) – malé zásahy, velký přínos.
3. **P2 + P3** (plynulý posuvník hladiny) – stejný princip jako u přehrávače.
4. **P4 + P5** (transferables) – desítky řádků.
5. **Q3 + Q4** (rozdělení `main.js`, smoke test) – před dalšími většími funkcemi.
6. **P7** WebGPU – až bude potřeba jemnější 2D model.
