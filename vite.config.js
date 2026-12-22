import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

// Výsledek `npm run build` (složka dist/) je čistě statický web – stačí libovolný statický
// hosting (GitHub Pages, Netlify, IIS, `npx serve dist`). Relativní `base` ('./') umožní
// nasazení do libovolného podadresáře bez přestavění; jinou hodnotu lze vnutit proměnnou BASE.
export default defineConfig({
  base: process.env.BASE ?? './',
  define: { __VERSION__: JSON.stringify(pkg.version) }, // číslo verze v zápatí
  plugins: [react()],
  server: {
    port: 5176,
    // ČHMÚ opendata nemá CORS. Statický web používá předpřipravené řady (public/data/prutoky);
    // tato proxy slouží jen při vývoji pro stanice, které v datech chybí.
    proxy: {
      '/chmi': { target: 'https://opendata.chmi.cz', changeOrigin: true, rewrite: (p) => p.replace(/^\/chmi/, '') },
    },
  },
  preview: { port: 5177 },
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 800 }, // three.js (3D) se načítá až na vyžádání
});
