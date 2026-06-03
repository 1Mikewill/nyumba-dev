import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  publicDir: 'public',
  server: {
    port: 5173,
    open: true,
    allowedHosts: true,
    proxy: {
      '/api': { target: 'http://localhost:3001', changeOrigin: true },
    },
  },
  preview: { port: 4173, open: true },
  build: { outDir: 'dist', emptyOutDir: true },
  envPrefix: 'VITE_',
});
