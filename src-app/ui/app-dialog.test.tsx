import '@i18n';
import { act, render, screen, within } from '@testing-library/react';
import { ask } from '@shared/ui/dialog-system/ask';
import { AppDialog } from './app-dialog';

test('a question is asked in the window it came from, and goes with it', async () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const win = frame.contentWindow as Window;
  render(<AppDialog />);
  let answer: Promise<unknown> = Promise.resolve();
  act(() => {
    answer = ask({ title: 'Send it?', content: '', buttons: [], window: win });
  });
  expect(screen.queryByText('Send it?')).toBeNull();
  expect(within(win.document.body).getByText('Send it?')).toBeTruthy();
  act(() => void win.dispatchEvent(new Event('pagehide')));
  expect(await answer).toBeNull();
  frame.remove();
});
