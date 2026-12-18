/** A command that can't be understood: its sentences, and how to write it right */
export class UsageError extends Error {
  /** Printed under the sentence, a line each */
  readonly lines: readonly string[];
  /** The key of the sentence that says what is wrong, for a caller that answers in JSON */
  readonly key: string;

  constructor(text: string, lines: readonly string[] = [], key = 'cli.usage.error') {
    super(text);
    this.lines = lines;
    this.key = key;
  }
}

/**
 * A value a command line gives that can't be used: a file that can't be read, or a value an input
 * won't take. Its key says which, for a batch's line of the file
 */
export class ValueRefusal extends UsageError {
  constructor(key: string, text: string) {
    super(text, [], key);
  }
}

/** Something only an option allows, such as writing a file: told before anything is read or run */
export class Refusal extends Error {
  readonly key: string;

  constructor(text: string, key: string) {
    super(text);
    this.key = key;
  }
}
