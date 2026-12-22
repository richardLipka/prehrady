# Dávkové zpracování existujících nádrží

Skript `tools/batch-reservoirs.mjs` postupně zpracuje všech 141 nádrží z DIBAVOD A05
(`public/data/nadrze.json`). Pro každou porovná objem a plochu modelu s údaji A05,
u odchylek nad 10 % hledá úpravu a výsledek uloží.

```
node tools/batch-reservoirs.mjs [--only název nebo id,…] [--from N] [--limit N] [--merge] [--jobs N]
node tools/verify-level.mjs [--only název nebo id,…] [--jobs N]        # nezávislá kontrola (kap. 7)
node tools/prepare-nadrze.mjs --doplnit [--znovu] [název nebo id …]    # vektory ZABAGED po změně tvaru dna
```

- `--merge` sloučí výsledky vybraných nádrží s minulým během a zapíše všechny výstupy včetně
  `nadrze-tvar.json`. Hodí se po změně, která se týká jen části nádrží.
- `--jobs N` je počet souběžných procesů (výchozí 4). Velké nádrže (Orlík, Lipno, Slapy) běží
  kvůli paměti nejvýš dvě najednou.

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

**Nespolehlivé body.** Ke kalibraci a hodnocení se použije největší skupina objemů, které si
navzájem neodporují; ze stejně velkých ta s vyššími kótami, protože stálé nadržení se v A05
plete nejčastěji. Ostatní objemy se označí jako nespolehlivé. Příklady:
- Bezdrev: 5,63 mil. m³ při 381,7 m a 5,75 mil. m³ při 382,9 m na 400–520 ha.
- Dehtář: 2,05 mil. m³ na 271 ha.

Plochy musí s hladinou růst; jinak jsou nespolehlivé (Chmelař 0,76 ha při retenci).

**Údaj, který ke své kótě patřit nemůže:**
- **Objem.** Už vrstva vody mezi hladinou v DMR a kótou A05 by nad vodní plochou měla víc, než
  A05 udává (Svět, Staňkovský, Bošilecký, Opatovický rybník). Kalibruje se na nižší kótu; když
  žádná nevyhoví, objem se vztáhne k hladině v DMR.
- **Kóta stálého nadržení** hluboko pod základem hráze je překlep (Bystřička 272,4 místo
  372,4 m) a nepoužije se.
- **Všechny kóty** hluboko pod hladinou v DMR (Velký Tisý 420,6 m při hladině 425,2 m) se
  posunou na hladinu v DMR.

**Hladina při otevření nádrže** (`normalLevel`) je kóta zásobního prostoru. 19 rybníků ho v A05
nemá a kóta 0 tam znamená „neuvedeno“. Otevřou se na stálém nadržení, pokud k němu sedí objem
(Rožmberk 426,0 m, ne povodňových 427,2 m), jinak na kótě referenčního objemu.

## 2. Hladina v DMR (`src/core/waterLevel.js`)

**Břehová izočára** určí stav nádrže při skenování. DMR se navzorkuje po hranici polygonu
vodní plochy ZABAGED, bez pásu hráze. Hranice polygonu je vrstevnice hladiny, při níž byla
plocha zmapována.

Celý postup stojí na výškách s přesností na mm. Voda se od obnaženého dna liší 2. diferencí
do 1 cm, takže zaokrouhlení na cm hladinu rozbije (docs/02, mezipaměť DMR).

**Která vodní plocha.** Hráz beze jména nádrže musí ležet do 100 m od vodní plochy, která jméno
nádrže nese; jinak je to jez na jiném toku a osa se odvodí z břehu nádrže (Jordán: dřív se
počítal jez na Lužnici s hladinou 385,5 m místo 423,6 m). ZABAGED také jednu nádrž někdy dělí
na víc ploch a hráz pak drží sousední (Žinkovský rybník a Labuť, Bezdrev) – zarovnají se všechny.

**Plná nádrž.** Dolní kvartil izočáry leží nejvýš 0,8 m nad mediánem DMR v polygonu.
Polygon se zarovná na medián. Rozlišují se v něm dva případy, které jsou oba výše než hladina:

