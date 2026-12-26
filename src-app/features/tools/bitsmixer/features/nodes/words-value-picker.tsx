/**
 * The list a Number is linked from: the values of the document open in Words and of those this one
 * is linked to, sheet by sheet, then *Another file…*. One list for the canvas, opened by a node's
 * menu or its link's popover
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import { create } from 'zustand';
import type { DocumentValue, DocumentValues } from '@shared/tools/words/document-values';
import { isLinkedNumber, linkedFileKey } from '@shared/tools/bitsmixer/links/words-link';
import { DropAddPopover, type DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import { showSnack } from '@shared/ui/snack';
import { openWords } from '@features/tools/open-words';
import {
  chooseWordsFile,
  linkNumber,
  takeOpenWords,
  type LinkedFile,
  type WordsFile,
} from '@/bitsmixer/features/document/words-links';
import {
  numberIn,
  useLinkedValues,
  valuesNow,
  type LinkedDocument,
} from '@/bitsmixer/stores/linked-values';
import { linkedNumbers } from '@/bitsmixer/stores/sheets-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

interface Picking {
  node: string;
  /** The screen point it opens at, by the node */
  at: { x: number; y: number };
  /** A file just chosen: its values alone */
  chosen?: WordsFile;
}

interface PickerState {
  picking: Picking | null;
  /** The list for a Number, or the file dialog when there's no document to list */
  openFor: (node: string) => Promise<void>;
  chooseFile: (node: string) => Promise<void>;
  close: () => void;
}

/** Where a node's list opens: under its header */
function besideNode(id: string): Picking['at'] {
  const node = document.querySelector(`[data-node-canvas-node="${CSS.escape(id)}"]`);
  const header = node?.querySelector('[data-bm-node-header]')?.firstElementChild ?? node;
  const box = header?.getBoundingClientRect();
  return box ? { x: box.left, y: box.bottom } : { x: innerWidth / 2, y: innerHeight / 3 };
}

/** The documents with values that Numbers are linked to now, each file once; `own` goes first */
function linkedDocuments(own?: string | null): LinkedDocument[] {
  const { documents } = useLinkedValues.getState();
  const order = (key: string) => (documents[key].open ? 2 : Number(key === own));
  const keys = [...new Set(linkedNumbers().map(({ link }) => linkedFileKey(link)))]
    .filter(key => documents[key] && valuesNow(documents[key]))
    .sort((a, b) => order(b) - order(a));
  const byFile = new Map<string, LinkedDocument>();
  for (const key of keys) {
    const file = documents[key].read?.real ?? key;
    if (!byFile.has(file)) byFile.set(file, documents[key]);
  }
  return [...byFile.values()];
}

/** The document open in Words, unless it's one of those linked already */
function wordsDocument(known: readonly LinkedDocument[]) {
  return known.some(({ open }) => open) ? null : openWords();
}

const failed = (error: unknown) =>
  void showSnack(error instanceof Error ? error.message : String(error), { variant: 'error' });

export const useValuePicker = create<PickerState>((set, get) => ({
  picking: null,
  async openFor(node) {
    takeOpenWords();
    if (!openWords() && !linkedDocuments().length) return get().chooseFile(node);
    set({ picking: { node, at: besideNode(node) } });
  },
  async chooseFile(node) {
    set({ picking: null });
    try {
      const chosen = await chooseWordsFile();
      if (chosen === 'notWords') return sayNotWords();
      if (chosen) set({ picking: { node, at: besideNode(node), chosen } });
    } catch (error) {
      failed(error);
    }
  },
  close: () => set({ picking: null }),
}));

export function sayNotWords(): void {
  showSnack(i18n.t('tools.bitsmixer.link.chosenNotWords'), { variant: 'warning' });
}

interface Choice extends DropEntry {
  /** What it's found by beside its name; null: always listed */
  about: string | null;
  pick(node: string): void;
}

/** A number of hundreds of digits by its first and last ones: the row is for its name */
const cut = (text: string) => (text.length > 24 ? `${text.slice(0, 12)}…${text.slice(-6)}` : text);

/** Letters whatever their case and accents, in any alphabet */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * By every word typed, in the document's order: its sheets stay together. By the names alone while
 * one has them all, so the first isn't another value of a sheet called like it
 */
function search(entries: readonly Choice[], query: string): Choice[] {
  const words = plain(query).split(/\s+/);
  const by = (text: string) => words.every(word => plain(text).includes(word));
  const named = entries.filter(({ title, about }) => about !== null && by(title));
  return entries.filter(
    entry =>
      entry.about === null ||
      (named.length ? named.includes(entry) : by(`${entry.title} ${entry.about}`))
  );
}

export function WordsValuePicker() {
  const picking = useValuePicker(s => s.picking);
  return picking && <ValueList key={picking.node} {...picking} />;
}

function ValueList({ node: id, at, chosen }: Picking) {
  const { t } = useTranslation();
  const { chooseFile, close } = useValuePicker.getState();
  const documents = useLinkedValues(s => s.documents);
  const node = useSheetStore(s => s.nodes.find(n => n.id === id));
  const own = node && isLinkedNumber(node) ? linkedFileKey(node.link) : null;
  const entries = useMemo((): Choice[] => {
    const known = linkedDocuments(own);
    const words = wordsDocument(known);
    const { name = '', path = null, values } = words ?? {};
    const listed: { name: string; values?: DocumentValues; to: LinkedFile }[] = chosen
      ? [{ name: chosen.name, values: chosen.values, to: chosen }]
      : [
          ...(values && path !== null
            ? [{ name, values, to: { name, path, values, open: true } }]
            : []),
          ...known.map(document => ({
            name: document.link.name,
            values: valuesNow(document),
            to: document.link,
          })),
        ];
    const unsaved = !chosen && words && path === null;
    const choice =
      (name: string, sheet: string, to: LinkedFile) =>
      (value: DocumentValue, k: number): Choice => {
        const number = numberIn(value.value);
        const refused = typeof number === 'string';
        return {
          key: [name, value.sheet, value.node, value.port, k].join('\u0000'),
          title: value.label,
          group: sheet,
          ...(listed.length > 1 && { groupIn: name }),
          ...(refused
            ? { detail: t(`tools.bitsmixer.link.refused.${number}`) }
            : {
                digits: cut(number.text),
                detail: t('tools.bitsmixer.link.width', { bits: number.bits }),
              }),
          disabled: refused,
          about: [value.kind, sheet, name, refused ? '' : number.text].join(' '),
          pick: target => void linkNumber(target, to, value).catch(failed),
        };
      };
    return [
      ...(unsaved
        ? [
            {
              key: 'never-saved',
              title: name,
              detail: t('tools.bitsmixer.link.saveFirst'),
              disabled: true,
              about: '',
              pick: () => undefined,
            },
          ]
        : []),
      ...listed.flatMap(({ name, values, to }) =>
        (values?.list() ?? []).flatMap(sheet => sheet.values.map(choice(name, sheet.name, to)))
      ),
      {
        key: 'another-file',
        title: t('tools.bitsmixer.link.anotherFile'),
        group: '',
        about: null,
        pick: target => void chooseFile(target),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- documents: linkedDocuments reads them
  }, [documents, chosen, own, t, chooseFile]);
  if (!node) return null;
  return (
    <DropAddPopover
      carrying={chosen?.name}
      entries={entries}
      at={at}
      search={search}
      onPick={choice => {
        close();
        choice.pick(id);
      }}
      onCancel={close}
    />
  );
}
