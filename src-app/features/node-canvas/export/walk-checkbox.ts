/**
 * The browser's own checkbox (a task list in a Report's preview): it has no styles to read, so it's
 * drawn as Chromium draws it, on a dark page and on a light one.
 */
import { emit, emitStroke, opacityOf, type WalkContext } from './walk-context';
import { snapRect, type Paint } from './scene';

/** The size Chromium's checkbox is drawn at, and its check mark there */
const SIZE = 13;
const MARK = [
  [2.6, 6.6],
  [5.2, 9.2],
  [10.4, 3.2],
];

const solid = (color: string, opacity = 1) => ({ color, opacity });
type State = 'on' | 'off' | 'disabledOn' | 'disabledOff';
const COLORS: Record<
  'dark' | 'light',
  Record<State, { fill: Paint; edge: Paint; mark?: Paint }>
> = {
  dark: {
    on: { fill: solid('#99c8ff'), edge: solid('#99c8ff'), mark: solid('#3b3b3b') },
    off: { fill: solid('#3b3b3b'), edge: solid('#858585') },
    disabledOn: { fill: solid('#757575'), edge: solid('#757575'), mark: solid('#525252') },
    disabledOff: { fill: solid('#3b3b3b', 0.67), edge: solid('#626262') },
  },
  light: {
    on: { fill: solid('#0075ff'), edge: solid('#0075ff'), mark: solid('#ffffff') },
    off: { fill: solid('#ffffff'), edge: solid('#767676') },
    disabledOn: { fill: solid('#d1d1d1'), edge: solid('#d1d1d1'), mark: solid('#ededed') },
    disabledOff: { fill: solid('#f8f8f8'), edge: solid('#d1d1d1') },
  },
};

export function pushCheckbox(input: HTMLInputElement, cs: CSSStyleDeclaration, ctx: WalkContext) {
  // Without its own look it's a box like any other, drawn already
  if (cs.appearance === 'none') return;
  const rect = snapRect(ctx.toWorld(input.getBoundingClientRect()));
  const scale = rect.width / SIZE;
  const colors = COLORS[cs.colorScheme.includes('dark') ? 'dark' : 'light'];
  const look = input.disabled
    ? colors[input.checked ? 'disabledOn' : 'disabledOff']
    : colors[input.checked ? 'on' : 'off'];
  const r = 2 * scale;
  emit(
    ctx,
    {
      type: 'box',
      rect,
      radius: [r, r, r, r],
      fill: look.fill,
      border: { width: scale, paint: look.edge },
      ...opacityOf(ctx),
    },
    rect
  );
  if (!look.mark) return;
  const d = MARK.map(
    ([x, y], i) => `${i ? 'L' : 'M'}${rect.x + x * scale} ${rect.y + y * scale}`
  ).join(' ');
  emitStroke(ctx, { d, paint: look.mark, width: 2 * scale }, rect);
}