- **Blok jiné hladiny.** Mozaika snímkování z různých dnů (Orlík, Rozkoš). Je vodorovný, výška nezávisí na vzdálenosti od vody, a proto se zarovná.
- **Obnažené dno vypuštěné nádrže.** Skalka, Plumlov. Stoupá od vody ke břehu (korelace výšky se vzdáleností > 0,5, nárůst > 1 m). Zůstává terénem; zarovnáním by vznikl objem, který v nádrži není.

Obnažené dno se hledá jen u nádrží snímkovaných aspoň 2 m pod kótou zásobního prostoru. U plné nádrže k břehu stoupá jen interpolace DMR přes vodu (Pastviny). Svah u hráze a oblast se semínkem se nikdy nepovažují za dno.

**Snížená nádrž.** Izočára leží víc než 0,8 m nad mediánem. Týká se to 16 ze 141 nádrží.

- **Hladina.** Vodou při skenování jsou rovinné plochy DMR: 2. diference je do 1 cm, protože
  se laser od vody nevrací a DMR je tam interpolace. Hladina je modus největší vody u hráze.
- **Zarovnání.** Zarovná se voda, kterou s hlavní vodou spojuje obnažený práh nejvýš 1 m
  (priority-flood).
- **Obnažené dno.** Zbytek polygonu je dno změřené laserem. Nezarovná se a nevyhlubuje.
- **Rampa u hráze** (`damRamp`) dno není. DMR přes vodu spojí hladinu s korunou mírným svahem
  (Kružberk: 7 m na 170 m), přitom skutečné dno k hrázi klesá a návodní líc je strmý. Svah do
  12 %, který od vody souvisle stoupá až k hrázi, se proto vrátí vodě. Ze 16 snížených nádrží
  to vodní plochu změnilo u čtyř, nejvíc u Kružberku (193,3 → 195,5 ha).
- **Syntetické dno** se dotváří jen pod vodou při skenování a nejvýš k základu hráze, nebo
  k úrovni údolí pod hrází, když výška z A05 nesahá ani tam. Nevejde-li se objem, plní se
  podélný tvar (`a` až 0,3).
- **Kalibrace na nižší kótu.** Pojme-li změřený terén nad vodou sám víc než objem A05 při
  referenční kótě (Plumlov), dno se kalibruje na nižší kótu A05.

Dřív se i snížená nádrž zarovnávala na medián polygonu, a ten ležel na obnaženém dně.

| nádrž | voda při skenování | medián polygonu | břeh |
|---|---|---|---|
| Hostivař | 242,4 m | 243,6 m | 246,6 m |
| Janov (při skenování prázdný) | dno u výpusti 455,0 m | 477,9 m | – |

Hostivař tak měl vodu zvednutou o 1,2 m, metr změřeného dna srovnaný a na hranici zarovnání
schod. Janov se zarovnal na 477,9 m místo dna u výpusti.

## 3. Tvar dna (`src/core/bathymetry.js`)

Hloubka se počítá jako `d = Dd · t^a · s^b`. Podélná souřadnice `t` měří vzdálenost od hráze uvnitř vodní plochy, příčný tvar `s` je v rozsahu 0–1.

**Příčný tvar (`shape`)**
- `shore`: nejhlubší místo uprostřed vodní plochy, `s = δ/W(ℓ)`.
- `river`: nejhlubší místo každého řezu leží na ose toku ZABAGED, `s = δ/(δ + δr)`. Původní koryto je skutečné dno a nejnižší bod nádrže, i když tok neleží ve středu (Orlík, Seč).

**U hráze je nádrž nejhlubší (`valleyShape`, `src/core/valley.js`).** Líc hráze není břeh, vzdálenost
δ se měří jen od skutečné břehové čáry. Nejhlubší místo pak vede údolnicí až tam, kde hráz přetíná
údolí. Pod hladinou DMR koryto nezná, na vzdušní straně ano: údolí je v pásu pod hrází tam, kde se
terén odvodňuje nejníž. V plochém dně rozhodne nejhlubší místo nádrže. Stejné místo je i středem
průlomu.
- Dřív dno k hrázi stoupalo jako ke břehu a místo průlomu se hledalo jen do tří buněk od osy. U 17
  nádrží tam vyhloubené dno vůbec nebylo a průlom vyšel na náhodné místo osy.
