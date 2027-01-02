/**
 * A variable's value in one environment as a secret's: the environment names it, and its value is
 * where every secret's is (stores/secrets.ts). A text that was typed there and is the secret's value
 * from then on is gone from what BinEye keeps, as an Input's is (make-secret.ts)
 */
import i18n from 'i18next';
import type {
  Variable,
  VariableEnvironment,
  VariableGroup,
} from '@shared/format/bitsmixer/variables';
import { newSecretRefusal } from '@shared/tools/bitsmixer/edit/node-name';
import { takesVariable } from '@shared/tools/bitsmixer/projection/request-own';
import { secretNameFrom } from '@shared/tools/bitsmixer/projection/secret';
import { valueIn, variableKey } from '@shared/tools/bitsmixer/projection/variables';
import { ask } from '@shared/ui/dialog-system/ask';
import { focusedWindow } from '@ui/owner-window';
import { askFields } from '@features/secrets/ask-fields';
import { canKeepOnDevice } from '@/bitsmixer/features/secrets/device';
import { dropReplies, forgetOldSteps } from '@/bitsmixer/features/secrets/make-secret';
import { askForNewSecret } from '@/bitsmixer/features/secrets/new-secret';
import { dropCopyOfVariables } from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import { flushHistory } from '@/bitsmixer/stores/history';
import { secretOf, setSecret } from '@/bitsmixer/stores/secrets';
import { documentSecretNames } from '@/bitsmixer/stores/sheets-store';
import { nameSecret, setValue, variablesNow, type ValuePlace } from '@/bitsmixer/stores/variables';

const K = 'tools.bitsmixer.nodes.variables.makeSecret';
const MAKE = 'tools.bitsmixer.nodes.secret.make';

export interface SecretPlace {
  group: VariableGroup;
  environment: VariableEnvironment;
  variable: Variable;
}

const placeOf = ({ group, environment, variable }: SecretPlace): ValuePlace => ({
  group: group.id,
  environment: environment.id,
  variable: variable.id,
});

/** The text there is now; empty for none */
function textAt({ group, environment, variable }: ValuePlace): string {
  const at = variablesNow()
    .groups.find(({ id }) => id === group)
    ?.environments.find(({ id }) => id === environment);
  const value = at && valueIn(at, variable);
  return value && 'text' in value ? value.text : '';
}

const refusalOf = (name: string) => newSecretRefusal(name, '', [], documentSecretNames());

/** One step of its own */
function name(at: ValuePlace, secret: string): void {
  flushHistory();
  nameSecret(at, secret);
  flushHistory();
}

/** The text that stands there is the secret's value */
function become(at: ValuePlace, secret: string, value: string): void {
  flushHistory();
  const key = variableKey(at.group, at.variable);
  dropReplies(value, goal => takesVariable(goal, key));
  dropCopyOfVariables(value);
  nameSecret(at, secret);
  setSecret(secret, value);
  forgetOldSteps();
}

/** What is said before a text is a secret's: also where else it stays, which isn't changed */
function noteFor({ group, environment, variable }: SecretPlace, text: string): string {
  const others = group.environments.filter(
    one => one.id !== environment.id && one.values[variable.id] === text
  );
  const note = i18n.t(`${MAKE}.${canKeepOnDevice() ? 'note' : 'noteInDocument'}`);
  if (!others.length) return note;
  const environments = others.map(one => one.name).join(', ');
  return `${i18n.t(`${K}.others`, { environments })}\n${note}`;
}

/** One that the document has already */
export async function takeSecretAt(place: SecretPlace, secret: string): Promise<void> {
  const at = placeOf(place);
  const text = textAt(at);
  if (!text || text !== secretOf(secret)) return name(at, secret);
  const yes = await ask({
    title: i18n.t(`${MAKE}.title`),
    content: noteFor(place, text),
    buttons: [{ label: i18n.t(`${MAKE}.confirm`), value: true }],
    cancel: i18n.t('ui.cancel'),
    window: focusedWindow(),
    icon: 'prompt',
  });
  if (yes === true && textAt(at) === text) become(at, secret, text);
}

/** Its environment is in the name only where there are several */
function offeredName({ group, environment, variable }: SecretPlace): string {
  const words = [...(group.environments.length > 1 ? [environment.name] : []), variable.name];
  return secretNameFrom(words.join(' ').toUpperCase(), made => refusalOf(made) !== null);
}

/** `onNamed`: it has no value yet, and is where one can be typed */
export async function newSecretAt(
  place: SecretPlace,
  onNamed: (secret: string) => void
): Promise<void> {
  const at = placeOf(place);
  const text = textAt(at);
  const offered = offeredName(place);
  if (!text) {
    let secret = '';
    const isNamed = await askFields<'name'>({
      title: i18n.t(`${K}.title`),
      fields: [{ name: 'name', label: i18n.t(`${MAKE}.name`), text: offered }],
      confirm: i18n.t(`${K}.confirm`),
      run: typed => {
        secret = typed.name.trim();
        const refused = refusalOf(secret);
        return Promise.resolve(
          refused && { field: 'name', text: i18n.t(refused.key, refused.values) }
        );
      },
    });
    // Only now: a dialog that is open takes the focus back from the field that opens
    if (!isNamed || refusalOf(secret)) return;
    onNamed(secret);
    name(at, secret);
    return;
  }
  await askForNewSecret({
    title: i18n.t(`${MAKE}.title`),
    name: offered,
    note: noteFor(place, text),
    confirm: i18n.t(`${MAKE}.confirm`),
    refusalOf,
    valueOf: () => Promise.resolve({ form: 'text', value: textAt(at) }),
    isAsItWas: (secret, { value }) =>
      Promise.resolve(textAt(at) === value && refusalOf(secret) === null),
    become: (secret, { value }) => become(at, secret, value),
    onlyKept: secret => i18n.t(`${K}.onlyKept`, { name: secret }),
  });
}

/** The value is a text again, and none until one is typed. An undo names the secret again */
export function takeNameAway(place: SecretPlace): void {
  flushHistory();
  setValue(placeOf(place), null);
  flushHistory();
}
