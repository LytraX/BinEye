/**
 * What the status popover offers for a chain's mark: an update, a review, a push to the library.
 */
import type { TranslationKey } from '@i18n';
import {
  addToLibrary,
  copyInstance,
  keepHere,
  openUpdateDialog,
  pushToLibrary,
} from '@/bitsmixer/features/library/library-actions';
import type { StatusState } from './status-model';
import { sourceName } from './state-line';

/** A chain's mark's actions, by its case (bitsmixer-chains.md 5.2) */
export function chainActions(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  state: StatusState,
  nodeId: string
): { key: string; label: string; run: () => void }[] {
  const builtIn = state.origin === 'builtIn';
  const review = (label: string) => ({
    key: 'review',
    label: t(label as TranslationKey),
    run: () => void openUpdateDialog(nodeId, 'update'),
  });
  switch (state.kind) {
    case 'chainNewer':
      return [review('tools.bitsmixer.library.action.reviewUpdate')];
    case 'chainBothChanged':
      return [review('tools.bitsmixer.library.action.review')];
    case 'chainChangedHere':
      return [
        ...(builtIn
          ? [
              {
                key: 'copy',
                label: t('tools.bitsmixer.library.action.useCopy'),
                run: () => copyInstance(nodeId),
              },
            ]
          : [
              {
                key: 'push',
                label: t('tools.bitsmixer.library.action.push'),
                run: () => void pushToLibrary(nodeId),
              },
              {
                key: 'keep',
                label: t('tools.bitsmixer.library.action.keep'),
                run: () => keepHere(nodeId),
              },
            ]),
        {
          key: 'revert',
          label: t(`tools.bitsmixer.library.action.revert.${sourceName(state)}` as TranslationKey),
          run: () => void openUpdateDialog(nodeId, 'revert'),
        },
      ];
    case 'chainNotInLibrary':
      return [
        {
          key: 'add',
          label: t('tools.bitsmixer.library.action.add'),
          run: () => void addToLibrary(nodeId),
        },
      ];
    default:
      return [];
  }
}
