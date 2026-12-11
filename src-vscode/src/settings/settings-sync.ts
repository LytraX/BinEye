/**
 * The app's settings in VS Code (docs/en/architecture/SETTINGS.md, "VS Code"), kept in step with
 * every open BinEye webview. No `vscode` import: VS Code's configuration and `globalState` come as
 * small interfaces (`settings-vscode.ts` gives the real ones), so the model test drives this with
 * fakes.
 *
 * - A webview gets the current values in its HTML (`snapshot()`).
 * - A change the page posts is written: a setting with `update(..., Global)`, only when it
 *   differs from its current value (counting the writes still in flight); app state in
 *   `globalState`, then sent to every webview (the sender too: its view may have taken an older
 *   change since).
 * - A change of the configuration (the user's, or one of these writes) is sent to every webview;
 *   a page applies it without posting it back, so a write never loops.
 * - The migration: a key's values from a webview's `localStorage`, written once per key.
 */
import {
  isSettingsMigrateMessage,
  isSettingsReadyMessage,
  isSettingsUpdateMessage,
  isValidSettingValue,
  VSCODE_SETTING_NAMES,
  withLeaf,
  type SettingsChangedMessage,
  type SettingsSnapshot,
  type VsCodeSettingName,
} from '@shared/settings/vscode-settings';

/** VS Code's configuration for the settings, by name under `bineye.` */
export interface ConfigurationApi {
  /** The current value: the user's, or the default */
  get(name: VsCodeSettingName): unknown;
  /** The user's own value (in the user's `settings.json`), undefined when unset */
  userValue(name: VsCodeSettingName): unknown;
  /** Write the user's value (`ConfigurationTarget.Global`) */
  update(name: VsCodeSettingName, value: unknown): PromiseLike<void>;
}

/** The extension's `globalState` */
export interface MementoApi {
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** App state by the app's storage key (the picker's width, the last tool): not settings */
export const APP_STATE_KEY = 'bineye.appState';
/** The storage keys whose webview `localStorage` values were moved */
export const MIGRATED_KEY = 'bineye.settings.migrated';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export interface SettingsPage {
  /** A message from the page: true when it was a settings message (handled here) */
  receive(message: unknown): boolean;
  dispose(): void;
}

export class SettingsSync {
  private readonly pages = new Set<(message: SettingsChangedMessage) => void>();
  /** The writes in flight, by setting: the value each will leave */
  private readonly pending = new Map<VsCodeSettingName, { value: unknown }>();
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly config: ConfigurationApi,
    private readonly memento: MementoApi,
    private readonly log: (message: string) => void = () => undefined
  ) {}

  private appState(): Record<string, unknown> {
    const v = this.memento.get(APP_STATE_KEY);
    return isObject(v) ? v : {};
  }

  private migrated(): string[] {
    const v = this.memento.get(MIGRATED_KEY);
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
  }

  private userSet(): VsCodeSettingName[] {
    return VSCODE_SETTING_NAMES.filter(name => this.config.userValue(name) !== undefined);
  }

  /** What a webview starts with, in its HTML */
  snapshot(): SettingsSnapshot {
    return {
      config: this.pendingValues(),
      state: this.appState(),
      migrated: this.migrated(),
      userSet: this.userSet(),
    };
  }

  /**
   * The configuration changed (`onDidChangeConfiguration` for `bineye`): every page is told. The
   * values sent are the ones the writes in flight will leave: one of them done while a later one
   * waits would otherwise show its value for a moment, a switch flicking back and on again.
   */
  configurationChanged(): void {
    this.broadcast({
      type: 'bineye.settings.changed',
      config: this.pendingValues(),
      userSet: this.userSet(),
    });
  }

  /** A webview's settings messages; `post` sends to it */
  attach(post: (message: SettingsChangedMessage) => void): SettingsPage {
    this.pages.add(post);
    return {
      receive: message => this.receive(post, message),
      dispose: () => void this.pages.delete(post),
    };
  }

  private broadcast(message: SettingsChangedMessage) {
    for (const post of this.pages) post(message);
  }

  /** The value a setting has once the writes in flight are done */
  private current(name: VsCodeSettingName): unknown {
    const p = this.pending.get(name);
    return p ? p.value : this.config.get(name);
  }

  /** Write a setting, after the writes before it; never a value equal to its current one */
  private write(name: VsCodeSettingName, value: unknown): void {
    if (!isValidSettingValue(name, value)) {
      this.log(`settings: ${name} refused: ${JSON.stringify(value)}`);
      return;
    }
    if (same(this.current(name), value)) return;
    const entry = { value };
    this.pending.set(name, entry);
    this.writes = this.writes
      // Again now: the writes before it are done, and the user may have set the same value
      .then(() =>
        same(this.config.get(name), value) ? undefined : this.config.update(name, value)
      )
      .then(
        () => undefined,
        (error: unknown) => this.log(`settings: writing ${name} failed: ${String(error)}`)
      )
      .then(() => {
        if (this.pending.get(name) !== entry) return;
        this.pending.delete(name);
        // What VS Code uses now: the value written, or another one when the write failed or a
        // workspace overrides it. The pages were told the pending value; they get the real one.
        this.broadcast({
          type: 'bineye.settings.changed',
          config: this.pendingValues(),
          userSet: this.userSet(),
        });
      });
  }

  /** Every setting's value once the writes in flight are done */
  private pendingValues(): SettingsSnapshot['config'] {
    return Object.fromEntries(VSCODE_SETTING_NAMES.map(name => [name, this.current(name)]));
  }

  /** Every write asked so far done (or failed) */
  settled(): Promise<void> {
    return this.writes;
  }

  private setState(key: string, value: unknown): void {
    const state = { ...this.appState(), [key]: value };
    if (value === undefined) delete state[key];
    void this.memento.update(APP_STATE_KEY, state);
  }

  private receive(post: (message: SettingsChangedMessage) => void, message: unknown): boolean {
    if (isSettingsReadyMessage(message)) {
      post({ type: 'bineye.settings.changed', ...this.snapshot() });
      return true;
    }
    if (isSettingsUpdateMessage(message)) {
      for (const [name, value] of Object.entries(message.config ?? {})) {
        this.write(name as VsCodeSettingName, value);
      }
      if (message.state?.length) {
        const changed: Record<string, unknown> = {};
        for (const patch of message.state) {
          const next = withLeaf(this.appState()[patch.key], patch.path, patch.value);
          this.setState(patch.key, next);
          changed[patch.key] = next;
        }
        // The sender too: a change another page made before reached it after its own
        this.broadcast({ type: 'bineye.settings.changed', state: changed });
      }
      return true;
    }
    if (isSettingsMigrateMessage(message)) {
      const migrated = this.migrated();
      if (!migrated.includes(message.key)) {
        for (const [name, value] of Object.entries(message.config)) {
          const n = name as VsCodeSettingName;
          if (this.config.userValue(n) === undefined) this.write(n, value);
        }
        if (message.state !== undefined && this.appState()[message.key] === undefined) {
          this.setState(message.key, message.state);
        }
        void this.memento.update(MIGRATED_KEY, [...migrated, message.key]);
        this.log(`settings: moved ${message.key} from the webview's localStorage`);
      }
      // The sender applied its values already: what is kept now, for it and the others (another
      // webview may have moved the key first). The settings written come with their own change.
      this.broadcast({
        type: 'bineye.settings.changed',
        config: this.pendingValues(),
        state: { ...this.appState(), [message.key]: this.appState()[message.key] ?? null },
        migrated: this.migrated(),
      });
      return true;
    }
    return false;
  }
}
