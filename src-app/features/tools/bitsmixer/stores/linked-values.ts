/**
 * What the Numbers linked to Words show now: the one place that answers it, from the documents
 * their links name, for the nodes, the engine's graph and a save.
 *
 * - A link's document is found by its file, never by its node, so an undo, a copy and two Numbers of
 *   one value need nothing of their own. features/document/words-links.ts reads the documents.
 * - A node keeps the number it was opened or linked with: one that arrives is no edit. A save writes
 *   the number shown (`savedNumbers`).
 */
import { create } from 'zustand';
import type { LinkPath, WordsLink } from '@shared/format/bitsmixer/schema';
import {
  isLinkedNumber,
  linkedFileKey,
  linkedPlace,
  linkedValueKey,
  withLinkedNumber,
  type LinkedNumber,
  type LinkedNumberNode,
} from '@shared/tools/bitsmixer/links/words-link';
import type { BmUiNode, NumberInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  wholeNumber,
  type DocumentValues,
  type NotWhole,
  type ValueAddress,
} from '@shared/tools/words/document-values';
import type { ComputedValue } from '@shared/tools/words/node-values';
import type { SourceState } from './source-store';

/** A linked file's states, but for `changed`: a Words document's new value is taken at once */
export type LinkedFileState = Exclude<SourceState, 'changed' | 'needs-permission'>;

export interface LinkedDocument {
  link: Pick<WordsLink, 'name' | 'path'>;
  state: LinkedFileState;
  /** Why: what a linked file's detail says (source-store.ts) */
  detail?: string;
  /** Where the file is, or the place that waits for Allow */
  path?: string;
  network?: boolean;
  /** The file as it was read last: where it really is, and what tells that it changed since */
  read?: { path: string; size: number; mtime: string | null };
  values?: DocumentValues;
}

interface LinkedValuesState {
  /** By `linkedFileKey` */
  documents: Record<string, LinkedDocument>;
  /** The last whole number each link gave this session, by `linkedValueKey` */
  last: Record<string, LinkedNumber>;
}

export const useLinkedValues = create<LinkedValuesState>(() => ({ documents: {}, last: {} }));

/**
 * What a link gives. `state`: its file's while that can't be read, `gone` without its sheet or
 * node, a `NotWhole` for a value that isn't one, or `unread` where nothing reads links
 */
export interface LinkAnswer {
  state: LinkedFileState | 'gone' | NotWhole | 'unread';
  /** The number it shows and feeds: null where the value isn't a whole number now */
  number: LinkedNumber | null;
  /** The last it had */
  last: LinkedNumber;
  /** The value's name of now, or the one it had */
  label: string;
  /** Where `number` is from */
  from: 'file' | 'last';
  document?: LinkedDocument;
}

const fieldsOf = ({ text, bits, signed }: { text: string; bits: number; signed: boolean }) => ({
  text,
  bits: bits as LinkedNumber['bits'],
  signed,
});

/** A Words value as a Number has it, or why it can't */
export function numberIn(value: ComputedValue): LinkedNumber | NotWhole {
  const whole = wholeNumber(value);
  return whole.ok ? fieldsOf(whole) : whole.why;
}

function given(values: DocumentValues, place: ValueAddress): LinkedNumber | NotWhole | 'gone' {
  const found = values.at(place);
  return found ? numberIn(found.value) : 'gone';
}

export function linkAnswer(
  node: LinkedNumberNode,
  { documents, last }: LinkedValuesState = useLinkedValues.getState()
): LinkAnswer {
  const document = documents[linkedFileKey(node.link)];
  const had = last[linkedValueKey(node.link)] ?? fieldsOf(node);
  const { label } = document?.values?.at(linkedPlace(node.link)) ?? node.link;
  const kept = { number: had, last: had, label, from: 'last', document } as const;
  if (!document) return { ...kept, state: 'unread' };
  if (document.state !== 'ready' || !document.values) return { ...kept, state: document.state };
  const value = given(document.values, linkedPlace(node.link));
  if (value === 'gone') return { ...kept, state: value };
  const read = { last: had, label, from: 'file', document } as const;
  return typeof value === 'string'
    ? { ...read, state: value, number: null }
    : { ...read, state: 'ready', number: value };
}

/** A Number as it is now, a linked one with its link's; null while that has no number */
export function shownNumber(
  node: NumberInputNode,
  state: LinkedValuesState = useLinkedValues.getState()
): NumberInputNode | null {
  if (!isLinkedNumber(node)) return node;
  const { number } = linkAnswer(node, state);
  return number && withLinkedNumber(node, number, node.link);
}

/** The linked Numbers that have no number now, as a key for what is computed from it */
export function numbersWithout(nodes: readonly BmUiNode[], state: LinkedValuesState): string {
  return nodes
    .filter(node => isLinkedNumber(node) && !linkAnswer(node, state).number)
    .map(node => node.id)
    .join(' ');
}

export function patchDocument(key: string, fields: Partial<LinkedDocument>): void {
  useLinkedValues.setState(({ documents }) =>
    documents[key] ? { documents: { ...documents, [key]: { ...documents[key], ...fields } } } : {}
  );
}

/**
 * A document's new contents, or its new state. `links`: the document's links there are, whose
 * numbers of before stay the last ones where the new contents have none
 */
export function setDocument(
  key: string,
  document: LinkedDocument,
  links: readonly LinkedNumberNode[]
): void {
  useLinkedValues.setState(state => {
    const last = { ...state.last };
    for (const values of [state.documents[key]?.values, document.values])
      for (const { link } of links) {
        const value = values && linkedFileKey(link) === key && given(values, linkedPlace(link));
        if (value && typeof value === 'object') last[linkedValueKey(link)] = value;
      }
    return { documents: { ...state.documents, [key]: document }, last };
  });
}

/** Another document in BitsMixer: its links are its own, and allowed on their own */
export function clearLinkedValues(): void {
  useLinkedValues.setState({ documents: {}, last: {} });
}

/** A saved link's path: from the document's folder when it has one, and in full */
export type PathFrom = (absolute: string) => LinkPath;

/**
 * The nodes as a save writes them: each linked Number with the number it shows, the value's name of
 * now, and the file where it was found
 */
export function savedNumbers(nodes: BmUiNode[], pathFrom: PathFrom): BmUiNode[] {
  if (!nodes.some(isLinkedNumber)) return nodes;
  const state = useLinkedValues.getState();
  return nodes.map(node => {
    if (!isLinkedNumber(node)) return node;
    const { number, last, label, document } = linkAnswer(node, state);
    const { link } = node;
    const found = document?.read?.path;
    const path = found ? { ...link.path, ...pathFrom(found) } : link.path;
    return withLinkedNumber(node, number ?? last, { ...link, label, ...(path ? { path } : {}) });
  });
}
