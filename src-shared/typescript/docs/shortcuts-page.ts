/** The page of every shortcut, by where it works: the app's own, and the keys of its controls */
import { CONTROL_KEYS, type ControlKeysId } from '../shortcuts/control-keys';
import {
  SHORTCUT_PLACES,
  SHORTCUTS,
  waysOf,
  type KeysSpec,
  type ShortcutId,
  type ShortcutPlace,
} from '../shortcuts/shortcuts';
import { docAddress, type DocLanguage } from './address';
import { heading, type Block, type Inline } from './body';
import { keysData, type KeyNames, type KeysData } from './keys';
import type { DocSearchEntry } from './page';
import type { ListPage, Trail } from './reference';

export interface ShortcutsTexts {
  title: string;
  description: string;
  /** The line of *The app*'s page */
  line: string;
  head: { does: string; keys: string };
  places: Record<ShortcutPlace, { title: string; line: string }>;
  /** What each does, as a command: "Undo the last change" */
  does: Record<ShortcutId | ControlKeysId, string>;
}

/** Each with its keys, the app's own before the controls' */
const LISTED_KEYS = { ...SHORTCUTS, ...CONTROL_KEYS } as Record<
  ShortcutId | ControlKeysId,
  KeysSpec
>;

const paragraph = (text: string): Block => ({ kind: 'paragraph', children: [text] });

type ListedId = keyof typeof LISTED_KEYS;
const IDS = Object.keys(LISTED_KEYS) as ListedId[];

const rowId = (id: ListedId) => id.replace('.', '-').toLowerCase();

/** The row every one has on the page, by its id */
export const SHORTCUT_ROWS: ReadonlyMap<string, string> = new Map(IDS.map(id => [id, rowId(id)]));

export const shortcutsAddress = (language: DocLanguage) =>
  docAddress(language, 'reference', 'shortcuts');

/** What people type for a shortcut: `ctrl+g`, `cmd+g`, `esc` */
function typedForms(spec: KeysSpec, names: KeyNames): string[] {
  const written = [...waysOf(spec, false), ...waysOf(spec, true)].map(way =>
    way.replace('Control', 'Ctrl')
  );
  const forms = written.flatMap(way => {
    const named = way
      .split('+')
      .map(part => names[part] ?? part)
      .join('+');
    return [way, named, ...(/Ctrl/.test(way) ? [way.replace('Ctrl', 'Cmd')] : [])];
  });
  return [...new Set(forms.map(form => form.toLowerCase()))];
}

/** One of them as a guide names it, by its first way */
export function shortcutNamed(id: string, names: KeyNames): KeysData {
  const spec = (LISTED_KEYS as Partial<Record<string, KeysSpec>>)[id];
  if (!spec) throw new Error(`there is no shortcut "${id}"`);
  const { keys, mac } = spec;
  return keysData({ keys: keys.slice(0, 1), ...(mac ? { mac: mac.slice(0, 1) } : {}) }, names);
}

export function shortcutsPage(
  language: DocLanguage,
  texts: ShortcutsTexts,
  names: KeyNames,
  trail: Trail
): ListPage {
  const address = shortcutsAddress(language);
  const cell = (id: ListedId): Inline => ({
    kind: 'component',
    name: 'Keys',
    data: keysData(LISTED_KEYS[id], names),
  });
  const body = SHORTCUT_PLACES.flatMap((place): Block[] => {
    const ids = IDS.filter(id => LISTED_KEYS[id].place === place);
    const { title, line } = texts.places[place];
    return [
      heading(place.toLowerCase(), title),
      ...(line ? [paragraph(line)] : []),
      {
        kind: 'table',
        head: [[texts.head.does], [texts.head.keys]],
        rows: ids.map(id => [[texts.does[id]], [cell(id)]]),
        rowIds: ids.map(rowId),
      },
    ];
  });
  const search = IDS.map(
    (id): DocSearchEntry => ({
      title: texts.does[id],
      address: `${address}#${rowId(id)}`,
      place: `${texts.title} · ${texts.places[LISTED_KEYS[id].place].title}`,
      aliases: typedForms(LISTED_KEYS[id], names),
      words: [],
    })
  );
  return {
    page: {
      address,
      kind: 'list',
      section: 'app',
      title: texts.title,
      description: [texts.description],
      trail,
      search: { aliases: ['Keyboard', 'Hotkeys', 'Key bindings'], words: [] },
      body,
    },
    line: texts.line,
    search,
  };
}
