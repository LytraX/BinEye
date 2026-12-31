/** The values `run` is given for a document's inputs: from its options, files, stdin and JSON */
import {
  ValueProblem,
  type DocumentInput,
  type GivenValue,
  type OpenDocument,
  type Place,
} from '../document';
import { assignmentsIn, didYouMean, listed, nameOf, placesCalled, type PlaceName } from '../names';
import { readTextFile } from '../read-text-file';
import { refusedFile } from '../host';
import { say, speaksToAgents } from '../texts';
import { repeatedName } from '../../utils/json';
import { sameName } from '../../utils/names';
import type { Given } from './command';
import { UsageError, ValueRefusal } from './usage-error';

/** What an input gets, before any file is opened */
type Wanted = { text: string; plain?: true } | { path: string } | { stdin: true };

export interface Assignment {
  input: DocumentInput;
  /** The name errors call it by */
  name: string;
  wanted: Wanted;
}

/** The most a file for `--inputs` holds: large values are files of their own */
const INPUTS_MAX = 16 * 1024 * 1024;

type By = PlaceName['by'];

function unknownInput(given: string, by: By, opened: OpenDocument): UsageError {
  const { inputs, outputs, secrets } = opened;
  // Only the user has a secret's value, so an agent isn't told of a way to give it
  if (!speaksToAgents() && secrets.some(({ name }) => name === given)) {
    const key = 'cli.secrets.noInput';
    return new UsageError(say(key, { name: given }), [], key);
  }
  if (by === 'name' && placesCalled(given, outputs, by).length)
    return new UsageError(say('cli.names.outputGiven', { given }), [], 'cli.names.outputGiven');
  const key = by === 'id' ? 'cli.names.noInputId' : 'cli.names.noInput';
  const text = say(key, { given }) + (by === 'id' ? '' : didYouMean(given, inputs));
  return inputs.length
    ? new UsageError(`${text} ${say('cli.names.inputs')}`, listed(inputs, inputs, 'in'), key)
    : new UsageError(`${text} ${say('cli.names.noneInputs')}`, [], key);
}

/** The one input a name means, or an id */
export function inputCalled(given: string, opened: OpenDocument): DocumentInput {
  const named = placesCalled(given, opened.inputs, 'name');
  const found = named.length ? named : placesCalled(given, opened.inputs, 'id');
  if (found.length === 1) return found[0];
  if (!found.length) throw unknownInput(given, 'name', opened);
  throw new UsageError(
    say('cli.names.ambiguous', { given }),
    listed(found, opened.inputs, 'in'),
    'cli.names.ambiguous'
  );
}

/** `NAME=VALUE`, with every `=` tried as the one between them */
function assignment(
  text: string,
  option: string,
  by: By,
  opened: OpenDocument
): { input: DocumentInput; value: string } {
  const { inputs } = opened;
  if (!text.includes('='))
    throw new UsageError(
      say('cli.names.noEquals', {
        option: `--${option}`,
        value: say(
          by === 'id' ? 'cli.commands.run.options.in-id.value' : 'cli.commands.run.options.in.value'
        ),
      }),
      [],
      'cli.names.noEquals'
    );
  const named = assignmentsIn(text, inputs, by);
  // An id has a shape no name is given in practice, so a name's option takes one too
  const found = by === 'name' && !named.length ? assignmentsIn(text, inputs, 'id') : named;
  if (found.length === 1) return { input: found[0].place, value: found[0].value };
  if (!found.length) throw unknownInput(text.slice(0, text.indexOf('=')), by, opened);
  const places = [...new Set(found.map(({ place }) => place))];
  const given = text;
  // One input can be read with two values: `a` as `b=c`, where another is called `a=b`
  const readings = new Set(found.map(({ value }) => value)).size > 1;
  throw new UsageError(
    say('cli.names.ambiguous', { given }),
    readings
      ? found.map(
          ({ place, value }) =>
            `  ${say('cli.names.ambiguousValue', { use: listed([place], inputs, 'in')[0].trim(), value })}`
        )
      : listed(places, inputs, 'in'),
    'cli.names.ambiguous'
  );
}

function wantedValue(value: string, name: string): Wanted {
  if (value === '-') return { stdin: true };
  if (!value.startsWith('@')) return { text: value };
  if (value.length === 1)
    throw new UsageError(say('cli.input.noFileName', { name }), [], 'cli.input.noFileName');
  return { path: value.slice(1) };
}

