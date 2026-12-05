import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import {
  bindingOffer,
  bindDestination,
  copyDestinations,
  pruneDestinations,
  unbindDestination,
  type SaveBindings,
} from '@shared/tools/bitsmixer/links/save-bindings';
import { writeAtomically } from './files';
import { fileLock, type FileLockOptions } from './library-host';
import { BmHostError } from './channel';

export class SaveDestinations {
  private readonly file: string;
  private readonly lock: ReturnType<typeof fileLock>;
  private corrupt = false;

  constructor(storageDir: string, lockOptions?: FileLockOptions) {
    this.file = path.join(storageDir, 'bitsmixer', 'save-destinations.json');
    this.lock = fileLock(path.join(storageDir, 'bitsmixer', 'save-destination-lock'), lockOptions);
  }

  private async load(): Promise<SaveBindings<string>> {
    let text: string;
    for (let attempt = 0; ; attempt++) {
      try {
        text = await fs.readFile(this.file, 'utf8');
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
        if (attempt === 4)
          throw new BmHostError('save-destinations-unreadable', 'the map could not be read');
        await wait(25);
      }
    }
    try {
      const rows: unknown = JSON.parse(text);
      if (
        !Array.isArray(rows) ||
        !rows.every(
          row =>
            Array.isArray(row) &&
            typeof row[0] === 'string' &&
            row[0].includes(' ') &&
            Array.isArray(row[1]) &&
            row[1].every(
              (item: unknown) =>
                Array.isArray(item) &&
                typeof item[0] === 'string' &&
                typeof item[1] === 'string' &&
                path.isAbsolute(item[1])
            )
        )
      )
        throw new Error('Invalid map');
      const map = new Map(
        (rows as [string, [string, string][]][]).map(([owner, nodes]) => [owner, new Map(nodes)])
      );
      this.corrupt = false;
      return map;
    } catch {
      return this.quarantine();
    }
  }

  private async quarantine(): Promise<SaveBindings<string>> {
    await fs.rename(this.file, `${this.file}.${Date.now()}.corrupt`);
    this.corrupt = true;
    return new Map();
  }

  private change<T>(update: (map: SaveBindings<string>) => T): Promise<T> {
    return this.lock(async stillHeld => {
      const map = await this.load();
      const serialize = () => JSON.stringify([...map].map(([owner, nodes]) => [owner, [...nodes]]));
      const before = serialize();
      const result = update(map);
      const after = serialize();
      if (before !== after) {
        const bytes = Buffer.from(after, 'utf8');
        await writeAtomically(
          this.file,
          bytes.length,
          write => write(0, bytes),
          async () => {
            if (!(await stillHeld())) throw new Error('The save destinations are busy.');
          }
        );
        this.corrupt = false;
      }
      return result;
    });
  }

  async choose(owner: string, node: string, dialog: () => Promise<string | null>) {
    const file = await dialog();
    if (file) await this.change(map => bindDestination(map, owner, node, file));
    return file;
  }

  async get(owner: string, node: string) {
    return (await this.status(owner, node)).target;
  }

  async offer(owner: string, node: string) {
    return (await this.status(owner, node)).offer;
  }

  status(owner: string, node: string) {
    return this.lock(async () => {
      const map = await this.load();
      return {
        target: map.get(owner)?.get(node) ?? null,
        offer: bindingOffer(map, owner, node),
        corrupt: this.corrupt,
      };
    });
  }

  adopt(owner: string, node: string) {
    return this.change(map => {
      const existing = map.get(owner)?.get(node);
      if (existing) return existing;
      const file = bindingOffer(map, owner, node);
      if (file) bindDestination(map, owner, node, file);
      return file;
    });
  }

  forget(owner: string, node: string) {
    return this.change(map => unbindDestination(map, owner, node));
  }

  copy(from: string, to: string) {
    return this.change(map => copyDestinations(map, from, to));
  }

  prune(owner: string, live: readonly string[]) {
    return this.change(map => pruneDestinations(map, owner, live));
  }
}
