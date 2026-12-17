/**
 * What a command declares. The parser reads a command line by it, and the help is made from it; so
 * can a page of the documentation be
 */
import type { TranslationKey } from '@i18n';
import type { ExitName } from './exit-codes';

/** A key of the texts that says one thing: i18next's types also have those of their groups */
export type TextKey = TranslationKey;

export interface ArgumentSpec {
  name: string;
  /** How a usage line writes it (`<document>`) */
  value: TextKey;
  help: TextKey;
}

export interface OptionSpec {
  /** Without its two dashes */
  name: string;
  /** How its value is written (`NAME=VALUE`); an option without one is there or not */
  value?: TextKey;
  help: TextKey;
  /** The only values it takes; without the option, the first */
  choices?: readonly string[];
  repeats?: true;
}

export interface ExampleSpec {
  /** A command line as it's typed, without the program's name */
  line: string;
  help: TextKey;
}

/** The arguments and options of one command line, by name */
export interface Given {
  arguments: Readonly<Record<string, string>>;
  /** An option's values in the order they came; none for one that wasn't given */
  values(option: string): readonly string[];
  has(option: string): boolean;
}

export interface Command {
  name: string;
  summary: TextKey;
  /** All of them are needed */
  arguments: readonly ArgumentSpec[];
  options: readonly OptionSpec[];
  examples: readonly ExampleSpec[];
  /** What else its help says, a paragraph each */
  notes: readonly TextKey[];
  exitCodes: readonly ExitName[];
  /** Does it, prints what it gives, and answers with the program's exit code */
  run(given: Given): Promise<number>;
}

/** What every command takes, and the program without one */
export const COMMON_OPTIONS: readonly OptionSpec[] = [
  { name: 'help', help: 'cli.options.help.help' },
  { name: 'version', help: 'cli.options.version.help' },
];