/** What each input is given, each once, with nothing opened but the file of `--inputs` */
export function assignments(given: Given, opened: OpenDocument): Assignment[] {
  const { inputs } = opened;
  const found: Assignment[] = [];
  const add = (input: DocumentInput, wanted: (name: string) => Wanted) => {
    const name = nameOf(input, inputs).use;
    if (found.some(one => one.input === input))
      throw new UsageError(say('cli.names.setTwice', { name }), [], 'cli.names.setTwice');
    const assigned = { input, name, wanted: wanted(name) };
    if (input.onlyFile && 'text' in assigned.wanted)
      throw new UsageError(say('cli.input.file', { name }), [], 'cli.input.file');
    if ('stdin' in assigned.wanted && found.some(one => 'stdin' in one.wanted))
      throw new UsageError(say('cli.input.stdinTwice'), [], 'cli.input.stdinTwice');
    found.push(assigned);
  };
  for (const text of given.values('in')) {
    const { input, value } = assignment(text, 'in', 'name', opened);
    add(input, name => wantedValue(value, name));
  }
  for (const text of given.values('in-text')) {
    const { input, value } = assignment(text, 'in-text', 'name', opened);
    add(input, () => ({ text: value, plain: true }));
  }
  for (const text of given.values('in-id')) {
    const { input, value } = assignment(text, 'in-id', 'id', opened);
    add(input, name => wantedValue(value, name));
  }
  for (const file of given.values('inputs'))
    for (const { input, wanted } of jsonInputs(file, opened)) add(input, () => wanted);
  return found;
}

export function openedFile(path: string, releasable = false): { file: string; size: number } {
  const opened = bineyeHost.openFile(path, releasable);
  if ('error' in opened) {
    const { key, values } = refusedFile(path, opened);
    throw new ValueRefusal(key, say(key as 'cli.file.missing', values));
  }
  return opened;
}

function openedStdin(): { file: string; size: number } {
  const opened = bineyeHost.openStdin();
  if ('error' in opened) {
    const key = opened.error === 'noSpace' ? 'cli.input.stdinSpace' : 'cli.input.stdin';
    throw new UsageError(say(key), [], key);
  }
  return opened;
}

export interface InputValue {
  input: DocumentInput;
  name: string;
  value: GivenValue;
}

/** Opens what the inputs are read from; stdin last, as it may wait for someone */
export function openValues(assigned: readonly Assignment[], releasable = false): InputValue[] {
  const last = ({ wanted }: Assignment) => ('stdin' in wanted ? 1 : 0);
  return [...assigned]
    .sort((a, b) => last(a) - last(b))
    .map(({ input, name, wanted }) => {
      if ('text' in wanted) return { input, name, value: wanted };
      const value =
        'path' in wanted
          ? { ...openedFile(wanted.path, releasable), called: wanted.path }
          : { ...openedStdin(), called: '-' };
      return { input, name, value };
    });
}

/** Sets them all; a value that an input wouldn't take stops the command before it runs anything */
export async function giveInputs(
  values: readonly InputValue[],
  opened: OpenDocument
): Promise<void> {
  const refused = (name: string, { message: text }: ValueProblem) =>
    new ValueRefusal('cli.input.problem', say('cli.input.problem', { name, text }));
  for (const { input, name, value } of values) {
    try {
      await input.give(value);
    } catch (error) {
      throw error instanceof ValueProblem ? refused(name, error) : error;
    }
  }
  try {
    opened.check();
  } catch (error) {
    if (!(error instanceof ValueProblem)) throw error;
    const { name = '' } = values.find(({ input }) => input === error.input) ?? {};
    throw refused(name, error);
  }
}

/** A file of inputs: an object of names and values, or a list that also has ids, sheets and files */
function jsonInputs(
  file: string,
  opened: OpenDocument
): { input: DocumentInput; wanted: Wanted }[] {
  const { file: id, size } = openedFile(file);
  if (size > INPUTS_MAX)
    throw new UsageError(say('cli.input.jsonTooLarge', { file }), [], 'cli.input.jsonTooLarge');
  const unreadable = new UsageError(say('cli.input.json', { file }), [], 'cli.input.json');
  let json: unknown;
  const text = readTextFile(id, size, INPUTS_MAX) ?? '';
  try {
    json = JSON.parse(text);
  } catch {
    throw unreadable;
  }
  if (typeof json !== 'object' || json === null) throw unreadable;
  if (!Array.isArray(json)) {
    const twice = repeatedName(text);
    if (twice !== null)
      throw new UsageError(say('cli.names.setTwice', { name: twice }), [], 'cli.names.setTwice');
  }
  return inputsIn(json, opened, file);
}

