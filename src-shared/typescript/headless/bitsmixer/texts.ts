/** What the app says of a sheet's nodes and their errors */
import {
  errorKey,
  errorText,
  setChainTitleOfDiagnostic,
  setWireEndOfDiagnostic,
} from '../../tools/bitsmixer/ops';
import { chainDiagnosticTitle, chainErrorText } from '../../tools/bitsmixer/chain-path';
import { unnamedNodeTitle } from '../../tools/bitsmixer/node-titles';
import { LIST_LINES_OP } from '../../tools/bitsmixer/projection/list-producer';
import { wireEndText } from '../../tools/bitsmixer/wire-end-text';
import { givenName } from '../../tools/bitsmixer/projection/node-names';
import type { BmSheet, BmUiNode } from '../../tools/bitsmixer/projection/sheet';
import type { SourceDoc } from '../../format/bitsmixer/schema';
import type { RunError } from '../output';
import { hasText, say } from '../texts';

/** An unwired view's error: scripts read the key, and the sentence is the sidebar's */
export const NOT_WIRED = 'tools.bitsmixer.sidebar.noInput';
const NOT_WIRED_TEXT = 'ui.monitorSidebar.noInput';

export type RefOf = (source: string) => SourceDoc | undefined;

/** A node's kind, or its file's name: what its header shows when nobody named it */
export function kindTitleOf(node: BmUiNode, refOf: RefOf): string {
  return unnamedNodeTitle(
    node,
    node.kind === 'file' && node.source !== null ? refOf(node.source) : undefined
  );
}

export function titleOf(node: BmUiNode, refOf: RefOf): string {
  return givenName(node) ?? kindTitleOf(node, refOf);
}

function sentenceOf(
  sheet: BmSheet,
  node: BmUiNode | undefined,
  error: RunError,
  refOf: RefOf
): string {
  const { key, values = {}, path } = error;
  if (key === NOT_WIRED) return say(NOT_WIRED_TEXT);
  if (hasText(key)) return say(key, values);
  if (!hasText(errorKey(key))) return say('cli.output.failed', { message: values.message ?? key });
  setChainTitleOfDiagnostic((id, definition) => chainDiagnosticTitle(sheet, id, definition));
  setWireEndOfDiagnostic((end, at, definition) =>
    wireEndText(sheet, end, at, one => titleOf(one, refOf), definition)
  );
  const said = { key, values, node: path ?? error.node };
  if (node?.kind === 'chain') return chainErrorText(sheet, node.id, said);
  const op =
    node?.kind === 'op' ? node.op : node?.kind === 'input.list' ? LIST_LINES_OP : undefined;
  return errorText(said, op);
}

/** An error with the app's sentence for it, and the title of the node it's on */
export function withText(sheet: BmSheet, error: RunError, refOf: RefOf): RunError {
  const node = sheet.nodes.find(({ id }) => id === error.node);
  const { key, values, cause, ...place } = error;
  return {
    key,
    ...(values ? { values } : {}),
    text: sentenceOf(sheet, node, error, refOf),
    ...place,
    ...(node ? { nodeTitle: titleOf(node, refOf) } : {}),
    ...(cause ? { cause: withText(sheet, cause, refOf) } : {}),
  };
}
