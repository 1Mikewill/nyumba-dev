import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  publicDir: 'public',
  server: {
    port: 5173,
    host: '127.0.0.1', // see the WI-58 comment on `proxy` below -- same reasoning
    open: true,
    allowedHosts: true,
    // Playwright writes hundreds of trace/screenshot/report files into these
    // two directories (project root, not excluded by Vite's own defaults)
    // during every e2e run -- found after Vite's dev server kept dying mid-run
    // under Playwright's webServer, always ~45-60s in regardless of which
    // tests were running, reproducing consistently on this machine (Windows'
    // own file-watching is known to be less robust under heavy churn than
    // Linux/Mac's). Without this, every trace.zip/screenshot write is a
    // chokidar event Vite has to process, for files that were never part of
    // the app being served in the first place.
    watch: { ignored: ['**/test-results/**', '**/playwright-report/**', '**/blob-report/**'] },
    // WI-58 candidate fix: 'localhost' is ambiguous on a dual-stack machine
    // -- Node 17+ resolves it to IPv6 (::1) first, but whichever side (this
    // proxy's outbound connection, or the backend's own listen socket) ends
    // up on IPv4 vs IPv6 isn't guaranteed to agree, and isn't guaranteed to
    // be consistent run to run. Pinning both this target and the backend's
    // own listen host (server/index.js) to the literal IPv4 loopback address
    // removes the ambiguity entirely -- if this is the real cause of Vite's
    // dev server intermittently refusing connections mid-run, this is the
    // fix; if not, it's still strictly more correct than leaving it to
    // whatever Node/the OS happen to resolve 'localhost' to.
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: true },
      // Socket.IO connects same-origin by default (as it correctly does in
      // production, where Express serves both API and static frontend on one
      // port) -- in dev the frontend and API are on different ports, so this
      // needs its own proxy entry, with ws:true for the handshake's upgrade
      // to a real WebSocket, same as /api needs changeOrigin for plain HTTP.
      '/socket.io': { target: 'http://127.0.0.1:3001', ws: true },
    },
  },
  preview: { port: 4173, open: true },
  build: { outDir: 'dist', emptyOutDir: true },
  envPrefix: 'VITE_',
});
