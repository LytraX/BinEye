/**
 * Replies an agent's client takes whole. A client may cap what a tool gives (one at about 25,000
 * tokens) and save anything larger to a file, so every reply stays within a budget (MCP.md, "A
 * reply's size"): a long value comes as a summary and the way to read the rest, a value the reply
 * has already is named once (`same_as`), and past the budget a reply stops adding values and says
 * what it left out
 */
import { Sha256 } from '../format/bitsmixer/sha256';
import { wasRun, type Answer } from '../headless/commands/run-result';
import type { DocumentOutput, OpenDocument } from '../headless/document';
import { idOf, JsonText, type NamedNode, type RunOutput } from '../headless/output';
import { say } from '../headless/texts';
import { bytesToBase64 } from '../utils/base64';
import { hexToBytes } from '../utils/hex';
import { mediaOf, PICTURE_TYPES, type Media } from './media';
import type { ToolContent } from './tool';

/**
 * The most characters of a reply's structured content. Its text block repeats it as JSON, so a
 * reply is about twice this: 60,000 characters, which even hex, the densest a value comes in, keeps
 * near 20,000 tokens
 */
export const REPLY_BUDGET = 30_000;
/** Kept for what says what was left out */
const LEFT_ROOM = 2_000;

/** A value given whole up to these, in bytes or in characters; past them, its start */
const BYTES_WHOLE = 2048;
const TEXT_WHOLE = 4096;
const BYTES_START = 64;
const TEXT_START = 1024;
/** The most `preview` may ask for: its hex is under the budget */
export const PREVIEW_MOST = 12 * 1024;
/** The most bytes `read_value` gives in one call: as hex, they are under the budget */
export const WINDOW_MOST = 12 * 1024;

/** The bytes of images one reply carries: a client counts a picture by its size, not as text */
export const IMAGES_MOST = 768 * 1024;
/** A value is hashed up to this size; a larger one has no `sha256` */
const HASHED_MOST = 64 * 1024 * 1024;
/** What one read of a value for its hash takes */
const PIECE = 1024 * 1024;
/** A smaller value is given each time it comes: a pointer would be no shorter */
const SAME_LEAST = 64;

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

/**
 * Reads what a reply needs of each value while the engine still has it: the hash of one too long
 * to give whole, and a picture's bytes. A value is read once, whatever shows it
 */
export class ValueFacts {
  private readonly bySource = new Map<string, Facts>();
  private imageBytes = 0;

  constructor(
    private readonly opened: OpenDocument,
    private readonly preview: Preview,
    private readonly images: boolean
  ) {}

  /** For `runResult`'s `heard` */
  readonly heard = (_output: DocumentOutput, answer: Answer): void => {
    if (!wasRun(answer)) return;
    const { source, error, type, size = 0, hex, cut } = answer;
    if (source === undefined || error || this.bySource.has(source)) return;
    const long =
      (type === 'bytes' && (size > this.preview.bytesWhole || cut === true)) ||
      (type === 'text' && size > this.preview.textWhole);
    const picture =
      this.images &&
      type === 'bytes' &&
      hex !== undefined &&
      PICTURE_TYPES.has(mediaOf(hexToBytes(hex), !cut, answer.formats).type) &&
      this.imageBytes + size <= IMAGES_MOST;
    if (!(long && size <= HASHED_MOST) && !picture) return;
    const facts = this.read(size, picture);
    if (facts?.bytes) this.imageBytes += facts.bytes.length;
    this.bySource.set(source, facts ?? {});
  };

  of(answer: RunOutput): Facts {
    return (answer.source !== undefined && this.bySource.get(answer.source)) || {};
  }

  private read(size: number, keep: boolean): Facts | null {
    const hasher = new Sha256();
    const kept = keep ? new Uint8Array(size) : null;
    for (let at = 0; at < size; ) {
      const window = this.opened.readWindow(at, Math.min(PIECE, size - at));
      if (window === null || 'key' in window || !window.bytes.length) return null;
      hasher.update(window.bytes);
      kept?.set(window.bytes.subarray(0, size - at), at);
      at += window.bytes.length;
    }
    return { sha256: hasher.digest(), ...(kept ? { bytes: kept } : {}) };
  }
}

/** The start of a text, never half a character */
function textStart(text: string, length: number): string {
  const end = Math.min(length, text.length);
  const code = text.charCodeAt(end - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? end - 1 : end);
}

const more = (ref: string) =>
  say('mcp.values.more', { output: ref, most: WINDOW_MOST.toLocaleString('en') });

/** One value as a reply gives it: whole, or its start with what says how to read the rest */
export function fitValue(
  entry: RunOutput,
  answer: RunOutput,
  facts: Facts,
  preview: Preview,
  images: boolean
): { value: Record<string, unknown>; picture?: { media: Media; bytes?: Uint8Array } } {
  const value: Record<string, unknown> = { ...entry };
  if (entry.error || entry.written) return { value };
  const ref = idOf(entry);
  let picture: { media: Media; bytes?: Uint8Array } | undefined;
  const cut = () => {
    value.cut = true;
    if (facts.sha256) value.sha256 = facts.sha256;
    value.more = more(ref);
  };
  if (entry.hex !== undefined) {
    const head = hexToBytes(entry.hex);
    const media = entry.type === 'bytes' ? mediaOf(head, !entry.cut, answer.formats) : undefined;
    if (media) value.media = media;
    if (entry.hex.length / 2 > preview.bytesWhole || entry.cut) {
      value.hex = entry.hex.slice(0, preview.bytesStart * 2);
      cut();
    }
    if (media && images && media.type.startsWith('image/')) {
      picture = { media, ...(facts.bytes ? { bytes: facts.bytes } : {}) };
      // An SVG is text an agent reads
      if (media.extension === '.svg' && entry.text === undefined)
        value.text = new TextDecoder().decode(head);
    }
  }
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
    let room = preview.textWhole;
    const items = entry.items.filter(item => (room -= JSON.stringify(item).length + 1) >= 0);
    value.items = items;
    value.cut = true;
    value.more = say('mcp.values.items', { count: items.length, all: entry.items.length });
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
  if (entry.diff?.mode === 'lines' && entry.diff.patch.length > preview.textWhole) {
    value.diff = {
      ...entry.diff,
      patch: textStart(entry.diff.patch, preview.textStart),
      cut: true,
    };
    value.more = say('mcp.values.page');
  }
  return { value, ...(picture ? { picture } : {}) };
}

