# Dynamika vlny, ohrožení a nejistota – rešerše a řešení

Rešerše předcházela implementaci mapy ohrožení, průběhu v bodě, přerušení dopravy
a pásma nejistoty. Shrnuje, co lze z modelu aplikace věrohodně odvodit a co ne.

## 1. Výpočetní modely šíření vlny po protržení

| Model | Rovnice | Vhodnost pro protržení hráze | Cena |
|---|---|---|---|
| Úplné rovnice mělké vody (SWE), Godunovova schémata (HEC-RAS 2D full momentum, TUFLOW HPC, HiPIMS, TRITON) | kontinuita + hybnost včetně advekce | správně zachytí nadkritické proudění, rázy a rychlost čela (benchmark Néelz & Pender 2013, test 5) | vysoká; v prohlížeči jen na hrubé síti |
| **Local-inertial** (Bates et al. 2010; de Almeida et al. 2012; LISFLOOD-FP) | SWE bez advekčního členu, explicitní, stabilní při Fr < 1 | max. hloubky a rozliv dobré (Neal et al. 2012), čelo vlny a rychlosti v nadkritickém proudění jen odhadem | nízká – použito v aplikaci |
| Difuzní vlna (zero-inertia) | bez setrvačných členů | v rovinách přijatelné, v údolích přeceňuje útlum, malý časový krok | střední |
| Buněčné automaty (WCA2D, Guidolin et al. 2016) | pravidla přetékání | rychlé mapy rozlivu, rychlost jen odhadem | velmi nízká |
| Hydrologický útlum kulminace (Ponce et al. 2003; NRCS TR-210-66) | bezrozměrná exponenciální závislost kulminace na vzdálenosti | jen 1D odhad kulminace po proudu, bez rozlivu | zanedbatelná |

**Omezení local-inertial.** Neal et al. (2012) porovnali složitost modelů: local-inertial
dává hloubky srovnatelné se SWE, ale v nadkritickém proudění nedokáže simulovat
rychlost a v okolí průlomu je méně přesný. Cozzolino et al. (2019) analyticky ukázali,
že bez advekce se šíří jiné charakteristiky: čelo vlny na suchém dně je u úlohy
Ritter/Stoker posunuté a rychlost v místě se může lišit o desítky procent. Pro
aplikaci z toho plyne:

- max. hloubka, rozliv a doba zaplavení jsou nejspolehlivější výstupy;
- časy příchodu a kulminace jsou orientační (čelo vlny může postupovat rychleji i pomaleji než u úplných SWE);
- rychlosti v bezprostředním okolí průlomu jsou nejméně přesné; v aplikaci se omezují
  na 20 m/s. Ohrožení u hráze je tam stejně H6 a na třídě se to neprojeví.

**Strop průtoku hranou.** Bez advekčního členu rovnice neznají kritický průtok. V ustáleném
stavu platí ∂η/∂x = −S_f, hladina tedy zastupuje čáru energie a výtok z nádrže nic
neomezí. Když řešič hlídá jen kladnost hloubek, teče průlomem až 3,5krát víc vody,
než při dané hladině připouští kritický průtok, a v bystřinném proudění (Fr > 1) se
hloubky rozkmitají. Řešič (`inertial.js`) proto tok hranou omezuje; h_f je hloubka proudění na hraně:

- nádrž a průlom, kde se voda rozbíhá z klidu: nejvýš kritický průtok přes širokou korunu,
  q ≤ √g·(⅔·h_f)^1,5 ≈ 0,54·h_f·√(g·h_f);
- údolí: kde to udrží sklon dna, i víc, a to do rovnoměrného průtoku podle Manninga,
  nejvýš však Fr = 1, tj. q ≤ h_f·√(g·h_f);
- kladnost hloubek: kdyby z buňky za krok odteklo víc vody, než v ní je, všechny její odtoky
  se poměrně zmenší, takže se objem zachová;
- časový krok: kromě CFL podle nejhlubší vody platí Δt ≤ 0,85·Δx/(v + √(g·h)), protože
  rychlá voda ve strmém údolí potřebuje krok kratší.

Původní strop q ≤ h·Δx/(4·Δt) odpovídal rychlosti 0,36·√(g·h_max) podle nejhlubší vody
v celé oblasti. Hluboký průlom proto škrtil a mělkým pouštěl víc než kritický průtok.
Kulminační výtok [m³/s] na stejných datech (síť 20 m, průlom celým tělesem hráze, prosinec
2026) ve srovnání s úplnými rovnicemi (vlastní řešič HLLC s hydrostatickou rekonstrukcí,
není součástí aplikace) a s empirickými vztahy z [01-reserse.md](01-reserse.md):

