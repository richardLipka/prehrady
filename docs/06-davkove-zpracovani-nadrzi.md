# Dávkové zpracování existujících nádrží

Skript `tools/batch-reservoirs.mjs` postupně zpracuje všech 141 nádrží z DIBAVOD A05
(`public/data/nadrze.json`). Pro každou porovná objem a plochu modelu s údaji A05,
u odchylek nad 10 % hledá úpravu a výsledek uloží.

```
node tools/batch-reservoirs.mjs [--only název,…] [--from N] [--limit N]
```

**Výstupy**
- `data/batch/vysledky.json`: všechny pokusy u každé nádrže.
- `data/batch/problemy.json`: nevyřešené nádrže, ukázky k rozboru.
- `data/batch/souhrn.md`: přehledová tabulka.
- `public/data/nadrze-tvar.json`: číselné parametry dna, které aplikace použije místo výchozích.

## 1. Výklad údajů A05 (`src/core/a05.js`)

Objemy prostorů nejsou v A05 zapsané jednotně. Vyskytují se tři výklady.

| výklad | význam | příklad |
|---|---|---|
| `inc` | zásobní prostor je přírůstek nad stálým nadržením (obvyklé) | 108 nádrží |
| `cum` | „zásobní prostor“ je už celkový objem při své kótě | Hostivař, Rozkoš, rybníky Pohořelice |
| `celk=zas` | celkový objem = stálé + zásobní, patří tedy ke kótě zásobního prostoru, ne retence | Brno, Znojmo, Výrovice, Slušovice |

**Jak se vybírá správný výklad.** Rozhoduje fyzikální kontrola. Mezi dvěma kótami musí přírůstek objemu odpovídat
ploše hladiny:

    A(L1) · 0,75  ≤  ΔV / ΔL  ≤  A(L2) · 1,15

Platí výklad s nejmenším porušením této podmínky.

**Nespolehlivé body.** Bod, který podmínku poruší i v nejlepším výkladu, se označí jako nespolehlivý a nepoužije se ke kalibraci ani k hodnocení. Opakovaně se přitom vyřazuje bod v rozporu s oběma sousedy, jinak nižší bod. Příklady:
- Bezdrev: 5,63 mil. m³ při 381,7 m a 5,75 mil. m³ při 382,9 m na 400–520 ha.
- Dehtář: 2,05 mil. m³ na 271 ha.

Plochy musí s hladinou růst; jinak jsou nespolehlivé (Chmelař 0,76 ha při retenci).

**Nádrž snímkovaná při nízké hladině.** U Plumlova je hladina v DMR 7 m pod kótou zásobního prostoru. Kalibruje se na nejvyšší spolehlivý bod do 0,3 m nad hladinou v DMR, tedy na stálé nadržení. Dříve se objem zásobního prostoru „přenesl“ na hladinu v DMR a stálé nadržení vycházelo o 743 % větší.

## 2. Hladina v DMR (`src/core/waterLevel.js`)

Polygon vodní plochy ZABAGED se v DMR zarovná na medián. Nově se v něm rozlišují dva případy, které jsou oba výše než hladina:

- **Blok jiné hladiny.** Mozaika snímkování z různých dnů (Orlík, Rozkoš). Je vodorovný, výška nezávisí na vzdálenosti od vody, a proto se zarovná.
- **Obnažené dno vypuštěné nádrže.** Skalka, Plumlov. Stoupá od vody ke břehu (korelace výšky se vzdáleností > 0,5, nárůst > 1 m). Zůstává terénem; zarovnáním by vznikl objem, který v nádrži není.

Obnažené dno se hledá jen u nádrží snímkovaných aspoň 2 m pod kótou zásobního prostoru. U plné nádrže k břehu stoupá jen interpolace DMR přes vodu (Pastviny). Svah u hráze a oblast se semínkem se nikdy nepovažují za dno.

## 3. Tvar dna (`src/core/bathymetry.js`)

Hloubka se počítá jako `d = Dd · t^a · s^b`. Podélná souřadnice `t` měří vzdálenost od hráze uvnitř vodní plochy, příčný tvar `s` je v rozsahu 0–1.

