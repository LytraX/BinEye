/** A monitor's bar at a width: its information gives way, then the space around its actions */
import { fitBar } from './bar-fit';

/** A bar of two items of information, 60 px each, and actions of 100 px; the space closed up saves 20 */
function barOf(width: number): HTMLElement {
  const bar = document.createElement('div');
  bar.innerHTML =
    '<span>1 KiB</span><span>12 lines</span><span data-monitor-tools><button></button></span>';
  const shown = () => bar.querySelectorAll('span:not([data-monitor-tools], [data-bar-hidden])');
  Object.defineProperty(bar, 'clientWidth', { value: width });
  Object.defineProperty(bar, 'scrollWidth', {
    get: () => shown().length * 60 + 100 - (bar.hasAttribute('data-bar-tight') ? 20 : 0),
  });
  return bar;
}
const look = (bar: HTMLElement) =>
  [...bar.children].map(e => (e.hasAttribute('data-bar-hidden') ? '-' : '+')).join('') +
  (bar.hasAttribute('data-bar-tight') ? ' tight' : '');

it('hides a name that opens something, as the other information, and no other control', () => {
  const bar = barOf(110);
  bar.children[0].innerHTML = '<button></button>';
  bar.children[1].innerHTML = '<button></button>';
  bar.children[1].toggleAttribute('data-bar-info');
  fitBar(bar);
  expect(look(bar)).toBe('+-+ tight');
});

it.each([
  [300, '+++'],
  [200, '+-+'],
  [110, '--+'],
  [85, '--+ tight'],
])('at %d px', (width, want) => {
  const bar = barOf(width);
  fitBar(bar);
  expect(look(bar)).toBe(want);
  // Fitted again, as each change of its content does
  fitBar(bar);
  expect(look(bar)).toBe(want);
});
