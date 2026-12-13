export class ShortcutManager {
  private shortcuts: Map<string, { shortcut: string[]; callback: () => void; namespace: string }>;
  private exact = new Map<
    string,
    { callback: () => void; when: (event: KeyboardEvent) => boolean }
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

  registerKey(
    shortcut: string[],
    callback: () => void,
    when: (event: KeyboardEvent) => boolean
  ): () => void {
    const key = shortcut.join('+');
    const entry = { callback, when };
    this.exact.set(key, entry);
    // The key can be another tool's by now
    return () => {
      if (this.exact.get(key) === entry) this.exact.delete(key);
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

    const exact = this.exact.get(keys.join('+'));
    if (exact?.when(e)) {
      e.preventDefault();
      exact.callback();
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
