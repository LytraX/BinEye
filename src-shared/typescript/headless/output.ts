/** What a run prints (one JSON shape for both tools) */

/** An error as the app names it: its key, the values its sentence takes, the node it's on */
export interface RunError {
  key: string;
  values?: Record<string, string>;
  node?: string;
}

/** A value's fields: what it is, and the value itself in the field for its type */
export interface OutputValue {
  /** `bytes`, `text`, `number`, `bool`, `record`, or a list's `list<...>` */
  type: string;
  /** Of the engine's value, in bytes */
  size?: number;
  /** Only the value's start is here */
  cut?: true;
  hex?: string;
  text?: string;
  /** A string where a JSON number would lose digits, and for a float that is none (NaN) */
  number?: number | string;
  bits?: number;
  signed?: boolean;
  /** The format of a float */
  float?: string;
  bool?: boolean;
  record?: unknown;
  items?: unknown[];
}

export interface RunOutput extends Partial<OutputValue> {
  sheet: string;
  name: string;
  id: string;
  error?: RunError;
}

/** A named node that needs the page to give its value */
export interface NotRun {
  sheet: string;
  name: string;
  id: string;
  kind: string;
}

export interface RunResult {
  version: 1;
  document: string;
  ok: boolean;
  outputs: RunOutput[];
  notRun: NotRun[];
  error?: RunError;
  ms: number;
}

/** A document that can't be read: the whole run's error */
export class DocumentError extends Error {
  readonly error: RunError;

  constructor(error: RunError) {
    super(error.key);
    this.error = error;
  }
}

/** An integer as JSON keeps all of it: a number up to 2^53, a string past that */
export function jsonInteger(value: bigint): number | string {
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : value.toString();
}

/** A float as JSON keeps it: what JSON has no number for is its text */
export function jsonFloat(value: number): number | string {
  return Number.isFinite(value) && !Object.is(value, -0)
    ? value
    : Object.is(value, -0)
      ? '-0'
      : String(value);
}
