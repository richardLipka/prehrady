// Dialog „O aplikaci“: autor, licence, zdroje dat a použité algoritmy.
import { useEffect, useRef, useState } from 'react';
import { useApp, store } from '../store.js';
import { LITERATURE, refUrl } from '../refs.js';

const A = ({ href, children }) => <a href={href} target="_blank" rel="noopener">{children}</a>;
const BASE = import.meta.env.BASE_URL;

const SOURCES = [
  ['Výškopis', [
    [<><b>ČÚZK – DMR 5G</b> (grid 2 m, střední chyba ~0,18 m) a <b>DMR 4G</b> (5 m)</>, 'služba ImageServer, surová výšková data; zátopa, profil hráze, okraj zátopy, 3D', 'CC BY 4.0', 'https://ags.cuzk.gov.cz/arcgis2/rest/services/dmr5g/ImageServer', 'ČÚZK: Digitální model reliéfu České republiky 5. generace (DMR 5G) a 4. generace (DMR 4G). Praha: Český úřad zeměměřický a katastrální.'],
    [<><b>ČÚZK – stínovaný reliéf DMR 5G</b></>, 'podkladová vrstva mapy', 'CC BY 4.0', 'https://geoportal.cuzk.cz/', 'ČÚZK: Stínovaný model reliéfu DMR 5G. Praha: Český úřad zeměměřický a katastrální.'],
  ]],
  ['Mapové podklady', [
    [<><b>ČÚZK – Základní topografická mapa, Ortofoto ČR</b></>, 'podklad 2D mapy a textura 3D terénu', 'CC BY 4.0', 'https://geoportal.cuzk.cz/', 'ČÚZK: Základní topografická mapa ČR; Ortofoto České republiky. Praha: Český úřad zeměměřický a katastrální.'],
    [<><b>OpenStreetMap</b></>, 'alternativní podklad', 'ODbL', 'https://www.openstreetmap.org/copyright', '© přispěvatelé OpenStreetMap.'],
  ]],
  ['Vodstvo a hydrologie', [
    [<><b>ČÚZK – ZABAGED</b>: přehradní hráze, vodní plochy, vodní síť, vrstevnice</>, 'osa hráze existujících nádrží, hladina, podkladové vrstvy', 'CC BY 4.0', 'https://geoportal.cuzk.cz/', 'ČÚZK: Základní báze geografických dat České republiky (ZABAGED®). Praha: Český úřad zeměměřický a katastrální.'],
    [<><b>VÚV TGM – DIBAVOD</b>: A02 vodní toky (jemné úseky), A05 vodní nádrže, A07 povodí IV. řádu</>, 'síť toků a přítoky, směr toku, kóty a objemy nádrží', 'volně šiřitelná data VÚV TGM', 'https://www.dibavod.cz/', 'VÚV TGM: Digitální báze vodohospodářských dat (DIBAVOD). Praha: Výzkumný ústav vodohospodářský T. G. Masaryka, v. v. i.'],
    [<><b>ČHMÚ – otevřená data hydrologie</b>: vodoměrné stanice, Qa a M-denní průtoky 1991–2020, denní průtoky, rozvodnice</>, 'plocha povodí k profilu, analogová stanice, simulace plnění', 'CC BY 4.0', 'https://opendata.chmi.cz/hydrology/', 'ČHMÚ: Otevřená data – hydrologie (stanice, denní průtoky, M-denní průtoky 1991–2020). Praha: Český hydrometeorologický ústav.'],
  ]],
  ['Zástavba a obce', [
    [<><b>ČÚZK – RÚIAN</b>: stavební objekty (polygony, využití, počet bytů), obce</>, 'zasažené budovy, odhad obyvatel, zatopená plocha v obcích', 'CC BY 4.0', 'https://ags.cuzk.gov.cz/arcgis/rest/services/RUIAN/MapServer', 'ČÚZK: Registr územní identifikace, adres a nemovitostí (RÚIAN). Praha: Český úřad zeměměřický a katastrální.'],
    [<><b>ČSÚ – SLDB 2021</b></>, 'průměrná obsazenost bytu (2,3 osoby)', 'otevřená data ČSÚ', 'https://www.czso.cz/', 'ČSÚ: Sčítání lidu, domů a bytů 2021. Praha: Český statistický úřad.'],
  ]],
];

