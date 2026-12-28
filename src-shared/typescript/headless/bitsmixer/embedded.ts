/** Where the engine reads a document's embedded sources: the document's file, or the app's own */
import type { EmbeddedSourceDoc } from '../../format/bitsmixer/schema';
import { REPORT_IMAGE_MAX } from '../../format/bitsmixer/source-references';
import type { DocumentCopy, EntryPlace } from '../../mcp/app/messages';
import { BmError } from '../../tools/bitsmixer/client/errors';
import { readWhole } from '../../tools/bitsmixer/client/read-whole';
import type { BmInputValue } from '../../tools/bitsmixer/client/types';
import { embeddedValue, patchOfRef } from '../../tools/bitsmixer/projection/embedded-data';
import { crc32 } from '../../utils/crc32';
import { EngineRefusal, engineCommand, refusedFile } from '../host';
import { DocumentError, type RunError } from '../output';
import { headlessClient } from './client';

const TEXTS = 'tools.bitsmixer.document';

export interface Embedded {
  /** The document's own path, which its links start from; empty for one that has none */
  readonly path: string;
  /** The document as the engine and the links' approvals call it */
  readonly doc: string;
  /** An embedded source's value, or why it has none; null for an entry that isn't there */
  value(ref: EmbeddedSourceDoc): BmInputValue | RunError | null;
  /** Whether its entry's bytes aren't what was stored; not of one that can't be read, which says so */
  isDamaged(ref: EmbeddedSourceDoc): boolean;
  release(): void;
  reopen(): boolean;
  close(): void;
}

/** An entry as its container lists it */
export interface StoredEntry {
  name: string;
  /** Its bytes in the container */
  size: number;
  /** Theirs, not the value's: an entry may be masked */
  crc: number;
}

const markOf = ({ size, crc }: StoredEntry) => `${size}/${crc}`;

interface Container {
  manifest: string;
  entries: Map<string, StoredEntry>;
  /** The manifest and each entry's name, size and CRC: what the document holds */
  contents: string;
}

function openContainer(file: string, doc: string): Container {
  try {
    const reply = engineCommand({ cmd: 'docOpen', doc, file });
    const entries = (reply.entries ?? []) as StoredEntry[];
    const manifest = String(reply.manifest);
    return {
      manifest,
      entries: new Map(entries.map(entry => [entry.name, entry])),
      contents: JSON.stringify([manifest, entries.map(({ name, size, crc }) => [name, size, crc])]),
    };
  } catch (error) {
    if (error instanceof EngineRefusal && error.error.code === 'document')
      throw new DocumentError({ key: `${TEXTS}.container.${String(error.error.reason)}` });
    throw error;
  }
}

/** A value whole, for a chain; null when it can't be read */
export type ValueBytes = Uint8Array | 'damaged' | null;

/**
 * An embedded source's bytes, whole, from the container open under `doc`. The engine reads an entry
 * whatever its CRC says, so that a run shows what is there: here a damaged one is told, for its
 * bytes go where no CRC tells it any more. An edited value isn't the one that was stored
 */
export async function entryBytes(
  ref: EmbeddedSourceDoc,
  doc: string,
  entry: StoredEntry | undefined
): Promise<ValueBytes> {
  if (!entry) return null;
  const { name, size, crc } = entry;
  if (size <= REPORT_IMAGE_MAX && !patchOfRef(ref).length) {
    const stored = await valueBytes({ entry: { doc, name, mask: null } }, size);
    if (!stored) return null;
    if (crc32(stored) !== crc) return 'damaged';
  }
  return valueBytes(embeddedValue(ref, doc), ref.size);
}

async function valueBytes(value: BmInputValue, size: number): Promise<Uint8Array | null> {
  try {
    return await readWhole(headlessClient(), value, size);
  } catch (error) {
    if (error instanceof BmError) return null;
    throw error;
  }
}

/** A check of a long entry reads this much at once, and the script's deadline can stop it after */
const CHECK_STEP = 64 << 20;

