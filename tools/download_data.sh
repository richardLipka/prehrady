#!/usr/bin/env bash
# Stažení celostátních zdrojových dat do data/raw (DMR se nestahuje – čte se on-line po dlaždicích).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/raw/dibavod data/raw/chmi

# DIBAVOD (VÚV TGM): toky, nádrže, povodí, stanice, záplavová území Q100, jezy
for f in A01_VodniTokTokovyModel A02_Vodni_tok_JU A05_Vodni_nadrze A07_Povodi_IV A08_Povodi_III \
         A11_Povodi_vodomer_stanic E04_Vodomerne_stanice D03_ZaplUzemi100Vody I01zvm_Jezy; do
  curl -sfL -o "data/raw/dibavod/dib_$f.zip" "https://www.dibavod.cz/data/download/dib_$f.zip"
  unzip -oq "data/raw/dibavod/dib_$f.zip" -d "data/raw/dibavod/dib_$f"
done

# ČHMÚ: metadata stanic, Qa vodních útvarů, rozvodnice (700 MB)
B=https://opendata.chmi.cz/hydrology
curl -sfL -o data/raw/chmi/meta1.json "$B/historical/metadata/meta1.json"
curl -sfL -o data/raw/chmi/vodni_utvary_Qa_1991-2020_tekouci.json "$B/product/data/characteristic/vodni_utvary_Qa_1991-2020_tekouci.json"
curl -sfL -o data/raw/chmi/vodni_utvary_Qa_1991-2020_stojate.json "$B/product/data/characteristic/vodni_utvary_Qa_1991-2020_stojate.json"
curl -sfL -o data/raw/chmi/surfacewater_monitoring_quantity.gpkg "$B/product/data/gis_layer/surfacewater_monitoring_quantity.gpkg"
curl -sfL -o data/raw/chmi/watersheds.gpkg "$B/product/data/gis_layer/watersheds.gpkg"

echo "Hotovo. Dále: pip install pyshp && python tools/prepare_data.py nadrze stanice povodi daily"
