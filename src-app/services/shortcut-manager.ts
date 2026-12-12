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
    this.exact.set(key, { callback, when });
    return () => this.exact.delete(key);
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

  /** The keys of an event in a shortcut's order; null for a modifier on its own */
  private keysOf(e: KeyboardEvent): string[] | null {
    const keys: string[] = [];

    if (e.ctrlKey || e.metaKey) keys.push('ctrl');
    if (e.altKey) keys.push('alt');
    if (e.shiftKey) keys.push('shift');

    if (e.key && !['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) {
      keys.push(e.key.toLowerCase());
    }

    return keys.length === 0 || keys[keys.length - 1] === keys[0] ? null : keys;
  }

  /**
   * Runs the shortcut registered with `registerKey` for the event, if there's one: the keys that
   * work in every window the app draws into, where the page's menus' shortcuts don't
   */
  handleRegisteredKey(e: KeyboardEvent): boolean {
    const exact = this.exact.get(this.keysOf(e)?.join('+') ?? '');
    if (!exact?.when(e)) return false;
    e.preventDefault();
    exact.callback();
    this.sequenceBuffer = [];
    return true;
  }

  handleKeyDown(e: KeyboardEvent): void {
    const keys = this.keysOf(e);
    if (!keys || this.handleRegisteredKey(e)) return;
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
