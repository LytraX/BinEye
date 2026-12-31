/** What a run prints (one JSON shape for both tools) */
import type { FormatDetection } from '../format/detection/types';
import type { PixelFormat } from '../tools/bitsmixer/image-value';

/** An error as the app names it: its key, the values its sentence takes, the node it's on */
export interface RunError {
  key: string;
  values?: Record<string, string>;
  /** The sentence the app says for it */
  text?: string;
  node?: string;
  /** What the app calls that node */
  nodeTitle?: string;
  /** Inside a chain: the way to the node in it, from `node` */
  path?: string;
  /** For a view with no input: the error of the node that gives it none */
  cause?: RunError;
}

/** What a record is, where it has no JSON: what a view of it says */
export interface RecordSummary {
  /** The text it was parsed from: its format and its size in bytes */
  format?: string;
  textSize?: number;
  /** An op built it, from no text */
  built?: true;
  items?: number;
  /** A query's result: how many it found */
  matches?: number;
}

/** What an image is */
export interface PictureFacts {
  width: number;
  height: number;
  /** As `image-value.ts` names it: `rgba8`, `grey16`, ... */
  format: PixelFormat;
  alpha: boolean;
  /** Bytes after its last row that the picture doesn't have */
  leftOver?: number;
}

/** A value's fields: what it is, and the value itself in the field for its type */
export interface OutputValue {
  /** `bytes`, `text`, `number`, `bool`, `record`, `image`, or a list's `list<...>` */
  type: string;
  /** Of the engine's value, in bytes */
  size?: number;
  /** Only the value's start is here */
  cut?: true;
  /** A node stopped at a limit: the value is what was made up to there, or is made from that */
  stoppedAt?: StoppedAt;
  hex?: string;
  /** Also beside `hex`, where a Text view shows bytes that are text */
  text?: string;
  /** A string where a JSON number would lose digits, and for a float that is none (NaN) */
  number?: number | string;
  bits?: number;
  signed?: boolean;
  /** The format of a float */
  float?: string;
  bool?: boolean;
  record?: JsonText;
  /** In place of `record`: the engine's own bytes say nothing */
  summary?: RecordSummary;
  /** An image's size and pixel format: its pixels aren't printed */
  picture?: PictureFacts;
  items?: unknown[];
}

export interface StoppedAt {
  /** As the engine names it: `passes`, `passSize`, `outputBudget`, `time` */
  limit: string;
  value: string;
  text: string;
  /** The node that stopped, and the way to it inside a chain */
  node?: string;
  nodeTitle?: string;
  path?: string;
}

/** Which node it is: two sheets, or two nodes, can have the same name */
export interface NamedNode {
  sheet: string;
  sheetId: string;
  /** None for a node that's asked for by its id, which has none */
  name?: string;
  id: string;
  /** Which of the node's outputs, for one asked for by it */
  port?: string;
}

/** A node's id as `describe` prints it and the tools take it: a sheet's own node by its id alone */
export function idOf({ sheetId, id, port }: NamedNode): string {
  if (sheetId === id) return id;
  return `${sheetId}/${id}${port === undefined ? '' : `.${port}`}`;
}

/** A Check's row: its words as the app shows them, and whether it passed */
export interface CheckRowOutcome {
  /** The name the row was given, shown above its words */
  name?: string;
  text: string;
  passed: boolean;
  /** Why it didn't: what it found, or why it isn't checked */
  reason?: string;
}

export interface CheckOutcome {
  passed: boolean;
  rows: CheckRowOutcome[];
}

export type DiffOutcome =
  | {
      mode: 'lines';
      same: boolean;
      linesA: number;
      linesB: number;
      removed: number;
      added: number;
      /** Each side's encoding: a patch of a side in any but UTF-8 is of its text, in UTF-8 */
      encodingA: string;
      encodingB: string;
      /** The unified diff of the view's own hunks: lines removed from A, added from B */
      patch: string;
      /** Applying the patch to A gives B byte for byte; false when it doesn't, or can't be told */
      exact: boolean;
      /** Only the patch's start is here */
      cut?: true;
    }
  | {
      mode: 'bytes';
      same: boolean;
      sizeA: number;
      sizeB: number;
      /** The bytes that differ in the length both have */
      differing: number;
      /** Each run of differing bytes, [start, end) */
      ranges: { start: number; end: number }[];
      /** More ranges differ than are here */
      cut?: true;
    };

export type EntropyOutcome =
  | {
      mode: 'entropy';
      bitsPerByte: number;
      blockSize: number;
      /** Each block's entropy, in bits per byte */
      blocks: number[];
      /** Only the first blocks are here */
      cut?: true;
    }
  | {
      mode: 'frequency';
      /** How many bytes of each value, 0x00 to 0xFF; or a histogram's counts, as they came */
      counts: (number | string)[];
    };

