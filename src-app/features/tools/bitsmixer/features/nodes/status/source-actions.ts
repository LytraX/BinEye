/**
 * What the actions in a source's popover do.
 */
import * as links from '@/bitsmixer/features/document/links';
import {
  linkToOrigin,
  updateFromFile,
  type OriginOutcome,
} from '@/bitsmixer/features/document/origin';
import { followSave, settleSave } from '@/bitsmixer/features/save/save-monitor';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type { SourceAction } from './source-model';

/** The actions on an embedded source's file: they answer in the popover, which stays open */
export const ORIGIN_ACTIONS: Partial<Record<SourceAction, (id: string) => Promise<OriginOutcome>>> =
  {
    update: updateFromFile,
    pickUpdate: updateFromFile,
    linkOrigin: linkToOrigin,
  };

/**
 * Runs an action; a failure is the source's own line. A save is the source's data copied out, not
 * an action on the source: its progress and its failure (or a picker wanting a new click) go to the
 * save notice, as a monitor's save does, and the source stays as it is. So does the save that a link
 * to the saved file begins with
 */
export function act(
  id: string,
  a: SourceAction,
  confirmEmbed: (size: number) => Promise<boolean>
): void {
  if (a === 'saveDataAs') {
    // Its offer is the source's as it is: an edit or a new file drops it
    settleSave(
      followSave(watch => links.saveDataAs(id, watch)),
      () => {
        const s = useSourceStore.getState().sources[id];
        return [s?.ref, s?.value];
      }
    );
    return;
  }
  const failed = (error: unknown) =>
    useSourceStore.getState().patch(id, { state: 'error', value: null, detail: String(error) });
  if (a === 'linkInstead') {
    const linking = followSave(async watch => {
      await links.linkInstead(id, watch);
      return null;
    });
    settleSave(
      linking.catch((error: unknown) => {
        if (error instanceof links.SaveFailed) throw error;
        failed(error);
      })
    );
    return;
  }
  const run: Record<SourceAction, () => unknown> = {
    reload: () => links.reload(id),
    locate: () => links.locate(id),
    grant: () => links.grant(id),
    allow: () => links.allow(id),
    allowAll: () => links.allowAll(),
    dontRead: () => links.dontRead(id),
    embed: () => links.embed(id, confirmEmbed),
    linkInstead: () => undefined,
    saveDataAs: () => undefined,
    removeLink: () => links.removeLink(id),
    retry: () => links.retry(id),
    pickAgain: () => links.locate(id),
    update: () => updateFromFile(id),
    pickUpdate: () => updateFromFile(id),
    linkOrigin: () => linkToOrigin(id),
  };
  void Promise.resolve(run[a]()).catch(failed);
}