| Nádrž | úplné SWE, 1. / 2. řád | původní strop | jen kladnost | současný strop | Froehlich 1995 (rozpětí vztahů) |
|---|---|---|---|---|---|
| Hostivař | 915 / 985 | 872 | 1 249 | 938 | 1 020 (997–2 023) |
| Žlutice | 3 739 / 4 260 | 3 972 | 4 811 | 4 045 | 3 694 (3 440–6 598) |
| Klíčava (okamžitý průlom) | 12 452 / 14 022 | 13 416 | 19 688 | 14 294 | 5 232 (3 489–12 788) |
| Janov (okamžitý průlom) | 11 651 / 12 495 | 12 095 | 16 091 | 11 352 | 4 511 (1 955–21 538) |
| Jirkov | 3 749 / 3 971 | 3 306 | 4 843 | 3 925 | 3 926 (2 030–15 566) |
| Souš | 2 069 / 2 059 | 2 110 | 3 045 | 2 277 | 2 037 (2 037–3 881) |
| Josefův Důl | 12 315 / 13 234 | 10 447 | 16 376 | 12 853 | 8 770 (5 519–18 479) |
| odchylka od průměru SWE | | −18 až +2 % | +20 až +49 % | −6 až +10 % | |

Froehlichův vztah platí pro sypané hráze; při okamžitém průlomu betonové nebo zděné hráze
(Klíčava, Janov) dávají i úplné rovnice 2,4–2,8násobek. U sypaných hrází vychází kulminace
v rozpětí empirických vztahů, jen Hostivař těsně pod ním.

Průměrná odchylka od úplných rovnic je 4 % (s původním stropem 6–7 %, jen s kladností 34 %).
Původní strop podhodnotil Jirkov a Josefův Důl o 14 a 18 %, a přitom pouštěl průlomem až
1,6násobek kritického průtoku. Současný strop fyzikální mez nepřekročí a příchod vlny do údolí
je u všech sedmi nádrží blíž úplným rovnicím (Žlutice o 3 min dřív místo o 8 min, Janov o 6 min
později místo o 7 min). Co zůstává nepřesné:

- na jemnější síti (10 a 5 m; ověřeno na prvních třech nádržích) vychází kulminace
  o 5–22 % nad úplnými rovnicemi (s původním stropem −11 až +8 %);
- průlom zatopený vodou, která v plochém údolí neodteče, propustí víc: bez advekce chybí pokles
  hladiny potřebný na rozběh proudu. Rožmberk 1 273 místo 1 011–1 059 m³/s, Skalka 1 038 místo
  713–795 m³/s (s původním stropem 1 437 a 1 003);
- nad Fr = 1 teče voda pomaleji, než má: ve strmém údolí pod Janovem dorazí vlna do 4 km
  za 12,7 min místo 9 min (s původním stropem za 16 min).

Výpočet je o 9–22 % delší než s původním stropem, protože kroků je o několik procent víc
a každý stojí víc (výchozí nastavení 4 h, 20 m, 12 km, šest výpočtů souběžně: Hostivař 22 s
místo 18 s, Žlutice 74 s místo 68 s, Klíčava 94 s místo 81 s). Chování hlídají testy v `test/inertial.test.js`.

**Mez dosahu a státní hranice.** Dosah v kroku 5 určuje jen to, kam až se vlna ukazuje. Na mezi ji
nic nezadrží (`openEdges.js`, `damBreak.js`):

- krajem sítě voda odtéká rovnoměrným proudem se sklonem posledních 400 m údolí (nejméně 1 ‰),
  nejvýš s Fr = 1. Původní pevný sklon 1 ‰ ji v prudkém údolí vzdouval: Šance 4 km pod hrází
  o 2,3 m, Labská o 2,4 m;
- hladinu u kraje sítě ovlivňuje i údolí za ním. Síť proto sahá za zvolený dosah, a to o 50násobek
  hloubky vody u hráze, nejméně o 2 km a nejvýš o 3 km. Tento pás se jen počítá, v mapě ani
  v součtech není;
- za státní hranicí výšky chybí. Kudy přes ni vede údolí, tudy voda odteče. Pozná se to tak, že by
  se u zavřené hranice nadrželo přes 5 m vody. Kde řeka teče podél hranice (Dyje pod Vranovem),
  chybí jen protější svah a hranice zůstává zavřená.

