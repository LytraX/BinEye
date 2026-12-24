/**
 * Replies an agent's client takes whole. A client may cap what a tool gives (one at about 25,000
 * tokens) and save anything larger to a file, so every reply stays within a budget (MCP.md, "A
 * reply's size"): a long value comes as a summary and the way to read the rest, a value the reply
 * has given already is named (`same_as`), and a value that doesn't fit is left out, with what says
 * so
 */
import { wasRun, type Answer } from '../headless/commands/run-result';
import type { DocumentOutput, OpenDocument } from '../headless/document';
import { EngineRefusal } from '../headless/host';
import { idOf, JsonText, type NamedNode, type RunOutput } from '../headless/output';
import { errorSentence } from '../headless/output-text';
import { say } from '../headless/texts';
import { bytesToBase64 } from '../utils/base64';
import { hexToBytes } from '../utils/hex';
import { wholeCharacters } from '../utils/utf8';
import { isTextMedia, mediaOf, PICTURE_TYPES, PNG_MEDIA, type Media } from './media';
import type { ToolContent } from './tool';

/**
 * The most characters of a reply's structured content. Its text block repeats it as JSON, so a
 * reply is about twice this: 60,000 characters, which even hex, the densest a value comes in, keeps
 * near 20,000 tokens
 */
export const REPLY_BUDGET = 30_000;
/** Kept for what says what was left out, before its ids and sheets, which take what room is left */
const LEFT_LEAST = 600;
/** The most ids and sheets that note names */
const LEFT_IDS = 20;
const LEFT_SHEETS = 50;

/** A value given whole up to these, in bytes or in characters; past them, its start */
const BYTES_WHOLE = 2048;
const TEXT_WHOLE = 4096;
const BYTES_START = 64;
const TEXT_START = 1024;
/** The most `preview` may ask for: its hex is under the budget */
export const PREVIEW_MOST = 12 * 1024;
/** The most bytes `read_value` gives in one call: as hex, they are under the budget */
export const WINDOW_MOST = 12 * 1024;

/**
 * The bytes of pictures one reply carries, beside its budget: a client shows a picture as one,
 * scaled to what the model takes, and counts it by its pixels, not by its base64 (MCP.md)
 */
export const IMAGES_MOST = 768 * 1024;
/** What one read of a picture takes */
const PIECE = 1024 * 1024;
/** A smaller value is given each time it comes: a pointer would be no shorter */
const SAME_LEAST = 64;
/** An error's sentence in a reply, at most, and its values where they take no more */
const ERROR_TEXT = 300;

/** How much of each value a reply shows */
export interface Preview {
  bytesWhole: number;
  bytesStart: number;
  textWhole: number;
  textStart: number;
}

/** The preview a call asks for, in bytes; without one, the defaults */
export function previewOf(preview: unknown): Preview {
  if (typeof preview !== 'number')
    return {
      bytesWhole: BYTES_WHOLE,
      bytesStart: BYTES_START,
      textWhole: TEXT_WHOLE,
      textStart: TEXT_START,
    };
  return { bytesWhole: preview, bytesStart: preview, textWhole: preview, textStart: preview };
}

/** What was learnt of a value while the engine had it */
interface Facts {
  sha256?: string;
  /** All its bytes, kept for a picture */
  bytes?: Uint8Array;
}

/** A picture a result may come with */
interface Picture {
  media: Media;
  bytes?: Uint8Array;
}

/**
 * Learns what a reply needs of each value while the engine still has it, once for each port: the
 * hash of one the reply will give in part, by the engine's own SHA-256, and a picture's bytes. A
 * value written into a file is neither. It counts the reply as `Room` will, or less: so every value
 * a reply gives in part has its hash, and one hashed may still be left out
 */
export class ValueFacts {
  private readonly bySource = new Map<string, Facts>();
  /** The values counted, by their `sameKey`: a later one alike is counted as `same_as` it */
  private readonly given = new Map<string, string>();
  /** The starts of values hashed: a later one alike is hashed too, to tell if it's the same */
  private readonly hashed = new Set<string>();
  private used: number;

