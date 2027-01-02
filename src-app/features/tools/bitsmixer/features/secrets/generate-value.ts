/** A password made here as a secret's value, in the app's own dialog: it goes where a typed one goes */
import i18n from 'i18next';
import { askFields } from '@features/secrets/ask-fields';
import { setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

const K = 'tools.bitsmixer.nodes.secret.generate';

/** Whether it was taken */
export function generateValue(name: string): Promise<boolean> {
  const { loads } = useSheetStore.getState();
  return askFields({
    title: i18n.t(`${K}.title`, { name }),
    fields: [{ name: 'value', label: i18n.t(`${K}.value`), generates: { atStart: true } }],
    confirm: i18n.t(`${K}.confirm`),
    run: ({ value }) => {
      // Another document that was opened meanwhile has its own secret of this name
      if (useSheetStore.getState().loads === loads) setSecret(name, value);
      return Promise.resolve(null);
    },
  });
}
