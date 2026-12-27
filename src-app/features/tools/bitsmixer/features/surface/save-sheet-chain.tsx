import { useState } from 'react';
import i18n from 'i18next';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { copiedChain, selectionPlan, sheetPlan } from '@/bitsmixer/stores/chain-actions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { addVersions } from '@/bitsmixer/features/library/library-actions';
import { withValues, type PlanNow } from './make-chain';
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
  saveCopy(() => {
    const plan = sheetPlan(tabId);
    return plan && { plan, sheet: tabId };
  });
}

/** The nodes of the shown sheet with these ids */
export function saveSelectionChain(ids: readonly string[]): void {
  saveCopy(() => ({ plan: selectionPlan(ids) }));
}

function saveCopy(planNow: PlanNow): void {
  withValues(planNow, values => {
    let notice: string | undefined;
    const chain = copiedChain(planNow()?.plan ?? null, text => (notice = text), values);
    if (chain) nameCopy(chain, notice);
  });
}

/** Name the snapshot before giving it to the library's add workflow. */
function nameCopy(chain: ChainDoc, notice: string | undefined): void {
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
