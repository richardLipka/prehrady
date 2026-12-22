// Literatura použitá v modelu: jediný zdroj pro dialog „O aplikaci“ i docs/model.md
// (tools/gen-literatura.mjs). DOI ověřena v Crossref.

/**
 * [autoři (rok), název, zdroj, odkaz – DOI nebo URL]. Údaj, který se v angličtině liší, je dvojice
 * [česky, anglicky]; české dílo má v anglickém seznamu za původním názvem překlad v [ ].
 */
export const LITERATURE = [
  [['Zátopa, terén a vizualizace', 'Flooding, terrain and visualisation'], [
    ['Barnes R., Lehman C., Mulla D. (2014)', 'Priority-flood: An optimal depression-filling and watershed-labeling algorithm for digital elevation models', 'Computers & Geosciences 62, 117–127', '10.1016/j.cageo.2013.04.024'],
    ['Wang L., Liu H. (2006)', 'An efficient method for identifying and filling surface depressions in digital elevation models for hydrologic analysis and modelling', 'International Journal of Geographical Information Science 20(2), 193–213', '10.1080/13658810500433453'],
    ['Strahler A. N. (1957)', 'Quantitative analysis of watershed geomorphology', 'Transactions, American Geophysical Union 38(6), 913–920', '10.1029/TR038i006p00913'],
    ['Lorensen W. E., Cline H. E. (1987)', 'Marching cubes: A high resolution 3D surface construction algorithm', 'ACM SIGGRAPH Computer Graphics 21(4), 163–169', '10.1145/37402.37422'],
    ['Amanatides J., Woo A. (1987)', 'A fast voxel traversal algorithm for ray tracing', 'Eurographics ’87, 3–10', null],
  ]],
  [['Batymetrie a objemy nádrží', 'Bathymetry and reservoir volumes'], [
    ['Khazaei B., Read L. K., Casali M., Sampson K. M., Yates D. N. (2022)', 'GLOBathy, the global lakes bathymetry dataset', 'Scientific Data 9, 36', '10.1038/s41597-022-01132-9'],
    ['Hollister J. W., Milstead W. B., Urrutia M. A. (2011)', 'Predicting maximum lake depth from surrounding topography', 'PLoS ONE 6(9), e25764', '10.1371/journal.pone.0025764'],
  ]],
  [['Těleso hráze', 'Dam body'], [
    ['Al-Shadeedi M. B., Hamdi E. J. (2017)', 'Stability evaluation of small concrete gravity dams', 'Journal of Engineering and Sustainable Development 21(5), 15–38', 'https://jeasd.uomustansiriyah.edu.iq/index.php/jeasd/article/download/517/409'],
    ['AAiT', 'Concrete dams (lecture notes, chapter 3)', 'Addis Ababa Institute of Technology', 'https://aaitcivil.wordpress.com/wp-content/uploads/2013/06/chapter-3_2.pdf'],
    ['Abraham S. (2007)', 'Finite element method in the context of arch dams – a critical study', ['disertace, University of Calicut', 'PhD thesis, University of Calicut'], 'https://scholar.uoc.ac.in/server/api/core/bitstreams/c6ae55cc-cbed-4f42-bf60-3e474acfda12/content'],
    ['Varghese B., Saju A., John S. (2014)', 'Finite element analysis of arch dam', 'International Journal of Research in Engineering and Technology 3(7), 180–193', '10.15623/ijret.2014.0307032'],
    ['Pourbakhshian S., Ghaemian M., Joghataie A. (2016)', 'Shape optimization of concrete arch dams considering stage construction', 'Scientia Iranica 23(1), 21–35', '10.24200/sci.2016.2094'],
    ['Anupoju S.', 'Design of earthfill dam components', 'The Constructor', 'https://theconstructor.org/water-resources/design-earthfill-dam-components/2301/'],
    ['David V.', ['Hráze malých vodních nádrží', 'Hráze malých vodních nádrží [Dams of small reservoirs]'], ['přednáška, ČVUT v Praze, Fakulta stavební', 'lecture, Czech Technical University in Prague, Faculty of Civil Engineering'], 'https://storm.fsv.cvut.cz/data/files/p%C5%99edm%C4%9Bty/RSDT/Predn_VD_02_Hraze.pdf'],
    [['Povodí Labe', 'Elbe River Board'], ['Vodní dílo Vrchlice', 'Vodní dílo Vrchlice [The Vrchlice dam]'], ['informační list', 'leaflet'], 'http://www.pla.cz/planet/public/vodnidila/prehrada_vrchlice.pdf'],
  ]],
  [['Průlom hráze', 'Dam breach'], [
    ['Froehlich D. C. (1995)', 'Peak outflow from breached embankment dam', 'Journal of Water Resources Planning and Management 121(1), 90–97', '10.1061/(ASCE)0733-9496(1995)121:1(90)'],
    ['Froehlich D. C. (2008)', 'Embankment dam breach parameters and their uncertainties', 'Journal of Hydraulic Engineering 134(12), 1708–1721', '10.1061/(ASCE)0733-9429(2008)134:12(1708)'],
    ['MacDonald T. C., Langridge-Monopolis J. (1984)', 'Breaching characteristics of dam failures', 'Journal of Hydraulic Engineering 110(5), 567–586', '10.1061/(ASCE)0733-9429(1984)110:5(567)'],
    ['Webby M. G. (1996)', ['Discussion of „Peak outflow from breached embankment dam“', 'Discussion of “Peak outflow from breached embankment dam”'], 'Journal of Water Resources Planning and Management 122(4), 316–317', '10.1061/(ASCE)0733-9496(1996)122:4(316)'],
    ['Wahl T. L. (1998)', 'Prediction of embankment dam breach parameters – a literature review and needs assessment', 'U.S. Bureau of Reclamation, DSO-98-004', 'https://damsafety.org/content/prediction-embankment-dam-breach-parameters-literature-review-and-needs-assessment'],
    ['Wahl T. L. (2004)', 'Uncertainty of predictions of embankment dam breach parameters', 'Journal of Hydraulic Engineering 130(5), 389–397', '10.1061/(ASCE)0733-9429(2004)130:5(389)'],
  ]],
  [['Mělká voda a šíření vlny', 'Shallow water and wave propagation'], [
    ['Bates P. D., Horritt M. S., Fewtrell T. J. (2010)', 'A simple inertial formulation of the shallow water equations for efficient two-dimensional flood inundation modelling', 'Journal of Hydrology 387(1–2), 33–45', '10.1016/j.jhydrol.2010.03.027'],
    ['de Almeida G. A. M., Bates P., Freer J. E., Souvignet M. (2012)', 'Improving the stability of a simple formulation of the shallow water equations for 2-D flood modeling', 'Water Resources Research 48, W05528', '10.1029/2011WR011570'],
    ['Audusse E., Bouchut F., Bristeau M.-O., Klein R., Perthame B. (2004)', 'A fast and stable well-balanced scheme with hydrostatic reconstruction for shallow water flows', 'SIAM Journal on Scientific Computing 25(6), 2050–2065', '10.1137/S1064827503431090'],
    ['Toro E. F. (2001)', 'Shock-capturing methods for free-surface shallow flows', 'Wiley, Chichester', null],
    ['Ritter A. (1892)', 'Die Fortpflanzung der Wasserwellen', 'Zeitschrift des Vereines Deutscher Ingenieure 36(33), 947–954', null],
    ['Neal J., Villanueva I., Wright N., Willis T., Fewtrell T., Bates P. (2012)', 'How much physical complexity is needed to model flood inundation?', 'Hydrological Processes 26(15), 2264–2282', '10.1002/hyp.8339'],
    ['Cozzolino L., Cimorelli L., Della Morte R., Pugliano G., Piscopo V., Pianese D. (2019)', 'Flood propagation modeling with the Local Inertia Approximation: Theoretical and numerical analysis of its physical limitations', 'Advances in Water Resources 133, 103422', '10.1016/j.advwatres.2019.103422'],
  ]],
  [['Ohrožení a nejistota', 'Hazard and uncertainty'], [
    ['AIDR (2017)', 'Managing the floodplain: a guide to best practice in flood risk management in Australia, Guideline 7-3: Flood hazard', 'Australian Institute for Disaster Resilience', 'https://knowledge.aidr.org.au/media/3518/adr-guideline-7-3.pdf'],
    ['Drbal K., Štěpánková P., Říha J., Dráb A., Satrapa L., Horský M., Friedmannová L. (2023)', ['Metodika tvorby map povodňového nebezpečí a povodňových rizik', 'Metodika tvorby map povodňového nebezpečí a povodňových rizik [Methodology for flood hazard and flood risk mapping]'], ['VÚV TGM pro MŽP, Brno', 'T. G. Masaryk Water Research Institute for the Ministry of the Environment, Brno'], null],
  ]],
  [['Hydrologie, normy a předpisy', 'Hydrology, standards and regulations'], [
    ['Oudin L. et al. (2005)', 'Which potential evapotranspiration input for a lumped rainfall–runoff model? Part 2', 'Journal of Hydrology 303(1–4), 290–306', '10.1016/j.jhydrol.2004.08.026'],
    ['Allen R. G., Pereira L. S., Raes D., Smith M. (1998)', 'Crop evapotranspiration: Guidelines for computing crop water requirements', 'FAO Irrigation and Drainage Paper 56', 'https://www.fao.org/4/x0490e/x0490e00.htm'],
    [['Melišová E., Vizina A., Hanel M., Pavlík P., Šuhájková P. (2021)', 'Melisova E., Vizina A., Hanel M., Pavlik P., Suhajkova P. (2021)'], 'Evaluation of evaporation from water reservoirs in local conditions at Czech Republic', 'Hydrology 8(4), 153', '10.3390/hydrology8040153'],
    ['ČSN 75 1400', ['Hydrologické údaje povrchových vod', 'Hydrologické údaje povrchových vod [Hydrological data on surface waters]'], ['ÚNMZ', 'Czech Office for Standards, Metrology and Testing (ÚNMZ)'], null],
    ['ČSN 75 2410', ['Malé vodní nádrže', 'Malé vodní nádrže [Small water reservoirs]'], ['ÚNMZ', 'Czech Office for Standards, Metrology and Testing (ÚNMZ)'], null],
    [['Nařízení vlády č. 401/2015 Sb.', 'Government Regulation No. 401/2015 Coll.'], ['o ukazatelích a hodnotách přípustného znečištění povrchových vod… (minimální zůstatkový průtok)', 'o ukazatelích a hodnotách přípustného znečištění povrchových vod… (minimální zůstatkový průtok) [on indicators and values of permissible surface-water pollution… (minimum residual flow)]'], ['Sbírka zákonů', 'Collection of Laws of the Czech Republic'], 'https://www.zakonyprolidi.cz/cs/2015-401'],
  ]],
];

export const refUrl = (l) => (l && !/^https?:/.test(l) ? `https://doi.org/${l}` : l);
