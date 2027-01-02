/** A document as the commands see it: what it takes and what it gives, the same for both tools */
import { detectFileKind, DETECT_BYTES } from '../format/common/detect';
import type { Rect } from '../domain/placement';
import type { WireSides } from '../domain/wire-sides';
import type { DocumentSecretsRead, OpenedSecrets } from '../tools/bitsmixer/document-secrets';
import type { SecretForm } from '../tools/bitsmixer/projection/secret';
import type { DocumentCopy, OpenDocument as OpenInApp } from '../mcp/app/messages';
import { bitsMixerDocument, openBitsMixer } from './bitsmixer/document';
import { CopyEmbedded } from './bitsmixer/embedded';
import { refusedFile } from './host';
import {
  DocumentError,
  type NamedNode,
  type NotRun,
  type RunError,
  type RunOutput,
  type ValueWarning,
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
  /** A whole number's width, and whether `text` is its signed reading */
  bits?: number;
  signed?: boolean;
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

/**
 * A secret, whose value a run is given by its name, or that the document keeps encrypted: a Secret
 * node's, or the one that a variable is in an environment
 */
export interface DocumentSecret extends NamedNode {
  name: string;
  form: SecretForm;
  keptInDocument?: true;
  /** Where the variables name it, whether the environment is in use or not; none for a node's */
  environment?: {
    group: string;
    groupName: string;
    id: string;
    name: string;
    variable: string;
    variableName: string;
  };
}

export interface OpenDocument {
  /** By which the app knows what it allowed the document; "" for one that has none */
  readonly id: string;
  inputs: readonly DocumentInput[];
  /** Each node, and each environment that names one: two with one name are one secret */
  secrets: readonly DocumentSecret[];
  /** The values it keeps itself, encrypted with a password: what can be told without it */
  keptSecrets: DocumentSecretsRead | null;
  /** The named ones, and every other by its id */
  outputs: readonly DocumentOutput[];
  /**
   * The secrets' values by their names, as they'd be typed, and the outputs that are given though
   * they're made with one. An agent has neither
   */
  giveSecrets(values: ReadonlyMap<string, string>, shown: readonly DocumentOutput[]): void;
  /** The values it keeps, by the secrets' names. Never for an agent */
  openSecrets(password: string): Promise<OpenedSecrets>;
  /** The secrets these outputs are made from, as the sheets are wired */
  secretsBefore(outputs: readonly DocumentOutput[]): DocumentSecret[];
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
  /**
   * Bytes of the output that ran last, from `offset`, and the value's whole size; null for a value
   * with no bytes of its own (a Words number), an error for one that can't be read
   */
  readWindow(offset: number, length: number): { bytes: Uint8Array; size: number } | RunError | null;
  /**
   * An input's own value as an output, to run and read like one; null where its saved value's text
   * is all of it (a Words number)
   */
  inputValue(input: DocumentInput): DocumentOutput | null;
  /**
   * The SHA-256 of the output that ran last, as hex, by the engine's own digest; null where it has
   * no bytes of its own or can't be read
   */
  digest(): string | null;
  /** Takes back every value given: each input has the document's own again */
  reset(): void;
  /**
   * The nodes that keep a value whose bytes in the document aren't those that were stored: of those
   * the outputs are made from, as the inputs are given now, or of all
   */
  damaged(outputs?: readonly DocumentOutput[]): (NamedNode & { isPicture: boolean })[];
  /** What the values of the last `run` lack though they were given, on the nodes that say it */
  lacks(): ValueWarning[];
  /** Every sheet, node and wire, as the document has them */
  graph(): DocumentGraph;
  /** Lets go of what the program holds of it: the engine's copy, and the files it opened */
  close(): void;
  /**
   * Lets go of its files between two calls of a server, which keeps the rest: the user may move or
   * delete the folders they're in meanwhile. `reopen` opens its own again
   */
  release(): void;
  /**
   * Its file again, at the next call: false when the file no longer holds what was read, its time
   * and size alike or not. It is then closed. Throws a `DocumentError` for a file it can't open
   */
  reopen(): boolean;
}

/** A node as the document has it: its kind, what the app calls it, its name and its settings */
export interface GraphNode {
  id: string;
  kind: string;
  title: string;
  name?: string;
  /** An op's id, and its parameters */
  op?: string;
  params?: Record<string, unknown>;
  /** Whether it's bypassed, and how it repeats: the fields of the edit that sets it */
  bypass?: true;
  repeat?: object;
  /** Everything else the document keeps of it, where that is its value (Words) */
  value?: unknown;
  /** A Check's rules, each with its id */
  rules?: readonly unknown[];
  /** What a Secret's value is typed as; the value itself is never here */
  form?: string;
  keptInDocument?: true;
  /** The chain of the document it uses, and which version */
  chain?: { id: string; version: number };
  /** The group a Variables node shows; `environment` where it shows that one whatever is picked */
  variables?: { group: string; environment?: string };
  x?: number;
  y?: number;
  /** Its size as BinEye will draw it */
  width?: number;
  height?: number;
}

/** A wire, and its sides where it leaves by the bottom or enters by the top */
export interface GraphWire extends WireSides {
  from: { node: string; port: string };
  to: { node: string; port: string };
}

/** A frame of a sheet, and what lies in it now */
export interface GraphFrame extends Rect {
  id: string;
  title?: string;
  colour: string;
  /** The nodes whose centre is inside */
  nodes: string[];
}

export interface DocumentGraph {
  sheets: {
    id: string;
    name: string;
    kind?: string;
    nodes: GraphNode[];
    wires: GraphWire[];
    /** None where the sheet has none */
    frames?: GraphFrame[];
  }[];
  /** The chains the document holds, each once; a Words document has none */
  chains: GraphChain[];
  variables?: GraphVariables;
}

/** The document's variables, which its sheets take by name or from a Variables node */
export interface GraphVariables {
  groups: {
    id: string;
    name: string;
    /** The environment the document uses */
    picked: string;
    variables: { id: string; name: string }[];
    /**
     * `values` by the variables' ids, without one where there is none; null is no text. `secrets`: the
     * names of those that are a secret's
     */
    environments: {
      id: string;
      name: string;
      values?: Record<string, string | null>;
      secrets?: Record<string, string>;
    }[];
  }[];
  /** What this build can't use of them, in words */
  note?: string;
}

/** A port of a chain, and the node inside that stands for it, whose wires say where it goes */
interface GraphPort {
  port: string;
  name: string;
  type: string;
  node: string;
}

/** A chain as its definition has it: its ports, the parameters it shows, its nodes and wires */
export interface GraphChain {
  id: string;
  version: number;
  name: string;
  inputs: GraphPort[];
  outputs: GraphPort[];
  params: { id: string; name: string; targets: { node: string; param: string }[] }[];
  nodes: GraphNode[];
  wires: GraphWire[];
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

/**
 * Throws a `DocumentError` for one that can't be read. `engineId` is what the engine calls it,
 * apart from the other documents a long-lived program keeps open
 */
export function openDocument(path: string, engineId?: string): OpenDocument {
  const full = bineyeHost.absolutePath(path);
  const opened = bineyeHost.openFile(full);
  if ('error' in opened) throw new DocumentError(refusedFile(path, opened));
  const { file, size } = opened;
  try {
    const head = size
      ? new Uint8Array(bineyeHost.readFile(file, 0, DETECT_BYTES))
      : new Uint8Array();
    const kind = detectFileKind(head);
    if (kind === 'bitsmixer') return openBitsMixer(file, full, engineId);
    if (kind === 'unknown' || size > WORDS_MAX)
      throw new DocumentError({ key: 'messages.document.load.notToolDocument' });
    // Read whole: nothing reads the file after
    const text = new TextDecoder().decode(bineyeHost.readFile(file, 0, size));
    bineyeHost.releaseFile(file);
    return openWords(text, () => wordsText(full, path));
  } catch (error) {
    bineyeHost.releaseFile(file);
    throw error;
  }
}

/** A copy the app gave of a document that is open in it; its `entries` by their shared names */
export function openCopy(
  { tool, path = '' }: Pick<OpenInApp, 'tool' | 'path'>,
  { content, entries = {} }: { content: string } & Pick<DocumentCopy, 'entries'>,
  engineId: string,
  /** Without the embedded bytes that aren't where the app has them */
  without = false
): OpenDocument {
  return tool === 'words'
    ? openWords(content, () => content)
    : bitsMixerDocument(content, new CopyEmbedded(entries, path, engineId, without));
}

/** The text a Words document's file holds now, or null for one too large to be one */
function wordsText(full: string, path: string): string | null {
  const opened = bineyeHost.openFile(full);
  if ('error' in opened) throw new DocumentError(refusedFile(path, opened));
  try {
    if (opened.size > WORDS_MAX) return null;
    return new TextDecoder().decode(bineyeHost.readFile(opened.file, 0, opened.size));
  } finally {
    bineyeHost.releaseFile(opened.file);
  }
}
