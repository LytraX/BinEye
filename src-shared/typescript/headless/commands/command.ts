/**
 * What a command declares. The parser reads a command line by it, and the help is made from it; so
 * can a page of the documentation be
 */
import type { TranslationKey } from '@shared/i18n/keys';
import type { ExitName } from './exit-codes';

/** A key of the texts that says one thing: i18next's types also have those of their groups */
export type TextKey = TranslationKey;

export interface ArgumentSpec {
  name: string;
  /** How a usage line writes it (`<document>`) */
  value: TextKey;
  help: TextKey;
  /** It may be left out; only those after the last needed one may */
  optional?: true;
  /** Any number of them: the last argument only */
  many?: true;
}

export interface OptionSpec {
  /** Without its two dashes */
  name: string;
  /** A letter it's also written with, after one dash */
  short?: string;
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
  /** Each argument given, by name; for one that takes any number, the first */
  arguments: Readonly<Record<string, string>>;
  /** All the values of an argument that takes any number, in their order */
  list(argument: string): readonly string[];
  /** An option's values in the order they came; none for one that wasn't given */
  values(option: string): readonly string[];
  has(option: string): boolean;
}

export interface Command {
  name: string;
  summary: TextKey;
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
  { name: 'help', short: 'h', help: 'cli.options.help.help' },
  { name: 'version', help: 'cli.options.version.help' },
];
