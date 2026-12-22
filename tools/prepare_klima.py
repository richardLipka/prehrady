"""Průměrné srážky, teploty a výpar 1991–2020 ze stanic ČHMÚ → public/data/klima.json

  python tools/prepare_klima.py

Zdroj: otevřená data ČHMÚ, https://opendata.chmi.cz/meteorology/climate/historical_csv/
  měsíční úhrny srážek (SRA), měsíční teploty (T), denní výpar z výparoměru (VY), metadata stanic.
Stažené soubory zůstávají v data/raw/chmi/klima (podruhé se nestahují).
"""
import csv, io, json, os, re, sys, urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, 'data', 'raw', 'chmi', 'klima')
BASE = 'https://opendata.chmi.cz/meteorology/climate/historical_csv'
Y0, Y1 = 1991, 2020


def get(path):
    """Text souboru; stažený se čte z disku."""
    f = os.path.join(RAW, path.replace('/', '_') or 'index')
    if not os.path.exists(f):
        for k in range(4):
            try:
                with urllib.request.urlopen(f'{BASE}/{path}', timeout=60) as r:
                    b = r.read()
                break
            except OSError:
                if k == 3:
                    raise
        with open(f, 'wb') as o:
            o.write(b)
    with open(f, encoding='utf-8-sig') as i:
        return i.read()


def table(path):
    return csv.DictReader(io.StringIO(get(path)))


def listing(folder, element):
    return sorted(set(re.findall(r'href="([^"]+-%s\.csv)"' % element, get(folder))))


def fetch(folder, element):
    """{WSI: řádky} všech stanic s prvkem."""
    names = listing(folder, element)
    with ThreadPoolExecutor(8) as ex:
        texts = list(ex.map(lambda n: get(folder + n), names))
    return {re.search(r'ly-(.+)-%s\.csv' % element, n).group(1): list(csv.DictReader(io.StringIO(t))) for n, t in zip(names, texts)}


def value(r):
    try:
        return float(r['VALUE'])
    except (TypeError, ValueError):
        return None


def places():
    """Poslední známá poloha stanice v období: WSI → (jméno, lon, lat, výška)."""
    out = {}
    for r in table('metadata/meta1.csv'):
        if int(r['BEGIN_DATE'][:4]) <= Y1 and int(r['END_DATE'][:4]) >= Y0 and r['ELEVATION']:
            out[r['WSI']] = (r['FULL_NAME'], float(r['GEOGR1']), float(r['GEOGR2']), float(r['ELEVATION']))
    return out


DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]


def normals(folder, element, func, min_years):
    """{WSI: [12 měsíčních průměrů 1991–2020]} stanic s dost dlouhou řadou v každém měsíci."""
    out = {}
    for wsi, rows in fetch(folder, element).items():
        m = defaultdict(dict)
        for r in rows:
            v = value(r)
            if v is not None and r['MDFUNCTION'] == func and r['TIMEFUNCTION'] in ('AVG', '06:00' if element == 'SRA' else 'AVG') and Y0 <= int(r['YEAR']) <= Y1:
                m[int(r['MONTH'])][int(r['YEAR'])] = v
        if all(len(m[k]) >= min_years for k in range(1, 13)):
            out[wsi] = [sum(m[k].values()) / len(m[k]) for k in range(1, 13)]
    return out


def pan(min_years=8, min_days=25):
    """{WSI: [měsíční výpar mm nebo None]} – výparoměr měří jen v teplé části roku; bereme 1991–2025."""
    out = {}
    for wsi, rows in fetch('data/daily/evaporation/', 'VY').items():
        m = defaultdict(list)
        for r in rows:
            v = value(r)
            if v is not None and 0 <= v < 20 and int(r['DT'][:4]) >= Y0:
                m[(int(r['DT'][5:7]), int(r['DT'][:4]))].append(v)
        mean = []
        for k in range(1, 13):
            ys = [sum(v) / len(v) * DAYS[k - 1] for (mo, _), v in m.items() if mo == k and len(v) >= min_days]
            mean.append(round(sum(ys) / len(ys), 1) if len(ys) >= min_years else None)
        if all(mean[k] is not None for k in range(4, 9)):  # květen–září
            out[wsi] = mean
    return out


def main():
    os.makedirs(RAW, exist_ok=True)
    place = places()
    srazky = normals('data/monthly/precipitation/', 'SRA', 'SUM', 20)
    teploty = normals('data/monthly/temperature/', 'T', 'AVG', 20)
    vypar = pan()

    def rows(data, nd):
        return [[*(lambda n, lon, lat, z: (n.strip(), round(lon, 4), round(lat, 4), round(z)))(*place[w]), [None if v is None else round(v, nd) for v in m]]
                for w, m in sorted(data.items()) if w in place]
    out = {'zdroj': 'Český hydrometeorologický ústav, otevřená data', 'obdobi': f'{Y0}–{Y1}', 'srazky': rows(srazky, 0), 'teploty': rows(teploty, 1), 'vypar': rows(vypar, 0)}
    dst = os.path.join(ROOT, 'public', 'data', 'klima.json')
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f"srážky {len(out['srazky'])}, teploty {len(out['teploty'])}, výpar {len(out['vypar'])} stanic, {os.path.getsize(dst) / 1024:.0f} kB")


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')  # Windows konzole: české znaky
    sys.exit(main())
