/**
 * The List input's field heights are counted in code (`LIST_LINE` a line, `LIST_FIELD_PAD` above
 * and below them) and drawn by the stylesheet: the two must agree, or a field grown to its lines
 * scrolls by a few pixels, or the least cuts its third line.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LIST_FIELD_PAD,
  LIST_INPUT_MIN_SIZE,
  LIST_LINE,
} from '@shared/tools/bitsmixer/edit/node-sizes';

const scss = readFileSync(join(__dirname, '../nodes/bm-node.module.scss'), 'utf8');

/** The declarations of the rule that starts with `selector` */
function rule(selector: string): string {
  const at = scss.indexOf(`${selector} {`);
  expect(at).toBeGreaterThanOrEqual(0);
  return scss.slice(at, scss.indexOf('}', at));
}

describe('the List field: the code’s sizes are the stylesheet’s', () => {
  const lines = rule('.listFieldText,\n.listFieldMarks');

  it('a line is LIST_LINE px', () => {
    expect(lines).toMatch(new RegExp(`\\bline-height: ${LIST_LINE}px;`));
  });

  it('the padding above and below adds up to LIST_FIELD_PAD', () => {
    const padding = /\bpadding: (\d+)px \d+px;/.exec(lines);
    expect(padding).not.toBeNull();
    expect(2 * Number(padding?.[1])).toBe(LIST_FIELD_PAD);
  });

  it('the least is three lines and the padding', () => {
    expect(LIST_INPUT_MIN_SIZE.height).toBe(3 * LIST_LINE + LIST_FIELD_PAD);
  });
});
