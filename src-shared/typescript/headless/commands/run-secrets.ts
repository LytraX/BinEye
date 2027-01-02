/**
 * `--secrets-file`, `--secret-env`, `--secrets-env`, `--device-secrets`, `--device-secret`,
 * `--password-env` and `--show-secret`: the values of a document's secrets, and the results given
 * though they're made with one. What was typed is never repeated where it can be a value
 */
import { DOTENV_MAX, DotenvError, parseDotenv, type Dotenv } from '../../utils/dotenv';
import type { DocumentOutput, DocumentSecret, OpenDocument } from '../document';
import { nameOf, nearestName, placeWords } from '../names';
import type { ValueWarning } from '../output';
import { say } from '../texts';
import type { Given } from './command';
import { DOCUMENT } from './common';
import { DeviceSecrets, type Lack } from './device-secrets';
import { manifestFacts } from './manifest-facts';
import { openedFile } from './run-inputs';
import { outputCalled } from './run';
import {
  formProblem,
  lackOfFile,
  lackOfKept,
  onDevice,
  together,
  type FormSentence,
} from './secret-lacks';
import { UsageError, ValueRefusal } from './usage-error';

/** What the options ask for, with nothing read from a file or a store yet */
export interface SecretsAsked {
  /** The values from the environment, by the secrets' names */
  values: ReadonlyMap<string, string>;
  /** Of `--secrets-env`: why a secret's own variable gives it no value */
  unusable: ReadonlyMap<string, Lack>;
  file?: string;
  device: DeviceAsked;
  /** Of the secrets that the document keeps itself */
  password?: string;
  shown: readonly DocumentOutput[];
  /** The document's own file, by which the app knows what it may use */
  path: string;
}

/** What is asked of the secrets kept on this computer */
interface DeviceAsked {
  /** Each that the document is allowed to use */
  isAllowed: boolean;
  named: ReadonlySet<string>;
  /** The master password */
  password?: string;
}

const namesIn = ({ secrets }: OpenDocument): string[] =>
  [...new Set(secrets.map(({ name }) => name))].sort();

function unknownSecret(
  given: string,
  names: readonly string[],
  option: '--secret-env' | '--device-secret'
): UsageError {
  const key = 'cli.secrets.unknown';
  if (!names.length)
    return new UsageError(`${say(key)} ${say('cli.secrets.noneInDocument')}`, [], key);
  return new UsageError(
    `${say(key)}${nearestName(given, names)} ${say('cli.names.inputs')}`,
    names.map(name => `  ${option} ${name}`),
    key
  );
}

/** A variable's value for a secret, or the sentence that says why it can't be one; null: not set */
function valueOf(
  name: string,
  variable: string,
  { secrets }: OpenDocument
): { value: string } | { refused: Lack } | null {
  const found = bineyeHost.environment(variable);
  if (!found) return null;
  const refused = (
    key: FormSentence | 'cli.secrets.variableEmpty' | 'cli.secrets.variableNotText'
  ) => ({ refused: { key, text: say(key, { name }) } });
  if ('error' in found) return refused('cli.secrets.variableNotText');
  if (!found.value) return refused('cli.secrets.variableEmpty');
  for (const { form } of secrets.filter(secret => secret.name === name)) {
    const problem = formProblem(form, found.value, 'variable');
    if (problem) return refused(problem);
  }
  return found;
}

/** `NAME` or `NAME=VARIABLE`, and the variable's value */
function fromEnvironment(given: string, opened: OpenDocument): { name: string; value: string } {
  const names = namesIn(opened);
  const [name] = given.split('=', 1);
  if (!names.includes(name)) throw unknownSecret(name, names, '--secret-env');
  const isOther = given.length > name.length;
  const found = valueOf(name, isOther ? given.slice(name.length + 1) : name, opened);
  if (!found) {
    const key = isOther ? 'cli.secrets.noVariable' : 'cli.secrets.notSet';
    throw new UsageError(say(key, { name }), [], key);
  }
  if ('refused' in found) throw new ValueRefusal(found.refused.key, found.refused.text);
  return { name, value: found.value };
}

/** A password, from the variable that `given` names */
function passwordFrom(given: string, option: '--password-env' | '--device-password-env'): string {
  const found = bineyeHost.environment(given);
  if (!found) {
    const key = 'cli.secrets.noPassword';
    throw new UsageError(say(key, { option }), [], key);
  }
  const own = option === '--password-env' ? 'p' : 'deviceP';
  const refused = (why: 'NotText' | 'Empty') => {
    const key = `cli.secrets.${own}assword${why}` as const;
    return new ValueRefusal(key, say(key));
  };
  if ('error' in found) throw refused('NotText');
  if (!found.value) throw refused('Empty');
  return found.value;
}

function keptPassword(given: string, { keptSecrets }: OpenDocument): string {
  if (keptSecrets) return passwordFrom(given, '--password-env');
  const key = 'cli.secrets.keepsNone';
  throw new UsageError(say(key), [], key);
}

