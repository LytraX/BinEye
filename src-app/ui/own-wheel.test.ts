import { fireEvent } from '@testing-library/react';
import { dropZoomWheel, onOwnWheel } from './own-wheel';

let mockOnMac = false;
jest.mock('@ui/menu/utils', () => ({
  get shownOnMac() {
    return mockOnMac;
  },
}));

const taken = (e: WheelEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

let outer: HTMLElement;
let inner: HTMLElement;
let reached: jest.Mock;
beforeEach(() => {
  mockOnMac = false;
  outer = document.createElement('div');
  inner = outer.appendChild(document.createElement('div'));
  reached = jest.fn();
  outer.addEventListener('wheel', reached);
});

it('an element’s own wheel is its own; the zoom’s goes on to the canvas', () => {
  const own = jest.fn(taken);
  const end = onOwnWheel(inner, own);
  expect(fireEvent.wheel(inner, { deltaY: 40 })).toBe(false);
  expect(fireEvent.wheel(inner, { deltaY: 40, shiftKey: true })).toBe(false);
  expect(own).toHaveBeenCalledTimes(2);
  expect(reached).not.toHaveBeenCalled();
  expect(fireEvent.wheel(inner, { deltaY: 40, ctrlKey: true })).toBe(true);
  expect(own).toHaveBeenCalledTimes(2);
  expect(reached).toHaveBeenCalledTimes(1);
  end();
  fireEvent.wheel(inner, { deltaY: 40 });
  expect(own).toHaveBeenCalledTimes(2);
});

it.each([true, false])('Cmd and the wheel is the zoom’s on a Mac: %s', mac => {
  mockOnMac = mac;
  onOwnWheel(inner, taken);
  expect(fireEvent.wheel(inner, { deltaY: 40, metaKey: true })).toBe(mac);
});

it('without a sheet the zoom’s wheel does nothing, whatever is under the pointer', () => {
  const own = jest.fn();
  inner.addEventListener('wheel', own);
  const end = dropZoomWheel(outer);
  expect(fireEvent.wheel(inner, { deltaY: 40, ctrlKey: true })).toBe(false);
  expect(own).not.toHaveBeenCalled();
  expect(fireEvent.wheel(inner, { deltaY: 40 })).toBe(true);
  expect(own).toHaveBeenCalledTimes(1);
  end();
  expect(fireEvent.wheel(inner, { deltaY: 40, ctrlKey: true })).toBe(true);
});
