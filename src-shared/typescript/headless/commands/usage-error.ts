/** A command that can't be understood: its sentences, and how to write it right */
export class UsageError extends Error {
  /** Printed under the sentence, a line each */
  readonly lines: readonly string[];

  constructor(text: string, lines: readonly string[] = []) {
    super(text);
    this.lines = lines;
  }
}