  constructor(
    private readonly opened: OpenDocument,
    private readonly preview: Preview,
    private readonly images: boolean,
    private readonly writes: (output: DocumentOutput) => boolean = () => false,
    before = 0
  ) {
    this.used = before + LEFT_LEAST + listRoom('outputs');
  }

  /** For `runResult`'s `heard` */
  readonly heard = (output: DocumentOutput, answer: Answer): void => {
    if (!wasRun(answer)) return;
    const { source, type, size = 0, error } = answer;
    const written = this.writes(output);
    const known = source === undefined ? undefined : this.bySource.get(source);
    const facts: Facts = known ?? {};
    const shown = fitValue(printed(answer), answer, facts, this.preview, this.images);
    // A result written into a file is counted by its place alone: the reply gives the file's too
    const value = written ? placeOf(shown.value) : shown.value;
    const fresh = source !== undefined && !known && !error && !written;
    if (fresh && value.cut === true && (type === 'bytes' || type === 'text')) {
      const start = contentOf(value);
      const room = sizeInReply({ ...value, sha256: '0'.repeat(64) }) + 1;
      if (this.hashed.has(start) || this.used + room <= REPLY_BUDGET) {
        const sha256 = this.digest();
        if (sha256) [facts.sha256, value.sha256] = [sha256, sha256];
        this.hashed.add(start);
      }
    }
    if (fresh && shown.picture && PICTURE_TYPES.has(shown.picture.media.type)) {
      const bytes = type === 'image' ? this.png() : size <= IMAGES_MOST ? this.read(size) : null;
      if (bytes) facts.bytes = bytes;
    }
    if (fresh) this.bySource.set(source, facts);
    const key = written ? null : sameKey(value, source);
    const first = key === null ? undefined : this.given.get(key);
    const one = first === undefined ? value : { ...placeOf(value), same_as: first };
    const taken = sizeInReply(one) + 1;
    if (this.used + taken > REPLY_BUDGET) return;
    this.used += taken;
    if (key !== null && first === undefined)
      this.given.set(key, idOf(value as unknown as NamedNode));
  };

  of(answer: RunOutput): Facts {
    return (answer.source !== undefined && this.bySource.get(answer.source)) || {};
  }

  private digest(): string | null {
    try {
      return this.opened.digest();
    } catch (error) {
      if (error instanceof EngineRefusal) return null;
      throw error;
    }
  }

  /** An image as its PNG, where a reply can carry that */
  private png(): Uint8Array | null {
    const start = this.opened.readWindow(0, 1);
    return start && 'size' in start && start.size <= IMAGES_MOST ? this.read(start.size) : null;
  }

  private read(size: number): Uint8Array | null {
    const kept = new Uint8Array(size);
    for (let at = 0; at < size; ) {
      const window = this.opened.readWindow(at, Math.min(PIECE, size - at));
      if (window === null || 'key' in window || !window.bytes.length) return null;
      kept.set(window.bytes.subarray(0, size - at), at);
      at += window.bytes.length;
    }
    return kept;
  }
}

/** An answer's fields that a reply prints */
function printed(answer: RunOutput): RunOutput {
  const { shown: _1, note: _2, page: _3, inPage: _4, whole: _5, ...rest } = answer;
  const { source: _6, formats: _7, ...value } = rest;
  void [_1, _2, _3, _4, _5, _6, _7];
  return value;
}

