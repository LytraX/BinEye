/**
 * The Input field's height is worked out in code (input-field-layout.ts), where a node is placed
 * before it is drawn, and drawn by the stylesheet: the two must agree
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROW_HEIGHT } from '@shared/tools/bitsmixer/hex-layout';
import {
  FIELD_PAD_BOTTOM,
  FIELD_PAD_TOP,
  FIELD_TEXT_PAD_X,
} from '@shared/tools/bitsmixer/input-field-layout';

const scss = readFileSync(join(__dirname, 'input-editor.module.scss'), 'utf8');

it('the text’s padding is the code’s', () => {
  const editor = scss.slice(scss.indexOf('.textEditor {'), scss.indexOf('\n.textArea,'));
  expect(FIELD_PAD_TOP).toBe(FIELD_PAD_BOTTOM);
  expect(editor).toContain(`padding: ${FIELD_PAD_TOP}px ${FIELD_TEXT_PAD_X}px;`);
});

it('a line of the text is as high as a row of bytes', () => {
  const area = scss.slice(scss.indexOf('\n.textArea,'));
  expect(/\bline-height: (\d+)px;/.exec(area)?.[1]).toBe(String(ROW_HEIGHT));
});
