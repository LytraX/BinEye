/**
 * What a document may take its secrets from on this computer: its `.env` file, and the secrets kept
 * in VS Code that it may use, by their ids. Never a name or a value. The owner is the save
 * destinations' one, the document's id and its file. It's a file beside theirs: an extension from
 * before takes a list of ids in that map for damage, and puts all destinations aside.
 */
import * as path from 'node:path';
import { isBmDocId } from '@shared/tools/bitsmixer/vscode/protocol';
import { isPlainObject } from '@shared/utils/object';
import type { FileLockOptions } from './library-host';
import { LockedFile, type LockedForm } from './locked-file';

interface Choice {
  /** The `.env` file's full path */
  file?: string;
  /** Ids of secrets */
  secrets?: readonly string[];
}

const isChoice = (value: unknown): value is Choice =>
  isPlainObject(value) &&
  (value.file === undefined || (typeof value.file === 'string' && path.isAbsolute(value.file))) &&
  (value.secrets === undefined || (Array.isArray(value.secrets) && value.secrets.every(isBmDocId)));

const FORM: LockedForm<Map<string, Choice>> = {
  empty: () => new Map(),
  read: parsed => {
    const entries = isPlainObject(parsed) ? Object.entries(parsed) : [['', null] as const];
    const isGood = ([owner, choice]: readonly [string, unknown]) =>
      owner.includes(' ') && isChoice(choice);
    if (!entries.every(isGood)) throw new Error('Invalid choices');
    return new Map(entries as [string, Choice][]);
  },
  write: choices => Object.fromEntries(choices),
};

export class SecretChoices {
  private readonly choices: LockedFile<Map<string, Choice>>;

  constructor(storageDir: string, lockOptions?: FileLockOptions) {
    this.choices = new LockedFile(
      path.join(storageDir, 'bitsmixer'),
      'secret-choices.json',
      'secret-choices-lock',
      FORM,
      lockOptions
    );
  }

  private edit(owner: string, change: (choice: Choice) => Choice): Promise<void> {
    return this.choices.change(all => {
      const { file, secrets } = change(all.get(owner) ?? {});
      if (file === undefined && !secrets?.length) all.delete(owner);
      else
        all.set(owner, {
          ...(file !== undefined && { file }),
          ...(secrets?.length && { secrets }),
        });
    });
  }

  file(owner: string): Promise<string | null> {
    return this.choices.use(all => all.get(owner)?.file ?? null);
  }

  setFile(owner: string, file: string | null): Promise<void> {
    return this.edit(owner, ({ secrets }) => ({ secrets, ...(file !== null && { file }) }));
  }

  secrets(owner: string): Promise<readonly string[]> {
    return this.choices.use(all => all.get(owner)?.secrets ?? []);
  }

  allow(owner: string, id: string, isAllowed: boolean): Promise<void> {
    return this.edit(owner, ({ file, secrets = [] }) => {
      const others = secrets.filter(one => one !== id);
      return { file, secrets: isAllowed ? [...others, id] : others };
    });
  }

  /** Save As: what the document has goes along, in the place of what the file saved over had */
  copy(from: string, to: string): Promise<void> {
    if (from === to) return Promise.resolve();
    return this.choices.change(all => {
      const choice = all.get(from);
      if (choice) all.set(to, choice);
      else all.delete(to);
    });
  }

  /** An open: `isUseless` are the ids of secrets whose names the document doesn't have any more */
  prune(owner: string, isUseless: (id: string) => boolean): Promise<void> {
    return this.edit(owner, ({ file, secrets = [] }) => ({
      file,
      secrets: secrets.filter(id => !isUseless(id)),
    }));
  }

  /** The document has no Secret any more */
  forget(owner: string): Promise<void> {
    return this.edit(owner, () => ({}));
  }
}