/** A Report's page as Markdown */
export interface ReportOutcome {
  markdown: string;
  /** Only the page's start is here */
  cut?: true;
}

export interface RunOutput extends NamedNode, Partial<OutputValue> {
  error?: RunError;
  /** The names of the secrets it's made with, in place of everything but its type: it isn't shown */
  covered?: string[];
  check?: CheckOutcome;
  diff?: DiffOutcome;
  entropy?: EntropyOutcome;
  report?: ReportOutcome;
  /** A Report's page as HTML, for a file named .html or .htm: never printed in JSON */
  page?: string;
  /** What of the answer only a page draws, in words: the result lists each in `notRun` */
  inPage?: string[];
  /** A view's answer as people read it, where JSON gives it as data: never printed in JSON */
  shown?: string;
  /** What the text form says on stderr about the answer; JSON gives its facts as data */
  note?: string;
  /** Where `--out NAME=FILE` wrote the result, and its size in bytes there: the value isn't here */
  written?: { file: string; size: number };
  /**
   * All of a view's text for a file, where `shown` stops at what the text form prints: each piece
   * given to `write`, which answers why it failed. Never printed in JSON
   */
  whole?: (write: (text: string) => string | null) => Promise<string | null>;
  /**
   * The engine's port the value is read from, `node:port`: two results from one port are one
   * value. Never printed in JSON
   */
  source?: string;
  /** What the engine's format detection found in bytes. Never printed in JSON */
  formats?: FormatDetection;
}

/** A named node that only a page, or a newer BinEye, gives a value */
export interface NotRun extends NamedNode {
  kind: string;
  /** Why, in words */
  text: string;
  /** The node it needs, when it isn't the node itself that can't run */
  needs?: string;
}

/** What to know of a value that is given all the same, and the node it's kept in */
export interface ValueWarning extends NamedNode {
  key: string;
  text: string;
}

/** Beside a result, only where there is something to say */
export interface Warned {
  warnings?: ValueWarning[];
}

export interface RunResult extends Warned {
  version: 1;
  document: string;
  ok: boolean;
  /** The inputs the command set, and the named ones that kept the document's values */
  inputs: { set: NamedNode[]; saved: NamedNode[] };
  outputs: RunOutput[];
  /** What `--checks` ran: every Check of the document */
  checks?: (RunOutput | NotRun)[];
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

/** JSON text that is printed as it is: `JSON.parse` would reorder its members and round its numbers */
export class JsonText {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

/** A number's digits and the power of ten of the last one, the same however it's written */
function decimalOf(number: string): string {
  const [, whole, fraction = '', power = '0'] =
    /^-?(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(number) ?? [];
  const digits = `${whole}${fraction}`.replace(/^0+/, '');
  const kept = digits.replace(/0+$/, '');
  return kept ? `${kept}e${Number(power) - fraction.length + digits.length - kept.length}` : '0';
}

/** The most digits that tell every double from its neighbours: programs write 0.1 with all of them */
const DOUBLE_DIGITS = 17;

/** Whether a JSON number is one for every reader: a double keeps all its digits */
function fitsDouble(number: string): boolean {
  const value = Number(number);
  if (/^-?\d+$/.test(number)) return Number.isSafeInteger(value);
  const decimal = decimalOf(number);
  const digits = Math.max(1, decimal.indexOf('e'));
  if (!Number.isFinite(value) || digits > DOUBLE_DIGITS) return false;
  return decimalOf(value.toExponential(digits - 1)) === decimal;
}

const TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|[-\d][\d.eE+-]*|true|false|null|[[\]{},:]/g;

/** Valid JSON text with a member or an item on each line, and no number that a reader would round */
function printText(text: string, indent: string): string {
  let out = '';
  let line = `\n${indent}`;
  let last = '';
  for (const [token] of text.matchAll(TOKEN)) {
    const closes = token === '}' || token === ']';
    if (closes) line = line.slice(0, -2);
    if (closes ? last !== '{' && last !== '[' : last === '{' || last === '[' || last === ',')
      out += line;
    if (token === '{' || token === '[') line += '  ';
    if (token === ':') out += ': ';
    else out += /^[-\d]/.test(token) && !fitsDouble(token) ? `"${token}"` : token;
    last = token;
  }
  return out;
}

/** `value` as JSON, two spaces a level */
export function printJson(value: unknown, indent = ''): string {
  if (value instanceof JsonText) return printText(value.text, indent);
  const inner = `${indent}  `;
  const block = (open: string, parts: string[], close: string) =>
    parts.length
      ? `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${indent}${close}`
      : `${open}${close}`;
  if (Array.isArray(value))
    return block(
      '[',
      value.map(item => printJson(item, inner)),
      ']'
    );
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const members = Object.entries(value).flatMap(([name, member]) =>
    member === undefined ? [] : [`${JSON.stringify(name)}: ${printJson(member, inner)}`]
  );
  return block('{', members, '}');
}
