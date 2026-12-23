import { onControl } from './sheet-keys';

it('leaves Enter to any control, in another window too', () => {
  document.body.innerHTML = '<button>Reset Zoom</button><div></div><iframe></iframe>';
  expect(onControl(document.querySelector('button'))).toBe(true);
  expect(onControl(document.querySelector('div'))).toBe(false);
  const other = document.querySelector('iframe')?.contentDocument as Document;
  other.body.innerHTML = '<button>Fold</button>';
  expect(onControl(other.querySelector('button'))).toBe(true);
});