Krok 5 ukazuje, kdy vlna k mezi a ke hranici dorazila a kolik vody za ně odteklo.

Ověřeno na všech 141 nádržích (dosah 12 km, 4 h, síť 40 m): objem se zachovává s chybou do
0,0004 %, k mezi dojde vlna u 37 nádrží. Hloubky před mezí se od výpočtu s větším dosahem neliší
u nádrží Šance, Labská, Žlutice, Hostivař, Vír, Brno a Dalešice. U tří dalších vychází voda u meze
v průměru níž: Švihov o 0,03 m, Nechranice o 0,05 m, Slezská Harta o 0,27 m. Přes státní hranici
odtéká voda ze čtyř nádrží:

| Nádrž | největší hloubka u hranice dřív | nyní | odteče přes hranici |
|---|---|---|---|
| Přísečnice | 79,1 m | 14,2 m | 49,2 z 49,3 mil. m³ |
| Fláje | 37,1 m | 7,0 m | 20,8 z 21,2 mil. m³ |
| Landštejn | 13,9 m | 2,8 m | 2,4 z 2,9 mil. m³ |
| Osika | 10,7 m | 0,8 m | 0,4 z 1,0 mil. m³ |

## 2. Nejvyšší stav při klesání hladiny (kulminace)

Řešič při každém kroku aktualizuje v buňce `hmax` a s ním **čas kulminace** `tPeak`
(okamžik, kdy byla naposledy dosažena max. hloubka, po němž hladina klesá). Dále se ukládá:

- `arrival` – první zaplavení nad 10 cm;
- `wetTime` – doba, po kterou byla buňka nad 10 cm;
- `vmax` a směr v tom okamžiku (`vxAtMax`, `vyAtMax`);
- `hvmax` – max. součin h·v (obálka, ne součin obálek).

Rychlost v buňce = průměr toků qx, qy na protilehlých hranách dělený hloubkou, jen pro
h > 5 cm (pod tím je podíl numericky nestabilní). Snímky přehrávání obsahují i pole
rychlosti (Int16 v cm/s), takže průběh v připnutém bodě (hloubka, rychlost, kóta hladiny)
se dá zobrazit bez nového výpočtu.

## 3. Ohrožení (hazard)

### AIDR Guideline 7-3 (2017)

Kombinované křivky ohrožení z hloubky D, rychlosti V a součinu D·V:

| Třída | D·V < | D < | V < | Popis |
|---|---|---|---|---|
| H1 | 0,3 | 0,3 | 2,0 | obecně bezpečné pro vozidla, osoby a budovy |
| H2 | 0,6 | 0,5 | 2,0 | nebezpečné pro malá vozidla |
| H3 | 0,6 | 1,2 | 2,0 | nebezpečné pro vozidla, děti a seniory |
| H4 | 1,0 | 2,0 | 2,0 | nebezpečné pro vozidla a osoby |
| H5 | 4,0 | 4,0 | 4,0 | nebezpečné pro vozidla a osoby; budovy vyžadují zvláštní konstrukci |
| H6 | > 4,0 | | | nebezpečné; hrozí zřícení budov |

Třída se v aplikaci určuje z obálek `hmax`, `vmax` a `hvmax`, což je konzervativní:
max. hloubka a max. rychlost nemusí nastat současně.

### Česká metodika map povodňového nebezpečí (VÚV TGM 2023)

Intenzita povodně IP = h pro v ≤ 1 m/s, jinak IP = h·v (vztah 5.1). Riziko se
odvozuje kombinací IP s pravděpodobností povodně (vztah 5.2). Pro hypotetické
protržení hráze pravděpodobnost nemá smysl, proto aplikace uvádí jen IP v sondě.

Pro srovnání britská metodika FD2320 (HR = d·(v + 0,5) + DF) dává podobné řazení,
ale aplikace ji nepoužívá, aby se nemíchaly stupnice.

## 4. Doprava

Silnice I.–III. třídy a železnice (ZABAGED) se načítají po 1km dlaždicích se zaplaveným
územím, stejně jako budovy. Linie se vzorkují po polovině buňky. Úsek je **přerušen**,
když hloubka překročí 0,3 m (horní mez třídy H1, kterou AIDR 7-3 označuje
jako bezpečnou pro vozidla). Pro každou komunikaci se uvádí čas prvního
přerušení, zaplavená délka a max. hloubka.

