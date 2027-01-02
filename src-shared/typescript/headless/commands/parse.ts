/** A command line read by the commands' declarations */
import { quotedName } from '../names';
import { nearest } from '../nearest';
import { say } from '../texts';
import {
  COMMON_OPTIONS,
  type ArgumentSpec,
  type Command,
  type Given,
  type OptionSpec,
} from './command';
import { UsageError } from './usage-error';

export type Parsed =
  | { kind: 'help'; command?: Command }
  | { kind: 'version' }
  | { kind: 'run'; command: Command; given: Given };

/** How an argument is written in a usage line: `[words…]` for any number of them, or none */
export function argumentWritten({ value, optional, many }: ArgumentSpec): string {
  const written = `${say(value)}${many ? '…' : ''}`;
  return optional ? `[${written}]` : written;
}

/** How a command is typed, with its arguments */
export function usageLine(command: Command | undefined): string {
  const words = command
    ? [command.name, ...command.arguments.map(argumentWritten)]
    : [say('cli.help.command')];
  return [say('cli.program'), ...words].join(' ');
}

const helpLine = (command: Command | undefined) =>
  say('cli.usage.more', { line: [say('cli.program'), command?.name].filter(Boolean).join(' ') });

const meant = (word: string | undefined) =>
  word ? ` ${say('cli.usage.didYouMean', { nearest: word })}` : '';

/** A path, where a command belongs */
const looksLikePath = (word: string) => /[/\\]|\.bineye$/i.test(word);

/** Throws a `UsageError` for a line that isn't one the declarations allow */
export function parseCommandLine(commands: readonly Command[], words: readonly string[]): Parsed {
  if (!words.length) return { kind: 'help' };
  // Options go anywhere, also before the command, so it's the first word that is none
  const command = findCommand(commands, words);
  const options = [...(command?.options ?? []), ...COMMON_OPTIONS];
  const fail = (text: string, lines: string[] = []) =>
    new UsageError(text, [...lines, helpLine(command)]);

  const found = new Map<string, string[]>();
  const rest: string[] = [];
  let ended = false;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (ended || !word.startsWith('-') || word === '-') {
      rest.push(word);
      continue;
    }
    if (word === '--') {
      ended = true;
      continue;
    }
    const equals = word.indexOf('=');
    const written = equals < 0 ? word : word.slice(0, equals);
    const option = optionOf(options, written);
    // What comes after it, or after its `=`, is a secret: nothing of it is said
    if (written === '--secret') throw fail(say('cli.secrets.noSuchOption'));
    if (!option) {
      const near = nearest(
        written.replace(/^-+/, ''),
        options.map(({ name }) => name)
      );
      const text = command
        ? say('cli.usage.unknownOptionOf', { command: command.name, given: written })
        : say('cli.usage.unknownOption', { given: written });
      throw fail(text + meant(near && `--${near}`));
    }
    const values = found.get(option.name) ?? [];
    if (values.length && !option.repeats)
      throw fail(say('cli.usage.givenTwice', { option: written }));
    found.set(option.name, values);
    if (!option.value) {
      if (equals >= 0) throw fail(say('cli.usage.takesNoValue', { option: written }));
      values.push('');
      continue;
    }
    const next = words[i + 1] as string | undefined;
    const given = equals < 0 ? next : word.slice(equals + 1);
    const isNext = equals < 0 && (next === '--' || (next && startsOption(options, next)));
    if (given === undefined || isNext)
      throw fail(say('cli.usage.needsValue', { option: written, value: say(option.value) }));
    if (equals < 0) i++;
    if (option.choices && !option.choices.includes(given))
      throw fail(
        say('cli.usage.choice', { option: written, given, choices: option.choices.join(', ') }) +
          meant(nearest(given, option.choices))
      );
    values.push(given);
  }

  // `--secret-env API_KEY the-value`: the word that is one too many isn't repeated
  const has = (names: readonly string[]) => names.some(name => found.has(name));
  const isOfDevice = has(['device-secret', 'device-secrets', 'device-password-env']);
  const mayHoldSecret =
    isOfDevice || has(['secret-env', 'secrets-env', 'secrets-file', 'password-env']);
  if (found.has('help')) return { kind: 'help', command };
  if (found.has('version')) return { kind: 'version' };
  if (!command) {
    if (!rest.length) return { kind: 'help' };
    const [given] = rest;
    const near = nearest(
      given,
      commands.map(({ name }) => name)
    );
    const line = `${say('cli.program')} run ${quotedName(given)}`;
    const lines = !near && looksLikePath(given) ? [say('cli.usage.document', { line })] : [];
    if (mayHoldSecret) throw fail(say('cli.secrets.noCommand'));
    throw fail(say('cli.usage.unknownCommand', { given }) + meant(near), lines);
  }

  const [, ...args] = rest;
  const { arguments: specs } = command;
  const needed = specs.filter(spec => !spec.optional).length;
  const many = specs.at(-1)?.many ? specs.length - 1 : -1;
  if (args.length < needed)
    throw fail(
      say('cli.usage.missingArgument', { command: command.name, line: usageLine(command) })
    );
  if (many < 0 && args.length > specs.length && mayHoldSecret)
    throw fail(say(`cli.secrets.extraArgument${isOfDevice ? 'Device' : ''}`));
  if (many < 0 && args.length > specs.length)
    throw fail(say('cli.usage.extraArgument', { given: args[specs.length] }));
  const given = specs.flatMap(({ name }, i) => (i < args.length ? [[name, args[i]]] : []));
  return {
    kind: 'run',
    command,
    given: {
      arguments: Object.fromEntries(given),
      list: argument => (many >= 0 && specs[many].name === argument ? args.slice(many) : []),
      values: option => found.get(option) ?? [],
      has: option => found.has(option),
    },
  };
}

/** The command: the first word that is no option, nor the value of one that some command has */
function findCommand(commands: readonly Command[], words: readonly string[]): Command | undefined {
  const all = [...commands.flatMap(({ options }) => options), ...COMMON_OPTIONS];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === '--') return commands.find(({ name }) => name === words[i + 1]);
    if (!word.startsWith('-')) return commands.find(({ name }) => name === word);
    if (optionOf(all, word)?.value) i++;
  }
  return undefined;
}

function optionOf(options: readonly OptionSpec[], word: string): OptionSpec | undefined {
  return options.find(({ name, short }) => word === `--${name}` || (short && word === `-${short}`));
}

/** Whether a word is one of the options, with its value or without */
function startsOption(options: readonly OptionSpec[], word: string): boolean {
  return optionOf(options, word.split('=', 1)[0]) !== undefined;
}
