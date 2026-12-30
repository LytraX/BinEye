/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';

const typesOf = (file: string) =>
  /^MimeType=(.*)$/m.exec(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'))?.[1];

it('the snap opens the types the app opens elsewhere', () => {
  expect(typesOf('assets/bineye.desktop')).toMatch(/^application\/x-bineye;/);
  expect(typesOf('snap/gui/bineye.desktop')).toBe(typesOf('assets/bineye.desktop'));
});
