import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** The places that name BinEye's license say the same (LICENSE.txt and NOTICE.md are the sources) */
const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const json = (file: string) => JSON.parse(read(file));

it('LICENSE.txt is the AGPL-3.0 text as GitHub gives it', () => {
  expect(createHash('sha256').update(read('LICENSE.txt')).digest('hex')).toBe(
    '8486a10c4393cee1c25392769ddd3b2d6c242d6ec7928e1414efff7dfb2f07ef'
  );
});

it("the extension's LICENSE.md holds the notice and the whole license", () => {
  expect(read('src-vscode/LICENSE.md')).toBe(
    `${read('NOTICE.md')}\n## The license\n\n\`\`\`text\n${read('LICENSE.txt')}\`\`\`\n`
  );
});

it('the packages and the snap name it by its SPDX id', () => {
  for (const folder of ['', 'src-vscode/']) {
    expect(json(`${folder}package.json`).license).toBe('AGPL-3.0-only');
    expect(json(`${folder}package-lock.json`).packages[''].license).toBe('AGPL-3.0-only');
  }
  expect(read('snap/snapcraft.yaml')).toMatch(/^license: AGPL-3\.0-only$/m);
});