- Dno souhlasí lépe i s objemy A05, na které se nekalibruje. Bez volby varianty klesl medián
  chyby objemu pod hladinou v DMR z 22,7 na 20,1 % a její 90. percentil z 66,6 na 57,0 %, u plochy
  ze 16,5 na 15,9 % a z 57,5 na 43,2 %.

**Odvodnitelné dno (`drainShape`).** Každá buňka dostane nejvýš hodnotu `s` nejužšího místa na nejlepší cestě k toku a hrázi (maximin šíření).
- Boční zátoka s úzkým ústím tak nemá uprostřed hlubší dno než v ústí. Celé dno odvodňuje do koryta a koryto k hrázi.
- Bez toho u Orlíku 184 mil. m³ pod kótou stálého nadržení leželo v uzavřených prohlubních, které se zaplavily až při vyšší hladině.
- Dno nejhlubší v ose a bez prohlubní je i podmínka zadání: tok je skutečné dno.

**Kalibrace (`fitBathymetry`, `fitBathymetry2`, `fitBathymetry3`).** Objem při referenční kótě se splní parametrem `b`. Zátopa nad hotovým dnem se pak přepočte, a když se objem liší o víc než 1 %, kalibrace se nejvýš třikrát zopakuje s opraveným cílem. Výsledek je u 140 ze 141 nádrží do 1 % (kap. 7). Spolehlivý bod A05 pod referenční kótou určí další parametry:

| podmínka | volný parametr |
|---|---|
| objem při nižší kótě | podélný exponent `a` (0,3–4) nebo hloubka u hráze `Dd` (0,55–1 × výška hráze; výška se měří od základové spáry, dno koryta bývá výš) |
| plocha při nižší kótě | `a` nebo `Dd` (0,3–1 ×) |
| objem i plocha | `a` z objemu, `Dd` z plochy (vnořené hledání) |

Volné parametry hloubky u hráze nepřesáhnou výšku hráze. U snížené nádrže to platí vždy: dno nemůže být níž než základová spára nebo údolí pod hrází (platí nižší z nich), a když se objem nevejde, plní se podélný tvar. U plné nádrže se hloubka při nedostatku objemu zvětší (nejvýš 4×) a model na to upozorní.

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
| nádrž snímkovaná za snížené hladiny | Hostivař, Šance, Křímov, Janov, Plumlov, Skalka | břehová izočára, hladina z rovinné vody, obnažené dno je terén a nevyhlubuje se (bod 2) |
| uzavřené prohlubně v syntetickém dně | Orlík (184 mil. m³ mimo čáru objemů) | odvodnitelný příčný tvar (`drainShape`) |
| tok mimo střed vodní plochy | Orlík, Seč | dno podle osy toku ZABAGED |
| výška hráze od základové spáry | Seč, Nechranice | hloubka u hráze z objemu stálého nadržení (0,55–1 ×) |
| koruna z DMR pod kótou A05 (osa přes přeliv, pilířová hráz) | Sedlice, Fláje, Křímov | koruna aspoň 0,5 m nad nejvyšší kótou A05 |
| hrazený přeliv (stavidla v DMR nejsou) | Újezd, Žlutice, Seč | odtok do 300 m od hráze pod kótou A05 se uzavře v sedle, přes které voda teče, a zátopa se přepočte |
| nejbližší hráz v ZABAGED patří jinému toku | Jordán | hráz beze jména musí ležet u vodní plochy se jménem nádrže |
| ZABAGED dělí nádrž na víc vodních ploch | Žinkovský, Bezdrev | hráz se hledá i na dotýkající se ploše, zarovnají se všechny |
| vodní plocha je v DMR rovina a celá přibude v jednom centimetru | všechny | čára H–A–V má u skoku plochy uzly po 1 cm (docs/01, kap. 4.1) |
| dno snížené nádrže pod úrovní údolí | Hracholusky | hloubka u hráze nejvýš k základu nebo k údolí pod hrází |
| výšky zaokrouhlené na cm | Rozkoš | mezipaměť i stažený DMR s přesností na mm |
| dno k hrázi stoupalo jako ke břehu a zadrželo vodu za průlomem | Rožmberk, Brno, Horusický | líc hráze není břeh, nejhlubší místo dojde údolnicí až k hrázi (bod 3) |
| průlom mimo údolí | Svět, Žehuňský, Opatovický | střed průlomu je tam, kde hráz přetíná údolí (docs/01, kap. 4.3) |
| rampa DMR mezi hladinou a korunou chybně jako obnažené dno | Kružberk | mírný svah od vody až k hrázi je voda (bod 2) |
| hrubé buňky dna na strmém břehu | Orlík | hranicí dna a břehu je polygon ZABAGED (docs/01, kap. 4.4) |
| nejhlubší místo daleko od hráze | Slapy | semínko i mimo výchozí oblast, ne na ose hráze |
| svah k hrázi chybně jako obnažené dno | Žermanice, Vír I | obnažené dno jen při poklesu ≥ 2 m pod kótu zásobního prostoru, ne v oblasti semínka |
| lomy a uzavřené prohlubně u nádrže | lomy v Praze | zátopa je zaplaví, přeliv jen při odtoku na okraj dat (`priorityFlood`) |