**Příčný tvar (`shape`)**
- `shore`: nejhlubší místo uprostřed vodní plochy, `s = δ/W(ℓ)`.
- `river`: nejhlubší místo každého řezu leží na ose toku ZABAGED, `s = δ/(δ + δr)`. Původní koryto je skutečné dno a nejnižší bod nádrže, i když tok neleží ve středu (Orlík, Seč).

**Odvodnitelné dno (`drainShape`).** Každá buňka dostane nejvýš hodnotu `s` nejužšího místa na nejlepší cestě k toku a hrázi (maximin šíření).
- Boční zátoka s úzkým ústím tak nemá uprostřed hlubší dno než v ústí. Celé dno odvodňuje do koryta a koryto k hrázi.
- Bez toho u Orlíku 184 mil. m³ pod kótou stálého nadržení leželo v uzavřených prohlubních, které se zaplavily až při vyšší hladině.
- Dno nejhlubší v ose a bez prohlubní je i podmínka zadání: tok je skutečné dno.

**Kalibrace (`fitBathymetry`, `fitBathymetry2`, `fitBathymetry3`).** Objem při referenční kótě se vždy splní přesně parametrem `b`. Spolehlivý bod A05 pod referenční kótou určí další parametry:

| podmínka | volný parametr |
|---|---|
| objem při nižší kótě | podélný exponent `a` (0,3–4) nebo hloubka u hráze `Dd` (0,55–1 × výška hráze; výška se měří od základové spáry, dno koryta bývá výš) |
| plocha při nižší kótě | `a` nebo `Dd` (0,3–1 ×) |
| objem i plocha | `a` z objemu, `Dd` z plochy (vnořené hledání) |

Hloubka u hráze nikdy nepřesáhne výšku hráze. Dno tak nemůže být níž než základová spára.

## 4. Postup u každé nádrže

1. Základní model: dno `shore`, `a = 1`.
2. Kontrolní body A05 po výkladu (bod 1). Hodnotí se všechny spolehlivé objemy kromě kalibračního a všechny spolehlivé plochy.
3. **Údaj, ne model.** Některé rozpory nejsou chybou modelu a nehodnotí se jako chyba:
   - Plocha A05 je větší než vodní plocha ZABAGED při vyšší hladině, nebo menší při nižší: chyba plochy v A05.
   - Objem mezi dvěma kótami nad hladinou v DMR je dán přímo terénem, ne tvarem dna. Nesoulad s A05 je tedy chyba objemu v A05 (Fryšták, Stanovice).
4. Při odchylce nad 10 % (objem také nad 2 % referenčního objemu) se postupně zkoušejí varianty: `river`, `river+a`, `river+Dd`, `shore+a`, `river+aA`, `river+DdA`, `river+a+DdA`, `shore+a+DdA`. Skončí se u první varianty bez odchylky; jinak zůstane nejlepší (součet odchylek, bod mimo rozsah modelu = 100 %).
5. Plocha zásobního prostoru, která nesedí, se informativně hledá na čáře H–A–V. Výstup říká, při jaké hladině by model měl plochu A05, a porovnává ji s vodní plochou ZABAGED.
6. Nevyřešené nádrže jdou do `problemy.json`.

## 5. Úpravy modelu nalezené při zpracování

Rozbor nádrží, které po prvním běhu nevycházely, vedl k obecným úpravám (platí pro všechny nádrže):

