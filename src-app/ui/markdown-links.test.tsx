/**
 * Opening an external link on the desktop: the binding rejects with `{ error }` for a URL the
 * host refuses (a non-http(s)/mailto scheme, HOST.md#bindings) or a launcher that failed; the
 * app shows one short snack and stays usable. Without the catch the rejection would go
 * unhandled. On the web (no binding) nothing here runs - the renderer keeps the plain href.
 */
import '@i18n';
import { openExternalLink } from './markdown-links';
import { showSnack } from '@shared/ui/snack';

jest.mock('@shared/ui/snack', () => ({ showSnack: jest.fn() }));

const showSnackMock = showSnack as jest.Mock;

describe('openExternalLink', () => {
  afterEach(() => {
    delete window.openExternalUrl;
    showSnackMock.mockReset();
  });

  it('a rejected open shows the snack once and swallows the rejection', async () => {
    window.openExternalUrl = jest.fn().mockRejectedValue({ error: 'Invalid URL protocol' });

    openExternalLink('ftp://example.com/file.zip');

    // the rejection must be handled within this task: no unhandled rejection after it settles
    await Promise.resolve();
    await Promise.resolve();
    expect(window.openExternalUrl).toHaveBeenCalledWith('ftp://example.com/file.zip');
    expect(showSnackMock).toHaveBeenCalledTimes(1);
    expect(showSnackMock).toHaveBeenCalledWith(expect.stringContaining('opening the link'), {
      variant: 'error',
    });
  });

  it('a resolved open shows no snack', async () => {
    window.openExternalUrl = jest.fn().mockResolvedValue(null);

    openExternalLink('https://bineye.lytrax.io');

    await Promise.resolve();
    await Promise.resolve();
    expect(showSnackMock).not.toHaveBeenCalled();
  });
});
