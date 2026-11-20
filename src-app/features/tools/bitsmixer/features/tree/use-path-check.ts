/**
 * A pin's path, checked by the engine's own JSONPath parser as it's typed (UI.md, "The path
 * field"): the draft goes into the pin drafts store, the glue adds `<tree>~check`
 * (`parse.path.check`) with it, and after each sync its answer is read here: nothing (valid), or
 * the path's error with its 1-based character position. One parser, so the page and the engine
 * can't disagree on what's valid.
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { checkNodeId, usePinDrafts } from '@/bitsmixer/stores/pin-drafts';

export type PathCheck =
  | { state: 'idle' }
  | { state: 'checking'; text: string }
  | { state: 'valid'; text: string }
  | {
      state: 'invalid';
      text: string;
      key: string;
      values: Record<string, string>;
      position: number;
    };

export function usePathCheck(tree: string, pin: string | null): PathCheck {
  const draft = usePinDrafts(s =>
    pin && s.drafts[tree]?.pin === pin ? s.drafts[tree].text : null
  );
  const synced = useEngineStore(s => s.synced);
  const [check, setCheck] = useState<PathCheck>({ state: 'idle' });

  useEffect(() => {
    if (draft === null) {
      setCheck({ state: 'idle' });
      return;
    }
    setCheck(c =>
      c.state !== 'idle' && c.text === draft ? c : { state: 'checking', text: draft }
    );
    let gone = false;
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const r = client.request(checkNodeId(tree), undefined, 0, 1, { priority: 12 });
      r.result.then(
        () => {
          if (!gone && usePinDrafts.getState().drafts[tree]?.text === draft) {
            setCheck({ state: 'valid', text: draft });
          }
        },
        (e: unknown) => {
          if (gone || usePinDrafts.getState().drafts[tree]?.text !== draft) return;
          // Not checked yet (the sync with this draft hasn't come): the next sync asks again
          if (!(e instanceof BmError) || e.code !== 'op-error' || !e.key) return;
          const values = e.values ?? {};
          setCheck({
            state: 'invalid',
            text: draft,
            key: e.key,
            values,
            position: Number(values.position ?? 1),
          });
        }
      );
    });
    return () => {
      gone = true;
    };
  }, [tree, draft, synced]);

  return check;
}
