import { isShortcut, type ShortcutId } from '@shared/shortcuts/shortcuts';

export class ShortcutManager {
  private shortcuts: Map<string, { shortcut: string[]; callback: () => void; namespace: string }>;
  private listed = new Map<
    ShortcutId,
    { callback: () => void; when: (event: KeyboardEvent) => boolean; onMac: boolean }
  >();
  private sequenceBuffer: string[];
  private sequenceTimeout: number | null;

  constructor() {
    this.shortcuts = new Map();
    this.sequenceBuffer = [];
    this.sequenceTimeout = null;
  }

  register(shortcut: string[], callback: () => void, namespace = 'global'): void {
    const key = shortcut.join('+').toLowerCase();
    this.shortcuts.set(key, { shortcut, callback, namespace });
  }

  /** A shortcut of the app's list, by its id; `when` says whether a press of it counts */
  registerListed(
    id: ShortcutId,
    callback: () => void,
    when: (event: KeyboardEvent) => boolean,
    onMac = false
  ): () => void {
    const entry = { callback, when, onMac };
    this.listed.set(id, entry);
    // It can be another tool's by now
    return () => {
      if (this.listed.get(id) === entry) this.listed.delete(id);
    };
  }

  unregister(shortcut: string[], namespace = 'global'): void {
    const key = shortcut.join('+').toLowerCase();
    const entry = this.shortcuts.get(key);
    if (entry && entry.namespace === namespace) {
      this.shortcuts.delete(key);
    }
  }

  clear(namespace?: string): void {
    if (namespace) {
      for (const [key, value] of this.shortcuts) {
        if (value.namespace === namespace) {
          this.shortcuts.delete(key);
        }
      }
    } else {
      this.shortcuts.clear();
    }
  }

  handleKeyDown(e: KeyboardEvent): void {
    const keys: string[] = [];

    if (e.ctrlKey || e.metaKey) keys.push('ctrl');
    if (e.altKey) keys.push('alt');
    if (e.shiftKey) keys.push('shift');

    if (e.key && !['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) {
      keys.push(e.key.toLowerCase());
    }

    if (keys.length === 0 || keys[keys.length - 1] === keys[0]) return;

    for (const [id, { callback, when, onMac }] of this.listed) {
      if (!isShortcut(e, id, onMac) || !when(e)) continue;
      e.preventDefault();
      callback();
      this.sequenceBuffer = [];
      return;
    }
    this.sequenceBuffer.push(...keys);

    if (this.sequenceTimeout) clearTimeout(this.sequenceTimeout);
    this.sequenceTimeout = window.setTimeout(() => {
      this.sequenceBuffer = [];
    }, 1000);

    for (const [, { shortcut, callback }] of this.shortcuts) {
      if (this.matchesShortcut(shortcut)) {
        e.preventDefault();
        callback();
        this.sequenceBuffer = [];
        return;
      }
    }
  }

  private matchesShortcut(shortcut: string[]): boolean {
    const normalized = shortcut.map(k => k.toLowerCase());

    if (this.sequenceBuffer.length < normalized.length) return false;

    const recent = this.sequenceBuffer.slice(-normalized.length);
    return recent.every((key, i) => key === normalized[i]);
  }
}

export const shortcutManager = new ShortcutManager();
