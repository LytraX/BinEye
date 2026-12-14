/** A link of the app's texts on the desktop: reached and opened with the keyboard, as by a click */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { markdownLinkRenderer } from './markdown-links';

jest.mock('@utils/system', () => ({ supportsExternalUrlOpening: true }));

it('takes the focus, and opens on Enter and on a click', () => {
  const open = jest.fn().mockResolvedValue(null);
  window.openExternalUrl = open;
  render(markdownLinkRenderer.link('https://bineye.lytrax.io', 'BinEye'));
  const link = screen.getByRole('link');
  act(() => link.focus());
  expect(document.activeElement).toBe(link);
  fireEvent.keyDown(link, { key: 'Enter' });
  fireEvent.click(link);
  expect(open.mock.calls).toEqual([['https://bineye.lytrax.io'], ['https://bineye.lytrax.io']]);
  delete window.openExternalUrl;
});
