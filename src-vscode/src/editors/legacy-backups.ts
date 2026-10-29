/**
 * The untitled backups that the 1.x extension kept in `workspaceState` (`bineye.untitledBackups`,
 * docs/en/architecture/formats/OTHER_PERSISTED_DATA.md). 2.0 writes none: VS Code's hot exit keeps
 * untitled text. The extension reads the key once at activation and clears it at once; what was
 * read is kept here for that session. No `vscode` import, so this is tested alone.
 */

/** The `workspaceState` key of the 1.x backups */
export const LEGACY_BACKUPS_KEY = 'bineye.untitledBackups';

export class LegacyBackups {
  /** Document URI (`uri.toString()`) → its text, as 1.x stored it */
  private readonly backups = new Map<string, string>();

  /** `stored`: the key's value; anything but an object of strings (no key, junk) holds nothing */
  constructor(stored: unknown) {
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return;
    for (const [key, text] of Object.entries(stored)) {
      if (typeof text === 'string' && text.length > 0) this.backups.set(key, text);
    }
  }

  get size(): number {
    return this.backups.size;
  }

  /**
   * The text to restore into a document that an editor opens: its backup, when it is an untitled
   * document that is empty. Its backup is dropped either way, so it is restored at most once.
   */
  take(key: string, isUntitled: boolean, text: string): string | undefined {
    const backup = this.backups.get(key);
    this.backups.delete(key);
    return isUntitled && text.length === 0 ? backup : undefined;
  }
}
