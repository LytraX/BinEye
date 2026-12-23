/**
 * The web's settings host: `localStorage`, which the tabs share. Two tabs in processes of their own
 * each read a copy of it that is a few milliseconds behind the other's writes, and a write is a key's
 * whole text: made in that time, it puts the other tab's change back as it was. No lock helps, as the
 * copy may be behind after one is given. So a tab looks at what others write just after its own change:
 * a leaf that is back at the value it had before is written again, once, so two tabs that each want
 * their own value of the same leaf come to an end.
 */
import { leafAt } from '@shared/settings/vscode-settings';
import type { KeyValueStorage } from '../host-storage';
import { storageSettingsHost, type SettingsHost, type Watchers } from './host';
import { sameJson, type LeafChange, type SettingsDefinition } from './schema';

/** Copies are a few milliseconds behind; a value put back later than this is another tab's choice */
const BEHIND_MS = 500;

/** A change written a moment ago, with what was stored in its place */
interface Made {
  def: SettingsDefinition<object>;
  change: LeafChange;
  before: unknown;
  at: number;
}

export function webSettingsHost(
  storage: KeyValueStorage,
  subscribe: (changed: (keys: readonly string[] | null) => void) => void,
  now: () => number = () => performance.now()
): SettingsHost & { watchers: Watchers } {
  let made: Made[] = [];
  const recent = () => (made = made.filter(({ at }) => now() - at < BEHIND_MS));

  const host = storageSettingsHost(storage, changed =>
    subscribe(keys => {
      try {
        for (const one of recent()) {
          const { def, change, before } = one;
          if (keys && !keys.includes(def.key)) continue;
          const stored = leafAt(host.read(def), change.path);
          if (sameJson(stored, change.value)) continue;
          made = made.filter(other => other !== one);
          if (sameJson(stored, before)) host.write(def, [change]);
        }
      } finally {
        // A full storage refuses the write: the other tab's change is shown all the same
        changed(keys);
      }
    })
  );

  return {
    ...host,
    write(def, changes) {
      const stored = host.read(def);
      const at = now();
      const again = (one: Made) =>
        one.def.key === def.key && changes.some(({ path }) => sameJson(path, one.change.path));
      made = [
        ...recent().filter(one => !again(one)),
        ...changes.map(change => {
          const before = leafAt(stored, change.path);
          return { def: def as unknown as Made['def'], change, before, at };
        }),
      ];
      host.write(def, changes);
    },
  };
}
