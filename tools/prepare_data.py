"""Příprava kompaktních dat pro prohlížeč z celostátních open dat.

Vstup (data/raw, stáhne tools/download_data.sh):
  dibavod/dib_A05_Vodni_nadrze/A05_doplnujici_charakteristiky.dbf  (186 velkých nádrží)
  chmi/meta1.json                     (metadata vodoměrných stanic ČHMÚ)
  chmi/vodni_utvary_Qa_1991-2020_tekouci.json
  chmi/watersheds.gpkg                (rozvodnice povodí 4. řádu plus, ČHMÚ)
Výstup (public/data):
  nadrze.json         existující nádrže s kótami a objemy (validace, kontext)
  stanice.json        vodoměrné stanice: poloha, plocha povodí, Qa, M-denní průtoky
  povodi/index.json + povodi/<tx>_<ty>.json
                      zjednodušené rozvodnice povodí 4. řádu plus v dlaždicích 20×20 km
                      (EPSG:32633 jako zdroj, celé metry) s atributy chp, a_km2, asum_km2, recipient

Závislosti: pyshp (pip install pyshp). GeoPackage se čte přes sqlite3 ze standardní knihovny.
"""
import json
import math
import os
import sqlite3
import struct
import sys
import urllib.request

import shapefile  # pyshp

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RAW = os.path.join(ROOT, 'data', 'raw')
OUT = os.path.join(ROOT, 'public', 'data')
os.makedirs(OUT, exist_ok=True)


def num(v):
    """DBF čísla bývají i jako text s desetinnou čárkou (',12')."""
    if v in (None, ''):
        return None
    if isinstance(v, (int, float)):
        return v
    try:
        return float(str(v).replace(',', '.'))
    except ValueError:
        return None


def prepare_nadrze():
    f = os.path.join(RAW, 'dibavod', 'dib_A05_Vodni_nadrze', 'A05_doplnujici_charakteristiky.dbf')
    r = shapefile.Reader(f, encoding='cp1250')
    names = [x[0] for x in r.fields[1:]]
    out = []
    for rec in r.records():
        d = dict(zip(names, rec))
        x, y = num(d['SOUR_X']), num(d['SOUR_Y'])
        if x is None or y is None:
            continue
        out.append({
            'id': d['NADRZ_ID'], 'nazev': d['NAZ_NA'].strip(), 'tok': d['NAZ_TOK'].strip(),
            'x': x, 'y': y, 'rok': d['ROK_OD'] or d['ROKOD_P'],
            'kategorie_tbd': d['KTG_TBD'], 'ucel': d['UCEL_NA'],
            # objemy v mil. m3, plochy v ha, kóty v m n. m. Bpv
            'obj_celk': num(d['OBM_CELK']), 'obj_stal': num(d['OBM_STNA']), 'obj_zas': num(d['OBM_ZANA']),
            'obj_ovl': num(d['OBM_RPOV']), 'obj_neovl': num(d['OBM_RPNE']),
            'kota_stal': num(d['KOTA_STNA']), 'kota_zas': num(d['KOTA_ZANA']),
            'kota_ovl': num(d['KOTA_RPOV']), 'kota_neovl': num(d['KOTA_RPNE']),
            'pl_stal': num(d['ZPL_STNA']), 'pl_zas': num(d['ZPL_ZANA']), 'pl_ovl': num(d['ZPL_RPOV']),
            'vyska_hraze': num(d['VSK_HR']), 'delka_hraze': num(d['DLK_HR']), 'typ_hraze': d['TYP_HR'],
            'plocha_povodi': num(d['PLO_HLGPX']), 'qa': num(d['QA']), 'qmzp': num(d['QMZP']),
        })
    with open(os.path.join(OUT, 'nadrze.json'), 'w', encoding='utf-8') as fp:
        json.dump(out, fp, ensure_ascii=False, separators=(',', ':'))
    print('nadrze.json', len(out))


