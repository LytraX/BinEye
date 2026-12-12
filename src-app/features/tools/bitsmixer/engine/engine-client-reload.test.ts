import { loadMarks } from '@utils/load-marks';

// The desktop host: a page reloaded while the host kept its engine
const host = {
  __bmInfo: jest.fn(() =>
    Promise.resolve({ running: true, pid: 4242, lastStartMs: 55, starts: 1, route: 'scheme' })
  ),
  __bmCommand: jest.fn(() => Promise.resolve({ ok: true, generation: 1 })),
  __bmCancel: jest.fn(),
  __bmOpenFile: jest.fn(),
  __bmDocFile: jest.fn(),
  __bmRead: jest.fn(),
};

it('ends the start loader when the host already runs an engine', async () => {
  Object.assign(globalThis, host);
  const { engineClient } = await import('./engine-client');
  expect(loadMarks().has('engine-ready')).toBe(false);
  await engineClient();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(loadMarks().has('engine-ready')).toBe(true);
});
