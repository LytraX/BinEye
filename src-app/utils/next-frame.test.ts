/** A frame that comes, and a window that draws none. */
import { nextFrame } from './next-frame';

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('says that a frame came', async () => {
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(run => {
    run(0);
    return 1;
  });
  await expect(nextFrame()).resolves.toBe(true);
});

test('goes on where no frame comes', async () => {
  jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const frame = nextFrame();
  await jest.advanceTimersByTimeAsync(1000);
  await expect(frame).resolves.toBe(false);
});
