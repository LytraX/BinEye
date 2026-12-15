/**
 * The install notes (docs/en/setup/*-install.md) alone, at `/help/<system>`, for a build without
 * the documentation's view: VS Code's.
 */
import Markdown from 'marked-react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { helpTarget, INSTALL_PAGES, installAddress, type InstallPage } from '@shared/docs/address';
import { markdownLinkRenderer } from '@ui/markdown-links';
import windows from '@root/docs/en/setup/windows-install.md?raw';
import macos from '@root/docs/en/setup/macos-install.md?raw';
import linux from '@root/docs/en/setup/linux-install.md?raw';
import pwa from '@root/docs/en/setup/pwa-install.md?raw';
import vscode from '@root/docs/en/setup/vscode-install.md?raw';
import { HelpPage } from './help-page';

/** The notes' own language */
const LANGUAGE = 'en';

const NOTES: Record<InstallPage, string> = { windows, macos, linux, pwa, vscode };

export function InstallNotes() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const target = helpTarget(pathname);
  const page = INSTALL_PAGES.find(
    name => target.kind !== 'app' && target.address === installAddress(LANGUAGE, name)
  );
  const note = page && NOTES[page];
  return (
    <HelpPage>
      {note ? (
        <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
          {note}
        </Markdown>
      ) : (
        <>
          <h1>{t('ui.help.notFound')}</h1>
          <p>{t('ui.help.notFoundText', { address: pathname })}</p>
        </>
      )}
    </HelpPage>
  );
}
