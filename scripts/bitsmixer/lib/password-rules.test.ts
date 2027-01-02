/** The passwords' rules: what C++ and the ops have of them is what src-shared/password/ says */
import fs from 'fs';
import path from 'path';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { readPasswordRules, rulesInc, wordsInc } from './password-rules';

const REPO = path.join(__dirname, '../../..');
const { rules, words } = readPasswordRules(REPO);
const inc = (name: string) =>
  fs.readFileSync(path.join(REPO, 'src-shared/cpp/bineye/password', name), 'utf8');

it('C++ has the rules and the words as they are', () => {
  expect(inc('rules.inc')).toBe(rulesInc(rules));
  expect(inc('words.inc')).toBe(wordsInc(words));
});

it('what is safe everywhere is what is in each of the three', () => {
  const { everywhere, url, shell, file } = rules.symbols;
  const inAll = [...url].filter(c => shell.includes(c) && file.includes(c));
  expect(everywhere).toBe(inAll.join(''));
});

it('the node has the same defaults and limits', () => {
  const params = specOf('generate.password.make')?.params ?? [];
  const given = Object.fromEntries(params.map(p => [p.id, p.default]));
  expect(given).toMatchObject(rules.defaults);
  const most = Object.fromEntries(params.map(p => [p.id, p.max]));
  const { length, words: count, groupSize } = rules.limits;
  expect(most).toMatchObject({ length, words: count, groupSize });
  const sets = params.find(p => p.id === 'symbolSet')?.values;
  expect(sets).toEqual([...Object.keys(rules.symbols), 'own']);
});
