/**
 * A pin's path, checked by the engine's own JSONPath parser as it's typed (UI.md, "The path
 * field"): the draft goes into the pin drafts store, the glue adds `<tree>~check`
 * (`record.path.check`) with it, and after each sync its answer is read here: nothing (valid), or
 * the path's error with its 1-based character position. One parser, so the page and the engine
 * can't disagree on what's valid.
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { checkNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';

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
  const ensureClient = useViewClient();
  const draft = usePinDrafts(s =>
    pin && s.drafts[tree]?.pin === pin ? s.drafts[tree].text : null
  );
  // Asked again when the check's own value key changes: the sync that brings the
  // draft, or an edit upstream; an edit elsewhere on the sheet changes nothing here
  const checkKey = useValueKey(draft === null ? null : checkNodeId(tree));
  const [check, setCheck] = useState<PathCheck>({ state: 'idle' });
  /** Bumped to ask again after the engine restarted (no sync comes for an unchanged key) */
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (draft === null) {
      setCheck(c => (c.state === 'idle' ? c : { state: 'idle' }));
      return;
    }
    setCheck(c =>
      c.state !== 'idle' && c.text === draft ? c : { state: 'checking', text: draft }
    );
    let gone = false;
    void ensureClient().then(client => {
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
          if (e instanceof BmError && e.code === 'engine-gone') {
            setTimeout(() => {
              if (!gone) setRetry(n => n + 1);
            }, 100);
            return;
          }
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
  }, [tree, draft, checkKey, retry, ensureClient]);

  return check;
}
