/**
 * The documentation's page of settings says what the settings screen has: every setting by its name,
 * with what it does, the values it's chosen from and what it is at first, and no other.
 */
import { fireEvent, render, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { plainText, type Field } from '@shared/docs/body';
import '@i18n';
import '@features/tools/settings-sections';
import { docsSite } from '../../../scripts/jest/bineye-docs-site';
import './general-section';
import { settingsSections } from './registry';

jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
// A copy that checks for updates, so the screen has that setting
jest.mock('@features/updates/updates', () => {
  const state = { updates: { check: 'ask' }, latest: '', skipped: '', checkedAt: 0, failedAt: 0 };
  return {
    CURRENT_VERSION: '1.0.0',
    updates: {
      choice: (read: (of: typeof state) => unknown) => read(state),
      state: () => state,
      asked: () => ({ running: false, failure: null }),
    },
  };
});

const page = docsSite().pages.find(({ address }) => address === '/help/en/reference/settings');

/** The page's settings under each section's heading */
function documented(): Record<string, Field[]> {
  const sections: Record<string, Field[]> = {};
  let section: Field[] = [];
  for (const block of page?.body ?? []) {
    if (block.kind === 'heading' && block.level === 2) sections[block.id] = section = [];
    if (block.kind === 'fields') section.push(...block.items);
  }
  return sections;
}

/** What a row of the screen shows as chosen, in the page's words */
function shownValue(row: Element): string {
  const toggle = row.querySelector<HTMLInputElement>('[role="switch"], input[type="checkbox"]');
  if (toggle) return toggle.checked ? 'On' : 'Off';
  const chosen = row.querySelector('[aria-pressed="true"], [data-embed-select]');
  return chosen?.textContent?.trim() ?? '';
}

/** The values a row's control offers: its buttons', or its menu's items; a switch has none listed */
function offeredValues(row: Element): string[] | undefined {
  const textsOf = (found: Iterable<Element>) => [...found].map(each => each.textContent?.trim());
  const menu = row.querySelector('[aria-haspopup="menu"]');
  const buttons = row.querySelectorAll('[aria-pressed]');
  if (!menu) return buttons.length ? textsOf(buttons) : undefined;
  fireEvent.click(menu);
  const items = textsOf(document.querySelectorAll('[data-menu-root] [role^="menuitem"]'));
  fireEvent.click(menu);
  return items;
}

async function open(load: () => Promise<React.ComponentType>): Promise<RenderResult> {
  const Page = await load();
  return render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>
  );
}

it('has the screen’s sections', () => {
  expect(Object.keys(documented())).toEqual(settingsSections().map(({ id }) => id));
});

it.each(['general', 'words', 'bitsmixer'])('%s: the settings of the screen', async id => {
  const section = settingsSections().find(each => each.id === id);
  if (!section) throw new Error(`no section ${id}`);
  const { container } = await open(section.load);
  const rows = [...container.querySelectorAll('[data-setting]')];
  const fields = documented()[id];
  expect(fields.map(field => field.id)).toEqual(
    rows.map(row => row.getAttribute('data-setting')?.split('.').join('-').toLowerCase())
  );
  // A control the screen shows outside a setting's row would be missed above
  const controls = [
    ...container.querySelectorAll('input, [role="switch"], [aria-pressed], [aria-haspopup]'),
  ];
  expect(controls.filter(control => !control.closest('[data-setting]'))).toEqual([]);
  rows.forEach((row, i) => {
    const { name, text, facts, values } = fields[i];
    expect([name, values]).toEqual([name, offeredValues(row)]);
    const words = row.textContent ?? '';
    expect(words).toContain(name);
    for (const sentence of plainText(text).split('. '))
      expect(words).toContain(sentence.replace(/\.$/, ''));
    const start = plainText(facts[0].text);
    expect([name, start.startsWith(shownValue(row)) && shownValue(row) !== '']).toEqual([
      name,
      true,
    ]);
  });
});