def prepare_stanice():
    meta = json.load(open(os.path.join(RAW, 'chmi', 'meta1.json'), encoding='utf-8'))
    hdr = meta['data']['data']['header'].split(',')
    rows = [dict(zip(hdr, v)) for v in meta['data']['data']['values']]
    chars = {}
    cache = os.path.join(RAW, 'chmi', 'char')
    os.makedirs(cache, exist_ok=True)
    out = []
    for i, s in enumerate(rows):
        if s.get('SPAQ_DS') != 'průtok':
            continue
        oid = s['objID']
        fn = os.path.join(cache, f'{oid}.json')
        if not os.path.exists(fn):
            url = f'https://opendata.chmi.cz/hydrology/characteristic/data/hydrological_characteristic/CHAR_MDQ_{oid}.json'
            try:
                urllib.request.urlretrieve(url, fn)
            except Exception:
                open(fn, 'w').write('{}')
        try:
            c = json.load(open(fn, encoding='utf-8'))
        except Exception:
            c = {}
        qa = mday = None
        for ch in c.get('charList', []):
            if ch.get('charType') == 'QM':
                qa = ch.get('Qa')
                mday = {str(m): q for m, q in ch['charData']['data']['values']}
        out.append({
            'id': oid, 'dbc': s['DBC'], 'nazev': s['STATION_NAME'], 'tok': s['STREAM_NAME'],
            'lat': s['GEOGR1'], 'lon': s['GEOGR2'], 'plocha': num(s['PLO_STA']), 'chp': s['HLGP4'],
            'qa': qa, 'mdenni': mday,
            # N-leté průtoky stanice nejsou v metadatech; SPA = stupně povodňové aktivity (průtok)
            'spa_q': [s.get('SPA1Q'), s.get('SPA2Q'), s.get('SPA3Q')],
        })
        if i % 100 == 0:
            print(' stanice', i, '/', len(rows), file=sys.stderr)
    with open(os.path.join(OUT, 'stanice.json'), 'w', encoding='utf-8') as fp:
        json.dump(out, fp, ensure_ascii=False, separators=(',', ':'))
    print('stanice.json', len(out))


# ---------- GeoPackage (sqlite + GPKG binary geometry) ----------

def gpkg_geom(blob):
    """Vrátí seznam polygonů [[ring,...],...] z GPKG geometry blobu (WKB uvnitř)."""
    flags = blob[3]
    env = (flags >> 1) & 7
    off = 8 + {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[env]
    polys, _ = read_wkb(blob, off)
    return polys


def read_wkb(b, o):
    le = b[o] == 1
    e = '<' if le else '>'
    t = struct.unpack_from(e + 'I', b, o + 1)[0]
    o += 5
    t2 = t % 1000
    dim = 3 if (t >= 1000 and t < 2000) or (t & 0x80000000) else 2
    if t2 == 3:  # Polygon
        nr = struct.unpack_from(e + 'I', b, o)[0]; o += 4
        rings = []
        for _ in range(nr):
            n = struct.unpack_from(e + 'I', b, o)[0]; o += 4
            pts = struct.unpack_from(e + 'd' * (n * dim), b, o); o += 8 * n * dim
            rings.append([(pts[i], pts[i + 1]) for i in range(0, n * dim, dim)])
        return [rings], o
    if t2 == 6:  # MultiPolygon
        n = struct.unpack_from(e + 'I', b, o)[0]; o += 4
        polys = []
        for _ in range(n):
            p, o = read_wkb(b, o)
            polys += p
        return polys, o
    raise ValueError(f'nepodporovaný typ WKB {t}')


def dp(pts, tol):
    """Douglas–Peucker (iterativně). Uzavřený prstenec se rozdělí v nejvzdálenějším bodě."""
    if len(pts) < 5:
        return pts
    if pts[0] == pts[-1]:
        x0, y0 = pts[0]
        k = max(range(len(pts)), key=lambda i: (pts[i][0] - x0) ** 2 + (pts[i][1] - y0) ** 2)
        return dp_open(pts[:k + 1], tol)[:-1] + dp_open(pts[k:], tol)
    return dp_open(pts, tol)


def dp_open(pts, tol):
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy) or 1e-9
        best, bi = -1, -1
        for i in range(a + 1, b):
            d = abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / L
            if d > best:
                best, bi = d, i
        if best > tol:
            keep[bi] = True
            stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def prepare_povodi(tile=20000, tol=15):
    gp = os.path.join(RAW, 'chmi', 'watersheds.gpkg')
    con = sqlite3.connect(gp)
    layers = [r[0] for r in con.execute("select table_name from gpkg_contents where data_type='features'")]
    print('vrstvy gpkg:', layers)
    srs = {r[0]: r[1] for r in con.execute('select table_name, srs_id from gpkg_geometry_columns')}
    # vrstva "povodí 4. řádu plus" má atribut chp_14_s
    target = None
    for L in layers:
        cols = [r[1] for r in con.execute(f'pragma table_info("{L}")')]
        print(' ', L, srs.get(L), cols)
        if 'chp_14_s' in cols and 'asum_km2' in cols:
            target = L
    if not target:
        raise SystemExit('Vrstva povodí 4. řádu plus nenalezena')
    crs = f'EPSG:{srs.get(target)}'  # ČHMÚ publikuje v EPSG:32633 (UTM 33N)
    gcol = con.execute(f"select column_name from gpkg_geometry_columns where table_name='{target}'").fetchone()[0]
    tiles = {}
    n = 0
    for row in con.execute(f'select chp_14_s, chp_14_s_d, a_km2, asum_km2, naz_tok, vd, dbcn, "{gcol}" from "{target}"'):
        chp, rec, a, asum, tok, vd, dbcn, blob = row
        if blob is None:
            continue
        polys = gpkg_geom(blob)
        rings_out = []
        minx = miny = math.inf; maxx = maxy = -math.inf
        for poly in polys:
            pr = []
            for ring in poly:
                s = dp(ring, tol)
                if len(s) < 4:
                    continue
                pr.append([[round(x), round(y)] for x, y in s])
                for x, y in s:
                    minx, miny, maxx, maxy = min(minx, x), min(miny, y), max(maxx, x), max(maxy, y)
            if pr:
                rings_out.append(pr)
        if not rings_out:
            continue
        feat = {'chp': chp, 'd': rec, 'a': round(a or 0, 3), 'asum': round(asum or 0, 3),
                'tok': tok, 'vd': vd, 'dbcn': dbcn, 'bb': [round(minx), round(miny), round(maxx), round(maxy)],
                'g': rings_out}
        for tx in range(math.floor(minx / tile), math.floor(maxx / tile) + 1):
            for ty in range(math.floor(miny / tile), math.floor(maxy / tile) + 1):
                tiles.setdefault(f'{tx}_{ty}', []).append(feat)
        n += 1
    os.makedirs(os.path.join(OUT, 'povodi'), exist_ok=True)
    for k, feats in tiles.items():
        with open(os.path.join(OUT, 'povodi', k + '.json'), 'w', encoding='utf-8') as fp:
            json.dump(feats, fp, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(OUT, 'povodi', 'index.json'), 'w', encoding='utf-8') as fp:
        json.dump({'tile': tile, 'crs': crs, 'tiles': sorted(tiles)}, fp)
    print('povodí', n, 'polygonů v', len(tiles), 'dlaždicích')


