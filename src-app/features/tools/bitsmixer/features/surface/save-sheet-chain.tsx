import { useState } from 'react';
import i18n from 'i18next';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { chainFromSelection, chainFromSheet } from '@/bitsmixer/stores/chain-actions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { addVersions } from '@/bitsmixer/features/library/library-actions';
import { Note } from './note';
import { CardFields } from './chain-properties';

function SheetChainCard({
  initial,
  onChange,
}: {
  initial: ChainDoc['card'];
  onChange: (card: ChainDoc['card']) => void;
}) {
  const [card, setCard] = useState(initial);
  return (
    <div data-bm-sheet-chain-card>
      <CardFields
        card={card}
        readOnly={false}
        onChange={next => {
          setCard(next);
          onChange(next);
        }}
        onHeld={field => problem => {
          if (field === 'name')
            useDialogStore.setState({ confirmButtonProps: { disabled: problem !== null } });
        }}
      />
    </div>
  );
}

export function saveSheetChain(tabId: string): void {
  saveCopy(onOmitted => chainFromSheet(tabId, onOmitted));
}

/** The nodes of the shown sheet with these ids */
export function saveSelectionChain(ids: readonly string[]): void {
  saveCopy(onOmitted => chainFromSelection(ids, onOmitted));
}

/** Name the snapshot before giving it to the library's add workflow. */
function saveCopy(take: (onOmitted: (text: string) => void) => ChainDoc | null): void {
  let notice: string | undefined;
  const chain = take(text => (notice = text));
  if (!chain) return;
  const { openDialog, closeDialog } = useDialogStore.getState();
  const versions = useChainsStore.getState().versions;
  let card = chain.card;
  openDialog({
    title: i18n.t('tools.bitsmixer.collapse.saveAsChain'),
    content: (
      <>
        {notice && (
          <Note tone="info" wrap>
            {notice}
          </Note>
        )}
        <SheetChainCard initial={card} onChange={next => (card = next)} />
      </>
    ),
    confirmText: i18n.t('tools.bitsmixer.library.action.add'),
    cancelText: i18n.t('tools.bitsmixer.picker.chains.cancel'),
    onCancel: () => undefined,
    onConfirm: () => {
      closeDialog();
      void addVersions([{ ...chain, card }], { sheet: { versions } });
    },
  });
}
