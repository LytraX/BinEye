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
 * - A write is looked at again a moment later, and made again when another VS Code window's write
 *   took it back (`LOOK_AGAIN_MS`).
 * - The migration: a key's values from a webview's `localStorage`, written once per key.
 */
import {
  isSettingsMigrateMessage,
  isSettingsReadyMessage,
  isSettingsUpdateMessage,
  isValidSettingValue,
  leafAt,
  VSCODE_SETTING_NAMES,
  withLeaf,
  type SettingsChangedMessage,
  type SettingsSnapshot,
  type StatePatch,
  type VsCodeSettingName,
} from '@shared/settings/vscode-settings';
import { isPlainObject } from '@shared/utils/object';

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

/**
 * When a change is looked at again. `globalState` is one value with all the app state and
 * `settings.json` one text: another VS Code window that writes at the same moment does it from a
 * copy without this change, which puts the old value back and gives no error. Its write is seen
 * here some 100 ms later.
 */
const LOOK_AGAIN_MS = [300, 1000];
/** Two windows that keep writing at the same moment come to an end */
const MOST_REWRITES = 3;

/** A change written a moment ago */
interface Made {
  value: unknown;
  /** What it replaced, and what the changes just before it did: the other copy may be older */
  before: unknown[];
  rewrites: number;
}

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
  /** The changes still looked at again, by setting or by state key and path */
  private readonly made = new Map<string, Made>();

  constructor(
    private readonly config: ConfigurationApi,
    private readonly memento: MementoApi,
    private readonly log: (message: string) => void = () => undefined
  ) {}

  /** Looks again at a change just written: `again` writes it when `now` is back at an old value */
  private keep(
    id: string,
    before: unknown,
    value: unknown,
    now: () => unknown,
    again: () => void
  ): void {
    const last = this.made.get(id);
    const made: Made = {
      value,
      before: [...(last?.before ?? []), before],
      rewrites: last && same(last.value, value) ? last.rewrites + 1 : 0,
    };
    this.made.set(id, made);
    const look = (n: number) => {
      setTimeout(
        () => {
          if (this.made.get(id) !== made) return;
          const stored = now();
          const kept = same(stored, value);
          if (kept && n + 1 < LOOK_AGAIN_MS.length) return look(n + 1);
          const lost = !kept && made.before.some(old => same(old, stored));
          if (lost && made.rewrites < MOST_REWRITES) again();
          else this.made.delete(id);
        },
        LOOK_AGAIN_MS[n] - (LOOK_AGAIN_MS[n - 1] ?? 0)
      );
    };
    look(0);
  }

  private appState(): Record<string, unknown> {
    const v = this.memento.get(APP_STATE_KEY);
    return isPlainObject(v) ? v : {};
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
      .then(() => {
        if (same(this.config.get(name), value)) return undefined;
        const before = this.config.userValue(name);
        return this.config.update(name, value).then(() =>
          this.keep(
            name,
            before,
            value,
            () => (this.pending.has(name) ? value : this.config.userValue(name)),
            () => this.write(name, value)
          )
        );
      })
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

  /** Writes a leaf of a key's state; the key's new value */
  private patchState(patch: StatePatch): unknown {
    const { key, path, value } = patch;
    const leaf = () => leafAt(this.appState()[key], path);
    const before = leaf();
    const next = withLeaf(this.appState()[key], path, value);
    this.setState(key, next);
    if (!same(before, value)) {
      this.keep(JSON.stringify([key, ...path]), before, value, leaf, () =>
        this.broadcast({
          type: 'bineye.settings.changed',
          state: { [key]: this.patchState(patch) },
        })
      );
    }
    return next;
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
          changed[patch.key] = this.patchState(patch);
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