/** What one input is given: a value as typed, its text as it is, or a file */
export type { Wanted };

/**
 * What a JSON value of inputs gives each input: an object of names and values, or a list of
 * entries that also has ids, sheets and files. `file` names where it came from, in the sentences
 */
export function inputsIn(
  json: object,
  opened: OpenDocument,
  file: string
): { input: DocumentInput; wanted: Wanted }[] {
  if (!Array.isArray(json)) {
    return Object.entries(json).map(([name, value]) => {
      const input = oneInput(placesCalled(name, opened.inputs, 'name'), name, 'name', opened);
      return { input, wanted: jsonValue(value, input, name, file) };
    });
  }
  return json.map((entry: unknown, i) => {
    const fields = entryFields(entry);
    if (!fields)
      throw new UsageError(
        say('cli.input.jsonEntry', { entry: i + 1, file }),
        [],
        'cli.input.jsonEntry'
      );
    const { name, by, sheet } = fields;
    const places = placesCalled(name, opened.inputs, by);
    const input = oneInput(
      sheet === undefined ? places : places.filter(place => isOn(place, name, sheet)),
      name,
      by,
      opened
    );
    if (fields.file !== undefined) return { input, wanted: { path: fields.file } };
    if (fields.text !== undefined) return { input, wanted: { text: fields.text, plain: true } };
    return { input, wanted: jsonValue(fields.value, input, name, file) };
  });
}

/** With the sheet told apart, a name is the node's own */
const isOn = (place: Place, name: string, sheet: string) =>
  sameName(place.sheet, sheet) && sameName(place.name ?? '', name);

function entryFields(
  entry: unknown
): { name: string; by: By; sheet?: string; value?: unknown; file?: string; text?: string } | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const { sheet, name, id, value, file, text } = entry as Record<string, unknown>;
  const by = typeof id === 'string' ? 'id' : 'name';
  const called = by === 'id' ? id : name;
  if (
    typeof called !== 'string' ||
    [value, file, text].filter(one => one !== undefined).length !== 1
  )
    return null;
  if (file !== undefined && typeof file !== 'string') return null;
  if (text !== undefined && typeof text !== 'string') return null;
  if (sheet !== undefined && typeof sheet !== 'string') return null;
  return { name: called, by, sheet, value, file, text };
}

function oneInput(
  found: readonly DocumentInput[],
  given: string,
  by: By,
  opened: OpenDocument
): DocumentInput {
  if (found.length === 1) return found[0];
  if (!found.length) throw unknownInput(given, by, opened);
  throw new UsageError(
    say('cli.names.ambiguous', { given }),
    listed(found, opened.inputs, 'in'),
    'cli.names.ambiguous'
  );
}

function jsonValue(value: unknown, input: DocumentInput, name: string, file: string): Wanted {
  const scalar = (one: unknown): string => {
    if (typeof one === 'string') return one;
    if (typeof one === 'boolean') return String(one);
    if (typeof one !== 'number')
      throw new UsageError(say('cli.input.jsonValue', { name, file }), [], 'cli.input.jsonValue');
    if (Number.isInteger(one) && !Number.isSafeInteger(one))
      throw new UsageError(say('cli.input.jsonNumber', { name, file }), [], 'cli.input.jsonNumber');
    return String(one);
  };
  if (!Array.isArray(value)) return { text: scalar(value) };
  if (!input.isList)
    throw new UsageError(say('cli.input.jsonList', { name, file }), [], 'cli.input.jsonList');
  const items = value.map(scalar);
  if (items.some(item => /[\r\n]/.test(item)))
    throw new UsageError(
      say('cli.input.problem', { name, text: say('cli.input.items') }),
      [],
      'cli.input.problem'
    );
  // Each line ends: an empty last item would be none without its line break
  return { text: items.map(item => `${item}\n`).join('') };
}
