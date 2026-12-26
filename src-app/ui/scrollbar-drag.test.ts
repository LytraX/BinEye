import type React from 'react';
import { fireEvent } from '@testing-library/react';
import { dragScrollbar } from './scrollbar-drag';

/** A track of 100 px drawn at twice its size from 50 on, its thumb of 20 px at 30 */
function press(clientY: number, button = 0) {
  const track = document.createElement('div');
  track.getBoundingClientRect = () => new DOMRect(0, 50, 10, 200);
  const [onMove, onOver] = [jest.fn(), jest.fn()];
  dragScrollbar({ clientX: 5, clientY, button } as React.MouseEvent, {
    track,
    length: 100,
    start: 30,
    size: 20,
    onMove,
    onOver,
  });
  return { onMove, onOver };
}
const moveTo = (clientY: number, buttons = 1) =>
  fireEvent.mouseMove(document.body, { clientX: 300, clientY, buttons });
const cover = () => document.querySelector('[data-drag-cover]');

afterEach(() => void fireEvent.mouseUp(document.body));

it('moves the thumb with the pointer from where it was pressed', () => {
  const { onMove, onOver } = press(120);
  expect(onMove).not.toHaveBeenCalled();
  moveTo(140);
  expect(onMove).toHaveBeenLastCalledWith(40);
  moveTo(5000);
  expect(onMove).toHaveBeenLastCalledWith(80);
  fireEvent.mouseUp(document.body);
  expect(onOver).toHaveBeenCalledTimes(1);
  moveTo(100);
  expect(onMove).toHaveBeenCalledTimes(2);
  expect(cover()).toBeNull();
});

it('brings the thumb to a press beside it, and goes on with it', () => {
  const { onMove } = press(190);
  expect(onMove).toHaveBeenLastCalledWith(60);
  moveTo(170);
  expect(onMove).toHaveBeenLastCalledWith(50);
  moveTo(60);
  expect(onMove).toHaveBeenLastCalledWith(0);
});

it('follows at once from a press at the end of the track, where the thumb can go no further', () => {
  const { onMove } = press(248);
  expect(onMove).toHaveBeenLastCalledWith(80);
  moveTo(238);
  expect(onMove).toHaveBeenLastCalledWith(75);
});

it('ends when the release was missed, and is the primary button’s alone', () => {
  const { onMove, onOver } = press(190);
  moveTo(100, 0);
  expect(onOver).toHaveBeenCalled();
  expect(onMove).toHaveBeenCalledTimes(1);
  expect(press(190, 2).onMove).not.toHaveBeenCalled();
  expect(cover()).toBeNull();
});
