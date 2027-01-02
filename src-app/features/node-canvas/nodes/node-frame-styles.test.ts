/**
 * @jest-environment node
 *
 * A node's two frames, the header's and the body's. Browsers draw a rounded frame with a side
 * missing through a mask, and smooth parts of its straight lines twice where the node's edge falls
 * inside a pixel: each has its four sides, and a clip takes away the one between the two.
 */
import { join } from 'node:path';
import { parse } from 'postcss-scss';
import { compile } from 'sass-embedded';

/** What the stylesheet's rules for `selector` set, the later over the earlier */
function rule(file: string, selector: string): Record<string, string> {
  const set: Record<string, string> = {};
  parse(compile(join(__dirname, file)).css).walkRules(selector, found =>
    found.walkDecls(({ prop, value }) => {
      set[prop] = value;
    })
  );
  return set;
}
const borders = (set: Record<string, string>) =>
  Object.keys(set).filter(prop => prop.startsWith('border') && !prop.endsWith('radius'));

it.each([
  ['body', 'nodes.module.scss', '.container::after', '-1px 0 0', 'inset(1px -2px -2px)'],
  ['header', 'node-header.module.scss', '.frame::after', '0 0 -1px', 'inset(-2px -2px 1px)'],
])('draws the %s’s frame with its four sides, and cuts one away', (_, file, after, inset, cut) => {
  const frame = rule(file, after);
  expect(borders(frame)).toEqual(['border']);
  expect(frame).toMatchObject({ border: '1px solid var(--node-accent-color)', inset });
  expect(frame['clip-path']).toBe(cut);
});

it('leaves no line of the header’s and the body’s own', () => {
  expect(rule('nodes.module.scss', '.container').border).toBe('1px solid transparent');
  expect(rule('node-header.module.scss', '.root')['border-color']).toBe('transparent');
});
