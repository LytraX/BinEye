import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  bindingOffer,
  bindDestination,
  copyDestinations,
  pruneDestinations,
  unbindDestination,
  type SaveBindings,
} from '@shared/tools/bitsmixer/links/save-bindings';
import { writeAtomically } from './files';
import { fileLock } from './library-host';

export class SaveDestinations {
  private readonly file: string;
  private readonly lock: ReturnType<typeof fileLock>;

  constructor(storageDir: string) {
    this.file = path.join(storageDir, 'bitsmixer', 'save-destinations.json');
    this.lock = fileLock(path.join(storageDir, 'bitsmixer', 'save-destination-lock'));
  }

  private async load(): Promise<SaveBindings<string>> {
    try {
      const text = await fs.readFile(this.file, 'utf8');
      const rows = JSON.parse(text) as [string, [string, string][]][];
      return new Map(rows.map(([owner, nodes]) => [owner, new Map(nodes)]));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      throw error;
    }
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
    return (await this.load()).get(owner)?.get(node) ?? null;
  }

  async offer(owner: string, node: string) {
    return bindingOffer(await this.load(), owner, node);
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
