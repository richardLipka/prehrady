// Stahování s diskovou cache pro skripty v Node (data/cache/). V prohlížeči se místo
// toho používá Cache API (viz src/data/demProvider.js).
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const CACHE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'cache');

export async function cachedFetchBytes(url) {
  const f = path.join(CACHE, createHash('sha1').update(url).digest('hex') + '.bin');
  try { return (await readFile(f)).buffer; } catch { /* není v cache */ }
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
      const b = Buffer.from(await r.arrayBuffer());
      await mkdir(CACHE, { recursive: true });
      await writeFile(f, b);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
    }
  }
}