def prepare_daily(y0=1991, y1=2025, ids=None, workers=8):
    """Denní průtoky stanic (ČHMÚ historical/daily) -> public/data/prutoky/<id>.json
    {"start": "1991-01-01", "q": [...]}; chybějící dny = null. ČHMÚ nemá CORS, proto se data
    pro statický web předpřipravují (při vývoji je k dispozici i proxy ve vite.config.js)."""
    from concurrent.futures import ThreadPoolExecutor
    import datetime as dt
    st = json.load(open(os.path.join(OUT, 'stanice.json'), encoding='utf-8'))
    ids = ids or [s['id'] for s in st if s['qa']]
    od = os.path.join(OUT, 'prutoky')
    os.makedirs(od, exist_ok=True)
    base = 'https://opendata.chmi.cz/hydrology/historical/data/daily/'

    # seznam souborů na serveru: u stanic, které po roce y0 nic nemají (zrušené stanice),
    # se vezme posledních (y1 - y0 + 1) let, kdy průtoky měřily
    import re
    with urllib.request.urlopen(base, timeout=120) as r:
        listing = r.read().decode('utf-8', 'ignore')
    years = {}
    for sid, y in re.findall(r'H_(\d-\d+-\d-\d+)_DQ_(\d{4})\.json', listing):
        years.setdefault(sid, set()).add(int(y))
    span = y1 - y0 + 1

    def one(sid):
        fn = os.path.join(od, sid + '.json')
        if os.path.exists(fn):
            return
        avail = sorted(years.get(sid, ()))
        if not avail:
            return
        a0, a1 = (y0, y1) if avail[-1] >= y0 else (max(avail[0], avail[-1] - span + 1), avail[-1])
        start = dt.date(a0, 1, 1)
        n = (dt.date(a1, 12, 31) - start).days + 1
        q = [None] * n
        got = 0
        for y in avail:
            if y < a0 or y > a1:
                continue
            try:
                with urllib.request.urlopen(f'{base}H_{sid}_DQ_{y}.json', timeout=60) as r:
                    d = json.load(r)
            except Exception:
                continue
            for ts in d.get('tsList', []):
                if ts.get('tsConID') != 'QD':  # jen průtok (HD = vodní stav)
                    continue
                for t, v in ts['tsData']['data']['values']:
                    i = (dt.date.fromisoformat(t[:10]) - start).days
                    if 0 <= i < n and v is not None:
                        q[i] = float(f'{v:.4g}'); got += 1
        if got:
            with open(fn, 'w', encoding='utf-8') as fp:
                json.dump({'id': sid, 'start': start.isoformat(), 'q': q}, fp, separators=(',', ':'))

    with ThreadPoolExecutor(workers) as ex:
        for i, _ in enumerate(ex.map(one, ids)):
            if i % 25 == 0:
                print(' denní průtoky', i, '/', len(ids), file=sys.stderr, flush=True)
    have = sorted(f[:-5] for f in os.listdir(od) if f.endswith('.json') and f != 'index.json')
    with open(os.path.join(od, 'index.json'), 'w', encoding='utf-8') as fp:
        json.dump(have, fp, separators=(',', ':'))  # aplikace podle něj pozná stanice bez řady
    print('prutoky', len(have), 'z', len(ids))


