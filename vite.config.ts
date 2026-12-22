import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Su GitHub Pages il sito vive in /fvp_load_sprint/ (uguale anche in locale).
export default defineConfig({
  base: '/fvp_load_sprint/',
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        fvp: resolve(import.meta.dirname, 'fvp.html'),
      },
    },
  },
});
