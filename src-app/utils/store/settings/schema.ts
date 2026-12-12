/**
 * The settings' schema rules (docs/en/architecture/SETTINGS.md, "The schema"): a key's value is a
 * JSON object with a `version`, read over its defaults deeply. Pure functions, no storage.
 */
import type { VsCodeSettingName } from '@shared/settings/vscode-settings';

/** A leaf kept in VS Code's configuration: its path in the value, and its conversions */
export interface VsCodeLeaf {
  path: readonly string[];
  /** The app's value as the configuration's (bytes as MiB); the same value by default */
  toConfig?: (value: unknown) => unknown;
  /** The configuration's value as the app's; the same value by default */
  fromConfig?: (value: unknown) => unknown;
}

/** One stored key: its name, the version of its shape, its defaults and its limits */
export interface SettingsDefinition<T extends object> {
  key: string;
  /**
   * The shape's version, written with the value. A value of any version is read the same way,
   * over the defaults; a change an older reader can't read takes a new key instead
   */
  version: number;
  defaults: () => T;
  /**
   * The merged value's leaves clamped to their limits or set back to their defaults (each leaf
   * already has its default's type)
   */
  fix?: (value: T, defaults: T) => T;
  /** In VS Code: the leaves that are VS Code settings, by name; the rest is app state */
  vscode?: Partial<Record<VsCodeSettingName, VsCodeLeaf>>;
}

/** A leaf that changed: its path and its new value */
export interface LeafChange {
  path: string[];
  value: unknown;
}

export type ReadResult<T> = { ok: true; value: T } | { ok: false };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class Unreadable extends Error {}

/**
 * `stored` over `defaults`, leaf by leaf: a leaf missing or of another type than its default's has
 * the default (a setting added later gets it); an object where the defaults have an object must be
 * one, or the whole value is unreadable. Keys the defaults don't have are left out.
 */
function mergeOver(defaults: unknown, stored: unknown): unknown {
  if (stored === undefined) return defaults;
  if (isPlainObject(defaults)) {
    if (!isPlainObject(stored)) throw new Unreadable();
    const out: Record<string, unknown> = {};
    for (const [k, d] of Object.entries(defaults)) out[k] = mergeOver(d, stored[k]);
    return out;
  }
  if (Array.isArray(defaults)) return Array.isArray(stored) ? stored : defaults;
  if (typeof defaults === 'number') {
    return typeof stored === 'number' && Number.isFinite(stored) ? stored : defaults;
  }
  return typeof stored === typeof defaults ? stored : defaults;
}

/**
 * A stored value read: an object merged over the defaults deeply, then fixed to its limits. Not an
 * object, or an object where the defaults have an object that isn't one: unreadable. `version` is
 * the shape's, not a setting: it isn't part of the value.
 */
export function readSettingsValue<T extends object>(
  def: SettingsDefinition<T>,
  stored: unknown
): ReadResult<T> {
  if (!isPlainObject(stored)) return { ok: false };
  const defaults = def.defaults();
  try {
    const merged = mergeOver(defaults, stored) as T;
    return { ok: true, value: def.fix ? def.fix(merged, defaults) : merged };
  } catch (error) {
    if (error instanceof Unreadable) return { ok: false };
    throw error;
  }
}

/** Two JSON values equal */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The leaves of `next` that differ from `prev`, by the shape of the defaults: objects are walked,
 * anything else (arrays included) is one leaf.
 */
export function leafChanges(prev: unknown, next: unknown, path: string[] = []): LeafChange[] {
  if (isPlainObject(prev) && isPlainObject(next)) {
    const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
    return [...keys].flatMap(k => leafChanges(prev[k], next[k], [...path, k]));
  }
  return sameJson(prev, next) ? [] : [{ path, value: next }];
}

/** `target` with `source`'s leaves written over it deeply; leaves only `target` has are kept */
export function assignDeep(target: unknown, source: unknown): unknown {
  if (!isPlainObject(source)) return source;
  const out: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(source)) out[k] = assignDeep(out[k], v);
  return out;
}

/** The leaf at `path`, or undefined */
export function leafAt(value: unknown, path: readonly string[]): unknown {
  let at = value;
  for (const p of path) {
    if (!isPlainObject(at)) return undefined;
    at = at[p];
  }
  return at;
}

/**
 * The value to store: `current` (the full value, fixed) over the stored raw object, so leaves only
 * the stored one has (a later version's) are kept, with the higher of the two versions first
 */
export function storedForm<T extends object>(
  def: SettingsDefinition<T>,
  storedRaw: unknown,
  current: T
): Record<string, unknown> {
  const base = isPlainObject(storedRaw) ? storedRaw : {};
  const storedVersion = typeof base.version === 'number' ? base.version : 0;
  const { version: _, ...rest } = assignDeep(base, current) as Record<string, unknown>;
  return { version: Math.max(def.version, storedVersion), ...rest };
}

/** `value` with the changes applied */
export function applyChanges<T>(value: T, changes: readonly LeafChange[]): T {
  let out: unknown = value;
  for (const c of changes) out = setLeaf(out, c.path, c.value);
  return out as T;
}

function setLeaf(value: unknown, path: readonly string[], leaf: unknown): unknown {
  if (path.length === 0) return leaf;
  const [head, ...rest] = path;
  const base = isPlainObject(value) ? value : {};
  return { ...base, [head]: setLeaf(base[head], rest, leaf) };
}
