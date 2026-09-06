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
      // Socket.IO connects same-origin by default (as it correctly does in
      // production, where Express serves both API and static frontend on one
      // port) -- in dev the frontend and API are on different ports, so this
      // needs its own proxy entry, with ws:true for the handshake's upgrade
      // to a real WebSocket, same as /api needs changeOrigin for plain HTTP.
      '/socket.io': { target: 'http://localhost:3001', ws: true },
    },
  },
  preview: { port: 4173, open: true },
  build: { outDir: 'dist', emptyOutDir: true },
  envPrefix: 'VITE_',
});
