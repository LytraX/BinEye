/**
 * A chain entry's menu in the picker (bitsmixer-chains.md 5.1, 2.2): a right-click on the entry,
 * or its `⋯`. The app's `ContextMenu`:
 * - *Open*: the entry's version on its own (brought into the document first, as *Edit* does);
 * - *Add to library* or *Review update…*, by the document's version against the library (never for
 *   a built-in chain);
 * - *Export…*: the document's version when it holds the chain, else the entry's;
 * - *Pin* or *Unpin*;
 * - *Delete chain* for a chain the document holds (not one this BinEye ships): asked, then every
 *   version of it leaves the document. Greyed, with how many uses and where, while it has any.
 */
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { versionKey } from '@shared/tools/bitsmixer/chain-edit';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import {
  bringVersions,
  deleteChain,
  deleteRefusal,
  goTo,
  openAlone,
  tabInstancesOf,
} from '@/bitsmixer/stores/open-chain';
import { useLibraryStore } from '@/bitsmixer/stores/library-store';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { builtInVersions, nestedVersions } from '@/bitsmixer/stores/builtin-versions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import {
  addChainToLibrary,
  openUpdateDialog,
  say,
} from '@/bitsmixer/features/library/library-actions';
import { exportChains } from '@/bitsmixer/features/library/chain-files';
import { ask } from '@/bitsmixer/features/library/ask';

/** A point the menu opens at (Popper takes a virtual element) */
function virtualAt(at: { x: number; y: number }) {
  return {
    getBoundingClientRect: () =>
      ({
        x: at.x,
        y: at.y,
        left: at.x,
        top: at.y,
        right: at.x,
        bottom: at.y,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  };
}

/** What the library item does for a listed chain: add, review, or nothing */
export function libraryItemOf(c: ListedChain): 'add' | 'review' | null {
  if (c.origin === 'builtIn' || !c.inDocument.length || !c.lineage) return null;
  switch (c.lineage.case) {
    case 'newerAtSource':
      return tabInstancesOf(c.inDocument[0]).length ? 'review' : null;
    case 'notInLibrary':
    case 'changedHere':
    case 'kept':
    case 'bothChanged':
      return 'add';
    case 'unknown':
      return useLibraryStore.getState().failed !== null ? 'add' : null;
    default:
      return null;
  }
}

/** *Delete chain*, asked first: "The library keeps its own", or "It's in no library" */
export async function askDeleteChain(c: ListedChain): Promise<void> {
  const K = 'tools.bitsmixer.picker.chains';
  const name = chainTitle(c.inDocument[0] ?? c.version);
  const inLibrary = useLibraryStore.getState().entries?.some(e => e.id === c.id) ?? false;
  const yes = await ask({
    title: i18n.t(`${K}.deleteTitle`, { name }),
    content: i18n.t(inLibrary ? `${K}.deleteLibraryKeeps` : `${K}.deleteGone`, { name }),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${K}.delete`), value: true, color: 'danger' }],
    cancel: i18n.t(`${K}.cancel`),
  });
  if (!yes) return;
  if (deleteChain(c.id)) say(i18n.t(`${K}.deleted`, { name }));
}

/** *Open*: the entry's version on its own, brought in when the document lacks it */
export function openListed(c: ListedChain): void {
  goTo(0);
  const version = c.version;
  if (!bringVersions(version, c.uses)) return;
  openAlone({ id: version.id, hash: version.hash });
}

/** *Export…*: the document's version when it holds the chain, else the entry's */
export function exportListed(c: ListedChain): void {
  const version = c.inDocument[0] ?? c.version;
  const pool = [...useChainsStore.getState().versions, ...c.uses, ...builtInVersions().values()];
  const seen = new Set<string>();
  const unique = pool.filter(v => !seen.has(versionKey(v)) && !!seen.add(versionKey(v)));
  void exportChains([version], nestedVersions(version, unique));
}

export function ChainEntryMenu({
  chain,
  at,
  pinned,
  onPin,
  onClose,
}: {
  chain: ListedChain;
  at: HTMLElement | { x: number; y: number };
  pinned: boolean;
  onPin: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.picker.chains';
  const anchorEl = at instanceof HTMLElement ? at : (virtualAt(at) as unknown as HTMLElement);
  const library = libraryItemOf(chain);
  const held = chain.inDocument.length > 0 && !builtInVersions().has(chain.id);
  const refusal = held ? deleteRefusal(chain.id) : null;
  const deleteDetail =
    refusal?.kind === 'used'
      ? t(`${K}.deleteUsed`, { count: refusal.count, places: refusal.places.join(', ') })
      : refusal?.kind === 'open'
        ? t(`${K}.deleteOpen`)
        : undefined;
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
      <ContextMenu.Item label={t(`${K}.open`)} onAction={run(() => openListed(chain))} />
      {library === 'add' && (
        <ContextMenu.Item
          label={t('tools.bitsmixer.library.action.add')}
          onAction={run(() => void addChainToLibrary(chain.inDocument[0]))}
        />
      )}
      {library === 'review' && (
        <ContextMenu.Item
          label={t('tools.bitsmixer.library.action.reviewUpdate')}
          onAction={run(() => void openUpdateDialog(chain.inDocument[0], 'update'))}
        />
      )}
      <ContextMenu.Item label={t(`${K}.export`)} onAction={run(() => exportListed(chain))} />
      <ContextMenu.Item
        label={t(pinned ? 'tools.bitsmixer.picker.unpin' : 'tools.bitsmixer.picker.pin')}
        keys={['P']}
        onAction={run(onPin)}
      />
      {held && <ContextMenu.Divider />}
      {held && (
        <ContextMenu.Item
          label={t(`${K}.delete`)}
          disabled={!!refusal}
          {...(deleteDetail ? { detail: deleteDetail } : {})}
          onAction={run(() => void askDeleteChain(chain))}
        />
      )}
    </ContextMenu>
  );
}