def prepare_toky(tile=10000, tol=5.0):
    """Říční síť DIBAVOD A02 (jemné úseky toků) s topologií pro hledání přítoků nad hrází.

    Výstup public/data/toky/:
      sit.bin   binární pole po úsecích (little-endian): N (int32), pak
                next[N] int32 (index úseku po proudu, -1 = ústí/hranice),
                tok[N] int32 (index do toky.json), len[N] float32 [m],
                area[N] float32 (vlastní plocha povodí úseku [km²] – plocha povodí IV. řádu
                (DIBAVOD A07) rozdělená mezi jeho úseky podle délky),
                mx[N], my[N] int32 (střed úseku, EPSG:5514 v metrech)
      toky.json {"id":[TOK_ID...], "n":[název...], "r":[index recipientu nebo -1]}
      <tx>_<ty>.json  geometrie po dlaždicích tile×tile m (úsek patří do dlaždice svého
                středu): {"s":[index úseku...], "c":[[x0,y0,dx1,dy1,...] celé metry...]}
    """
    import numpy as np
    from matplotlib.path import Path

    od = os.path.join(OUT, 'toky')
    os.makedirs(od, exist_ok=True)
    a02 = shapefile.Reader(os.path.join(RAW, 'dibavod', 'dib_A02_Vodni_tok_JU', 'A02_Vodni_tok_JU.shp'), encoding='cp1250')
    a01 = shapefile.Reader(os.path.join(RAW, 'dibavod', 'dib_A01_VodniTokTokovyModel', 'A01_Vodni_tok_CEVT.shp'), encoding='cp1250')
    a07 = shapefile.Reader(os.path.join(RAW, 'dibavod', 'dib_A07_Povodi_IV', 'A07_Povodi_IV.shp'), encoding='cp1250')

    # toky (CEVT): TOK_ID -> název, recipient
    tok_idx, tok_id, tok_name, tok_rec_id = {}, [], [], []
    for rec in a01.iterRecords(fields=['TOK_ID', 'TOKREC_ID', 'NAZ_TOK']):
        t = int(rec['TOK_ID'])
        if t in tok_idx:
            continue
        tok_idx[t] = len(tok_id)
        tok_id.append(t); tok_name.append((rec['NAZ_TOK'] or '').strip()); tok_rec_id.append(int(rec['TOKREC_ID'] or 0))

    def tok_of(t):
        t = int(t or 0)
        if t not in tok_idx:
            tok_idx[t] = len(tok_id)
            tok_id.append(t); tok_name.append(''); tok_rec_id.append(0)
        return tok_idx[t]

    recs = a02.records()
    N = len(recs)
    fi = {f[0]: i for i, f in enumerate(a02.fields[1:])}
    seg_id = [int(r[fi['UTOKJ_ID']]) for r in recs]
    idx = {s: i for i, s in enumerate(seg_id)}
    nxt = np.array([idx.get(int(r[fi['UTOKJN_ID']] or 0), -1) for r in recs], dtype='<i4')
    tok = np.zeros(N, dtype='<i4')
    for i, r in enumerate(recs):
        tok[i] = tok_of(r[fi['TOK_ID']])
        nm = (r[fi['NAZ_TOK']] or '').strip()
        if nm and not tok_name[tok[i]]:
            tok_name[tok[i]] = nm
    rec_idx = [tok_idx.get(t, -1) if t else -1 for t in tok_rec_id]

    ln = np.zeros(N, dtype='<f4'); mx = np.zeros(N, dtype='<i4'); my = np.zeros(N, dtype='<i4')
    tiles = {}
    for i, sh in enumerate(a02.iterShapes()):
        pts = sh.points
        L = 0.0
        for k in range(1, len(pts)):
            L += math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])
        ln[i] = L
        # střed úseku = bod v polovině délky
        half, acc, m = L / 2, 0.0, pts[0]
        for k in range(1, len(pts)):
            d = math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])
            if acc + d >= half and d > 0:
                t = (half - acc) / d
                m = (pts[k - 1][0] + t * (pts[k][0] - pts[k - 1][0]), pts[k - 1][1] + t * (pts[k][1] - pts[k - 1][1]))
                break
            acc += d
        mx[i], my[i] = round(m[0]), round(m[1])
        q = [(round(x), round(y)) for x, y in dp_open([tuple(p) for p in pts], tol)]
        flat = [q[0][0], q[0][1]]
        for k in range(1, len(q)):
            flat += [q[k][0] - q[k - 1][0], q[k][1] - q[k - 1][1]]
        key = f'{math.floor(mx[i] / tile)}_{math.floor(my[i] / tile)}'
        t = tiles.setdefault(key, {'s': [], 'c': []})
        t['s'].append(i); t['c'].append(flat)
        if i % 50000 == 0:
            print(' úseky', i, '/', N, file=sys.stderr, flush=True)

    # plocha: povodí IV. řádu -> úseky, jejichž střed v něm leží (podle délky)
    B = 5000
    buckets = {}
    for i in range(N):
        buckets.setdefault((mx[i] // B, my[i] // B), []).append(i)
    area = np.zeros(N, dtype='<f4')
    unassigned = 0.0
    for sh, rec in zip(a07.iterShapes(), a07.iterRecords(fields=['PLOCHA'])):
        x0, y0, x1, y1 = sh.bbox
        cand = []
        for bx in range(int(x0 // B), int(x1 // B) + 1):
            for by in range(int(y0 // B), int(y1 // B) + 1):
                cand += buckets.get((bx, by), [])
        if not cand:
            unassigned += rec['PLOCHA'] or 0; continue
        cand = np.array(cand)
        P = np.column_stack([mx[cand], my[cand]]).astype(float)
        inside = np.zeros(len(cand), dtype=bool)
        parts = list(sh.parts) + [len(sh.points)]
        for a, b in zip(parts[:-1], parts[1:]):
            inside ^= Path(sh.points[a:b]).contains_points(P)
        sel = cand[inside]
        tot = float(ln[sel].sum())
        if tot <= 0:
            unassigned += rec['PLOCHA'] or 0; continue
        area[sel] += (rec['PLOCHA'] or 0) * ln[sel] / tot
    print(f' plocha přiřazená úsekům {area.sum():.0f} km², nepřiřazeno {unassigned:.0f} km²')

    with open(os.path.join(od, 'sit.bin'), 'wb') as fp:
        fp.write(struct.pack('<i', N))
        for arr in (nxt, tok, ln, area, mx, my):
            fp.write(arr.tobytes())
    with open(os.path.join(od, 'toky.json'), 'w', encoding='utf-8') as fp:
        json.dump({'id': tok_id, 'n': tok_name, 'r': rec_idx}, fp, ensure_ascii=False, separators=(',', ':'))
    for key, t in tiles.items():
        with open(os.path.join(od, key + '.json'), 'w', encoding='utf-8') as fp:
            json.dump(t, fp, separators=(',', ':'))
    with open(os.path.join(od, 'index.json'), 'w', encoding='utf-8') as fp:
        json.dump({'tile': tile, 'crs': 'EPSG:5514', 'n': N, 'tiles': sorted(tiles)}, fp)
    print('toky:', N, 'úseků,', len(tok_id), 'toků,', len(tiles), 'dlaždic')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')  # Windows konzole: české znaky
    sys.stderr.reconfigure(encoding='utf-8')
    what = sys.argv[1:] or ['nadrze', 'stanice', 'povodi', 'toky']
    if 'toky' in what:
        prepare_toky()
    if 'nadrze' in what:
        prepare_nadrze()
    if 'stanice' in what:
        prepare_stanice()
    if 'povodi' in what:
        prepare_povodi()
    if 'daily' in what:
        prepare_daily()