## 5. Nejistota

Wahl (2004) vyhodnotil regresní vztahy na 108 skutečných protrženích:

| Veličina | Pásmo predikce (95 %) |
|---|---|
| šířka průlomu (Froehlich) | ±⅓ řádu (×0,46 až ×2,15) |
| doba vzniku (Froehlich) | ±⅔ řádu (×0,22 až ×4,6) |
| doba vzniku (ostatní metody) | ≈ ±1 řád |
| kulminační průtok | ±½ až 1 řád |

Froehlich (2008) uvádí obdobná pásma. V praxi se nejistota šíří metodou Monte Carlo
(desítky až stovky běhů s náhodnými parametry průlomu a drsnosti) nebo latinskými
hyperkrychlemi. To je v prohlížeči neúnosné, proto aplikace počítá **dva mezní
scénáře**:

| Scénář | šířka | doba vzniku | Manning n |
|---|---|---|---|
| nepříznivý | ×10^(1/3) | ×10^(−2/3) | 0,035 |
| základní | Froehlich 2008 | Froehlich 2008 | 0,045 |
| příznivý | ×10^(−1/3) | ×10^(2/3) | 0,065 |

U náhlého protržení (betonové a zděné hráze) se mění jen drsnost. Výstupem je rozpětí
kulminačního výtoku, plochy rozlivu, počtu zasažených budov a nejdřívějšího příchodu
vody. Dále mapa „nejistota rozlivu“ (zaplaveno ve všech / jen v nepříznivém scénáři),
mapa „nejdřívější zaplavení“ a rozpětí příchodu a max. hloubky v připnutých bodech.

Pásmo není pravděpodobnostní interval. Nezahrnuje chybu DMR (zejména mosty a propustky
v údolí), zjednodušení local-inertial ani nejistotu objemu nádrže u syntetického dna.

## 6. Scénář a odkaz

Stav se zapisuje do části adresy za `#`. Příklady:

```
#n=414004&r2=40&km=8&hrs=1&p=50.0907,16.5876&sim=1           existující nádrž (id A05)
#d=49.81,13.10;49.812,13.104&h=20&dt=arch&lvl=412.5&sim=1    nakreslená hráz (lat,lon)
```

Parametry: `n` nádrž, `d` body osy hráze, `dt` typ nové hráze (`fill` sypaná, `gravity` betonová
zeď, `arch` klenba), `h` výška hráze, `fb` rezerva, `r` rozlišení
zátopy, `sd` strana, `m` režim průlomu, `r2` síť 2D modelu, `km` dosah od hráze,
`hrs` délka simulace, `lvl` hladina, `p` připnuté body, `sim=1` spustit protržení,
`v` výřez mapy. Obvyklé hodnoty se do odkazu nepíší a co v něm chybí,
má obvyklou hodnotu; režim průlomu se přitom řídí typem hráze. Uložení a načtení JSON obsahuje
totéž a navíc úplný odkaz.

## Zdroje

- AIDR (2017): Guideline 7-3 Flood hazard. https://knowledge.aidr.org.au/media/3518/adr-guideline-7-3.pdf
- Drbal K. et al. (2023): Metodika tvorby map povodňového nebezpečí a povodňových rizik. VÚV TGM pro MŽP.
- Neal J. et al. (2012): How much physical complexity is needed to model flood inundation? Hydrol. Process. 26, 2264–2282. https://doi.org/10.1002/hyp.8339
- Cozzolino L. et al. (2019): Flood propagation modeling with the Local Inertia Approximation. Adv. Water Resour. 133, 103422. https://doi.org/10.1016/j.advwatres.2019.103422 (preprint arXiv:1904.12564)
- Ponce V. M. et al. (2003): Dam-breach flood wave propagation using dimensionless parameters. J. Hydraul. Eng. 129(10), 777–782. https://doi.org/10.1061/(ASCE)0733-9429(2003)129:10(777)
- Wahl T. L. (2004): Uncertainty of predictions of embankment dam breach parameters. J. Hydraul. Eng. 130(5), 389–397. https://doi.org/10.1061/(ASCE)0733-9429(2004)130:5(389)
- Froehlich D. C. (2008): Embankment dam breach parameters and their uncertainties. J. Hydraul. Eng. 134(12), 1708–1721. https://doi.org/10.1061/(ASCE)0733-9429(2008)134:12(1708)
- Bates P. D. et al. (2010); de Almeida G. A. M. et al. (2012) – viz docs/01-reserse.md.
