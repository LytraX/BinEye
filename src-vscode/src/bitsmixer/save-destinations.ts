import * as path from 'node:path';
import { isPinsValue } from '@shared/domain/pin-entry';
import {
  bindingOffer,
  bindDestination,
  copyDestinations,
  isFolderKey,
  isPinsKey,
  pinsOf,
  pruneDestinations,
  setPins,
  unbindDestination,
  type SaveBindings,
} from '@shared/tools/bitsmixer/links/save-bindings';
import type { FileLockOptions } from './library-host';
import { LockedFile, type LockedForm } from './locked-file';

const isEntry = (item: unknown): item is [string, string] =>
  Array.isArray(item) &&
  typeof item[0] === 'string' &&
  typeof item[1] === 'string' &&
  // A destination's file, or a sheet's sidebar pins
  (isPinsKey(item[0]) ? isPinsValue(item[1]) : path.isAbsolute(item[1]));

const isRow = (row: unknown): row is [string, [string, string][]] =>
  Array.isArray(row) &&
  typeof row[0] === 'string' &&
  row[0].includes(' ') &&
  Array.isArray(row[1]) &&
  row[1].every(isEntry);

const FORM: LockedForm<SaveBindings<string>> = {
  empty: () => new Map(),
  read: rows => {
    if (!Array.isArray(rows) || !rows.every(isRow)) throw new Error('Invalid map');
    return new Map(rows.map(([owner, nodes]) => [owner, new Map(nodes)]));
  },
  write: map => [...map].map(([owner, nodes]) => [owner, [...nodes]]),
};

export class SaveDestinations {
  private readonly map: LockedFile<SaveBindings<string>>;

  constructor(storageDir: string, lockOptions?: FileLockOptions) {
    this.map = new LockedFile(
      path.join(storageDir, 'bitsmixer'),
      'save-destinations.json',
      'save-destination-lock',
      FORM,
      lockOptions
    );
  }

  private change<T>(update: (map: SaveBindings<string>) => T): Promise<T> {
    return this.map.change(update);
  }

  async choose(owner: string, node: string, dialog: () => Promise<string | null>) {
    // A sheet's pins share the map: never a node's destination
    if (isPinsKey(node)) return null;
    const file = await dialog();
    if (file) await this.change(map => bindDestination(map, owner, node, file));
    return file;
  }

  async get(owner: string, node: string) {
    return (await this.status(owner, node)).target;
  }

  /** Whether a node of the document writes to this file, or into this folder */
  holds(owner: string, target: string, folder: boolean) {
    return this.map.use(map =>
      [...(map.get(owner) ?? [])].some(
        ([key, value]) => !isPinsKey(key) && value === target && isFolderKey(key) === folder
      )
    );
  }

  async offer(owner: string, node: string) {
    return (await this.status(owner, node)).offer;
  }

  status(owner: string, node: string) {
    return this.map.use(map => ({
      target: isPinsKey(node) ? null : (map.get(owner)?.get(node) ?? null),
      offer: bindingOffer(map, owner, node),
      corrupt: this.map.isCorrupt,
    }));
  }

  adopt(owner: string, node: string) {
    return this.change(map => {
      if (isPinsKey(node)) return null;
      const existing = map.get(owner)?.get(node);
      if (existing) return existing;
      const file = bindingOffer(map, owner, node);
      if (file) bindDestination(map, owner, node, file);
      return file;
    });
  }

  forget(owner: string, node: string) {
    return this.change(map => {
      if (!isPinsKey(node)) unbindDestination(map, owner, node);
    });
  }

  copy(from: string, to: string) {
    return this.change(map => copyDestinations(map, from, to));
  }

  prune(owner: string, live: readonly string[], pins?: Readonly<Record<string, string[]>>) {
    return this.change(map => pruneDestinations(map, owner, live, pins));
  }

  /** A sheet's sidebar pins (the second kind of entry in the map) */
  pins(owner: string, sheet: string) {
    return this.map.use(map => pinsOf(map, owner, sheet));
  }

  setPins(owner: string, sheet: string, pins: readonly string[]) {
    return this.change(map => setPins(map, owner, sheet, pins));
  }

  /** The pins of several sheets in one change (a Save As's, checked by `savePins`) */
  setSheetPins(owner: string, bySheet: Readonly<Record<string, readonly string[]>>) {
    const entries = Object.entries(bySheet);
    if (!entries.length) return Promise.resolve();
    return this.change(map => {
      for (const [sheet, pins] of entries) setPins(map, owner, sheet, pins);
    });
  }
}
