/** What a password is made of, in the popover beside *Generate* */
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PASSWORD_LIMITS,
  passwordGenerator,
  SYMBOL_SETS,
  SYMBOLS_OF,
  type PasswordOptions as Options,
} from '@shared/utils/password/password';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { MenuSelect } from '@ui/controls/menu-select/menu-select';
import { NumberField } from '@ui/controls/number-field/number-field';
import { Segmented } from '@ui/controls/segmented/segmented';
import { TextField } from '@ui/controls/text-field/text-field';
import { SettingSwitch } from '@ui/settings-page/setting-switch';
import { problemText } from './make-password';
import styles from './password-options.module.scss';

const K = 'ui.passwords';

type Named<T> = { [Name in keyof Options]: Options[Name] extends T ? Name : never }[keyof Options];
type OnOff = Named<boolean>;
type Amount = 'length' | 'words' | 'groupSize';
type Typed = 'ownSymbols' | 'leaveOut' | 'groupSeparator' | 'wordSeparator';

export function PasswordOptions({
  options,
  isForTests = false,
  onChange,
}: {
  options: Options;
  /** Others can work these out, so they have no strength to say */
  isForTests?: boolean;
  onChange: (change: Partial<Options>) => void;
}) {
  const { t } = useTranslation();
  const label = (name: keyof Options) => t(`${K}.options.${name}`);
  const row = (name: keyof Options, control: ReactNode, hint?: string) => (
    <Row label={label(name)} hint={hint}>
      {control}
    </Row>
  );
  const onOff = (name: OnOff, hint?: string) =>
    row(
      name,
      <SettingSwitch
        checked={options[name]}
        label={label(name)}
        onChange={isOn => onChange({ [name]: isOn })}
      />,
      hint
    );
  const amount = (name: Amount) =>
    row(
      name,
      <NumberField
        value={options[name]}
        min={1}
        max={PASSWORD_LIMITS[name]}
        label={label(name)}
        className={styles.number}
        onChange={value => value !== null && onChange({ [name]: value })}
      />
    );
  const typed = (name: Typed, placeholder: string) =>
    row(
      name,
      <div className={styles.typed}>
        <TextField
          value={options[name]}
          label={label(name)}
          lines={false}
          compact
          placeholder={placeholder}
          onChange={text => onChange({ [name]: text })}
        />
      </div>
    );
  const generator = passwordGenerator(options);
  const kinds = (['characters', 'words'] as const).map(value => ({
    value,
    label: t(`${K}.of.${value}`),
  }));
  return (
    <div className={styles.options}>
      <Segmented
        fills
        label={label('of')}
        value={options.of}
        options={kinds}
        onChange={of => onChange({ of })}
      />
      {options.of === 'words' ? (
        <>
          {amount('words')}
          {typed('wordSeparator', t(`${K}.none`))}
          {onOff('capitals')}
          {onOff('addDigit')}
        </>
      ) : (
        <>
          {amount('length')}
          <div className={styles.pairs}>
            {onOff('lower')}
            {onOff('upper')}
            {onOff('digits')}
            {onOff('symbols')}
          </div>
          {options.symbols &&
            row(
              'symbolSet',
              <MenuSelect
                value={options.symbolSet}
                label={label('symbolSet')}
                options={SYMBOL_SETS.map(value => ({
                  value,
                  label: t(`${K}.sets.${value}`),
                  hint: SYMBOLS_OF[value],
                }))}
                onChange={symbolSet => onChange({ symbolSet })}
              />
            )}
          {options.symbols && options.symbolSet === 'own' && typed('ownSymbols', '!?#')}
          {onOff('oneOfEach')}
          {onOff('noLookAlikes', t(`${K}.lookAlikesHint`))}
          {typed('leaveOut', t(`${K}.none`))}
          {onOff('letterFirst')}
          {onOff('groups')}
          {options.groups && amount('groupSize')}
          {options.groups && typed('groupSeparator', t(`${K}.none`))}
        </>
      )}
      {'key' in generator ? (
        <div className={styles.problem} role="alert">
          {problemText(t, generator)}
        </div>
      ) : (
        !isForTests && (
          <div className={styles.strength}>{t(`${K}.strength`, { bits: generator.strength })}</div>
        )
      )}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className={styles.row} role="group" aria-labelledby={id}>
      <span id={id} className={styles.label}>
        {label}
        {hint && <HoverHint kind="help" hint={() => hint} />}
      </span>
      {children}
    </div>
  );
}
