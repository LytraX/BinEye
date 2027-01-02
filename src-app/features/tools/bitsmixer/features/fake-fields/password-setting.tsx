/** A password field's options: how long it is, in the row, and the rest in a popover */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  fakePasswordOptions,
  type FakeField,
} from '@shared/tools/bitsmixer/projection/fake-fields';
import { PasswordOptions } from '@features/passwords/password-options';
import optionStyles from '@features/passwords/password-options.module.scss';
import { ValuePopover } from '@ui/popover/value-popover';
import { RowOpener } from '../tree/row-parts';

const K = 'tools.bitsmixer.nodes.fakeFields.password';

type Write = (key: string, value: string | number | boolean) => void;

export function PasswordSetting({
  field,
  disabled,
  set,
  pick,
}: {
  field: FakeField;
  disabled: boolean;
  set: Write;
  /** An undo step of its own */
  pick: Write;
}) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const options = fakePasswordOptions(field);
  const label =
    options.of === 'words'
      ? t(`${K}.words`, { count: options.words })
      : t(`${K}.characters`, { count: options.length });
  return (
    <>
      <RowOpener
        label={label}
        hint={t(`${K}.hint`)}
        aria-expanded={!!anchor}
        disabled={disabled}
        data-bm-fake-password
        onClick={e => setAnchor(anchor ? null : e.currentTarget)}
      />
      {anchor && !disabled && (
        <ValuePopover
          anchor={anchor}
          triggerEl={anchor}
          placement="bottom-start"
          title={t('ui.passwords.optionsTitle')}
          closeLabel={t('ui.passwords.closeOptions')}
          className={optionStyles.popover}
          onClose={() => setAnchor(null)}
        >
          <PasswordOptions
            options={options}
            isForTests
            onChange={change => {
              for (const [key, value] of Object.entries(change))
                (typeof value === 'number' ? set : pick)(key, value);
            }}
          />
        </ValuePopover>
      )}
    </>
  );
}