/** What a reply can say only once: a value of some size, given whole or by its hash */
function sameKey(value: Record<string, unknown>): string | null {
  const { type, size, error, written, stoppedAt } = value;
  if (error || written || stoppedAt || typeof size !== 'number' || size <= SAME_LEAST) return null;
  if (type !== 'bytes' && type !== 'text' && type !== 'record' && !String(type).startsWith('list'))
    return null;
  if (value.cut)
    return typeof value.sha256 === 'string' ? `${String(type)}:${size}:${value.sha256}` : null;
  const shown = value.hex ?? value.text ?? value.items ?? value.record;
  return `${String(type)}:${size}:${shown instanceof JsonText ? shown.text : JSON.stringify(shown)}`;
}

const PLACE_KEYS = ['sheet', 'sheetId', 'name', 'id', 'port', 'type', 'size', 'media'] as const;

/**
 * Each value once: a result that is the same value as another, by the engine's port where it has
 * one, else by its bytes, says `same_as` with that one's id. The one given is the first that has a
 * name, else the first
 */
export function giveOnce(
  values: readonly { value: Record<string, unknown>; source?: string }[]
): Record<string, unknown>[] {
  const groups: number[][] = [];
  const bySource = new Map<string, number[]>();
  const byKey = new Map<string, number[]>();
  values.forEach(({ value, source }, i) => {
    const key = sameKey(value);
    if (key === null) return;
    let group = (source !== undefined && bySource.get(source)) || byKey.get(key);
    if (!group) groups.push((group = []));
    group.push(i);
    if (source !== undefined) bySource.set(source, group);
    byKey.set(key, group);
  });
  const shown = values.map(({ value }) => value);
  for (const group of groups) {
    if (group.length < 2) continue;
    const first = group.find(i => typeof values[i].value.name === 'string') ?? group[0];
    const ref = idOf(values[first].value as unknown as NamedNode);
    for (const i of group) {
      if (i === first) continue;
      const value = values[i].value;
      shown[i] = {
        ...Object.fromEntries(PLACE_KEYS.flatMap(key => (key in value ? [[key, value[key]]] : []))),
        same_as: ref,
      };
    }
  }
  return shown;
}

/** The characters a value takes in a reply's JSON */
export const sizeInReply = (value: unknown): number =>
  JSON.stringify(value, (_key, one: unknown) => (one instanceof JsonText ? one.text : one)).length;

/** Room left in a reply, and what didn't fit */
export class Room {
  private left: number;
  readonly leftOut: { list: string; ref: string; sheet?: string }[] = [];

  constructor(base: unknown, budget = REPLY_BUDGET) {
    this.left = budget - LEFT_ROOM - sizeInReply(base);
  }

  /** The items of a list that fit, in order: once one doesn't, the rest are left out too */
  fill<T>(list: string, items: readonly T[], place: (item: T) => { ref: string; sheet?: string }) {
    const kept: T[] = [];
    for (const item of items) {
      const size = sizeInReply(item) + 1;
      if (this.leftOut.length || size > this.left) this.leftOut.push({ list, ...place(item) });
      else {
        kept.push(item);
        this.left -= size;
      }
    }
    return kept;
  }

  /** What the reply says of what it left out, or nothing */
  said(key: 'mcp.left.run' | 'mcp.left.describe'): Record<string, unknown> {
    if (!this.leftOut.length) return {};
    const counts: Record<string, number> = {};
    for (const { list } of this.leftOut) counts[list] = (counts[list] ?? 0) + 1;
    const sheets = [...new Set(this.leftOut.flatMap(({ sheet }) => sheet ?? []))];
    return {
      left: {
        ...counts,
        ids: this.leftOut.slice(0, 20).map(({ ref }) => ref),
        ...(sheets.length ? { sheets: sheets.slice(0, 50) } : {}),
        text: say(key, {
          count: this.leftOut.length,
          budget: REPLY_BUDGET.toLocaleString('en'),
        }),
      },
    };
  }
}

/** The pictures of a reply, in the order of its results, within the bytes a reply carries */
export function picturesOf(
  values: Record<string, unknown>[],
  pictures: ({ media: Media; bytes?: Uint8Array } | undefined)[]
): ToolContent[] {
  const content: ToolContent[] = [];
  values.forEach((value, i) => {
    const picture = pictures[i];
    if (!picture || 'same_as' in value) return;
    const { media, bytes } = picture;
    if (media.extension === '.svg') return;
    if (!PICTURE_TYPES.has(media.type)) {
      value.image = { mimeType: media.type, left: say('mcp.images.type', { name: media.name }) };
      return;
    }
    if (!bytes) {
      value.image = {
        mimeType: media.type,
        left: say('mcp.images.large', { most: `${IMAGES_MOST / 1024} KB` }),
      };
      return;
    }
    content.push({ type: 'image', data: bytesToBase64(bytes), mimeType: media.type });
    // The text block is the first content
    value.image = { mimeType: media.type, content: content.length };
  });
  return content;
}
