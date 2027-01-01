import { SEVERAL_LINES, watchLines } from './several-lines';

test('a text at rest is marked while it takes more than one line', () => {
  let told: (height: number) => void = () => undefined;
  const disconnect = jest.fn();
  class Observer {
    constructor(tell: (entries: { contentRect: { height: number } }[]) => void) {
      told = height => tell([{ contentRect: { height } }]);
    }
    observe = jest.fn();
    disconnect = disconnect;
  }
  Object.assign(globalThis, { ResizeObserver: Observer });
  const text = document.createElement('div');
  text.style.lineHeight = '17px';
  const end = watchLines(text);
  told(17.28);
  expect(text.hasAttribute(SEVERAL_LINES)).toBe(false);
  told(34.56);
  expect(text.hasAttribute(SEVERAL_LINES)).toBe(true);
  told(17.28);
  expect(text.hasAttribute(SEVERAL_LINES)).toBe(false);
  end?.();
  expect(disconnect).toHaveBeenCalled();
  Reflect.deleteProperty(globalThis, 'ResizeObserver');
});
