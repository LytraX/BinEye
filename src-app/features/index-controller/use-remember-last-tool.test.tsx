import { act, render } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { openDocuments, provideOpenDocument } from '@features/agents/open-documents';
import { useRememberLastTool } from './use-remember-last-tool';

let go: NavigateFunction;
function Routed() {
  useRememberLastTool();
  go = useNavigate();
  return null;
}

it('a tool stays the one shown behind Settings and Help, and not on the start screen', () => {
  provideOpenDocument('words', {
    read: () => ({ load: 1, path: null, name: 'a', sheets: [], unsaved: false }),
    subscribe: () => undefined,
  });
  render(
    <MemoryRouter initialEntries={['/tools/words']}>
      <Routed />
    </MemoryRouter>
  );
  const onScreen = (path: string) => {
    act(() => void go(path));
    return openDocuments()[0].onScreen;
  };
  expect(openDocuments()[0].onScreen).toBe(true);
  expect(onScreen('/settings/agents')).toBe(true);
  expect(onScreen('/help/docs')).toBe(true);
  expect(onScreen('/tools/bitsmixer')).toBe(false);
  expect(onScreen('/settings')).toBe(false);
  expect(onScreen('/tools/words')).toBe(true);
  expect(onScreen('/')).toBe(false);
});
