import { describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  db: Object.assign(vi.fn(), { destroy: vi.fn() }),
  initDB: vi.fn(),
  initExtendedDB: vi.fn(),
}));

vi.mock('../server/db.js', () => database);
vi.mock('../server/sockets/index.js', () => ({ initSockets: vi.fn(() => ({})) }));

describe('server startup entrypoints', () => {
  it('exports the app and startup function without initializing the database on import', async () => {
    const { app, start } = await import('../server/index.js');

    expect(typeof app).toBe('function');
    expect(typeof start).toBe('function');
    expect(database.initDB).not.toHaveBeenCalled();
    expect(database.initExtendedDB).not.toHaveBeenCalled();
  });

  it('initializes the database before starting the listener', async () => {
    const { app, start } = await import('../server/index.js');
    const listen = vi.spyOn(app, 'listen').mockReturnValue({});
    vi.useFakeTimers();

    try {
      await start();
      expect(database.initDB).toHaveBeenCalledOnce();
      expect(database.initExtendedDB).toHaveBeenCalledOnce();
      expect(database.initDB.mock.invocationCallOrder[0])
        .toBeLessThan(database.initExtendedDB.mock.invocationCallOrder[0]);
      expect(listen).toHaveBeenCalledOnce();
      expect(database.initExtendedDB.mock.invocationCallOrder[0])
        .toBeLessThan(listen.mock.invocationCallOrder[0]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
      listen.mockRestore();
    }
  });

  it('starts the app when the process-manager entrypoint is loaded', async () => {
    const start = vi.fn();
    vi.doMock('../server/index.js', () => ({ start }));

    try {
      await import('../server/start.js');
      expect(start).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock('../server/index.js');
    }
  });
});