## 6. Výsledek (141 nádrží)

| stav | počet | význam |
|---|---|---|
| `ok` | 70 | výchozí model: všechny spolehlivé objemy a plochy A05 do 10 % |
| `opraveno` | 50 | vyhověla varianta dna, parametry uloženy v `nadrze-tvar.json` |
| `problem` | 21 | ani nejlepší varianta nesplní všechny body |

Nádrže s poznámkou o rozporu v A05: 76.

**Opravené nádrže podle varianty**

| varianta | počet |
|---|---|
| `river+a` | 17 |
| `river` | 14 |
| `river+Dd` | 8 |
| `shore+a` | 4 |
| `river+a+DdA` | 3 |
| `river+DdA` | 3 |
| `shore+a+DdA` | 1 |

**Výklad A05**

| výklad | počet |
|---|---|
| `inc` | 108 |
| `cum` | 18 |
| `celk=zas` | 15 |

Dno podle osy toku pomohlo ve 45 z 50 oprav. Předpoklad, že původní koryto je nejhlubší místo nádrže, se tedy potvrdil jako obecně lepší výchozí volba než střed vodní plochy.

### Zbývající anomálie (21)

Objem při kalibrační kótě sedí u všech, odchylky jsou v ploše nebo v objemu při jiné kótě.
Pro simulaci protržení, kde rozhoduje objem nad dnem průlomu, jsou nádrže použitelné.

**a) Plocha u hladiny v DMR a nad ní (8 nádrží).** Bezdrev, Velký Žár, Mšeno, Luhačovice, Labská,
Břehyňský, Jaroslavický dolní, Vrkoč.
- Plochu tu určuje vodní plocha ZABAGED a terén DMR, ne tvar dna. Odchylka od A05 je 11–30 %.
- Údaj A05 často neodpovídá ani vodní ploše ZABAGED: Bezdrev 524 proti 366 ha, Mšeno 35 proti
  28 ha. A05 nejspíš zahrnuje litorál nebo zátopu při max. hladině.
- V modelu dna řešení není. Pomohl by polygon zátopy při max. hladině z manipulačního řádu.

**b) Plocha nebo objem při stálém nadržení (8 nádrží).** Hamry, Stanovice, Máchovo jezero,
Pěněnský, Jordán, Pařížov, Fryšták, Nové Mlýny – dolní.
- Parametry dna (a, b, Dd) v mezích nesplní zároveň objem i plochu. Plocha je mimo o 14–29 %.
- Část rozporů je v samotných údajích. Fryšták: stálé nadržení 0,87 mil. m³ a 0,90 mil. m³ při
  kótě o 2,6 m výš nejde dohromady s plochou 30–60 ha.
- U Pařížova, Fryštáku, Pěněnského a Nových Mlýnů nesedí i plocha nebo objem nad hladinou v DMR.

**c) Nádrže snížené při skenování (5 nádrží).** Hracholusky, Křímov, Skalka, Slezská Harta, Šance.
- Terén nad vodou je změřený laserem, pod vodu tedy zbývá jen rozdíl do objemu A05. Dno přitom
  nesmí pod základ hráze ani pod údolí.
- Objem stálého nadržení proto nevychází: Hracholusky −22 %, Slezská Harta −24 %, Skalka +26 %,
  Křímov +55 %. U Šance nesedí plocha (+12 %).