/** What is known of the entries of one container, each read once */
class EntryChecks {
  private readonly found = new Map<string, boolean>();

  isDamaged(doc: string, entry: string): boolean {
    const isDamaged = this.found.get(entry) ?? this.check(doc, entry);
    this.found.set(entry, isDamaged);
    return isDamaged;
  }

  private check(doc: string, entry: string): boolean {
    const cmd = { cmd: 'docCheck', doc, entry, step: CHECK_STEP };
    try {
      let reply = engineCommand(cmd);
      while (reply.more === true) reply = engineCommand({ ...cmd, at: reply.at, crc: reply.crc });
      return reply.damaged === true;
    } catch (error) {
      if (error instanceof EngineRefusal) return false;
      throw error;
    }
  }
}

/** Lets go of a container's file, whatever the engine answers */
function letGo(doc: string, file: string): void {
  try {
    engineCommand({ cmd: 'docClose', doc, keep: true });
  } finally {
    bineyeHost.releaseFile(file);
  }
}

/** A document's file, which the host has open */
export class FileEmbedded implements Embedded {
  private file: string | null;
  private readonly container: Container;
  private readonly checks = new EntryChecks();

  constructor(
    file: string,
    readonly path: string,
    readonly doc: string
  ) {
    this.container = openContainer(file, doc);
    this.file = file;
  }

  get manifest(): string {
    return this.container.manifest;
  }

  value(ref: EmbeddedSourceDoc): BmInputValue | null {
    return this.container.entries.has(ref.entry) ? embeddedValue(ref, this.doc) : null;
  }

  isDamaged({ entry }: EmbeddedSourceDoc): boolean {
    return this.container.entries.has(entry) && this.checks.isDamaged(this.doc, entry);
  }

  /**
   * Its file again, under the engine's id it had, so the values worked out from its entries are
   * the cache's still. That holds only while the manifest and every entry's size and CRC are the
   * ones read first: a file's time and size can stay the same through an edit
   */
  reopen(): boolean {
    if (this.file !== null) return true;
    const opened = bineyeHost.openFile(this.path);
    if ('error' in opened) throw new DocumentError(refusedFile(this.path, opened));
    let read: Container;
    try {
      read = openContainer(opened.file, this.doc);
    } catch (error) {
      bineyeHost.releaseFile(opened.file);
      throw error;
    }
    this.file = opened.file;
    if (read.contents === this.container.contents) return true;
    this.close();
    return false;
  }

  release(): void {
    const { file } = this;
    if (file === null) return;
    this.file = null;
    letGo(this.doc, file);
  }

  close(): void {
    // Let go of first: the engine forgets an open document's id but keeps its file open for the
    // values worked out from its entries, and nothing could close it after
    try {
      this.release();
    } finally {
      engineCommand({ cmd: 'docClose', doc: this.doc });
    }
  }
}

/** A file of the app's isn't what the copy says any more: the app wrote since, and is asked anew */
export class CopyOutdated extends Error {
  constructor() {
    super('a file of the open document is not what its copy says');
  }
}

interface OpenContainer {
  /** As the engine calls it */
  doc: string;
  /** Null while it isn't open */
  file: string | null;
  entries: ReadonlyMap<string, StoredEntry>;
}

/**
 * The containers the app has the document's entries in, read where they are: nothing of them is
 * copied. The app may write beside: a container only grows, and one it replaces stays whole for
 * whoever has it open. All are opened at once, so what the call reads later is there
 */
export class CopyEmbedded implements Embedded {
  /** By its shared name */
  private readonly containers = new Map<string, OpenContainer>();
  /** What each entry read first was: the engine keeps values by its name */
  private readonly read = new Map<string, string>();
  private readonly files = new Map<string, string>();
  /** The containers and files that aren't there, or are others now */
  private readonly lost = new Set<string>();

  private readonly places: ReadonlyMap<string, EntryPlace>;
  private readonly checks = new EntryChecks();