function deviceAsked(given: Given, opened: OpenDocument): DeviceAsked {
  const names = namesIn(opened);
  const named = new Set(given.values('device-secret'));
  for (const name of named)
    if (!names.includes(name)) throw unknownSecret(name, names, '--device-secret');
  const isAllowed = given.has('device-secrets');
  const variable = given.values('device-password-env').at(0);
  if (variable === undefined) return { isAllowed, named };
  if (!isAllowed && !named.size) {
    const key = 'cli.secrets.devicePasswordAlone';
    throw new UsageError(say(key), [], key);
  }
  return { isAllowed, named, password: passwordFrom(variable, '--device-password-env') };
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
  const unusable = new Map<string, Lack>();
  for (const name of given.has('secrets-env') ? namesIn(opened) : []) {
    const found = values.has(name) ? null : valueOf(name, name, opened);
    if (!found) continue;
    if ('refused' in found) unusable.set(name, found.refused);
    else values.set(name, found.value);
  }
  const shown = given.values('show-secret').map(text => shownOutput(text, asked, opened));
  const device = deviceAsked(given, opened);
  const variable = given.values('password-env').at(0);
  return {
    ...{ values, unusable, device, shown },
    file: given.values('secrets-file').at(0),
    password: variable === undefined ? undefined : keptPassword(variable, opened),
    path: given.arguments[DOCUMENT.name],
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

/** What this computer gives of `names`, as the options ask. Throws for one named that it hasn't */
function deviceValues(
  { isAllowed, named, password }: DeviceAsked,
  device: DeviceSecrets,
  names: readonly string[]
): ReturnType<DeviceSecrets['read']> {
  const problem = device.problem();
  for (const name of named) {
    if (device.has(name)) continue;
    const key = 'cli.secrets.notOnDevice';
    throw new ValueRefusal(problem?.key ?? key, problem?.text ?? say(key, { name }));
  }
  if (password !== undefined && !problem && !device.hasPassword()) {
    const key = 'cli.secrets.deviceNoPassword';
    throw new UsageError(say(key), [], key);
  }
  const { values, lacks } = device.read(
    names.filter(name => isAllowed || named.has(name)),
    named,
    password
  );
  for (const name of isAllowed ? names : []) {
    if (values.has(name) || lacks.has(name)) continue;
    const key = 'cli.secrets.deviceNotAllowed';
    if (device.has(name)) lacks.set(name, { key, text: say(key, { name }) });
    else if (problem) lacks.set(name, problem);
  }
  return { values, lacks };
}

const NOTHING_READ: Dotenv = { values: new Map(), refused: [] };

/**
 * Gives the document its secrets: those it keeps itself, over them this computer's, then the file's,
 * and over all the environment's. What there is to say is of the secrets that `outputs` need and have
 * no value for
 */
export async function giveSecrets(
  { values, unusable, file, device: wanted, password, shown, path }: SecretsAsked,
  opened: OpenDocument,
  outputs: readonly DocumentOutput[]
): Promise<ValueWarning[]> {
  const read = file === undefined ? NOTHING_READ : readDotenv(file);
  // A line of the file that can't be used is said, and nothing else is taken in its place
  const inFile = new Set([...read.values.keys(), ...read.refused.map(({ name }) => name)]);
  let found: DeviceSecrets | undefined;
  const device = () => (found ??= new DeviceSecrets(path, manifestFacts(path)));
  const isWanted = wanted.isAllowed || wanted.named.size > 0;
  const left = namesIn(opened).filter(name => !values.has(name) && !inFile.has(name));
  const ofDevice = isWanted
    ? deviceValues(wanted, device(), left)
    : { values: new Map<string, string>(), lacks: new Map<string, Lack>() };
  const kept = password === undefined ? undefined : await keptValues(password, opened);
  const own = [...(kept ?? []), ...ofDevice.values].filter(([name]) => !inFile.has(name));
  opened.giveSecrets(new Map([...own, ...read.values, ...values]), shown);

  const lackOf = (secret: DocumentSecret): Lack | null => {
    const { name, form } = secret;
    if (values.has(name)) return null;
    if (file !== undefined && inFile.has(name)) return lackOfFile(secret, read, file);
    const value = ofDevice.values.get(name);
    if (value !== undefined) {
      const key = formProblem(form, value, 'deviceValue');
      return key && { key, text: say(key) };
    }
    const ofKept = lackOfKept(secret, opened, kept);
    if (!ofKept && kept?.has(name)) return null;
    const key = 'cli.secrets.noValue';
    return together([
      ofKept ??
        (file === undefined ? null : lackOfFile(secret, read, file)) ??
        unusable.get(name) ?? { key, text: say(key, { name }) },
      ofDevice.lacks.get(name) ?? onDevice(secret, device()),
    ]);
  };
  return opened.secretsBefore(outputs).flatMap(secret => {
    const { form: _form, keptInDocument: _kept, ...node } = secret;
    void [_form, _kept];
    const lack = lackOf(secret);
    return lack ? [{ ...node, ...lack }] : [];
  });
}
