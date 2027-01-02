/** What is done with a group of variables and its options from a menu: asked first, or named */
import i18n from 'i18next';
import type { VariableGroup, VariableOption } from '@shared/format/bitsmixer/variables';
import type { VariablesRefusal, VariableUses } from '@shared/tools/bitsmixer/edit/variables-edits';
import type { VariablesNode } from '@shared/tools/bitsmixer/projection/sheet';
import { valueIn } from '@shared/tools/bitsmixer/projection/variables';
import { cleanName, NAME_MAX, nameProblem, nameTaken } from '@shared/utils/names';
import { ask } from '@shared/ui/dialog-system/ask';
import { openTitleEditor } from '@features/node-canvas/nodes/name-editor';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';
import { ownerWindowOf } from '@ui/owner-window';
import {
  copyOption,
  deleteGroup,
  fixNode,
  pickOption,
  removeOption,
  removeVariable,
  renameGroup,
  renameOption,
  usesOf,
} from '@/bitsmixer/stores/variables';

const K = 'tools.bitsmixer.nodes.variables';

/** Why a variable can't have this name */
export const nameRefusedText = (why: VariablesRefusal, name: string): string =>
  i18n.t(`${K}.refused.${why}`, { name });

/** The same for a group or an option, whose names are any words */
function labelRefusedText(
  why: VariablesRefusal,
  text: string,
  taken: 'optionTaken' | 'groupTaken'
): string {
  const name = cleanName(text);
  if (why === 'taken') return i18n.t(`${K}.refused.${taken}`, { name });
  if (why !== 'name') return nameRefusedText(why, name);
  const problem = nameProblem(name);
  return problem ? i18n.t(`ui.names.${problem}`, { max: NAME_MAX }) : i18n.t(`${K}.refused.noName`);
}

const optionNumbered = (options: readonly VariableOption[]): string => {
  const names = options.map(({ name }) => name);
  for (let number = options.length + 1; ; number++) {
    const name = i18n.t(`${K}.optionName`, { number });
    if (!nameTaken(name, names)) return name;
  }
};

/** Why the group can't have this name, in words, or null */
export function nameGroup(id: string, text: string): string | null {
  const why = renameGroup(id, text);
  return why && labelRefusedText(why, text, 'groupTaken');
}

export const askGroupName = (group: VariableGroup, title: HTMLElement): void =>
  openTitleEditor(title, { value: group.name, onName: text => nameGroup(group.id, text) });

/** The option for the document, or for the node that always shows one */
export function chooseOption(group: VariableGroup, option: string, node?: VariablesNode): void {
  if (node?.option === undefined) pickOption({ group: group.id, option });
  else fixNode(node.id, option);
}

/** A copy of the option shown, and then it is the one shown */
export function askNewOption(
  group: VariableGroup,
  shown: VariableOption,
  anchorEl: HTMLElement,
  node?: VariablesNode
): void {
  const { openPopper, closePopper } = useEditPopperStore.getState();
  openPopper({
    anchorEl,
    defaultValue: optionNumbered(group.options),
    onConfirm: text => {
      const added = copyOption({ group: group.id, option: shown.id }, text);
      if ('refused' in added)
        return { valid: false, error: labelRefusedText(added.refused, text, 'optionTaken') };
      chooseOption(group, added.id, node);
      return { valid: true };
    },
    onClose: closePopper,
  });
}

export const askOptionName = (
  group: VariableGroup,
  { id, name }: VariableOption,
  anchorEl: HTMLElement
): void =>
  openTitleEditor(anchorEl, {
    value: name,
    onName: text => {
      const why = renameOption({ group: group.id, option: id }, text);
      return why && labelRefusedText(why, text, 'optionTaken');
    },
  });

const usesText = ({ count, places }: VariableUses): string =>
  count ? i18n.t(`${K}.ask.uses`, { count, places: places.join(', ') }) : i18n.t(`${K}.ask.unused`);

async function sure(
  verb: 'remove' | 'delete',
  name: string,
  content: string,
  from: Element | null
): Promise<boolean> {
  const confirm = verb === 'remove' ? 'confirmRemove' : 'confirmDelete';
  const yes = await ask({
    title: i18n.t(`${K}.ask.${verb}`, { name }),
    content,
    buttons: [{ label: i18n.t(`${K}.ask.${confirm}`), value: true, color: 'danger' }],
    cancel: i18n.t('ui.cancel'),
    icon: 'warning',
    window: ownerWindowOf(from),
  });
  return yes === true;
}

/** `from`: where it was asked, for the window of the question */
export async function askRemoveOption(
  group: VariableGroup,
  { id, name }: VariableOption,
  from: Element | null
): Promise<void> {
  if (await sure('remove', name, i18n.t(`${K}.ask.optionValues`), from))
    removeOption({ group: group.id, option: id });
}

export async function askRemoveVariable(
  group: VariableGroup,
  variable: string,
  from: Element | null
): Promise<void> {
  const name = group.variables.find(({ id }) => id === variable)?.name ?? '';
  const uses = usesOf(group.id, variable);
  const isEmpty = group.options.every(option => valueIn(option, variable) === null);
  if ((isEmpty && !uses.count) || (await sure('remove', name, usesText(uses), from)))
    removeVariable({ group: group.id, variable });
}

export async function askDeleteGroup(group: VariableGroup, from: Element | null): Promise<void> {
  if (await sure('delete', group.name, usesText(usesOf(group.id)), from)) deleteGroup(group.id);
}
