/**
 * `--secrets-file`, `--secret-env`, `--password-env` and `--show-secret`: the values of a document's
 * secrets, and the results given though they're made with one. What was typed is never repeated where it can be a
 * value
 */
import { DOTENV_MAX, DotenvError, parseDotenv, type Dotenv } from '../../utils/dotenv';
import { secretBytes, type SecretForm } from '../../tools/bitsmixer/projection/secret';
import type { DocumentOutput, DocumentSecret, OpenDocument } from '../document';
import { nameOf, nearestName, placeWords } from '../names';
import type { ValueWarning } from '../output';
import { listWords, say } from '../texts';
import type { Given } from './command';
import { openedFile } from './run-inputs';
import { outputCalled } from './run';
import { UsageError, ValueRefusal } from './usage-error';

type FormSentence = `cli.secrets.${ValueFrom}Not${'Hex' | 'Base64'}`;
type ValueFrom = 'variable' | 'fileValue' | 'keptValue';

/** What the options ask for, with nothing read from the file yet */
export interface SecretsAsked {
  /** The values from the environment, by the secrets' names */
  values: ReadonlyMap<string, string>;
  file?: string;
  /** Of the secrets that the document keeps itself */
  password?: string;
  shown: readonly DocumentOutput[];
}

/** A value the form doesn't read: which sentence says so; null for one it reads. Any text is text */
function formProblem(form: SecretForm, value: string, where: ValueFrom): FormSentence | null {
  if (form === 'text' || secretBytes(form, value)) return null;
  return `cli.secrets.${where}Not${form === 'hex' ? 'Hex' : 'Base64'}`;
}

function unknownSecret(given: string, names: readonly string[]): UsageError {
  const key = 'cli.secrets.unknown';
  if (!names.length)
    return new UsageError(`${say(key)} ${say('cli.secrets.noneInDocument')}`, [], key);
  return new UsageError(
    `${say(key)}${nearestName(given, names)} ${say('cli.names.inputs')}`,
    names.map(name => `  --secret-env ${name}`),
    key
  );
}

/** `NAME` or `NAME=VARIABLE`, and the variable's value */
function fromEnvironment(
  given: string,
  { secrets }: OpenDocument
): { name: string; value: string } {
  const names = [...new Set(secrets.map(({ name }) => name))].sort();
  const [name] = given.split('=', 1);
  if (!names.includes(name)) throw unknownSecret(name, names);
  const isOther = given.length > name.length;
  const variable = isOther ? given.slice(name.length + 1) : name;
  const found = bineyeHost.environment(variable);
  if (!found) {
    const key = isOther ? 'cli.secrets.noVariable' : 'cli.secrets.notSet';
    throw new UsageError(say(key, { name }), [], key);
  }
  const refused = (
    key: FormSentence | 'cli.secrets.variableEmpty' | 'cli.secrets.variableNotText'
  ) => new ValueRefusal(key, say(key, { name }));
  if ('error' in found) throw refused('cli.secrets.variableNotText');
  if (!found.value) throw refused('cli.secrets.variableEmpty');
  for (const { form } of secrets.filter(secret => secret.name === name)) {
    const problem = formProblem(form, found.value, 'variable');
    if (problem) throw refused(problem);
  }
  return { name, value: found.value };
}

/** The password of the secrets that the document keeps, from the variable that `given` names */
function passwordFrom(given: string, { keptSecrets }: OpenDocument): string {
  if (!keptSecrets) {
    const key = 'cli.secrets.keepsNone';
    throw new UsageError(say(key), [], key);
  }
  const found = bineyeHost.environment(given);
  if (!found) {
    const key = 'cli.secrets.noPassword';
    throw new UsageError(say(key), [], key);
  }
  const refused = (key: 'cli.secrets.passwordNotText' | 'cli.secrets.passwordEmpty') =>
    new ValueRefusal(key, say(key));
  if ('error' in found) throw refused('cli.secrets.passwordNotText');
  if (!found.value) throw refused('cli.secrets.passwordEmpty');
  return found.value;
}

function shownOutput(
  given: string,
  asked: readonly DocumentOutput[],
  opened: OpenDocument
): DocumentOutput {
  const output = outputCalled(given, 'name', opened);
  const { by, use } = nameOf(output, opened.outputs);
  if (output.isCheck) {
    const key = 'cli.secrets.showsCheck';
    throw new UsageError(say(key, { name: use }), [], key);
  }
  if (!asked.includes(output)) {
    const key = 'cli.secrets.showsNotAsked';
    throw new UsageError(say(key, { name: use, option: placeWords('out', by, use) }), [], key);
  }
  return output;
}

