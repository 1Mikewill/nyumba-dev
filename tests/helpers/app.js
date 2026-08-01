// Re-exports the real Express app (routes, middleware, everything) without
// binding a port -- server/index.js only auto-starts when it's the process
// entry point, so importing it here is side-effect-free.
export { app } from '../../server/index.js';
