/** The help, made from the commands' declarations */
import { say } from '../texts';
import { COMMON_OPTIONS, type Command, type OptionSpec } from './command';
import { EXIT } from './exit-codes';
import { argumentWritten, usageLine } from './parse';

/** The width a help is written for: a terminal's usual one, which is all a pipe can be told */
const WIDTH = 80;
const INDENT = '  ';
/** A longer name or option gets a line of its own */
const FIRST_COLUMN = 24;

function wrapped(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

/** Two columns: what is typed, and what it does */
export function rows(entries: readonly [string, string][]): string[] {
  const longest = Math.max(...entries.map(([first]) => first.length));
  const column = Math.min(longest, FIRST_COLUMN) + INDENT.length;
  return entries.flatMap(([first, text]) => {
    const [head, ...more] = wrapped(text, WIDTH - INDENT.length - column);
    const pad = INDENT + ' '.repeat(column);
    const start =
      first.length + INDENT.length > column
        ? [INDENT + first, pad + head]
        : [INDENT + first.padEnd(column) + head];
    return [...start, ...more.map(line => pad + line)];
  });
}

function optionHelp(option: OptionSpec): string {
  const { choices } = option;
  return [
    `${say(option.help)}.`,
    choices && say('cli.help.choices', { choices: choices.join(', '), first: choices[0] }),
    option.repeats && say('cli.help.repeats'),
  ]
    .filter(Boolean)
    .join(' ');
}

export const optionEntries = (options: readonly OptionSpec[]): [string, string][] =>
  options.map(option => [
    `${option.short ? `-${option.short}, ` : ''}--${option.name}${option.value ? ` ${say(option.value)}` : ''}`,
    optionHelp(option),
  ]);

export const argumentEntries = (command: Command): [string, string][] =>
  command.arguments.map(spec => [argumentWritten(spec), `${say(spec.help)}.`]);

export const exitEntries = (command: Command): [string, string][] =>
  command.exitCodes.map(name => [String(EXIT[name]), `${say(`cli.exitCodes.${name}`)}.`]);

export const usage = (command?: Command): string =>
  `${usageLine(command)} ${say('cli.help.options')}`;

/** One command's help */
export function commandHelp(command: Command): string {
  const program = say('cli.program');
  const sections = [
    [`${say(command.summary)}.`],
    [say('cli.help.usage', { line: usage(command) })],
    [say('cli.help.argumentsTitle'), ...rows(argumentEntries(command))],
    [
      say('cli.help.optionsTitle'),
      ...rows(
        optionEntries([...command.options, ...COMMON_OPTIONS.filter(({ name }) => name === 'help')])
      ),
    ],
    ...command.notes.map(note => wrapped(say(note), WIDTH)),
    [
      say('cli.help.examplesTitle'),
      ...command.examples.flatMap(({ line, help }) => [
        `${INDENT}${say(help)}:`,
        `${INDENT}${INDENT}${program} ${line}`,
      ]),
    ],
    [say('cli.help.exitCodesTitle'), ...rows(exitEntries(command))],
  ];
  return `${sections.map(lines => lines.join('\n')).join('\n\n')}\n`;
}

/** The program's own help: its commands */
export function programHelp(commands: readonly Command[]): string {
  const sections = [
    [say('cli.summary')],
    [say('cli.help.usage', { line: usage() })],
    [
      say('cli.help.commandsTitle'),
      ...rows(commands.map(({ name, summary }) => [name, `${say(summary)}.`])),
    ],
    [say('cli.help.optionsTitle'), ...rows(optionEntries(COMMON_OPTIONS))],
    [say('cli.help.more')],
  ];
  return `${sections.map(lines => lines.join('\n')).join('\n\n')}\n`;
}
