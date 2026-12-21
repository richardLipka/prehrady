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

## 2. Nejvyšší stav při klesání hladiny (kulminace)

Řešič při každém kroku aktualizuje v buňce `hmax` a s ním **čas kulminace** `tPeak`
(okamžik, kdy byla naposledy dosažena max. hloubka, po němž hladina klesá). Dále se ukládá:

- `arrival` – první zaplavení nad 1 cm;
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
#d=49.81,13.10;49.812,13.104&h=20&lvl=412.5&sim=1            nakreslená hráz (lat,lon)
```

Parametry: `n` nádrž, `d` body osy hráze, `h` výška hráze, `fb` rezerva, `r` rozlišení
zátopy, `sd` strana, `m` režim průlomu, `r2` síť 2D modelu, `km` délka údolí,
`hrs` délka simulace, `lvl` hladina, `p` připnuté body, `sim=1` spustit protržení,
`v` výřez mapy. Uložení a načtení JSON obsahuje totéž a navíc úplný odkaz.

## Zdroje

- AIDR (2017): Guideline 7-3 Flood hazard. https://knowledge.aidr.org.au/media/3518/adr-guideline-7-3.pdf
- Drbal K. et al. (2023): Metodika tvorby map povodňového nebezpečí a povodňových rizik. VÚV TGM pro MŽP.
- Neal J. et al. (2012): How much physical complexity is needed to model flood inundation? Hydrol. Process. 26, 2264–2282. https://doi.org/10.1002/hyp.8339
- Cozzolino L. et al. (2019): Flood propagation modeling with the Local Inertia Approximation. Adv. Water Resour. 133, 103422. https://doi.org/10.1016/j.advwatres.2019.103422 (preprint arXiv:1904.12564)
- Ponce V. M. et al. (2003): Dam-breach flood wave propagation using dimensionless parameters. J. Hydraul. Eng. 129(10), 777–782. https://doi.org/10.1061/(ASCE)0733-9429(2003)129:10(777)
- Wahl T. L. (2004): Uncertainty of predictions of embankment dam breach parameters. J. Hydraul. Eng. 130(5), 389–397. https://doi.org/10.1061/(ASCE)0733-9429(2004)130:5(389)
- Froehlich D. C. (2008): Embankment dam breach parameters and their uncertainties. J. Hydraul. Eng. 134(12), 1708–1721. https://doi.org/10.1061/(ASCE)0733-9429(2008)134:12(1708)
- Bates P. D. et al. (2010); de Almeida G. A. M. et al. (2012) – viz docs/01-reserse.md.
