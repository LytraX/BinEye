/**
 * The browser's own checkbox (a task list in a Report's preview): it has no styles to read, so it's
 * drawn as Chromium draws it on a dark page.
 */
import { emit, emitStroke, opacityOf, warnUnsupported, type WalkContext } from './walk-context';
import { snapRect, type Paint } from './scene';

/** The size Chromium's checkbox is drawn at, and its check mark there */
const SIZE = 13;
const MARK = [
  [2.6, 6.6],
  [5.2, 9.2],
  [10.4, 3.2],
];

const solid = (color: string, opacity = 1) => ({ color, opacity });
const COLORS: Record<string, { fill: Paint; edge: Paint; mark?: Paint }> = {
  on: { fill: solid('#99c8ff'), edge: solid('#99c8ff'), mark: solid('#3b3b3b') },
  off: { fill: solid('#3b3b3b'), edge: solid('#858585') },
  disabledOn: { fill: solid('#757575'), edge: solid('#757575'), mark: solid('#525252') },
  disabledOff: { fill: solid('#3b3b3b', 0.67), edge: solid('#626262') },
};

export function pushCheckbox(input: HTMLInputElement, cs: CSSStyleDeclaration, ctx: WalkContext) {
  // Without its own look it's a box like any other, drawn already
  if (cs.appearance === 'none') return;
  if (!cs.colorScheme.includes('dark')) warnUnsupported(input, 'a light checkbox');
  const rect = snapRect(ctx.toWorld(input.getBoundingClientRect()));
  const scale = rect.width / SIZE;
  const look = input.disabled
    ? COLORS[input.checked ? 'disabledOn' : 'disabledOff']
    : COLORS[input.checked ? 'on' : 'off'];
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
