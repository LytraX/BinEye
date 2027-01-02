/** Why a secret that a result needs has no value, and each way to give it one */
import { secretBytes, type SecretForm } from '../../tools/bitsmixer/projection/secret';
import type { Dotenv } from '../../utils/dotenv';
import type { DocumentSecret, OpenDocument } from '../document';
import { listWords, say } from '../texts';
import type { DeviceSecrets, Lack } from './device-secrets';

export type FormSentence = `cli.secrets.${ValueFrom}Not${'Hex' | 'Base64'}`;
type ValueFrom = 'variable' | 'fileValue' | 'deviceValue' | 'keptValue';

/** A value the form doesn't read: which sentence says so; null for one it reads. Any text is text */
export function formProblem(
  form: SecretForm,
  value: string,
  where: ValueFrom
): FormSentence | null {
  if (form === 'text' || secretBytes(form, value)) return null;
  return `cli.secrets.${where}Not${form === 'hex' ? 'Hex' : 'Base64'}`;
}

/** Why a secret has no value from the file; null for one that has */
export function lackOfFile(
  { name, form }: DocumentSecret,
  { values, refused }: Dotenv,
  file: string
): Lack | null {
  const said = (
    key:
      | FormSentence
      | `cli.secrets.${'fileEmpty' | 'fillsIn' | 'notRead' | 'notInFile'}`
      | 'cli.secrets.linesNotRead',
    more: object = {}
  ) => ({ key, text: say(key, { file, ...more }) });
  const value = values.get(name);
  if (value !== undefined) {
    if (!value) return said('cli.secrets.fileEmpty');
    const problem = formProblem(form, value, 'fileValue');
    return problem && said(problem);
  }
  const line = refused.find(one => one.name === name);
  if (line) return said(`cli.secrets.${line.why}`, { line: line.line });
  const missing = said('cli.secrets.notInFile');
  // Its own line may be among those that give no name
  const unread = refused.filter(one => one.name === undefined).map(one => String(one.line));
  if (!unread.length) return missing;
  const more = unread.length - LINES_SAID;
  const lines = said('cli.secrets.linesNotRead', {
    count: unread.length,
    lines: listWords([
      ...unread.slice(0, LINES_SAID),
      ...(more > 0 ? [say('ui.ports.more', { count: more })] : []),
    ]),
  });
  return { ...missing, text: `${missing.text} ${lines.text}` };
}

/** The most lines of a file that a warning names */
const LINES_SAID = 5;

/** Why a secret that the document may keep has no value from there; null for one it doesn't keep */
export function lackOfKept(
  { name, form, keptInDocument }: DocumentSecret,
  { keptSecrets }: OpenDocument,
  kept: ReadonlyMap<string, string> | undefined
): Lack | null {
  const said = (key: `cli.secrets.${'keptInDocument' | 'damaged' | 'newer'}` | FormSentence) => ({
    key,
    text: say(key, { name }),
  });
  if (!keptSecrets) return null;
  const { state, names } = keptSecrets;
  // One whose names can't be read may keep any
  if (state !== 'ok') return keptInDocument || !names.length ? said(`cli.secrets.${state}`) : null;
  if (!keptInDocument) return null;
  const value = kept?.get(name);
  if (value === undefined) return said('cli.secrets.keptInDocument');
  const problem = formProblem(form, value, 'keptValue');
  return problem && said(problem);
}

/** Of one that the document can have from this computer: how, where no option asked for it */
export function onDevice({ name }: DocumentSecret, device: DeviceSecrets): Lack | null {
  const found = device.has(name);
  if (!found) return null;
  const key = found === 'allowed' ? 'cli.secrets.onDevice' : 'cli.secrets.onDeviceNamed';
  return { key, text: say(key, { name }) };
}

/** The sentences of one secret as one, by the first's key */
export const together = (lacks: readonly (Lack | null | undefined)[]): Lack | null => {
  const said = lacks.filter(lack => !!lack);
  return said.length ? { key: said[0].key, text: said.map(({ text }) => text).join(' ') } : null;
};