  constructor(
    entries: NonNullable<DocumentCopy['entries']>,
    readonly path: string,
    readonly doc: string,
    /** What can't be read is left out, and said where its value is asked for */
    private readonly without = false
  ) {
    this.places = new Map(Object.entries(entries));
    this.reopen();
  }

  value(ref: EmbeddedSourceDoc): BmInputValue | RunError | null {
    const place = this.places.get(ref.entry);
    if (!place) return null;
    if (!('hex' in place) && this.lost.has('container' in place ? place.container : place.file))
      return { key: 'mcp.app.bytesLost' };
    if ('container' in place) {
      const container = this.containers.get(place.container);
      return container ? embeddedValue(ref, container.doc) : null;
    }
    if ('hex' in place) return { hex: place.hex };
    const file = this.files.get(place.file);
    if (file === undefined) return null;
    const patch = patchOfRef(ref);
    return patch.length ? { file, patch } : { file };
  }

  isDamaged({ entry }: EmbeddedSourceDoc): boolean {
    const place = this.places.get(entry);
    if (!place || !('container' in place) || this.lost.has(place.container)) return false;
    const container = this.containers.get(place.container);
    return !!container && this.checks.isDamaged(container.doc, entry);
  }

  bytes(ref: EmbeddedSourceDoc): Promise<ValueBytes> {
    const value = this.value(ref);
    if (!value || 'key' in value) return Promise.resolve(null);
    const place = this.places.get(ref.entry);
    const container =
      place && 'container' in place ? this.containers.get(place.container) : undefined;
    return container
      ? entryBytes(ref, container.doc, container.entries.get(ref.entry))
      : valueBytes(value, ref.size);
  }

  reopen(): boolean {
    // Its files may be back where they were
    if (this.lost.size) {
      this.close();
      return false;
    }
    const needed = new Map<string, string[]>();
    for (const [entry, place] of this.places) {
      if ('container' in place)
        needed.set(place.container, [...(needed.get(place.container) ?? []), entry]);
      else if ('file' in place && !this.files.has(place.file) && !this.lost.has(place.file)) {
        const file = this.open(place.file, true);
        if (file !== null) this.files.set(place.file, file);
      }
    }
    for (const [name, entries] of needed) {
      const known = this.containers.get(name) ?? {
        doc: `${this.doc}-${this.containers.size + 1}`,
        file: null,
        entries: new Map(),
      };
      if (known.file !== null) continue;
      const file = this.open(name, false);
      if (file === null) continue;
      let read: Container;
      try {
        read = openContainer(file, known.doc);
      } catch (error) {
        bineyeHost.releaseFile(file);
        if (error instanceof DocumentError) {
          this.lose(name);
          continue;
        }
        this.release();
        throw error;
      }
      known.file = file;
      known.entries = read.entries;
      this.containers.set(name, known);
      for (const entry of entries) {
        const stored = read.entries.get(entry);
        const now = stored && markOf(stored);
        const place = this.places.get(entry);
        const mark = place && 'container' in place ? place.mark : undefined;
        const was = this.read.get(entry) ?? mark ?? now;
        if (now === undefined || now !== was) this.lose(name);
        else this.read.set(entry, now);
      }
    }
    return true;
  }

  private open(name: string, releasable: boolean): string | null {
    const opened = bineyeHost.openShared(name, releasable);
    if ('file' in opened) return opened.file;
    this.lose(name);
    return null;
  }

  private lose(name: string): void {
    this.lost.add(name);
    if (this.without) return;
    this.release();
    throw new CopyOutdated();
  }

  release(): void {
    for (const file of this.files.values()) bineyeHost.releaseFile(file);
    this.files.clear();
    for (const container of this.containers.values()) {
      const { doc, file } = container;
      if (file === null) continue;
      container.file = null;
      letGo(doc, file);
    }
  }

  close(): void {
    try {
      this.release();
    } finally {
      for (const { doc } of this.containers.values()) engineCommand({ cmd: 'docClose', doc });
    }
  }
}