| problém | ukázka | úprava |
|---|---|---|
| objemy A05 v jiném významu | Hostivař, Brno, rybníky Pohořelice | výklad prostorů podle fyzikální kontroly (bod 1) |
| nádrž snímkovaná při nízké hladině | Plumlov, Skalka | kalibrace na bod pod hladinou v DMR, obnažené dno zůstává terénem |
| uzavřené prohlubně v syntetickém dně | Orlík (184 mil. m³ mimo čáru objemů) | odvodnitelný příčný tvar (`drainShape`) |
| tok mimo střed vodní plochy | Orlík, Seč | dno podle osy toku ZABAGED |
| výška hráze od základové spáry | Seč, Nechranice | hloubka u hráze z objemu stálého nadržení (0,55–1 ×) |
| koruna z DMR pod kótou A05 (osa přes přeliv, pilířová hráz) | Sedlice, Fláje, Křímov | koruna aspoň 0,5 m nad nejvyšší kótou A05 |
| hrazený přeliv (stavidla v DMR nejsou) | Újezd | odtok do 300 m od hráze pod kótou A05 se uzavře a zátopa přepočte |
| nejhlubší místo daleko od hráze | Slapy | semínko i mimo výchozí oblast, ne na ose hráze |
| svah k hrázi chybně jako obnažené dno | Žermanice, Vír I | obnažené dno jen při poklesu ≥ 2 m pod kótu zásobního prostoru, ne v oblasti semínka |
| lomy a uzavřené prohlubně u nádrže | lomy v Praze | zátopa je zaplaví, přeliv jen při odtoku na okraj dat (`priorityFlood`) |

## 6. Výsledek (141 nádrží)

| stav | počet | význam |
|---|---|---|
| `ok` | 68 | výchozí model: všechny spolehlivé objemy a plochy A05 do 10 % |
| `opraveno` | 54 | vyhověla varianta dna, parametry uloženy v `nadrze-tvar.json` |
| `problem` | 19 | ani nejlepší varianta nesplní všechny body |

Nádrže s poznámkou o rozporu v A05: 72.

**Opravené nádrže podle varianty**

| varianta | počet |
|---|---|
| `river+a` | 21 |
| `river` | 15 |
| `river+Dd` | 7 |
| `shore+a` | 5 |
| `river+a+DdA` | 3 |
| `river+aA` | 2 |
| `river+DdA` | 1 |

**Výklad A05**

| výklad | počet |
|---|---|
| `inc` | 108 |
| `cum` | 18 |
| `celk=zas` | 15 |

Dno podle osy toku pomohlo ve 49 z 54 oprav. Předpoklad, že původní koryto je nejhlubší místo nádrže, se tedy potvrdil jako obecně lepší výchozí volba než střed vodní plochy.

### Zbývající anomálie (19)

**a) Plocha nad hladinou v DMR (8 nádrží).**
- Nádrže: Žinkovský, Bezdrev, Spolský, Velký Žár, Staňkovský rybník, Mšeno, Luhačovice, Labská.
- Plochu tu určuje terén DMR (u rybníků i obvodové hráze na hranici polygonu ZABAGED), ne tvar dna.
- Plochy A05 neodpovídá žádná hladina do ±1 m od kóty.
- U rybníků je plocha A05 o 17–46 % větší než vodní plocha ZABAGED (Žinkovský 61 proti 33 ha). A05 nejspíš zahrnuje litorál nebo zátopu při max. hladině mimo obvodové hráze.
- Řešení není v modelu dna. Potřebovali bychom polygon zátopy při max. hladině (manipulační řád) nebo přijmout, že plocha A05 není s DMR srovnatelná.

**b) Plocha nebo objem pod hladinou v DMR (11 nádrží).**
- Nádrže: Staviště, Hamry, Stanovice, Máchovo jezero, Pěněnský, Pařížov, Slezská Harta, Jaroslavický dolní, Břehyňský, Nové Mlýny – dolní, Fryšták.
- Volné parametry dna (a, b, Dd) nedokáží v mezích (Dd ≤ výška hráze) zároveň splnit objem i plochu při kótě stálého nadržení. Odchylka plochy je 13–29 %, objemy sedí.
- U 9 z nich je v A05 zjištěný rozpor. Např. Fryšták: stálé nadržení 0,87 mil. m³ a 0,90 mil. m³ při kótě o 2,6 m výš nejde dohromady s plochou 30–60 ha.
- Spolehlivé zlepšení dá jen naměřená batymetrie (sonarové zaměření Povodí). Data k uložení s nádrží: H–A–V křivka z manipulačního řádu, kterou by model použil místo syntetického dna.

U všech 19 nádrží platí:
- Objem při kalibrační kótě sedí přesně (vynucený).
- Plocha zásobního prostoru odpovídá DMR.
- Pro simulaci protržení, kde rozhoduje objem nad dnem, jsou použitelné. Odchylky jsou v rozložení objemu pod hladinou.
