import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  publicDir: 'public',
  server: {
    port: 5173,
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
    //
    // .claude/worktrees/** is the same bug class in a different location:
    // a Claude Code agent running with worktree isolation gets its own full
    // checkout under here, and active file edits inside it are real chokidar
    // churn too -- confirmed via a captured Vite log showing a reload
    // triggered by a worktree's own index.html, immediately followed by the
    // /api proxy timing out for the rest of that Playwright run. Only
    // surfaces when a worktree-isolated agent is actively writing at the
    // same moment a dev server (or Playwright's own webServer) is running,
    // which is why it reproduced intermittently rather than every time.
    watch: { ignored: ['**/test-results/**', '**/playwright-report/**', '**/blob-report/**', '**/.claude/worktrees/**'] },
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
