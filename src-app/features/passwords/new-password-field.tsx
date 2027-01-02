/**
 * A dialog's field for a password that isn't there yet, and what makes one: a press of *Generate*
 * fills it in and shows it, another one makes another. The options open beside it; a change there
 * makes the one that is shown again, but never takes the place of what was typed.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuDices, LuSlidersHorizontal } from 'react-icons/lu';
import { passwordGenerator, type PasswordOptions } from '@shared/utils/password/password';
import { DialogField, type DialogFieldProps } from '@ui/controls/dialog-field/dialog-field';
import { FlatButton } from '@ui/controls/flat-button/flat-button';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { ValuePopover } from '@ui/popover/value-popover';
import { PasswordOptions as OptionsForm } from './password-options';
import { makePassword, type MadePassword } from './make-password';
import { usePasswordOptions } from './options-store';
import styles from './password-options.module.scss';

const K = 'ui.passwords';

interface NewPasswordFieldProps extends Omit<DialogFieldProps, 'isSecret' | 'beside' | 'inBox'> {
  /** One that was made, not typed */
  onMade: (password: string) => void;
  /** It starts with one */
  startsMade?: boolean;
}

export function NewPasswordField({
  onMade,
  startsMade = false,
  value,
  readOnly,
  ...field
}: NewPasswordFieldProps) {
  const { t } = useTranslation();
  const options = usePasswordOptions(s => s.options);
  const change = usePasswordOptions(s => s.change);
  const [made, setMade] = useState<MadePassword | null>(null);
  const [isSeen, setSeen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const turn = useRef(0);
  const copy = useCopyText();
  const shown = made?.text === value ? made : null;

  const make = async (by: PasswordOptions) => {
    const mine = ++turn.current;
    const next = await makePassword(by);
    // Another press, or a letter typed while the words came
    if (!next || mine !== turn.current) return;
    setMade(next);
    setSeen(true);
    onMade(next.text);
  };
  const generate = () => {
    if ('key' in passwordGenerator(options)) setAnchor(button.current);
    else void make(options);
  };

  const atStart = useRef(startsMade ? generate : null);
  useEffect(() => {
    atStart.current?.();
    atStart.current = null;
  }, []);

  return (
    <>
      <DialogField
        {...field}
        isSecret
        value={value}
        readOnly={readOnly}
        isSeen={isSeen}
        onSeen={setSeen}
        onChange={text => {
          turn.current++;
          field.onChange(text);
        }}
        beside={
          <>
            {shown && (
              <span className={styles.bits} role="status">
                {t(`${K}.bits`, { bits: shown.strength })}
                <HoverHint kind="help" hint={() => t(`${K}.strengthHint`)} />
              </span>
            )}
            <FlatButton
              disabled={readOnly}
              onMouseDown={e => e.preventDefault()}
              onClick={generate}
              data-password-generate
            >
              <LuDices aria-hidden />
              {t(`${K}.generate`)}
            </FlatButton>
            <FlatButton
              ref={button}
              disabled={readOnly}
              aria-label={t(`${K}.openOptions`)}
              aria-haspopup="dialog"
              aria-expanded={!!anchor}
              onClick={() => setAnchor(anchor ? null : button.current)}
              data-password-options
            >
              <LuSlidersHorizontal aria-hidden />
              <HoverHint kind="help" hint={() => t(`${K}.openOptions`)} />
            </FlatButton>
          </>
        }
        inBox={
          shown && (
            <button
              type="button"
              aria-label={t(`${K}.copy`)}
              onMouseDown={e => e.preventDefault()}
              onClick={e => copy(e.currentTarget, shown.text)}
              data-password-copy
            >
              <CopyIndicator>
                <LuCopy aria-hidden />
              </CopyIndicator>
              <HoverHint kind="help" hint={() => t(`${K}.copy`)} />
            </button>
          )
        }
      />
      {anchor && !readOnly && (
        <ValuePopover
          anchor={anchor}
          triggerEl={anchor}
          placement="right-start"
          title={t(`${K}.optionsTitle`)}
          closeLabel={t(`${K}.closeOptions`)}
          className={styles.popover}
          onClose={() => setAnchor(null)}
        >
          <OptionsForm
            options={options}
            onChange={changed => {
              change(changed);
              if (shown) void make({ ...options, ...changed });
            }}
          />
        </ValuePopover>
      )}
    </>
  );
}
