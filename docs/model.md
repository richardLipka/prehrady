# Model: data, výpočty a ověření

Co aplikace počítá, z čeho a jak přesně. Strukturu kódu popisuje [architektura.md](architektura.md).
Model je orientační, pro vizualizaci a výuku; **není projekčním ani havarijním podkladem**.

1. [Data](#1-data) · 2. [Zátopa](#2-zátopa-a-čára-ploch-a-objemů) · 3. [Okraj zátopy](#3-okraj-zátopy) ·
4. [Průtok toků](#4-průtok-toků) · 5. [Plnění nádrže](#5-plnění-nádrže) · 6. [Těleso hráze](#6-těleso-nové-hráze) ·
7. [Volba výšky](#7-volba-výšky-hráze) · 8. [Existující nádrže](#8-existující-nádrže) · 9. [Průlom](#9-průlom-hráze) ·
10. [Šíření vlny](#10-šíření-vlny) · 11. [Ohrožení, dopady a nejistota](#11-ohrožení-dopady-a-nejistota) ·
12. [Nezávislé ověření](#12-nezávislé-ověření) · [Literatura](#literatura)

## 1. Data

| zdroj | co z něj aplikace bere | kdy |
|---|---|---|
| ČÚZK DMR 5G (2 m) a DMR 4G (5 m) | výšky terénu; střední chyba 0,18 m v odkrytém a 0,3 m v zalesněném terénu | za běhu, jen dlaždice řešeného území |
| ČÚZK ZABAGED | hráze, vodní plochy a osy toků existujících nádrží; silnice, železnice, mosty, druhy budov; podkladové vrstvy | nádrže předem, ostatní za běhu |
| ČÚZK RÚIAN | budovy s využitím a počtem bytů, obce | za běhu po dlaždicích 1 × 1 km |
| ČÚZK Základní mapa, ortofoto, stínovaný reliéf; OpenStreetMap | podklad mapy a 3D | za běhu |
| VÚV TGM DIBAVOD A01, A02, A05, A07 | názvy a síť toků, kóty a objemy nádrží, povodí IV. řádu | předem |
| ČHMÚ hydrologie | stanice, Qa a M-denní průtoky 1991–2020, denní průtoky, Qa vodních útvarů, rozvodnice | předem |
| ČHMÚ klimatologie | měsíční srážky a teploty 1991–2020, výpar z výparoměrů | předem |

**Omezení výškopisu.** Laser neproniká vodou: rybníky, nádrže a koryta větších řek mají v DMR hladinu
z doby snímkování, ne dno (řeší kap. 8). Mosty v něm nejsou, silniční a železniční náspy zůstávají
a ve vlně se chovají jako hráze.

## 2. Zátopa a čára ploch a objemů

Které buňky leží pod hladinou a jsou přitom spojené s nádrží, řeší **minimax priority-flood**
(Barnes et al. 2014; Wang a Liu 2006). Osa hráze se do mřížky zapíše jako nepropustná bariéra
(Amanatides a Woo 1987) a ze semínka nad hrází se šíří fronta s klíčem

    L(soused) = max(z(soused), L(aktuální))

`L` je nejnižší hladina, při které voda do buňky dosáhne. Jeden průchod proto dá:

- zátopu pro **libovolnou hladinu** (`L ≤ h`), takže posuvník nic nepřepočítává;
- **celou čáru ploch a objemů**, s uzly po 0,25 m a u skoků plochy po 1 cm;
- **přeliv**: hladinu, při které by voda odtékala kolem hráze nebo přes sedlo do jiného údolí, a to sedlo;
- informaci, že se zátopa dotkla okraje dat. Oblast se pak tím směrem zvětší.

**Strana nádrže** plyne ze směru toku, který osa kříží. Bez toku rozhodne terén: pod hrází voda rychle
uteče níž.

## 3. Okraj zátopy

Plocha a objem se počítají na mřížce 5 m. Pro zobrazení se v pásu podél okraje načte DMR 5G po 2 m
a **břehová čára** se vede jako izočára nulové hloubky (marching squares; Lorensen a Cline 1987).
Plocha se tím změní obvykle do 1 %. U nakreslené hráze končí voda přesně na její ose, u existující
nádrže je hranicí mezi dnem a změřeným břehem polygon vodní plochy ZABAGED.

Tatáž čára ořezává hladinu ve 3D a terén se tam podél ní zjemní, takže voda protíná břeh ve stejné
vrstevnici jako v mapě.

## 4. Průtok toků

Síť DIBAVOD A02 má 250 tis. úseků a každý zná svůj následující úsek po proudu. Plocha povodí úseku je
z A07 rozdělená podle délky a sečtená proti proudu. Plocha pokrývá jen území ČR.

**Průměrný průtok Qa není součet přítoků.** Pod soutokem má tok svůj vlastní průtok, a kde je známý,
platí ten:

1. Známý průtok mají uzávěry **932 vodních útvarů** a **533 stanic** ČHMÚ. Na jejich úseku model použije
   tuto hodnotu a na přítoky nad ní se už neohlíží.
2. Mezi dvěma známými místy přibývá jen odtok z vlastního území mezi nimi, v mezích 0,8–45 l/s z km².
3. Hodnoty, které odporují okolním, se vyřadí (stanice Soutice a Poříčí nad Sázavou, uzávěr
   Střítežského potoka).

Připravuje `tools/prepare-odtok.mjs`, v aplikaci počítá `addRunoff` v `riverNet.js`.

**Přesnost.** Každá stanice se střídavě vynechala a její Qa se odhadlo z ostatních
(`node tools/prepare-odtok.mjs --overeni`):

| povodí | medián odchylky | 90 % stanic do |
|---|---|---|
| všech 533 stanic | 5 % | 32 % |
| aspoň 50 km² | 4 % | 20 % |
| do 50 km² | 18 % | 62 % |

Uzávěry útvarů zůstávají ve výpočtu a ČHMÚ je odvozuje i z těchto stanic, takže skutečná chyba bude
o něco větší. Kde se průtok toku liší od součtu přítoků o víc než 10 % (73 z 15 368 větších úseků), jde o odběry,
převody vody a přítoky ze zahraničí, například na Želivce, Moravici, Lužnici a Dyji.

**Síla toku.** Mapa, strom přítoků i 3D kreslí toky v osmi třídách Qa s hranicemi 0,01; 0,05; 0,2; 1; 5;
20 a 100 m³/s. Čím větší průtok, tím tmavší a širší čára (0,8–9 px).

## 5. Plnění nádrže

**Přítok** je Qa toku v profilu hráze (kap. 4), přepočtené na přesnou plochu povodí z rozvodnic ČHMÚ. Stanice, která tok
nádrže opravdu měří (v povodí nebo pod hrází, plocha nejvýš třikrát jiná), dodá průběh v čase: denní řada
se přepočte na toto Qa (hydrologická analogie, ČSN 75 1400). Stanice z cizích toků se nepoužívají. Bez
stanice se počítá jen průměrná bilance a Q330 a Q355 se odhadnou jako 23,5 % a 15,6 % Qa.

**Denní bilance**

    dV/dt = Q·(1 − A/A_povodí) − MZP + (P − E)·A

`A` je plocha hladiny, `P` a `E` srážky a výpar po měsících. Člen `A/A_povodí` odečítá odtok z půdy, která
je teď pod vodou, aby se déšť nepočítal dvakrát. **MZP** (minimální zůstatkový průtok) je podle nařízení
vlády č. 401/2015 Sb. Simulace začne v každém měsíci řady 1991–2025 a výsledkem je rozdělení doby plnění.

**Průměrná bilance** řekne, zda se nádrž naplní, nebo na které hladině se přítok a ztráty vyrovnají:
přítok po odečtení MZP uživí nejvýš plochu `A_max = (Qa − MZP) / (E − P + Qa/A_povodí)`.

**Srážky a výpar** v místě jsou průměry 1991–2020 z 10 nejbližších stanic ČHMÚ (708 srážkoměrných, 182
teplotních), vážené vzdáleností a přepočtené na nadmořskou výšku. Výpar se počítá z teploty a záření nad
atmosférou (Oudin et al. 2005; Allen et al. 1998) a násobí měsíčními koeficienty z 28 výparoměrů. Vychází
asi 620 mm za rok na jihu Moravy a 440–480 mm na horách. Na vynechaných stanicích se srážky liší
v průměru o 5 % a výpar za květen až září o 7 %. Pro srovnání: jiné modely dávají pro české nádrže za
květen až říjen 459–760 mm (Melišová et al. 2021). Obě hodnoty jde v aplikaci přepsat.

## 6. Těleso nové hráze

Rozměry plynou z největší výšky nad terénem `H` a rozpětí `L`. `y` je výška nad základovou spárou.

| | sypaný val | betonová zeď | betonová klenba |
|---|---|---|---|
| založení pod terénem | 0 | nejvýš 7 m a 0,4·H | jako zeď |
| koruna | 1,65·∛(H + 1,5), aspoň 3 m | 0,14·y, 4–8 m | 0,01·(y + 1,2·L), aspoň 4 m |
| návodní / vzdušní líc | 1 : 3 / 1 : 2,25 | svislý / 1 : 0,8 | svislý / podle tloušťky |
| **tloušťka u paty** | koruna + 5,25·H | 0,8·y | γ·y·r/σ, nejvýš 0,8·y |
| objemová hmotnost | 2,0 t/m³ | 2,4 t/m³ | 2,4 t/m³ |

- **Val:** sklony odpovídají doporučením pro malé nádrže (ČSN 75 2410; David), vzorec pro korunu
  uvádí Anupoju. Od výšky 30 m k 60 m sklony přecházejí na 1 : 1,75.
- **Zeď** drží vlastní tíhou. Podmínky proti tahu u paty a proti posunutí (Al-Shadeedi a Hamdi 2017) dávají
  0,85 a 0,95 výšky bez drenáže základu; s ní se navrhuje 0,7–0,8.
- **Klenba** přenáší tlak do svahů. Tloušťka plyne z rovnováhy prstence (AAiT), `r` je poloměr oblouku
  a σ = 3,5 MPa. Osou je parabola se vzepětím `L/4` (Pourbakhshian et al. 2016), koruna podle USBR
  (Abraham 2007). Aplikace upozorní na údolí širší než pětinásobek výšky (Varghese et al. 2014).

Objem je součet ploch řezů podél osy, hmotnost objem krát objemová hmotnost.

**Ověření** (`node tools/verify-dam-body.mjs`) na hrázích změřených v DMR 5G, mediány:

| hráze | počet | koruna skutečná / model | vzdušní líc skutečný / model |
|---|---|---|---|
| sypané do 20 m | 26 | 4,7 / 4,2 m | 2,28 / 2,25 |
| sypané 20–40 m | 15 | 4,3 / 5,1 m | 2,24 / 2,25 |
| sypané nad 40 m | 11 | 6,8 / 6,2 m | 1,97 / 1,89 |
| betonové a zděné | 32 | 6,0 / 4,7 m | 0,84 / 0,80 |

Objem proti zveřejněným údajům: Vrchlice 0 % (na ni je nastavené σ), Orlík −3 %, Šance +9 %, Mšeno −9 %, Kružberk −11 %,
Pařížov −19 %, Rozkoš −26 %, Slezská Harta −27 %, Bedřichov −43 %. Je to tedy odhad na desítky procent.

Nádrž sahá k ose hráze; vodu vytlačenou návodní polovinou valu panel uvádí zvlášť. Tvar tělesa vlnu
neovlivní, typ jen nabídne obvyklé porušení: val přelitím, beton naráz.

## 7. Volba výšky hráze

Zátopa pro nejvyšší hráz, která se do osy vejde, dá jednou čárou i nádrže všech nižších hrází. Těleso se
spočte pro každou výšku zvlášť. **Voda na 1 m³ hráze** je objem nádrže dělený objemem hráze: kde klesá,
přináší další metr na stavbu méně vody než dosavadní průměr. Rozsah sahá k dvojnásobku výšky (nejvýš
150 m) a končí dřív, když by koruna nesahala do svahů nebo voda přetekla mimo hráz.

Kontrola na 9 osách: 22 výšek spočtených i samostatně vyšlo u valu a zdi stejně, u klenby s rozdílem
do 0,9 % objemu.

## 8. Existující nádrže

141 nádrží z DIBAVOD A05. Dno pod hladinou DMR nezná, proto se dopočítá tak, aby objem odpovídal
oficiálním údajům. **Objem tedy sedí, rozložení vody v nádrži je odhad.**

**Osa hráze** je ze ZABAGED. U 51 nádrží (hlavně rybníků) tam chybí a odvodí se z břehu vodní plochy: hráz
je tam, kde terén za břehem leží pod hladinou. Kde nízké obvodové hráze DMR nezachytí, doplní se po
obvodu na hladinu + 0,3 m.

**Výklad údajů A05** (`a05.js`). Objemy prostorů nejsou zapsané jednotně: u 108 nádrží je zásobní prostor
přírůstek, u 18 celkový objem při své kótě a u 15 patří celkový objem ke kótě zásobního prostoru. Platí
výklad, při kterém přírůstek objemu mezi kótami odpovídá ploše hladiny:

    A(L1)·0,75 ≤ ΔV/ΔL ≤ A(L2)·1,15

Údaje, které podmínce odporují, se ke kalibraci nepoužijí.

**Hladina při skenování** (`waterLevel.js`). DMR na hranici vodní plochy ZABAGED ukazuje běžnou hladinu.
Leží-li o víc než 0,8 m výš než medián uvnitř, byla nádrž při skenování **snížená** (16 nádrží, například
Hostivař, Šance, Janov). Vodou jsou pak jen rovinné plochy DMR a obnažené dno zůstane změřeným terénem.
U plné nádrže se srovnají bloky snímkované při jiné hladině (Orlík, Rozkoš).

**Tvar dna** (`bathymetry.js`)

    d = Dd · t^a · s^b

`t` klesá se vzdáleností od hráze, `s` od koryta ke břehu. Nejhlubší místo vede osou toku nebo středem
nádrže až tam, kde hráz přetíná údolí. Příčný tvar je odvodnitelný, takže v dně nejsou uzavřené
prohlubně. Exponent `b` splní objem při referenční kótě, `a` a hloubku u hráze `Dd` určí další spolehlivé
kóty A05. Podobně odhadují hloubku z tvaru břehu Hollister et al. (2011) a GLOBathy (Khazaei et al. 2022).

**Výsledek** (`node tools/batch-reservoirs.mjs`, tabulka v [souhrn.md](../data/batch/souhrn.md)): objem při
kalibrační kótě sedí u 140 ze 141 nádrží do 1 %, u Janova do 1,8 %. Všechny spolehlivé objemy a plochy do
10 % splní 120 nádrží: 70 s výchozím dnem, 50 s upraveným tvarem uloženým v `nadrze-tvar.json`.
U zbylých 21 se liší plocha nebo objem při jiné kótě.

## 9. Průlom hráze

**Rozměry a doba vzniku** (Froehlich 2008): průměrná šířka `B = 0,27·Ko·V^0,32·h^0,04`, doba
`t = 63,2·√(V/(g·h²))`; `Ko` je 1,3 pro přelití a 1,0 pro vnitřní erozi, stěny 1 : 1 a 1 : 0,7. Betonová
hráz mizí naráz. Kulminaci pro kontrolu srovnává panel se vzorci Froehlicha (1995), MacDonalda
a Langridge-Monopolise (1984), USBR (Wahl 1998) a Webbyho (1996).

**Existující hráz** je v DMR celá, a proto se průlom prořízne celým tělesem až k patě vzdušního líce. Střed
leží tam, kde hráz přetíná údolí. U nové hráze se snižuje řada buněk osy. Ve 3D je průlom vidět tak, jak je
v čase přehrávače otevřený.

Kontrola na všech 141 nádržích (síť 20 m): u postupného průlomu leží kulminace u 90 ze 111 hrází v rozpětí
vzorců, medián je 1,12násobek vztahu Froehlich 1995. Okamžitý průlom betonové hráze dává 2,5násobek;
stejně velký rozdíl dávají i úplné rovnice mělké vody.

## 10. Šíření vlny

2D model mělké vody **local-inertial** (Bates et al. 2010; de Almeida et al. 2012) běží přímo na rastru
DMR v síti 10–40 m, s Manningovou drsností 0,045. Nádrž je v něm jako voda nad terénem, výtok průlomem
tedy vzniká výpočtem, ne ze vzorce.

**Strop průtoku.** Model bez advekčního členu nezná kritický průtok, proto ho řešič hranou omezuje: při
výtoku z nádrže a v průlomu na přepad přes širokou korunu, v údolí na rovnoměrný průtok podle Manninga,
nejvýš na Fr = 1. Objem vody se zachovává.

Kulminace [m³/s] proti úplným rovnicím (vlastní řešič HLLC s hydrostatickou rekonstrukcí; Toro 2001,
Audusse et al. 2004; není součástí aplikace):

| nádrž | úplné rovnice, 1. / 2. řád | aplikace | Froehlich 1995 |
|---|---|---|---|
| Hostivař | 915 / 985 | 938 | 1 020 |
| Žlutice | 3 739 / 4 260 | 4 045 | 3 694 |
| Klíčava (naráz) | 12 452 / 14 022 | 14 294 | 5 232 |
| Janov (naráz) | 11 651 / 12 495 | 11 352 | 4 511 |
| Jirkov | 3 749 / 3 971 | 3 925 | 3 926 |
| Souš | 2 069 / 2 059 | 2 277 | 2 037 |
| Josefův Důl | 12 315 / 13 234 | 12 853 | 8 770 |

Odchylka je −6 až +10 %. **Co je méně přesné:**

- rychlost a čas příchodu ve strmém údolí a u průlomu (Neal et al. 2012; Cozzolino et al. 2019): pod
  Janovem dorazí vlna do 4 km za 12,7 min místo 9 min;
- průlom zatopený vodou, která v plochém údolí neodteče, propustí až o polovinu víc (Skalka);
- na síti 10 a 5 m vychází kulminace o 5–22 % výš.

Max. hloubky a rozliv jsou spolehlivější než časy.

**Mez dosahu vlnu nezadrží.** Dosah určuje jen to, kam až se vlna ukazuje. Počítá se i pás 2–3 km za ním
a z jeho kraje voda odtéká ve sklonu údolí. Stejně odtéká přes státní hranici, kde výšky chybějí. Panel
ukáže, kdy tam vlna dorazila a kolik vody odteklo. Na všech 141 nádržích se objem zachovává s chybou do
0,0004 %.

## 11. Ohrožení, dopady a nejistota

**V každé buňce** se ukládá největší hloubka a její čas, první zaplavení nad 10 cm, doba zaplavení,
největší rychlost se směrem a největší součin hloubky a rychlosti.

**Třídy ohrožení** podle AIDR 7-3 (2017):

| třída | D·V do | D do | V do | význam |
|---|---|---|---|---|
| H1 | 0,3 | 0,3 | 2,0 | obecně bezpečné |
| H2 | 0,6 | 0,5 | 2,0 | nebezpečné pro malá vozidla |
| H3 | 0,6 | 1,2 | 2,0 | nebezpečné pro vozidla, děti a seniory |
| H4 | 1,0 | 2,0 | 2,0 | nebezpečné pro vozidla a osoby |
| H5 | 4,0 | 4,0 | 4,0 | ohrožené i budovy |
| H6 | nad 4,0 | | | hrozí zřícení budov |

Sonda uvádí i intenzitu povodně podle české metodiky (Drbal et al. 2023): `IP = h` pro v ≤ 1 m/s, jinak `h·v`.

**Budova** je zasažená, když voda zasáhne kteroukoli buňku jejího půdorysu. Obyvatelé jsou byty
v obytných budovách × 2,3. **Silnice a železnice** se v trvalé zátopě sčítají podle délky pod hladinou;
most je suchý, když terén u obou konců leží nad ní, tunely se nepočítají. Vlna silnici přeruší při hloubce
nad 0,3 m.

**Pásmo nejistoty** (Wahl 2004) tvoří dva mezní scénáře, není to pravděpodobnostní interval:

| scénář | šířka průlomu | doba vzniku | Manning |
|---|---|---|---|
| nepříznivý | × 2,15 | × 0,22 | 0,035 |
| základní | 1 | 1 | 0,045 |
| příznivý | × 0,46 | × 4,6 | 0,065 |

U náhlého protržení se mění jen drsnost. Pásmo nezahrnuje chyby terénu, dna nádrže ani modelu vlny.

## 12. Nezávislé ověření

`node tools/verify-level.mjs` spočte zátopu a objem jinou cestou než aplikace, pro 141 nádrží a 794 hladin:

| kontrola | medián | 95. percentil | nejvýš |
|---|---|---|---|
| zátopa prostým šířením po buňkách proti priority-floodu | 0 % | 0 % | 0 % |
| objem z čáry proti přímému součtu hloubek | 0 % | 0 % | 0,05 % |
| plocha z čáry proti přímému součtu | 0,01 % | 0,13 % | 0,48 % |
| objem při kalibrační kótě proti A05 | 0,001 % | 0,43 % | 1,75 % |
| plocha při hladině v DMR proti ZABAGED | 1,2 % | 9,1 % | 24,4 % |
| voda, která po otevření průlomu neodteče | 1,3 % | 26 % | 100 % |
| z toho ji drží dno nebo těleso hráze | 0,3 % | 4,6 % | 17 % |

Zbytek vody drží terén pod hrází: pod Novými Mlýny začíná další nádrž, pod Chmelařem je vyšší násep. U Přísečnice
a Fláje kontrola bere státní hranici jako stěnu; v aplikaci voda přes ni odtéká (kap. 10).

Jednotkové testy (`npm test`) hlídají mimo jiné analytické údolí, zachování objemu, postup čela vlny proti
Ritterovu řešení (1892), průtok pod soutokem a úplnost překladu.

## Literatura

Seznam se generuje ze `src/web/refs.js` (`node tools/gen-literatura.mjs`); stejný seznam ukazuje aplikace v dialogu „O aplikaci → Literatura“.

### Zátopa, terén a vizualizace

- Barnes R., Lehman C., Mulla D. (2014): *Priority-flood: An optimal depression-filling and watershed-labeling algorithm for digital elevation models*. Computers & Geosciences 62, 117–127. [doi:10.1016/j.cageo.2013.04.024](https://doi.org/10.1016/j.cageo.2013.04.024)
- Wang L., Liu H. (2006): *An efficient method for identifying and filling surface depressions in digital elevation models for hydrologic analysis and modelling*. International Journal of Geographical Information Science 20(2), 193–213. [doi:10.1080/13658810500433453](https://doi.org/10.1080/13658810500433453)
- Strahler A. N. (1957): *Quantitative analysis of watershed geomorphology*. Transactions, American Geophysical Union 38(6), 913–920. [doi:10.1029/TR038i006p00913](https://doi.org/10.1029/TR038i006p00913)
- Lorensen W. E., Cline H. E. (1987): *Marching cubes: A high resolution 3D surface construction algorithm*. ACM SIGGRAPH Computer Graphics 21(4), 163–169. [doi:10.1145/37402.37422](https://doi.org/10.1145/37402.37422)
- Amanatides J., Woo A. (1987): *A fast voxel traversal algorithm for ray tracing*. Eurographics ’87, 3–10.

### Batymetrie a objemy nádrží

- Khazaei B., Read L. K., Casali M., Sampson K. M., Yates D. N. (2022): *GLOBathy, the global lakes bathymetry dataset*. Scientific Data 9, 36. [doi:10.1038/s41597-022-01132-9](https://doi.org/10.1038/s41597-022-01132-9)
- Hollister J. W., Milstead W. B., Urrutia M. A. (2011): *Predicting maximum lake depth from surrounding topography*. PLoS ONE 6(9), e25764. [doi:10.1371/journal.pone.0025764](https://doi.org/10.1371/journal.pone.0025764)

### Těleso hráze

- Al-Shadeedi M. B., Hamdi E. J. (2017): *Stability evaluation of small concrete gravity dams*. Journal of Engineering and Sustainable Development 21(5), 15–38. <https://jeasd.uomustansiriyah.edu.iq/index.php/jeasd/article/download/517/409>
- AAiT: *Concrete dams (lecture notes, chapter 3)*. Addis Ababa Institute of Technology. <https://aaitcivil.wordpress.com/wp-content/uploads/2013/06/chapter-3_2.pdf>
- Abraham S. (2007): *Finite element method in the context of arch dams – a critical study*. disertace, University of Calicut. <https://scholar.uoc.ac.in/server/api/core/bitstreams/c6ae55cc-cbed-4f42-bf60-3e474acfda12/content>
- Varghese B., Saju A., John S. (2014): *Finite element analysis of arch dam*. International Journal of Research in Engineering and Technology 3(7), 180–193. [doi:10.15623/ijret.2014.0307032](https://doi.org/10.15623/ijret.2014.0307032)
- Pourbakhshian S., Ghaemian M., Joghataie A. (2016): *Shape optimization of concrete arch dams considering stage construction*. Scientia Iranica 23(1), 21–35. [doi:10.24200/sci.2016.2094](https://doi.org/10.24200/sci.2016.2094)
- Anupoju S.: *Design of earthfill dam components*. The Constructor. <https://theconstructor.org/water-resources/design-earthfill-dam-components/2301/>
- David V.: *Hráze malých vodních nádrží*. přednáška, ČVUT v Praze, Fakulta stavební. <https://storm.fsv.cvut.cz/data/files/p%C5%99edm%C4%9Bty/RSDT/Predn_VD_02_Hraze.pdf>
- Povodí Labe: *Vodní dílo Vrchlice*. informační list. <http://www.pla.cz/planet/public/vodnidila/prehrada_vrchlice.pdf>

### Průlom hráze

- Froehlich D. C. (1995): *Peak outflow from breached embankment dam*. Journal of Water Resources Planning and Management 121(1), 90–97. [doi:10.1061/(ASCE)0733-9496(1995)121:1(90)](https://doi.org/10.1061/(ASCE)0733-9496(1995)121:1(90))
- Froehlich D. C. (2008): *Embankment dam breach parameters and their uncertainties*. Journal of Hydraulic Engineering 134(12), 1708–1721. [doi:10.1061/(ASCE)0733-9429(2008)134:12(1708)](https://doi.org/10.1061/(ASCE)0733-9429(2008)134:12(1708))
- MacDonald T. C., Langridge-Monopolis J. (1984): *Breaching characteristics of dam failures*. Journal of Hydraulic Engineering 110(5), 567–586. [doi:10.1061/(ASCE)0733-9429(1984)110:5(567)](https://doi.org/10.1061/(ASCE)0733-9429(1984)110:5(567))
- Webby M. G. (1996): *Discussion of „Peak outflow from breached embankment dam“*. Journal of Water Resources Planning and Management 122(4), 316–317. [doi:10.1061/(ASCE)0733-9496(1996)122:4(316)](https://doi.org/10.1061/(ASCE)0733-9496(1996)122:4(316))
- Wahl T. L. (1998): *Prediction of embankment dam breach parameters – a literature review and needs assessment*. U.S. Bureau of Reclamation, DSO-98-004. <https://damsafety.org/content/prediction-embankment-dam-breach-parameters-literature-review-and-needs-assessment>
- Wahl T. L. (2004): *Uncertainty of predictions of embankment dam breach parameters*. Journal of Hydraulic Engineering 130(5), 389–397. [doi:10.1061/(ASCE)0733-9429(2004)130:5(389)](https://doi.org/10.1061/(ASCE)0733-9429(2004)130:5(389))

### Mělká voda a šíření vlny

- Bates P. D., Horritt M. S., Fewtrell T. J. (2010): *A simple inertial formulation of the shallow water equations for efficient two-dimensional flood inundation modelling*. Journal of Hydrology 387(1–2), 33–45. [doi:10.1016/j.jhydrol.2010.03.027](https://doi.org/10.1016/j.jhydrol.2010.03.027)
- de Almeida G. A. M., Bates P., Freer J. E., Souvignet M. (2012): *Improving the stability of a simple formulation of the shallow water equations for 2-D flood modeling*. Water Resources Research 48, W05528. [doi:10.1029/2011WR011570](https://doi.org/10.1029/2011WR011570)
- Audusse E., Bouchut F., Bristeau M.-O., Klein R., Perthame B. (2004): *A fast and stable well-balanced scheme with hydrostatic reconstruction for shallow water flows*. SIAM Journal on Scientific Computing 25(6), 2050–2065. [doi:10.1137/S1064827503431090](https://doi.org/10.1137/S1064827503431090)
- Toro E. F. (2001): *Shock-capturing methods for free-surface shallow flows*. Wiley, Chichester.
- Ritter A. (1892): *Die Fortpflanzung der Wasserwellen*. Zeitschrift des Vereines Deutscher Ingenieure 36(33), 947–954.
- Neal J., Villanueva I., Wright N., Willis T., Fewtrell T., Bates P. (2012): *How much physical complexity is needed to model flood inundation?*. Hydrological Processes 26(15), 2264–2282. [doi:10.1002/hyp.8339](https://doi.org/10.1002/hyp.8339)
- Cozzolino L., Cimorelli L., Della Morte R., Pugliano G., Piscopo V., Pianese D. (2019): *Flood propagation modeling with the Local Inertia Approximation: Theoretical and numerical analysis of its physical limitations*. Advances in Water Resources 133, 103422. [doi:10.1016/j.advwatres.2019.103422](https://doi.org/10.1016/j.advwatres.2019.103422)

### Ohrožení a nejistota

- AIDR (2017): *Managing the floodplain: a guide to best practice in flood risk management in Australia, Guideline 7-3: Flood hazard*. Australian Institute for Disaster Resilience. <https://knowledge.aidr.org.au/media/3518/adr-guideline-7-3.pdf>
- Drbal K., Štěpánková P., Říha J., Dráb A., Satrapa L., Horský M., Friedmannová L. (2023): *Metodika tvorby map povodňového nebezpečí a povodňových rizik*. VÚV TGM pro MŽP, Brno.

### Hydrologie, normy a předpisy

- Oudin L. et al. (2005): *Which potential evapotranspiration input for a lumped rainfall–runoff model? Part 2*. Journal of Hydrology 303(1–4), 290–306. [doi:10.1016/j.jhydrol.2004.08.026](https://doi.org/10.1016/j.jhydrol.2004.08.026)
- Allen R. G., Pereira L. S., Raes D., Smith M. (1998): *Crop evapotranspiration: Guidelines for computing crop water requirements*. FAO Irrigation and Drainage Paper 56. <https://www.fao.org/4/x0490e/x0490e00.htm>
- Melišová E., Vizina A., Hanel M., Pavlík P., Šuhájková P. (2021): *Evaluation of evaporation from water reservoirs in local conditions at Czech Republic*. Hydrology 8(4), 153. [doi:10.3390/hydrology8040153](https://doi.org/10.3390/hydrology8040153)
- ČSN 75 1400: *Hydrologické údaje povrchových vod*. ÚNMZ.
- ČSN 75 2410: *Malé vodní nádrže*. ÚNMZ.
- Nařízení vlády č. 401/2015 Sb.: *o ukazatelích a hodnotách přípustného znečištění povrchových vod… (minimální zůstatkový průtok)*. Sbírka zákonů. <https://www.zakonyprolidi.cz/cs/2015-401>