/** Bytes as UTF-8 text; null where they aren't */
function utf8Of(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The start of a text, never half a character */
function textStart(text: string, length: number): string {
  const end = Math.min(length, text.length);
  const code = text.charCodeAt(end - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? end - 1 : end);
}

/** The first items of a list whose JSON takes at most `room` characters */
function firstOf<T>(items: readonly T[], room: number): T[] {
  const kept: T[] = [];
  for (const item of items) {
    room -= JSON.stringify(item).length + 1;
    if (room < 0) break;
    kept.push(item);
  }
  return kept;
}

const more = (ref: string) =>
  say('mcp.values.more', { output: ref, most: WINDOW_MOST.toLocaleString('en') });

/** What says where a result is and what it is */
const PLACE_KEYS = ['sheet', 'sheetId', 'name', 'id', 'port', 'type', 'size', 'media'] as const;

const placeOf = (value: Record<string, unknown>) =>
  Object.fromEntries(PLACE_KEYS.flatMap(key => (key in value ? [[key, value[key]]] : [])));

/**
 * One result as a reply gives it: whole, or a summary that says how to read the rest. Every kind
 * has one: bytes, text, a record, a list, an Entropy view's blocks, a Diff's patch or ranges, a
 * Check's rows and a Report's page. An error comes with no value
 */
export function fitValue(
  entry: RunOutput,
  answer: RunOutput,
  facts: Facts,
  preview: Preview,
  images: boolean
): { value: Record<string, unknown>; picture?: Picture } {
  if (entry.error) {
    const { sheet, sheetId, name, id, port, type } = entry;
    const place = { sheet, sheetId, name, id, port, type };
    const { key, values } = entry.error;
    const text = errorSentence(entry.error, entry);
    const short = text.length > ERROR_TEXT ? `${textStart(text, ERROR_TEXT)}…` : text;
    return {
      value: {
        ...Object.fromEntries(Object.entries(place).filter(([, one]) => one !== undefined)),
        error: {
          key,
          text: short,
          ...(values && sizeInReply(values) <= ERROR_TEXT ? { values } : {}),
        },
      },
    };
  }
  const value: Record<string, unknown> = { ...entry };
  if (entry.written) return { value };
  const ref = idOf(entry);
  let picture: Picture | undefined;
  const cut = () => {
    value.cut = true;
    if (facts.sha256) value.sha256 = facts.sha256;
    value.more = more(ref);
  };
  if (entry.hex !== undefined) {
    const head = hexToBytes(entry.hex);
    const media = entry.type === 'bytes' ? mediaOf(head, !entry.cut, answer.formats) : undefined;
    if (media) value.media = media;
    // Bytes that are text, or a Text view's, come as their text alone: what an agent reads of them
    const text =
      entry.text ??
      (media && isTextMedia(media)
        ? utf8Of(entry.cut ? head.subarray(0, wholeCharacters(head)) : head)
        : null);
    if (text !== null) {
      delete value.hex;
      value.text = text;
    } else if (entry.hex.length / 2 > preview.bytesWhole || entry.cut) {
      value.hex = entry.hex.slice(0, preview.bytesStart * 2);
      cut();
    }
    if (media && images && media.type.startsWith('image/'))
      picture = { media, ...(facts.bytes ? { bytes: facts.bytes } : {}) };
  }
  if (entry.picture && images)
    picture = { media: PNG_MEDIA, ...(facts.bytes ? { bytes: facts.bytes } : {}) };
  if (typeof value.text === 'string' && (value.text.length > preview.textWhole || entry.cut)) {
    value.text = textStart(value.text, preview.textStart);
    cut();
  }
  if (entry.record instanceof JsonText && entry.record.text.length > preview.textWhole) {
    delete value.record;
    value.text = textStart(entry.record.text, preview.textStart);
    cut();
  }
  if (entry.items && JSON.stringify(entry.items).length > preview.textWhole) {
    const items = firstOf(entry.items, preview.textWhole);
    value.items = items;
    value.cut = true;
    value.more = say('mcp.values.items', { count: items.length, all: entry.items.length });
  }
  const { entropy, diff, check } = entry;
  if (entropy?.mode === 'entropy' && JSON.stringify(entropy.blocks).length > preview.textWhole) {
    const { blocks } = entropy;
    value.entropy = {
      ...entropy,
      blockCount: blocks.length,
      min: blocks.reduce((least, one) => Math.min(least, one), Infinity),
      max: blocks.reduce((most, one) => Math.max(most, one), -Infinity),
      mean: blocks.reduce((sum, one) => sum + one, 0) / blocks.length,
      blocks: firstOf(blocks, preview.textStart),
      cut: true,
    };
    value.more = more(ref);
  }
  if (diff?.mode === 'bytes' && JSON.stringify(diff.ranges).length > preview.textWhole) {
    value.diff = {
      ...diff,
      rangeCount: diff.ranges.length,
      ranges: firstOf(diff.ranges, preview.textStart),
      cut: true,
    };
    value.more = more(ref);
  }
  if (diff?.mode === 'lines' && diff.patch.length > preview.textWhole) {
    value.diff = { ...diff, patch: textStart(diff.patch, preview.textStart), cut: true };
    value.more = more(ref);
  }
  if (check && JSON.stringify(check.rows).length > preview.textWhole) {
    value.check = {
      ...check,
      rowCount: check.rows.length,
      failed: check.rows.filter(({ passed }) => !passed).length,
      // The rows that failed are what a Check is read for
      rows: firstOf(
        [...check.rows].sort((a, b) => Number(a.passed) - Number(b.passed)),
        preview.textStart
      ),
      cut: true,
    };
    value.more = more(ref);
  }
  if (entry.report) {
    const report: Record<string, unknown> = { ...entry.report };
    for (const field of ['markdown', 'html'] as const) {
      const text = report[field];
      if (typeof text === 'string' && text.length > preview.textWhole) {
        report[field] = textStart(text, preview.textStart);
        report.cut = true;
        value.more = say('mcp.values.page');
      }
    }
    value.report = report;
  }
  return { value, ...(picture ? { picture } : {}) };
}

/** A value's JSON as the reply gives it: a record's `JsonText` too, as its own fields */
const replyText = (value: unknown): string => JSON.stringify(value);

/** The characters a value takes in a reply's JSON */
export const sizeInReply = (value: unknown): number => replyText(value).length;

/** What a reply gives of a value, but where it is and how to read the rest */
function contentOf(value: Record<string, unknown>): string {
  const shown = Object.fromEntries(
    Object.entries(value).filter(
      ([key]) => !(PLACE_KEYS as readonly string[]).includes(key) && key !== 'more'
    )
  );
  return `${String(value.type)}:${String(value.size)}:${replyText(shown)}`;
}

/**
 * What makes two results one value: what the reply gives of them is the same, a Text view's text
 * as much as a port's. A value given in part is told by its hash, or, without one, by the port it
 * was read from
 */
export function sameKey(value: Record<string, unknown>, source: string | undefined): string | null {
  const { type, size, error, written, stoppedAt } = value;
  // Results that failed with one sentence, those after one node that failed, are one error
  if (error) return sizeInReply(error) > SAME_LEAST ? `error|${replyText(error)}` : null;
  if (written || stoppedAt) return null;
  // Its facts are the same for another picture of the same size
  if (type === 'image') return source === undefined ? null : `${source}|${contentOf(value)}`;
  if (typeof size !== 'number' || size <= SAME_LEAST) return null;
  if (type !== 'bytes' && type !== 'text' && type !== 'record' && !String(type).startsWith('list'))
    return null;
  const content = contentOf(value);
  if (value.cut && typeof value.sha256 !== 'string')
    return source === undefined ? null : `${source}|${content}`;
  return content;
}

/** What a list takes in a reply besides its items: `"list":[],` */
const listRoom = (list: string) => list.length + 6;

/** What was left out of a list, to say so */
interface LeftOut {
  list: string;
  ref: string;
  sheet?: string;
}

/**
 * Room left in a reply, and what didn't fit. An item that doesn't fit, an error as much as a value,
 * is left out and the next is tried
 */
export class Room {
  private used: number;
  readonly leftOut: LeftOut[] = [];

  constructor(
    base: unknown,
    private readonly budget = REPLY_BUDGET
  ) {
    this.used = sizeInReply(base) + LEFT_LEAST;
  }

  /** What is still free */
  get free(): number {
    return this.budget - this.used;
  }

  /** Counts an item in, where it fits */
  take(item: unknown, size = sizeInReply(item) + 1): boolean {
    if (this.used + size > this.budget) return false;
    this.used += size;
    return true;
  }

  /** The items of a list that fit, in order; `size` is what one takes, for a list given otherwise */
  fill<T>(
    list: string,
    items: readonly T[],
    place: (item: T) => Omit<LeftOut, 'list'>,
    size?: (item: T) => number
  ): T[] {
    this.used += listRoom(list);
    const kept: T[] = [];
    for (const item of items) {
      if (this.take(item, size?.(item))) kept.push(item);
      else this.leave(list, place(item));
    }
    return kept;
  }

  /**
   * As `fill`, each value once: one the reply has given already, earlier in it, says `same_as`
   * with that one's id. Where that one was left out, the next is given in its place. `dress` adds
   * what a value given whole says of its picture, counted with it
   */
  fillOnce(
    list: string,
    items: readonly { value: Record<string, unknown>; key: string | null }[],
    place: (item: Record<string, unknown>) => Omit<LeftOut, 'list'>,
    dress: (value: Record<string, unknown>) => Dressed = value => ({ value })
  ): Record<string, unknown>[] {
    this.used += listRoom(list);
    const given = new Map<string, string>();
    const kept: Record<string, unknown>[] = [];
    for (const { value, key } of items) {
      const first = key === null ? undefined : given.get(key);
      const one: Dressed =
        first === undefined ? dress(value) : { value: { ...placeOf(value), same_as: first } };
      if (!this.take(one.value)) {
        this.leave(list, place(value));
        continue;
      }
      one.given?.();
      kept.push(one.value);
      if (key !== null && first === undefined) given.set(key, idOf(value as unknown as NamedNode));
    }
    return kept;
  }

  /** Leaves an item out */
  leave(list: string, left: Omit<LeftOut, 'list'>): void {
    this.leftOut.push({ list, ...left });
  }

  /**
   * What the reply says of what it left out, or nothing: its ids and sheets, as many as the room
   * left holds
   */
  said(
    key:
      | 'mcp.left.run'
      | 'mcp.left.describe'
      | 'mcp.left.part'
      | 'mcp.left.chain'
      | 'mcp.left.edit',
    extra: Record<string, unknown> = {}
  ): Record<string, unknown> {
    if (!this.leftOut.length && !Object.keys(extra).length) return {};
    const counts: Record<string, number> = {};
    for (const { list } of this.leftOut) counts[list] = (counts[list] ?? 0) + 1;
    const left: Record<string, unknown> = {
      ...counts,
      ...extra,
      text: say(key, {
        count: this.leftOut.length,
        budget: REPLY_BUDGET.toLocaleString('en'),
        ...extra,
      }),
    };
    let size = this.used - LEFT_LEAST + sizeInReply({ left }) + 1;
    const listed = (key: string, all: readonly string[]) => {
      const kept: string[] = [];
      // The list's own key, brackets and comma
      size += key.length + 5;
      for (const one of all) {
        const more = sizeInReply(one) + 1;
        if (size + more > this.budget) break;
        kept.push(one);
        size += more;
      }
      if (kept.length) left[key] = kept;
    };
    listed(
      'ids',
      this.leftOut.slice(0, LEFT_IDS).map(({ ref }) => ref)
    );
    listed(
      'sheets',
      [...new Set(this.leftOut.flatMap(({ sheet }) => sheet ?? []))].slice(0, LEFT_SHEETS)
    );
    return { left };
  }
}

/** A value as a reply gives it, and what to do once it is taken */
interface Dressed {
  value: Record<string, unknown>;
  given?: () => void;
}

/** The pictures of the results a reply gives, in their order, within the bytes a reply carries */
export class Pictures {
  readonly content: ToolContent[] = [];
  private carried = 0;

  /** A value with what it says of its picture; the picture comes once the value is given */
  of(value: Record<string, unknown>, picture: Picture | undefined): Dressed {
    if (!picture) return { value };
    const { media, bytes } = picture;
    const left = (text: string) => ({
      value: { ...value, image: { mimeType: media.type, left: text } },
    });
    if (media.extension === '.svg') return left(say('mcp.images.svg'));
    if (!PICTURE_TYPES.has(media.type)) return left(say('mcp.images.type', { name: media.name }));
    if (!bytes || this.carried + bytes.length > IMAGES_MOST)
      return left(say('mcp.images.large', { most: `${IMAGES_MOST / 1024} KB` }));
    return {
      // The text block is the first content
      value: { ...value, image: { mimeType: media.type, content: this.content.length + 1 } },
      given: () => {
        this.carried += bytes.length;
        this.content.push({ type: 'image', data: bytesToBase64(bytes), mimeType: media.type });
      },
    };
  }
}