/** Every name the options give, checked before any file is read; `asked` are the results to give */
export function secretsAsked(
  given: Given,
  opened: OpenDocument,
  asked: readonly DocumentOutput[]
): SecretsAsked {
  const values = new Map<string, string>();
  for (const text of given.values('secret-env')) {
    const { name, value } = fromEnvironment(text, opened);
    if (values.has(name))
      throw new UsageError(say('cli.names.setTwice', { name }), [], 'cli.names.setTwice');
    values.set(name, value);
  }
  const shown = given.values('show-secret').map(text => shownOutput(text, asked, opened));
  const variable = given.values('password-env').at(0);
  return {
    ...{ values, shown },
    file: given.values('secrets-file').at(0),
    password: variable === undefined ? undefined : passwordFrom(variable, opened),
  };
}

function readDotenv(path: string): Dotenv {
  // `NAME=value` in the place of a path: an error would repeat it
  if (path.includes('=') && bineyeHost.fileKind(path) === null) {
    const key = 'cli.secrets.noFile';
    throw new ValueRefusal(key, say(key));
  }
  const { file, size } = openedFile(path);
  try {
    if (size > DOTENV_MAX) throw new DotenvError('tooLarge');
    return parseDotenv(
      size ? new Uint8Array(bineyeHost.readFile(file, 0, size)) : new Uint8Array()
    );
  } catch (error) {
    if (!(error instanceof DotenvError)) throw error;
    const key = `cli.secrets.${error.reason}` as const;
    throw new ValueRefusal(key, say(key, { file: path }));
  } finally {
    bineyeHost.releaseFile(file);
  }
}

/** Why a secret has no value from the file; null for one that has */
function lackOf(
  { name, form }: DocumentSecret,
  { values, refused }: Dotenv,
  file: string
): { key: string; text: string } | null {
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

/** The values that the document keeps itself, by their names */
async function keptValues(
  password: string,
  opened: OpenDocument
): Promise<ReadonlyMap<string, string>> {
  const found = await opened.openSecrets(password);
  if ('values' in found) return new Map(Object.entries(found.values));
  const { error } = found;
  const isSaid = SAID.find(one => one === error);
  if (!isSaid) throw new Error(`the document's secrets: ${error}`);
  const key = `cli.secrets.${isSaid}` as const;
  throw new ValueRefusal(key, say(key));
}
const SAID = ['wrongPassword', 'damaged', 'newer', 'noMemory'] as const;

/** Why a secret that the document may keep has no value from there; null for one it doesn't keep */
function lackOfKept(
  { name, form, keptInDocument }: DocumentSecret,
  { keptSecrets }: OpenDocument,
  kept: ReadonlyMap<string, string> | undefined
): { key: string; text: string } | null {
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

const NOTHING_READ: Dotenv = { values: new Map(), refused: [] };

/**
 * Gives the document its secrets: those it keeps itself, over them the file's, and over both the
 * environment's. What there is to say is of the secrets that `outputs` need and have no value for
 */
export async function giveSecrets(
  { values, file, password, shown }: SecretsAsked,
  opened: OpenDocument,
  outputs: readonly DocumentOutput[]
): Promise<ValueWarning[]> {
  const read = file === undefined ? NOTHING_READ : readDotenv(file);
  const kept = password === undefined ? undefined : await keptValues(password, opened);
  // A line of the file that can't be used is said, and nothing else is taken in its place
  const inFile = new Set([...read.values.keys(), ...read.refused.map(({ name }) => name)]);
  const own = [...(kept ?? [])].filter(([name]) => !inFile.has(name));
  opened.giveSecrets(new Map([...own, ...read.values, ...values]), shown);
  return opened.secretsBefore(outputs).flatMap(secret => {
    const { form: _form, keptInDocument: _kept, ...node } = secret;
    void _form;
    void _kept;
    if (values.has(secret.name)) return [];
    const isOwn = !inFile.has(secret.name);
    const ofKept = isOwn ? lackOfKept(secret, opened, kept) : null;
    if (ofKept) return [{ ...node, ...ofKept }];
    if (file === undefined || (isOwn && kept?.has(secret.name))) return [];
    const lack = lackOf(secret, read, file);
    return lack ? [{ ...node, ...lack }] : [];
  });
}
