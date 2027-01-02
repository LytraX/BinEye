/** What a node is called when nobody named it */
import i18n from 'i18next';
import { opTitle } from '@shared/tools/bitsmixer/ops';
import { chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';

/** Each kind's own title; an op's is its name, a chain's and its ports' are the user's */
const KIND_TITLES = {
  tree: 'treeBuilder',
  file: 'file',
  input: 'input',
  'input.number': 'numberInput',
  'input.list': 'listInput',
  secret: 'secret',
  variables: 'variables',
  'request.http': 'request',
  reroute: 'reroute',
  'monitor.hex': 'hex',
  'monitor.text': 'text',
  'monitor.tree': 'tree',
  'monitor.check': 'check',
  'monitor.diff': 'diff',
  'monitor.report': 'report',
  'monitor.entropy': 'entropy',
  'monitor.image': 'image',
  'monitor.save': 'save',
} as const;
type TitledKind = keyof typeof KIND_TITLES;

export function kindTitle(kind: TitledKind): string {
  return i18n.t(`tools.bitsmixer.nodes.${KIND_TITLES[kind]}.title`);
}

const DOCUMENT_KINDS: Partial<Record<string, TitledKind>> = {
  source: 'file',
  numberInput: 'input.number',
  listInput: 'input.list',
};

/** A document node's kind by its ids: `recorder`, `monitor.graph` */
export function opaqueKind(raw: Record<string, unknown>): string {
  return typeof raw.monitorType === 'string'
    ? `${String(raw.type)}.${raw.monitorType}`
    : String(raw.type);
}

/**
 * What an opaque node is, from its document's fields: an op's name, the title of a kind this build
 * has at an older version, or null for a kind it doesn't know
 */
export function opaqueKindTitle(raw: Record<string, unknown>): string | null {
  if (raw.type === 'op' && typeof raw.op === 'string') return opTitle(raw.op);
  const kind = opaqueKind(raw);
  const known = DOCUMENT_KINDS[kind] ?? (kind in KIND_TITLES ? kind : null);
  return known ? kindTitle(known as TitledKind) : null;
}

/** A node's title without its name; `ref` is a File's source, whose file's name is the title */
export function unnamedNodeTitle(node: BmUiNode, ref: SourceDoc | undefined): string {
  switch (node.kind) {
    case 'file':
      return ref && 'name' in ref && typeof ref.name === 'string' ? ref.name : kindTitle('file');
    case 'chain':
      return chainTitle(node.definition);
    case 'variables':
      return node.definition?.name || kindTitle('variables');
    case 'chainInput':
    case 'chainOutput':
      return node.raw.name;
    case 'opaque':
      return opaqueKindTitle(node.raw) ?? opaqueKind(node.raw);
    case 'op':
      return opTitle(node.op);
    default:
      return kindTitle(node.kind);
  }
}
