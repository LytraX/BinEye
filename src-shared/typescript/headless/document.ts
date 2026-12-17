/** A document as the commands see it: what it takes and what it gives, the same for both tools */
import { detectFileKind, DETECT_BYTES } from '../format/common/detect';
import { openBitsMixer } from './bitsmixer/document';
import {
  DocumentError,
  type NamedNode,
  type NotRun,
  type RunError,
  type RunOutput,
} from './output';
import { openWords } from './words/document';

/** A place in a document, and its id in the form `--in-id` and `--out-id` take */
export interface Place extends NamedNode {
  ref: string;
  /** A sheet that is an input itself: no sheet's name goes before its own */
  isSheet?: true;
  /** What the app calls its kind, and the port where a node has more than one */
  title: string;
}

/** A value as it was typed, or a file the host has open (`stdin` too), by the name to call it */
export type GivenValue =
  /** `plain`: the text itself, never digits for an input that shows hex */
  { text: string; plain?: true } | { file: string; size: number; called: string };

/** A value saved in the document, as it would be typed, or what can be said of it */
export interface SavedValue {
  text?: string;
  /** How `text` is written, where the input itself reads typing in another form */
  form?: string;
  /** The file it's read from */
  file?: string;
  size?: number;
}

export interface DocumentInput extends Place {
  /** As `run` names the types of results; a Words switch is a `bool` */
  type: string;
  /** Takes nothing but a file */
  onlyFile?: true;
  /** It's an item a line */
  isList?: true;
  saved(): SavedValue | null;
  /** Throws a `ValueProblem` for a value it wouldn't take if it were typed */
  give(value: GivenValue): Promise<void>;
}

export interface DocumentOutput extends Place {
  /** None for a view with nothing wired to it */
  type?: string;
  /** A Check, which `--checks` runs */
  isCheck?: true;
  /** Set when only the app can work it out, or a newer BinEye */
  notRun(): Pick<NotRun, 'kind' | 'needs' | 'text'> | null;
}

export interface OpenDocument {
  inputs: readonly DocumentInput[];
  /** The named ones, and every other by its id */
  outputs: readonly DocumentOutput[];
  /** Throws a `ValueProblem` for a given value that only the engine can read, and can't */
  check(): void;
  /** One answer for each, in their order; nothing else is computed. `answered` hears of each */
  run(
    outputs: readonly DocumentOutput[],
    answered?: (output: DocumentOutput, answer: RunOutput | NotRun) => void | Promise<void>
  ): Promise<(RunOutput | NotRun)[]>;
  /**
   * Writes all the bytes of the output that ran last, called `name`, to stdout, or into a file of
   * the host's. An error, with its sentence, says why there are none; null when they're written
   */
  writeRaw(
    name: string,
    result: RunOutput,
    into?: { output: string; file: string }
  ): RunError | null;
}

/** An input that can't take what it was given, in words */
export class ValueProblem extends Error {
  readonly input: DocumentInput | undefined;

  constructor(text: string, input?: DocumentInput) {
    super(text);
    this.input = input;
  }
}

/** The most a Words document's file may hold */
const WORDS_MAX = 64 * 1024 * 1024;

/** Throws a `DocumentError` for one that can't be read */
export function openDocument(path: string): OpenDocument {
  const full = bineyeHost.absolutePath(path);
  const opened = bineyeHost.openFile(full);
  if ('error' in opened)
    throw new DocumentError({ key: `cli.file.${opened.error}`, values: { path } });
  const { file, size } = opened;
  const head = size ? new Uint8Array(bineyeHost.readFile(file, 0, DETECT_BYTES)) : new Uint8Array();
  const kind = detectFileKind(head);
  if (kind === 'bitsmixer') return openBitsMixer(file, full);
  if (kind === 'unknown' || size > WORDS_MAX)
    throw new DocumentError({ key: 'messages.document.load.notToolDocument' });
  return openWords(new TextDecoder().decode(bineyeHost.readFile(file, 0, size)));
}
