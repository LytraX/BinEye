/**
 * The page of every setting, by the settings screen's sections, in the app's own texts. A test opens
 * the screen's sections and compares: a setting that is on one of the two only fails it
 * (src-app/features/settings/settings-docs.test.tsx).
 */
import {
  EMBED_PRESETS_MIB,
  VSCODE_SETTINGS,
  type VsCodeSettingName,
} from '../settings/vscode-settings';
import { docAddress, type DocLanguage } from './address';
import { heading, type Block, type Field, type Inline } from './body';
import type { DocComponentData } from './components';
import type { DocSearchEntry } from './page';
import type { ListPage, Trail } from './reference';
import { fill, textAt, type DocsPageTexts } from './texts';

/** The sections of the screen, by the last part of their address (none for the first) */
type SettingsPlace = 'general' | 'words' | 'bitsmixer';

interface SettingSpec {
  section: SettingsPlace;
  /** The app's texts, by their keys: its group, its name, what it does, and a line under it */
  group: string;
  label: string;
  hint?: string;
  note?: string;
  /** Other words the search finds it by */
  aliases?: string[];
}

/** VS Code updates the app there and gives it its own theme, so it has neither of the first two */
type SettingId = 'updates' | 'appearance' | VsCodeSettingName;

/** By their `data-setting` on the screen, in its order */
const SPECS: Record<SettingId, SettingSpec> = {
  updates: {
    section: 'general',
    group: 'ui.updates.title',
    label: 'ui.updates.setting',
    hint: 'ui.updates.settingHint',
  },
  appearance: {
    section: 'general',
    group: 'ui.settings.general',
    label: 'ui.settings.appearance',
    aliases: ['Theme', 'Dark mode', 'Light mode'],
  },
  showTooltips: {
    section: 'general',
    group: 'ui.settings.general',
    label: 'ui.settings.showTooltips',
    hint: 'ui.settings.showTooltipsHint',
  },
  'words.calculator.dragLock': {
    section: 'words',
    group: 'tools.words.settings.calculator',
    label: 'tools.words.settings.dragLock',
    hint: 'tools.words.settings.dragLockHint',
  },
  'words.calculator.exportPngScale': {
    section: 'words',
    group: 'tools.words.settings.calculator',
    label: 'ui.sheetExport.scaleSetting',
    hint: 'ui.sheetExport.scaleSettingHint',
  },
  'bitsmixer.sheet.dragLock': {
    section: 'bitsmixer',
    group: 'tools.bitsmixer.settings.sheet',
    label: 'tools.bitsmixer.settings.dragLock',
    hint: 'tools.bitsmixer.settings.dragLockHint',
  },
  'bitsmixer.sheet.converters': {
    section: 'bitsmixer',
    group: 'tools.bitsmixer.settings.sheet',
    label: 'tools.bitsmixer.settings.converters',
    hint: 'tools.bitsmixer.settings.convertersHint',
  },
  'bitsmixer.sheet.exportPngScale': {
    section: 'bitsmixer',
    group: 'tools.bitsmixer.settings.sheet',
    label: 'ui.sheetExport.scaleSetting',
    hint: 'ui.sheetExport.scaleSettingHint',
  },
  'bitsmixer.embedAddedFilesUpTo': {
    section: 'bitsmixer',
    group: 'tools.bitsmixer.settings.files',
    label: 'tools.bitsmixer.settings.embedUpTo',
    hint: 'tools.bitsmixer.settings.embedUpToHint',
    note: 'tools.bitsmixer.settings.inputLoads',
  },
};

const IDS = Object.keys(SPECS) as SettingId[];

const SECTION_TITLES: Record<SettingsPlace, string> = {
  general: 'ui.settings.general',
  words: 'tools.words.settings.title',
  bitsmixer: 'tools.bitsmixer.settings.title',
};

export interface SettingsPageTexts {
  title: string;
  description: string;
  /** The line of *The app*'s page */
  line: string;
  /** How the sections are reached, over the first */
  intro: string;
  /** In VS Code they are elsewhere */
  vscode: string;
  kinds: { switch: string; choice: string };
  /** The update check's default, which isn't a value: it's asked */
  asked: string;
  /** What is said of the update check beside its own hint: when, where, and what the server keeps */
  updateCheck: string[];
}

interface SettingsSource {
  language: DocLanguage;
  texts: DocsPageTexts;
  /** The app's texts as its own keys find them: `ui`, `tools` */
  screen: unknown;
  /** The privacy policy's address */
  privacyPolicy: string;
}

const addressOf = (section: SettingsPlace) =>
  section === 'general' ? '/settings' : `/settings/${section}`;

