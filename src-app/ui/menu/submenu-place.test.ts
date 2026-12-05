/**
 * A submenu's place: beside its item, inside the window: flipped to the left when it passes the
 * right edge and there's more room there, moved up when it passes the bottom, capped and scrolling
 * (its top at the margin) when taller than the window.
 */
import { SUBMENU_MARGIN, submenuPlace } from './submenu-place';

const view = { width: 1000, height: 800 };
const item = { left: 600, right: 800 };
const box = (left: number, top: number, width: number, height: number) => ({
  left,
  right: left + width,
  top,
  width,
  height,
});

it('stays where it opens when it fits', () => {
  expect(submenuPlace(box(796, 100, 160, 200), item, view)).toEqual({
    flipped: false,
    up: 0,
    maxHeight: null,
  });
});

it('opens to the left when it would pass the right edge', () => {
  expect(submenuPlace(box(796, 100, 260, 200), item, view).flipped).toBe(true);
  // No more room on the left than on the right: it stays
  expect(submenuPlace(box(796, 100, 260, 200), { left: 100, right: 800 }, view).flipped).toBe(
    false
  );
});

it('moves up by what passes the bottom edge', () => {
  expect(submenuPlace(box(796, 700, 160, 200), item, view).up).toBe(
    700 + 200 - (800 - SUBMENU_MARGIN)
  );
  expect(submenuPlace(box(796, 300, 160, 780), item, view).up).toBe(
    300 + 780 - (800 - SUBMENU_MARGIN)
  );
});

it('scrolls inside itself when taller than the window, its top at the margin', () => {
  const place = submenuPlace(box(796, 500, 160, 2000), item, view);
  expect(place.maxHeight).toBe(800 - 2 * SUBMENU_MARGIN);
  expect(500 - place.up).toBe(SUBMENU_MARGIN);
});
