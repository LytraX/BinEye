/**
 * A JSON file of the extension's in its global storage that several windows change: it's read again
 * for each use, and changed under a lock file, so no window writes over what another one wrote.
 */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { BmHostError } from './channel';
import { writeAtomically } from './files';
import { fileLock, type FileLockOptions } from './library-host';

export interface LockedForm<T> {
  empty(): T;
  /** What the parsed JSON says; it throws for anything else */
  read(parsed: unknown): T;
  write(value: T): unknown;
}

export class LockedFile<T> {
  private readonly file: string;
  private readonly lock: ReturnType<typeof fileLock>;
  private corrupt = false;

  constructor(
    folder: string,
    name: string,
    lockFolder: string,
    private readonly form: LockedForm<T>,
    lockOptions?: FileLockOptions
  ) {
    this.file = path.join(folder, name);
    this.lock = fileLock(path.join(folder, lockFolder), lockOptions);
  }

  /** The file had something else in it when it was last read, and was put aside */
  get isCorrupt(): boolean {
    return this.corrupt;
  }

  private async load(): Promise<T> {
    let text: string;
    for (let attempt = 0; ; attempt++) {
      try {
        text = await fs.readFile(this.file, 'utf8');
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return this.form.empty();
        if (attempt === 4)
          throw new BmHostError('save-destinations-unreadable', 'the map could not be read');
        await wait(25);
      }
    }
    try {
      const value = this.form.read(JSON.parse(text));
      this.corrupt = false;
      return value;
    } catch {
      await fs.rename(this.file, `${this.file}.${Date.now()}.corrupt`);
      this.corrupt = true;
      return this.form.empty();
    }
  }

  use<R>(read: (value: T) => R): Promise<R> {
    return this.lock(async () => read(await this.load()));
  }

  change<R>(update: (value: T) => R): Promise<R> {
    return this.lock(async stillHeld => {
      const value = await this.load();
      const serialize = () => JSON.stringify(this.form.write(value));
      const before = serialize();
      const result = update(value);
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
}
