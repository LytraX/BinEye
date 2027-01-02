/** A password by the options chosen last, from the page's own chance, and why there can be none */
import type { TFunction } from 'i18next';
import {
  passwordGenerator,
  secureChoice,
  type PasswordOptions,
  type PasswordProblem,
} from '@shared/utils/password/password';

const K = 'ui.passwords.problems';

export interface MadePassword {
  text: string;
  /** In bits */
  strength: number;
}

export function problemText(t: TFunction, problem: PasswordProblem): string {
  const { key, ...values } = problem;
  return key === 'kindEmpty' ? t(`${K}.${problem.kind}Empty`) : t(`${K}.${key}`, values);
}

/** Fetched once somebody wants words */
async function wordList(): Promise<string[]> {
  const list = await import('@root/src-shared/password/words.txt?raw');
  return list.default.trimEnd().split('\n');
}

/** Null where the options give none */
export async function makePassword(options: PasswordOptions): Promise<MadePassword | null> {
  const generator = passwordGenerator(options);
  if ('key' in generator) return null;
  const words = options.of === 'words' ? await wordList() : undefined;
  return { text: generator.make(secureChoice, words), strength: generator.strength };
}
