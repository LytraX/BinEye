/** What a component of a hidden tool shows once the tool is shown again, by each kind of reader */
import '@i18n';
import { Activity } from 'react';
import { act, render, screen } from '@testing-library/react';
import { create } from 'zustand';
import * as words from '@/words/stores';
import { setCalculatorSetting, useExportPngScale } from '@/words/stores/words-settings';
import { useNumberSheetList, useSheetList } from '@/words/stores/sheet-hooks';
import { useShownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSelected, useSnapshot } from './shown-value';

/** Drawn, drawn again with nothing new, hidden, and shown after `change` */
function afterHidden(useValue: () => unknown, change: () => void): string | null {
  function Reader({ turn }: { turn: number }) {
    return <output data-turn={turn}>{JSON.stringify(useValue())}</output>;
  }
  // As the app keeps a tool: the element stays the same object, so nothing draws it when it's shown
  const [first, again] = [<Reader key="reader" turn={0} />, <Reader key="reader" turn={1} />];
  const { rerender } = render(<Activity>{first}</Activity>);
  rerender(<Activity>{again}</Activity>);
  rerender(<Activity mode="hidden">{again}</Activity>);
  act(change);
  rerender(<Activity>{again}</Activity>);
  return screen.getByRole('status').textContent;
}

it('is the store’s value of now, whatever function reads it', () => {
  const useN = create(() => ({ n: 1 }));
  const read = ({ n }: { n: number }) => n;
  expect(
    afterHidden(
      () => useSelected(useN, read),
      () => useN.setState({ n: 2 })
    )
  ).toBe('2');
});

it('is a plain source’s value of now', () => {
  let n = 1;
  const read = () => n;
  const subscribe = () => () => undefined;
  expect(
    afterHidden(
      () => useSnapshot(subscribe, read),
      () => void (n = 2)
    )
  ).toBe('2');
});

describe('Words’ and BitsMixer’s own', () => {
  beforeEach(() => words.newDocument('number'));
  const sheet = () => words.useDocumentStore.getState().sheetOrder[0];

  it('sheet tabs and Number Links have a sheet’s new name', () => {
    const rename = (name: string) => () => words.renameSheet(sheet(), name);
    expect(afterHidden(useSheetList, rename('By an agent'))).toContain('By an agent');
  });

  it('list of number sheets has it', () => {
    const rename = () => words.renameSheet(sheet(), 'By an agent');
    expect(afterHidden(useNumberSheetList, rename)).toContain('By an agent');
  });

  it('scale of a picture is the one chosen', () => {
    expect(afterHidden(useExportPngScale, () => setCalculatorSetting('exportPngScale', 4))).toBe(
      '4'
    );
  });

  it('nodes know whether the definition shown can be edited', () => {
    const chain = { id: 'bineye.hash.hmac' };
    expect(
      afterHidden(useShownReadOnly, () => useOpenChain.setState({ levels: [{ chain }] as never }))
    ).toBe('true');
    act(() => useOpenChain.setState({ levels: [] }));
  });
});