Spolehlivé zlepšení skupin b) a c) dá jen naměřená batymetrie (sonarové zaměření Povodí) nebo čára
H–A–V z manipulačního řádu, kterou by model použil místo syntetického dna.

**Změna po opravě dna u hráze** (dříve 69 / 50 / 22). Vyřešily se Vrané a Staviště, nově nevychází
plocha rybníka Vrkoč (−13 %). Pěti nádržím stačí výchozí dno bez varianty (Koryčany, Nová Říše,
Boskovice, Těrlicko, Všechlapy), čtyři ji naopak nově potřebují (Mariánské Lázně, Les
Království, Chřibská, Vrchlice).

**Změna v běhu předtím** (68 / 54 / 19 → 69 / 50 / 22). Vyřešily se Žinkovský, Spolský a Staňkovský
rybník. Mezi nevyřešené přibylo šest nádrží, u nichž dřívější výsledek vypadal lépe, než byl:
- Vrané: maximum modelu leželo pod všemi kótami A05, takže se nehodnotilo nic.
- Jordán: počítal se jez na jiném toku.
- Skalka, Šance, Křímov: 142, 85 a 7 ha obnaženého dna se zarovnalo na vodu.
- Hracholusky: dno sahalo pod úroveň údolí.

## 7. Nezávislé ověření hladiny, objemu a odtoku průlomem

`tools/verify-level.mjs` spočte zátopu i objem jinou cestou než aplikace a porovná je. Hladiny jsou
kóty A05, hladina při skenování, maximum a střed rozsahu: 141 nádrží, 794 hladin, asi 40 s.

| kontrola | medián | 95. percentil | nejvýš |
|---|---|---|---|
| zátopa prostým šířením po buňkách proti priority-floodu | 0 % | 0 % | 0 % |
| objem z čáry H–A–V proti přímému součtu hloubek | 0 % | 0 % | 0,05 % |
| plocha z čáry H–A–V proti přímému součtu | 0,01 % | 0,13 % | 0,48 % |
| objem při kalibrační kótě proti A05 | 0,001 % | 0,43 % | 1,75 % (Janov) |
| plocha při hladině v DMR proti vodní ploše ZABAGED | 1,2 % | 9,1 % | 24,4 % |
| hladina při otevření nádrže proti hladině v DMR (bez snížených) | 0,25 m | 1,41 m | 2,81 m (Opatovice) |
| voda, která po otevření průlomu neodteče | 1,1 % | 19 % | 100 % (Chmelař, Nové Mlýny – střední) |
| z toho ji drží dno nebo těleso hráze | 0,3 % | 4,6 % | 17 % (Mohelno) |

První tři řádky prověřují výpočet; při neshodě skript skončí s chybou, stejně jako kdyby se některá
nádrž otevřela prázdná nebo dno s hrází zadržely po otevření průlomu přes čtvrtinu vody. Další dva
prověřují model dna a hladinu, pak následuje běžná hladina z A05 a odtok průlomem.

**Odtok průlomem.** Skript na síti 20 m (jako v aplikaci) hledá práh, který po úplném otevření
průlomu drží vodu na cestě z nádrže. Před opravou dna u hráze (kap. 3) zůstalo přes 10 % vody u 57
nádrží a přes polovinu u 30, teď u 12 a u čtyř.
- Dno nebo těleso hráze drží přes 5 % vody u pěti nádrží: Mohelno, Hamry, Seč, Pařížov, Les
  Království. V úzkém údolí je to vliv hrubé sítě, na síti 10 m zbude 0–7 %.
- Zbytek drží terén pod hrází. Pod Novými Mlýny – horní a střední začíná hladina další nádrže,
  230 m pod Chmelařem je násep vyšší než hladina rybníka (propustek v DMR chybí) a údolí pod Stráží
  pod Ralskem leží jen metr pod hladinou nádrže.

Model má plochu o víc než 10 % větší než ZABAGED u sedmi nádrží: Les Království, Březová,
Chmelař, Žinkovský, Proudnický, Křižanovice, Opatovický. Při téže hladině je pod vodou i koryto
přítoku, mokřad nebo litorál, které ZABAGED vede mimo polygon nádrže.

Janov je v DMR prázdný a jeho objem se nad základ hráze nevejde ani s nejplnějším tvarem dna.
