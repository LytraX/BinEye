/** The questions about a password that secrets are kept with: this device's, or a document's */
import i18n from 'i18next';
import { askFields, type FieldProblem } from './ask-fields';

const K = 'ui.secrets';

interface Asked {
  title: string;
  about?: string;
  confirm: string;
  /** What is wrong, said under the password it's about; null once it's done */
  run: (password: string, signal: AbortSignal) => Promise<string | null>;
}

/** The password there is. Whether it was taken */
export function askThePassword({
  label,
  run,
  ...asked
}: Asked & {
  label: string;
  other?: { label: string; onChoose: () => void };
}): Promise<boolean> {
  return askFields({
    ...asked,
    fields: [{ name: 'password', label, isSecret: true }],
    run: async ({ password }, _isOn, signal) => {
      const text = await run(password, signal);
      return text === null ? null : { field: 'password', text };
    },
  });
}

/** A first password, typed twice */
export function askPasswordTwice({
  label,
  run,
  ...asked
}: Asked & { label: string }): Promise<boolean> {
  return askFields({
    ...asked,
    fields: [
      { name: 'password', label, generates: { also: ['again'] } },
      { name: 'again', label: i18n.t(`${K}.again`), isSecret: true },
    ],
    note: i18n.t(`${K}.forgotten`),
    run: async ({ password, again }, _isOn, signal) => {
      if (password !== again) return { field: 'again', text: i18n.t(`${K}.notSame`) };
      const text = await run(password, signal);
      return text === null ? null : { field: 'password', text };
    },
  });
}

/** Another password for the one there is, which is asked for whether the secrets are open or not */
export function askToChangePassword({
  title,
  run,
}: {
  title: string;
  run: (current: string, password: string, signal: AbortSignal) => Promise<string | null>;
}): Promise<boolean> {
  type Field = 'current' | 'password' | 'again';
  const label = (field: Field) => i18n.t(`${K}.changePassword.${field}`);
  return askFields<Field>({
    title,
    fields: [
      { name: 'current', label: label('current'), isSecret: true },
      { name: 'password', label: label('password'), generates: { also: ['again'] } },
      { name: 'again', label: label('again'), isSecret: true },
    ],
    note: i18n.t(`${K}.forgotten`),
    confirm: i18n.t(`${K}.changePassword.confirm`),
    run: async (typed, _isOn, signal): Promise<FieldProblem<Field> | null> => {
      if (typed.password !== typed.again) return { field: 'again', text: i18n.t(`${K}.notSame`) };
      const text = await run(typed.current, typed.password, signal);
      return text === null ? null : { field: 'current', text };
    },
  });
}
