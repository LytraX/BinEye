/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';

const WORKFLOWS = path.join(__dirname, '../../.github/workflows');

it.each(fs.readdirSync(WORKFLOWS))('%s gives each apt-get a time limit', name => {
  const text = fs.readFileSync(path.join(WORKFLOWS, name), 'utf8');
  const unlimited = /(?<!timeout \d+ )\bapt-get (update|install)|timeout \d+ sudo/g;
  expect(text.match(unlimited) ?? []).toEqual([]);
});