const ALGOS = [
  ['Zátopa a čára H–A–V', <>Hráz se rasterizuje do DMR a zátopa se počítá <b>minimax priority-flood</b> (Barnes, Lehman &amp; Mulla 2014; Wang &amp; Liu 2006): pro každou buňku se najde nejnižší hladina, při níž se spojí s nádrží. Jedním průchodem tak vznikne celá čára zatopených ploch a objemů i místo, kudy voda přeteče mimo nádrž.</>],
  ['Strana nádrže', <>Podle směru toku v síti DIBAVOD A02, kterou osa hráze kříží; jinak z terénu (strana, kam voda neodteče).</>],
  ['Okraj zátopy', <>Zpřesnění na DMR 5G (2 m) jen v pásu podél okraje; <b>břehová čára</b> jako izočára nulové hloubky metodou <b>marching squares</b> s lineární interpolací.</>],
  ['Existující nádrže', <>DMR nevidí pod hladinu, proto se dno dopočte jako <b>syntetická batymetrie</b>: hloubka podle vzdálenosti od hráze a od břehu, tvar příčného řezu dopočtený bisekcí tak, aby objem odpovídal DIBAVOD A05. U rybníků bez hráze v ZABAGED se osa hráze odvodí z břehu vodní plochy a DMR (úseky břehu, za nimiž terén klesá pod hladinu).</>],
  ['Přítoky', <>Topologie úseků DIBAVOD (úsek → následující po proudu), prohledání proti proudu, plochy povodí z A07 rozdělené podle délky úseků, <b>Strahlerův řád</b> (Strahler 1957) pro šířku čar.</>],
  ['Plnění nádrže', <>Hydrologická analogie (ČSN 75 1400): denní řada analogové stanice ČHMÚ přenesená poměrem ploch povodí, odtok MZP podle Q355 (NV 401/2015 Sb.), výpar z hladiny se sezónním rozložením; simulace se startem v každém měsíci řady → rozdělení doby plnění.</>],
  ['Průlom hráze', <>Šířka a doba vzniku průlomu podle <b>Froehlicha (2008)</b>; kontrola kulminace regresemi Froehlich 1995, MacDonald &amp; Langridge-Monopolis 1984, USBR 1988 a Webby 1996; výtok z nádrže jako přepad přes lichoběžníkový průlom s rostoucími rozměry (Fread, DAMBRK/BREACH).</>],
  ['Šíření vlny', <>2D model mělké vody ve formulaci <b>local-inertial</b> (Bates et al. 2010; de Almeida et al. 2012, LISFLOOD-FP) přímo na rastru DMR, s Manningovým odporem; výsledkem je okamžitá a maximální hloubka a čas příchodu vlny.</>],
  ['Kulminace a rychlost', <>Řešič za běhu ukládá v každé buňce obálky: max. hloubku a <b>čas kulminace</b> (nejvyšší stav, po němž hladina klesá), max. rychlost se směrem, max. součin h·v a dobu zaplavení nad 10 cm. Rychlost v buňce je průměr toků na hranách dělený hloubkou (pro h &gt; 5 cm). Local-inertial vynechává advekční člen, a proto v nadkritickém proudění (strmá údolí, blízko průlomu) rychlost čela vlny jen odhaduje (Neal et al. 2012; Cozzolino et al. 2019); max. hloubky a rozliv jsou spolehlivější než časy příchodu.</>],
  ['Mapa ohrožení', <>Třídy <b>H1–H6</b> podle AIDR Guideline 7-3 (2017) z obálek hloubky, rychlosti a h·v (meze 0,3 / 0,6 / 1,0 / 4,0 m²/s, hloubky 0,3 / 0,5 / 1,2 / 2,0 / 4,0 m, rychlosti 2 a 4 m/s). V sondě se uvádí i <b>intenzita povodně</b> IP podle české metodiky map povodňového nebezpečí (VÚV TGM 2023): IP = h pro v ≤ 1 m/s, jinak h·v.</>],
  ['Doprava', <>Silnice I.–III. třídy a železnice ZABAGED se dotahují po dlaždicích podle zaplaveného území; úsek je přerušen, když hloubka překročí 0,3 m (mez bezpečnosti vozidel, H1). Sleduje se čas přerušení, délka zaplaveného úseku a max. hloubka.</>],
  ['Pásmo nejistoty', <>Dvě další simulace s mezními parametry: šířka průlomu ×10<sup>±1/3</sup>, doba vzniku ×10<sup>∓2/3</sup> (pásma predikce Froehlichových regresí, Wahl 2004) a Manningův součinitel 0,035 / 0,065 místo 0,045. U náhlého protržení se mění jen drsnost. Výsledkem je rozpětí výtoku, rozlivu, počtu budov a časů příchodu, nikoli pravděpodobnost.</>],
  ['Scénář a odkaz', <>Hráz (id nádrže A05 nebo body osy ve WGS84), parametry, hladina, připnuté body a příznak simulace se ukládají do části adresy za #. Odkaz po otevření scénář sám přepočítá; totéž lze uložit a načíst jako JSON.</>],
  ['Data v prohlížeči', <>Vše běží v prohlížeči (Web Worker), bez serveru. Výškové dlaždice se ukládají na disk komprimované (výšky v cm, prediktor podle sousedů, zigzag varint a deflate, ~5,5× menší) s omezením velikosti a vyřazováním nejdéle nepoužitých.</>],
];

export function About() {
  const open = useApp((s) => s.about);
  const [tab, setTab] = useState('src');
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const close = () => store.set({ about: false });
  return (
    <dialog ref={ref} className="about" onClose={close} onClick={(e) => { if (e.target === ref.current) close(); }}>
      <header>
        <h2>Přehrady ČR</h2>
        <button className="ghost x" onClick={close} aria-label="Zavřít">✕</button>
      </header>
      <p>
        Interaktivní model hypotetických i existujících přehrad v České republice: zátopa a objem nádrže,
        zasažené budovy, přítoky a doba plnění, protržení hráze a šíření povodňové vlny. Slouží
        k vizualizaci a výuce – <b>není projekčním podkladem</b> a výsledky mají nejistotu danou daty i modely.
      </p>
      <div className="tabs">
        {[['src', 'Zdroje dat'], ['alg', 'Algoritmy'], ['lit', 'Literatura'], ['lic', 'Autor a licence']].map(([k, t]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      <div className="about-body">
        {tab === 'src' && SOURCES.map(([g, rows]) => (
          <section key={g}>
            <h3>{g}</h3>
            <ul className="src-list">
              {rows.map(([name, use, lic, url, cite], i) => (
                <li key={i}><A href={url}>{name}</A><div className="hint">{use} · <i>{lic}</i></div>
                  <div className="cite">{cite} Dostupné z: <A href={url}>{url}</A></div></li>
              ))}
            </ul>
          </section>
        ))}
        {tab === 'src' && <p className="hint">Data ČHMÚ (bez CORS), DIBAVOD a výřezy ZABAGED pro existující nádrže jsou předpřipravena v aplikaci; ostatní se stahují přímo ze služeb ČÚZK podle potřeby.</p>}
        {tab === 'alg' && (
          <dl className="algos">
            {ALGOS.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}
          </dl>
        )}
        {tab === 'alg' && <p className="hint">Podrobná rešerše, literatura a ověření na existujících nádržích jsou v <A href="https://github.com/richardLipka/prehrady/tree/main/docs">dokumentaci projektu</A>.</p>}
        {tab === 'lit' && LITERATURE.map(([g, rows]) => (
          <section key={g}>
            <h3>{g}</h3>
            <ol className="lit-list">
              {rows.map(([au, title, src, link], i) => (
                <li key={i}>{au}: <i>{title}</i>. {src}.{link && <> <A href={refUrl(link)}>{/^https?:/.test(link) ? 'odkaz' : `doi:${link}`}</A></>}</li>
              ))}
            </ol>
          </section>
        ))}
        {tab === 'lic' && (
          <>
            <p><b>Autor:</b> <A href="https://home.zcu.cz/~lipka/">Richard Lipka</A><br />
              Katedra informatiky a výpočetní techniky, Fakulta aplikovaných věd, Západočeská univerzita v Plzni</p>
            <p><b>Licence:</b> zdrojový kód je šířen pod <A href={`${BASE}LICENSE.txt`}>licencí MIT</A>. Zdrojový kód: <A href="https://github.com/richardLipka/prehrady">github.com/richardLipka/prehrady</A>.</p>
            <p><b>Citace aplikace:</b> <span className="cite">Lipka, R. (2026): Přehrady ČR – zátopa, plnění a protržení hráze [software]. Západočeská univerzita v Plzni. Dostupné z: <A href="https://richardlipka.github.io/prehrady/">https://richardlipka.github.io/prehrady/</A></span></p>
            <p><b>Data</b> podléhají licencím svých poskytovatelů (viz Zdroje dat); při dalším užití uveďte zdroj, např. „© ČÚZK, ČHMÚ, VÚV TGM (DIBAVOD)“.</p>
            <p><b>Knihovny:</b> <A href="https://leafletjs.com/">Leaflet</A> (BSD-2), <A href="https://threejs.org/">three.js</A> (MIT), <A href="https://react.dev/">React</A> (MIT), <A href="https://proj4js.org/">proj4js</A> (MIT), <A href="https://vite.dev/">Vite</A> (MIT).</p>
            <div className="logos big">
              <A href="https://www.kiv.zcu.cz/"><span className="logo-kiv"><img src={`${BASE}img/kiv-logo.svg`} alt="FAV" /><img src={`${BASE}img/kiv-department.svg`} alt="Katedra informatiky a výpočetní techniky" /></span></A>
              <A href="https://fav.zcu.cz/"><img src={`${BASE}img/fav-logo.svg`} alt="FAV ZČU" /></A>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