const rowId = (id: string) => id.split('.').join('-').toLowerCase();

/** A setting as a guide names it */
export function settingLink(
  id: string,
  { screen }: Pick<SettingsSource, 'screen'>
): DocComponentData['Setting'] {
  const spec = (SPECS as Partial<Record<string, SettingSpec>>)[id];
  if (!spec) throw new Error(`there is no setting "${id}"`);
  const { section, label } = spec;
  return {
    title: textAt(screen, label),
    section: `${textAt(screen, 'ui.settings.title')} › ${textAt(screen, SECTION_TITLES[section])}`,
    address: addressOf(section),
  };
}

/** What it's chosen from, and what it is until it's changed */
function valuesOf(id: SettingId, { texts, screen }: SettingsSource) {
  const { facts, settingsPage } = texts;
  const onOff = [facts.on, facts.off];
  if (id === 'updates') return { values: onOff, start: settingsPage.asked };
  if (id === 'appearance') {
    const values = ['system', 'light', 'dark'].map(value =>
      textAt(screen, `ui.settings.appearances.${value}`)
    );
    return { values, start: values[0] };
  }
  const { default: start } = VSCODE_SETTINGS[id];
  if (typeof start === 'boolean') return { values: onOff, start: start ? facts.on : facts.off };
  const option = (value: number) => {
    if (id !== 'bitsmixer.embedAddedFilesUpTo')
      return fill(textAt(screen, 'ui.sheetExport.pngScaleOption'), { scale: value });
    return value
      ? fill(textAt(screen, 'tools.bitsmixer.settings.embedMib'), { mib: value })
      : textAt(screen, 'tools.bitsmixer.settings.embedAlwaysLink');
  };
  const values: readonly number[] =
    id === 'bitsmixer.embedAddedFilesUpTo' ? EMBED_PRESETS_MIB : VSCODE_SETTINGS[id].enum;
  return { values: values.map(option), start: option(start) };
}

export function settingsPage(source: SettingsSource, trail: Trail): ListPage {
  const { language, texts, screen } = source;
  const own = texts.settingsPage;
  const address = docAddress(language, 'reference', 'settings');

  const field = (id: SettingId): Field => {
    const { label, hint, note } = SPECS[id];
    const { values, start } = valuesOf(id, source);
    const isSwitch = values.length === 2;
    const hints = [hint, note].flatMap(key => (key ? [textAt(screen, key)] : []));
    return {
      id: rowId(id),
      name: textAt(screen, label),
      type: isSwitch ? own.kinds.switch : own.kinds.choice,
      text: hints.length ? [hints.join(' ')] : [],
      // What it is says both values of a switch
      ...(isSwitch ? {} : { values }),
      facts: [{ name: texts.facts.default, text: [start] }],
    };
  };
  const privacy: Inline = {
    kind: 'link',
    href: source.privacyPolicy,
    children: [textAt(screen, 'ui.settings.privacy')],
  };
  const updateCheck = [...own.updateCheck, privacy].map(
    (child): Block => ({ kind: 'paragraph', children: [child] })
  );
  const sectionPart = (section: SettingsPlace): Block[] => {
    const ids = IDS.filter(id => SPECS[id].section === section);
    const groups = [...new Set(ids.map(id => SPECS[id].group))];
    return [
      heading(section, textAt(screen, SECTION_TITLES[section])),
      ...groups.flatMap((group): Block[] => [
        {
          kind: 'heading',
          level: 3,
          id: `${section}-${group.split('.').at(-1)}`,
          children: [textAt(screen, group)],
        },
        { kind: 'fields', items: ids.filter(id => SPECS[id].group === group).map(field) },
        ...(group === SPECS.updates.group ? updateCheck : []),
      ]),
    ];
  };

  const sections = Object.keys(SECTION_TITLES) as SettingsPlace[];
  const search = IDS.map((id): DocSearchEntry => {
    const { section, hint, aliases = [] } = SPECS[id];
    const { title } = settingLink(id, source);
    return {
      title,
      address: `${address}#${rowId(id)}`,
      place: `${own.title} · ${textAt(screen, SECTION_TITLES[section])}`,
      aliases,
      words: hint ? [textAt(screen, hint)] : [],
    };
  });
  return {
    page: {
      address,
      kind: 'list',
      section: 'app',
      title: own.title,
      description: [own.description],
      trail,
      search: { aliases: ['Options', 'Preferences'], words: [] },
      body: [
        {
          kind: 'paragraph',
          children: [
            { kind: 'link', href: addressOf('general'), children: [own.intro] },
            ` ${own.vscode}`,
          ],
        },
        ...sections.flatMap(sectionPart),
      ],
    },
    line: own.line,
    search,
  };
}
