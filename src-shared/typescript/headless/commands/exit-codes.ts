/** The numbers the program ends with, the same for every command */
export const EXIT = {
  /** Every result asked for was given */
  done: 0,
  /** A result has an error, or wasn't run */
  incomplete: 1,
  /** The command can't be understood: an option, a name or a value */
  usage: 2,
  /** The document can't be read, or is a newer BinEye's */
  unreadable: 3,
  /** It would have written, or read, where it isn't allowed */
  refused: 4,
} as const;

export type ExitName = keyof typeof EXIT;
