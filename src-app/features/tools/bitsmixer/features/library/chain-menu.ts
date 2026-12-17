import i18n from 'i18next';
import { create } from 'zustand';
import { isBuiltInChainId, type ChainDoc } from '@shared/format/bitsmixer/schema';
import { presentationDiffers, type Lineage } from '@shared/tools/bitsmixer/chain-lineage';
import { versionKey } from '@shared/tools/bitsmixer/chain-edit';
import { duplicateChain } from '@/bitsmixer/stores/chain-actions';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import {
  bringVersions,
  deleteChain,
  deleteRefusal,
  goTo,
  openAlone,
  openInstance,
  tabInstancesOf,
} from '@/bitsmixer/stores/open-chain';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { useLibraryStore } from '@/bitsmixer/stores/library-store';
import { chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import { builtInVersions, nestedVersions } from '@/bitsmixer/stores/builtin-versions';
import { useChainsStore, versionOf } from '@/bitsmixer/stores/chains';
import type { Tr } from '@shared/tools/bitsmixer/tr';
import {
  addChainToLibrary,
  addToLibrary,
  allowedActions,
  copyInstance,
  keepHere,
  openUpdateDialog,
  pushToLibrary,
  say,
} from './library-actions';
import { exportChains } from './chain-files';
import { ask } from '@shared/ui/dialog-system/ask';

export const usePropertiesRequest = create<{ pending: boolean }>()(() => ({ pending: false }));

function requestProperties(): void {
  usePropertiesRequest.setState({ pending: true });
}

/** An instance's library actions in its menu, by its lineage's case */
export function libraryItems(
  t: Tr,
  nodeId: string,
  lineage: Lineage | null,
  version: ChainDoc
): { key: string; label: string; run: () => void }[] {
  if (!lineage) return [];
  const K = 'tools.bitsmixer.library.action';
  const source = lineage.origin === 'builtIn' ? 'builtIn' : 'library';
  const review = (label: string) => ({
    key: 'review',
    label: t(`${K}.${label}`),
    run: () => void openUpdateDialog(nodeId, 'update'),
  });
  const revert = {
    key: 'revert',
    label: t(`${K}.revert.${source}`),
    run: () => void openUpdateDialog(nodeId, 'revert'),
  };
  const add = (label: 'add' | 'push') => ({
    key: label,
    label: t(`${K}.${label}`),
    run: () => void (label === 'push' ? pushToLibrary(nodeId) : addToLibrary(nodeId)),
  });
  switch (lineage.case) {
    case 'newerAtSource':
      return [review('reviewUpdate')];
    case 'bothChanged':
      return lineage.origin === 'builtIn' ? [review('review')] : [review('review'), add('add')];
    case 'changedHere':
      return lineage.origin === 'builtIn'
        ? [{ key: 'copy', label: t(`${K}.useCopy`), run: () => copyInstance(nodeId) }, revert]
        : [
            add('push'),
            { key: 'keep', label: t(`${K}.keep`), run: () => keepHere(nodeId) },
            revert,
          ];
    case 'kept':
      return [add('push'), revert];
    case 'notInLibrary':
      return [add('add')];
    case 'same':
      // The same version with other names, layout or card: those go to the library (8.11)
      return lineage.origin === 'library' &&
        lineage.source &&
        presentationDiffers(version, lineage.source)
        ? [add('push')]
        : [];
    case 'unknown':
      // The library can't be read: *Add to library* is still offered, and says why it can't write
      return lineage.origin !== 'builtIn' && useLibraryStore.getState().failed !== null
        ? [add('add')]
        : [];
    default:
      return [];
  }
}

/** *Delete chain*, asked first: "The library keeps its own", or "It's in no library" */
async function askDeleteChain(version: ChainDoc): Promise<void> {
  const K = 'tools.bitsmixer.picker.chains';
  const name = chainTitle(version);
  const inLibrary = useLibraryStore.getState().entries?.some(e => e.id === version.id) ?? false;
  const yes = await ask({
    title: i18n.t(`${K}.deleteTitle`, { name }),
    content: i18n.t(inLibrary ? `${K}.deleteLibraryKeeps` : `${K}.deleteGone`, { name }),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${K}.delete`), value: true, color: 'danger' }],
    cancel: i18n.t(`${K}.cancel`),
  });
  if (!yes) return;
  if (deleteChain(version.id)) say(i18n.t(`${K}.deleted`, { name }));
}

/** *Open*: the entry's version on its own, brought in when the document lacks it */
export function openListed(c: ListedChain): boolean {
  goTo(0);
  const version = c.version;
  return bringVersions(version, c.uses) && openAlone(version);
}

function exportVersion(version: ChainDoc, uses: readonly ChainDoc[] = []): void {
  const pool = [...uses, ...useChainsStore.getState().versions, ...builtInVersions().values()];
  const seen = new Set<string>();
  const unique = pool.filter(v => !seen.has(versionKey(v)) && !!seen.add(versionKey(v)));
  void exportChains([version], nestedVersions(version, unique));
}

interface ChainAction {
  key: string;
  label: string;
  run: () => void;
  disabled?: boolean;
  detail?: string;
  hint?: string;
  keys?: string[];
}

type ChainMenuPlace =
  | {
      place: 'instance';
      version: ChainDoc;
      nodeId: string;
      lineage: Lineage | null;
      readOnly: boolean;
    }
  | { place: 'picker'; chain: ListedChain }
  | { place: 'breadcrumb'; version: ChainDoc; lineage: Lineage | null; properties: () => void }
  | {
      place: 'library';
      version: ChainDoc;
      uses: readonly ChainDoc[];
      rename: () => void;
      remove: () => void;
      beforeDuplicate: (run: () => boolean) => void;
      editing: boolean;
    };

function documentLibraryItems(t: Tr, version: ChainDoc, lineage: Lineage | null): ChainAction[] {
  if (!lineage || lineage.origin === 'builtIn') return [];
  const K = 'tools.bitsmixer.library.action';
  if (lineage.case === 'newerAtSource') {
    return tabInstancesOf(version).length
      ? [
          {
            key: 'review',
            label: t(`${K}.reviewUpdate`),
            run: () => void openUpdateDialog(version, 'update'),
          },
        ]
      : [];
  }
  const push =
    lineage.case === 'same' && lineage.source && presentationDiffers(version, lineage.source);
  const add =
    ['notInLibrary', 'changedHere', 'kept', 'bothChanged'].includes(lineage.case) ||
    (lineage.case === 'unknown' && useLibraryStore.getState().failed !== null);
  if (!add && !push) return [];
  const key = push ? 'push' : 'add';
  return [{ key, label: t(`${K}.${key}`), run: () => void addChainToLibrary(version) }];
}

/** The chain's own actions, with their commands and availability at the surface that owns them. */
export function chainActions(t: Tr, context: ChainMenuPlace): ChainAction[] {
  const K = 'tools.bitsmixer.picker.chains';
  const version = context.place === 'picker' ? context.chain.version : context.version;
  const builtIn = isBuiltInChainId(version.id);
  const uses =
    context.place === 'picker'
      ? context.chain.uses
      : context.place === 'library'
        ? context.uses
        : [];
  const properties = () => {
    switch (context.place) {
      case 'instance':
        if (openInstance(context.nodeId)) requestProperties();
        break;
      case 'picker':
        if (openListed(context.chain)) requestProperties();
        break;
      case 'breadcrumb':
        context.properties();
        break;
    }
  };
  const makeDuplicate = () => duplicateChain(version, uses);
  const duplicate = {
    key: 'duplicate',
    label: t('tools.bitsmixer.chainEdit.duplicate'),
    run: context.place === 'library' ? () => context.beforeDuplicate(makeDuplicate) : makeDuplicate,
  };
  const exported = context.place === 'picker' ? (context.chain.inDocument[0] ?? version) : version;
  const exportAction = {
    key: 'export',
    label: t(`${K}.export`),
    run: () =>
      exportVersion(
        context.place === 'library' ? exported : (versionOf(exported) ?? exported),
        uses
      ),
  };
  if (context.place === 'library') {
    return [
      ...(!builtIn
        ? [
            {
              key: 'rename',
              label: t('tools.bitsmixer.library.place.rename'),
              run: context.rename,
              disabled: context.editing,
              detail: context.editing
                ? t('tools.bitsmixer.library.place.renameEditingShort')
                : undefined,
              hint: context.editing ? t('tools.bitsmixer.library.place.renameEditing') : undefined,
            },
          ]
        : []),
      duplicate,
      exportAction,
      ...(!builtIn
        ? [{ key: 'remove', label: t('tools.bitsmixer.library.place.remove'), run: context.remove }]
        : []),
    ];
  }
  const actions: ChainAction[] = [
    { key: 'properties', label: t('tools.bitsmixer.properties.open'), run: properties },
  ];
  if (context.place === 'instance' && !builtIn) {
    actions.push({
      key: 'rename',
      label: t('tools.bitsmixer.collapse.rename'),
      run: () => requestRename(context.nodeId),
      keys: ['F2'],
      disabled: context.readOnly,
      detail: context.readOnly ? t('tools.bitsmixer.chainEdit.renameReadOnlyShort') : undefined,
      hint: context.readOnly ? t('tools.bitsmixer.chainEdit.renameReadOnly') : undefined,
    });
  }
  actions.push(duplicate);
  if (context.place === 'instance') {
    actions.push(
      ...allowedActions(libraryItems(t, context.nodeId, context.lineage, version), context.readOnly)
    );
  } else if (context.place === 'picker') {
    if (!builtIn && context.chain.inDocument.length)
      actions.push(...documentLibraryItems(t, exported, context.chain.lineage));
  } else if (!builtIn) {
    actions.push(...documentLibraryItems(t, version, context.lineage));
  }
  actions.push(exportAction);
  if (context.place === 'picker' && !builtIn && context.chain.inDocument.length) {
    const refusal = deleteRefusal(version.id);
    actions.push({
      key: 'delete',
      label: t(`${K}.delete`),
      run: () => void askDeleteChain(exported),
      disabled: !!refusal,
      detail:
        refusal?.kind === 'used'
          ? t(`${K}.deleteUsedShort`, { count: refusal.count })
          : refusal?.kind === 'open'
            ? t(`${K}.deleteOpenShort`)
            : undefined,
      hint:
        refusal?.kind === 'used'
          ? t(`${K}.deleteUsed`, { count: refusal.count, places: refusal.places.join(', ') })
          : refusal?.kind === 'open'
            ? t(`${K}.deleteOpen`)
            : undefined,
    });
  }
  return actions;
}
