/**
 * Where a source's file lives: a link's path, or the file an embedded source or an Input
 * node's value was loaded from, selectable, with its size and when it was loaded; Copy path, and
 * Show in folder where the host has a file manager to open (the desktop, VS Code). The web gives
 * the page no path: the popover says so and shows the name. A folder a node writes to is opened itself.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import { useClipboardRefusal } from '@ui/clipboard';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { revealPath, type RevealFailure } from '@/bitsmixer/features/document/reveal';
import { allowPath } from '@/bitsmixer/features/document/origin';
import { parentDir } from '@/bitsmixer/features/document/links';
import { formatSize } from '@shared/utils/format-size';
import type { SourceLocation } from './source-model';
import styles from './status.module.scss';
import { Answer } from './source-answer';

/** A network path, as the page can tell from its form (the host decides; this words the ask) */
function looksNetwork(path: string): boolean {
  return /^(\\\\|\/\/)/.test(path) || /^file:\/\/[^/]/i.test(path);
}

type Tt = (key: TranslationKey, v?: Record<string, unknown>) => string;

/** Where the file lives: its path (selectable) or name, its size and time, Copy path, Show in folder */
export function LocationBlock({ location }: { location: SourceLocation }) {
  const { t } = useTranslation();
  const copy = useCopyText();
  const refused = useClipboardRefusal(s => s.text);
  const tt = t as unknown as Tt;
  const [failure, setFailure] = useState<RevealFailure | null>(null);
  const [revealing, setRevealing] = useState(false);
  const { path, folder = false } = location;
  /** Show in folder; a path the host doesn't know yet asks first, with the links' Allow (7.1) */
  const reveal = (approve: boolean) => {
    if (!path) return;
    setRevealing(true);
    setFailure(null);
    void (approve ? allowPath(path) : Promise.resolve())
      .then(() => revealPath(path, folder))
      .catch(
        (error: unknown): RevealFailure => ({
          kind: 'failed',
          message: error instanceof Error ? error.message : String(error),
        })
      )
      .then(f => {
        setRevealing(false);
        // A refusal after the user allowed it is the host's last word, not a second ask; a folder
        // is known by the node's choice alone, which Allow doesn't change
        setFailure((approve || folder) && f?.kind === 'refused' ? { ...f, kind: 'failed' } : f);
      });
  };
  const facts = [
    location.size !== null ? formatSize(location.size) : null,
    location.linked
      ? t('tools.bitsmixer.sources.location.linked')
      : location.loadedAt
        ? t('tools.bitsmixer.sources.location.loadedAt', {
            time: new Date(location.loadedAt).toLocaleString(),
          })
        : null,
  ].filter(Boolean);
  return (
    <div className={styles.location} data-bm-source-location>
      {path ? (
        <div className={styles.locationPath} data-bm-source-path>
          {path}
        </div>
      ) : (
        <div className={styles.locationName}>{location.name}</div>
      )}
      {facts.length > 0 && <div className={styles.locationFacts}>{facts.join(' · ')}</div>}
      {location.browser && (
        <div className={styles.locationFacts} data-bm-source-browser>
          {t(`tools.bitsmixer.sources.location.${folder ? 'browserFolder' : 'browser'}`)}
        </div>
      )}
      {(path || location.canReveal) && (
        <div className={styles.locationActions}>
          {path && (
            <button
              type="button"
              className={styles.action}
              data-bm-source-action="copyPath"
              aria-disabled={refused || undefined}
              aria-description={refused ? t('ui.clipboard.refused') : undefined}
              onClick={refused ? undefined : event => copy(event.currentTarget, path)}
            >
              <CopyIndicator>{t('tools.bitsmixer.sources.location.copyPath')}</CopyIndicator>
              {refused && <HoverHint kind="state" hint={() => t('ui.clipboard.refused')} />}
            </button>
          )}
          {location.canReveal && path && (
            <button
              type="button"
              className={styles.action}
              data-bm-source-action={folder ? 'openFolder' : 'showInFolder'}
              disabled={revealing}
              onClick={() => reveal(false)}
            >
              {t(`tools.bitsmixer.sources.location.${folder ? 'openFolder' : 'showInFolder'}`)}
            </button>
          )}
        </div>
      )}
      {failure?.kind === 'refused' && path && (
        <div data-bm-source-reveal-ask>
          <Answer
            text={tt(
              looksNetwork(path)
                ? ('tools.bitsmixer.sources.location.askNetwork' as TranslationKey)
                : ('tools.bitsmixer.sources.location.ask' as TranslationKey),
              { folder: parentDir(path) }
            )}
            yes={t('tools.bitsmixer.sources.actions.allow')}
            no={t('tools.bitsmixer.sources.origin.cancel')}
            busy={revealing}
            onYes={() => reveal(true)}
            onNo={() => setFailure(null)}
          />
        </div>
      )}
      {failure?.kind === 'failed' && (
        <div className={styles.locationFailure} data-bm-source-reveal-failure={failure.kind}>
          {t('tools.bitsmixer.sources.location.failed', { message: failure.message })}
        </div>
      )}
    </div>
  );
}
