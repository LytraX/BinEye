/** What a text takes by name, as the places that show the text say it */
import { useMemo } from 'react';
import i18n from 'i18next';
import type { VariablesRead } from '@shared/format/bitsmixer/variables';
import { edgeTo } from '@shared/domain/edges';
import { filledAddress } from '@shared/tools/bitsmixer/projection/request-build';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { templateSlotOf } from '@shared/tools/bitsmixer/projection/template';
import {
  namedValue,
  variableInto,
  withGroups,
  withNames,
  type NamedValue,
  type VariableValue,
} from '@shared/tools/bitsmixer/projection/variables';
import { secretOf } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useVariablesTyped } from './draft';

const K = 'tools.bitsmixer.nodes.variables';

/** "Server, my laptop"; the environment only where there are several */
export const fromText = ({ group, environment }: NamedValue): string =>
  environment && group.environments.length > 1
    ? i18n.t(`${K}.from`, { group: group.name, environment: environment.name })
    : group.name;

/** A value as one line, or why there is none. A secret's is never more than covered */
export function valueText(value: VariableValue): string {
  if (!value || ('secret' in value && !secretOf(value.secret))) return i18n.t(`${K}.noValue`);
  if ('problem' in value) return i18n.t(`${K}.${value.problem}Value`);
  if ('secret' in value) return i18n.t(`${K}.coveredValue`);
  return value.text.replace(/\r\n?|\n/g, ' ↵ ') || i18n.t('tools.bitsmixer.strip.empty');
}

/** The sheet's variables with what is typed now; a chain's inside takes none by name */
function useSheetVariables(): VariablesRead | undefined {
  const typed = useVariablesTyped();
  return useSheetStore(s => s.variables) && typed;
}

/** The variable that a port takes by name; null where it has a wire, or no variable has the name */
export function useNamedValue(node: string, port: string): NamedValue | null {
  const name = templateSlotOf(port);
  const isWired = useSheetStore(s => name !== null && !!edgeTo(s.edges, { node, port }));
  const variables = useSheetVariables();
  return useMemo(
    () => (variables && name !== null && !isWired ? namedValue(variables, name) : null),
    [variables, name, isWired]
  );
}

/** A request's address with the variables it takes in their places; null when it takes none */
export function useFilledAddress(node: RequestNode): string | null {
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const variables = useSheetVariables();
  return useMemo(() => {
    if (!variables?.groups.length || !node.address.includes('{{')) return null;
    const sheet = withNames({ nodes: withGroups(nodes, variables), edges, variables });
    return filledAddress(node, {
      isWired: port => !!edgeTo(edges, { node: node.id, port }),
      textOf: port => {
        const { text, secret } = variableInto(sheet, { node: node.id, port }) ?? {};
        return secret === undefined ? text : i18n.t('tools.bitsmixer.covered.written');
      },
    });
  }, [node, nodes, edges, variables]);
}
