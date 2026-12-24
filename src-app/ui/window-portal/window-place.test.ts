import {
  MIN_SIZE,
  placeBeside,
  placeWindow,
  planOpening,
  stepAside,
  type Rect,
} from './window-place';

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});
const MAIN = rect(0, 0, 1920, 1040);
const LEFT = rect(-1280, 100, 1280, 984);

describe('a saved place', () => {
  it('is kept while its title bar can be reached, on any screen, partly off it too', () => {
    for (const place of [
      rect(100, 100, 600, 500),
      rect(-1200, 200, 500, 400),
      rect(1600, 900, 600, 500),
    ])
      expect(placeWindow(place, [MAIN, LEFT])).toEqual(place);
  });

  it('off every screen is centred on the page’s own', () => {
    const back = placeWindow(rect(5000, 3000, 600, 500), [MAIN, LEFT], 1);
    expect(back).toMatchObject({ width: 600, height: 500 });
    expect(back.x + back.width / 2).toBeCloseTo(-640, 0);
    expect(back.y + back.height / 2).toBeCloseTo(592, 0);
  });

  it('with its title bar above the screen is centred on the screen it overlaps most', () => {
    const back = placeWindow(rect(-1000, -300, 600, 900), [MAIN, LEFT]);
    expect(back.x).toBeLessThan(0);
    expect(back.y).toBeGreaterThanOrEqual(LEFT.y);
  });

  it('larger than its screen is made to fit it, and smaller than the least size is made that', () => {
    const fitted = placeWindow(rect(50, 50, 4000, 3000), [MAIN]);
    expect(fitted).toEqual(rect(0, 0, MAIN.width, MAIN.height));
    expect(placeWindow(rect(50, 50, 10, 10), [MAIN])).toEqual(
      rect(50, 50, MIN_SIZE.width, MIN_SIZE.height)
    );
  });
});

describe('beside the page', () => {
  const size = { width: 500, height: 700 };
  it('is after it, else before it, else over it at the screen’s edge', () => {
    expect(placeBeside(rect(0, 20, 1200, 900), size, MAIN)).toEqual(rect(1200, 20, 500, 700));
    expect(placeBeside(rect(700, 20, 1220, 900), size, MAIN).x).toBe(700 - 500);
    expect(placeBeside(rect(0, 0, 1920, 1040), size, MAIN).x).toBe(1920 - 500);
  });

  it('stays within the screen’s height', () => {
    const { y, height } = placeBeside(rect(0, 800, 1000, 240), size, MAIN);
    expect(y + height).toBeLessThanOrEqual(MAIN.height);
  });
});

it('aside from a window at the same place is down and right, or back where there’s no room', () => {
  expect(stepAside(rect(1200, 20, 500, 700), MAIN)).toEqual(rect(1232, 52, 500, 700));
  expect(stepAside(rect(1420, 340, 500, 700), MAIN)).toEqual(rect(1388, 308, 500, 700));
  expect(stepAside(MAIN, MAIN)).toEqual(MAIN);
});

describe('an opening', () => {
  const given = {
    saved: null,
    size: { width: 500, height: 700 },
    page: rect(0, 0, 1200, 900),
    here: MAIN,
    screens: null,
    onlyScreen: false,
    another: false,
  };
  it('without a saved place is beside the page, and asks for nothing', () => {
    expect(planOpening(given)).toEqual({ bounds: rect(1200, 0, 500, 700), elsewhere: false });
  });

  it('without a saved place is aside from another tool’s window that is open', () => {
    const { bounds } = planOpening({ ...given, another: true });
    expect(bounds).toEqual(rect(1232, 32, 500, 700));
  });

  it('with a place on the page’s screen goes there, and asks for nothing', () => {
    const saved = rect(300, 200, 600, 500);
    expect(planOpening({ ...given, saved })).toEqual({ bounds: saved, elsewhere: false });
    expect(planOpening({ ...given, saved, another: true }).bounds).toEqual(saved);
  });

  it('with a place elsewhere is beside the page in its own size, the other screens needed', () => {
    const saved = rect(-1200, 200, 600, 500);
    expect(planOpening({ ...given, saved })).toEqual({
      bounds: rect(1200, 0, 600, 500),
      elsewhere: true,
    });
  });

  it('goes to another screen at once when the screens are known', () => {
    const saved = rect(-1200, 200, 600, 500);
    expect(planOpening({ ...given, saved, screens: [MAIN, LEFT] })).toEqual({
      bounds: saved,
      elsewhere: false,
    });
  });

  it('pulls a place back when the page’s screen is the only one', () => {
    const { bounds, elsewhere } = planOpening({
      ...given,
      saved: rect(-1200, 200, 600, 500),
      onlyScreen: true,
    });
    expect(elsewhere).toBe(false);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
  });
});
