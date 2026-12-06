import { defineConfig } from 'vite';

// No GitHub Pages o site mora em /<repositório>/: o workflow passa BASE.
export default defineConfig({
  base: process.env.BASE || '/',
  build: { chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 },
});
