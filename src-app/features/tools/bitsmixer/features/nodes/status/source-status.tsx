/**
 * A source's state on its node (bitsmixer-sources.md 3.2; source-model.ts): the glyph in the
 * header beside the title when the source needs the user, and its popover (the app's menu surface,
 * as the status icon's) with one line and its actions. The node's mode label ("in the sheet",
 * "linked") opens the same popover while the source is ready, so the switch between embedded and
 * linked is one click away without a glyph on every node.
 *
 * Where the file lives: a link's path, or the file an embedded source or an Input
 * node's value was loaded from, selectable, with its size and when it was loaded; Copy path, and
 * Show in folder where the host has a file manager to open (the desktop, VS Code). The web gives
 * the page no path: the popover says so and shows the name. The Input node opens this popover from
 * its quiet "from <name>" mark.
 */
import React, { memo, useEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { themeColor } from '@shared/theme/theme';
import { useDialogSystem } from '@shared/ui/dialog-system';
import { ContextMenu } from '@ui/menu';
import type { TranslationKey } from '@i18n';
import { engineHost } from '@/bitsmixer/engine/engine-client';
import { isVSCode } from '@utils/system';
import * as links from '@/bitsmixer/features/document/links';
import { useClipboardRefusal } from '@ui/clipboard';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { revealPath, type RevealFailure } from '@/bitsmixer/features/document/reveal';
import {
  allowPath,
  linkToOrigin,
  updateFromFile,
  type OriginOutcome,
} from '@/bitsmixer/features/document/origin';
import { documents } from '@/bitsmixer/features/document/document';
import { parentDir } from '@/bitsmixer/features/document/links';
import { settleSave } from '@/bitsmixer/features/save/save-monitor';
import * as web from '@/bitsmixer/features/document/web-storage';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { formatSize } from '@/bitsmixer/utils/format';
import {
  sourceView,
  type SourceAction,
  type SourceGlyph,
  type SourceLocation,
} from './source-model';
import styles from './status.module.scss';

const ERROR = themeColor('tools.bitsmixer.status.error');

function Glyph({ kind }: { kind: SourceGlyph }) {
  const c = 'currentColor';
  switch (kind) {
    case 'dot':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <circle cx="6" cy="6" r="3" fill={c} />
        </svg>
      );
    case 'brokenLink':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path
            d="M5 3.2 6.2 2a2.3 2.3 0 0 1 3.3 3.3L8.3 6.5M3.7 5.5 2.5 6.7a2.3 2.3 0 0 0 3.3 3.3L7 8.8"
            fill="none"
            stroke={ERROR}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <path
            d="M1.5 1.5 3 3M10.5 10.5 9 9"
            stroke={ERROR}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'lock':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <rect x="2.5" y="5.5" width="7" height="5" rx="1" fill={c} />
          <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke={c} strokeWidth="1.2" />
        </svg>
      );
    case 'shield':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path
            d="M6 1.2 10 2.7v3c0 2.4-1.7 4.3-4 5.1-2.3-.8-4-2.7-4-5.1v-3z"
            fill="none"
            stroke={c}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path d="M6 3.6v3M6 8.2v.1" stroke={c} strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
    case 'dimLink':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden opacity="0.55">
          <path
            d="M5 3.2 6.2 2a2.3 2.3 0 0 1 3.3 3.3L8.3 6.5M3.7 5.5 2.5 6.7a2.3 2.3 0 0 0 3.3 3.3L7 8.8M4.5 7.5l3-3"
            fill="none"
            stroke={c}
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'warning':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d="M6 1.3 11 10.3H1z" fill={ERROR} />
          <path d="M6 4.6v2.9M6 8.6v.1" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
  }
}

/** The actions on an embedded source's file: they answer in the popover, which stays open */
const ORIGIN_ACTIONS: Partial<Record<SourceAction, (id: string) => Promise<OriginOutcome>>> = {
  update: updateFromFile,
  pickUpdate: updateFromFile,
  linkOrigin: linkToOrigin,
};

/** A network path, as the page can tell from its form (the host decides; this words the ask) */
function looksNetwork(path: string): boolean {
  return /^(\\\\|\/\/)/.test(path) || /^file:\/\/[^/]/i.test(path);
}

type Tt = (key: TranslationKey, v?: Record<string, unknown>) => string;

/** A question in the popover (the links' Allow, 7.1) or a note, with its buttons */
function Answer({
  text,
  alert,
  yes,
  no,
  onYes,
  onNo,
  busy,
}: {
  text: string;
  alert?: boolean;
  yes?: string;
  no?: string;
  onYes?: () => void;
  onNo?: () => void;
  busy?: boolean;
}) {
  return (
    <div className={styles.answer} data-bm-source-answer>
      <div className={alert ? styles.locationFailure : styles.answerText}>{text}</div>
      {(yes || no) && (
        <div className={styles.answerActions}>
          {yes && (
            <button
              type="button"
              className={styles.action}
              data-bm-source-answer-action="yes"
              disabled={busy}
              onClick={onYes}
            >
              {yes}
            </button>
          )}
          {no && (
            <button
              type="button"
              className={styles.action}
              data-bm-source-answer-action="no"
              disabled={busy}
              onClick={onNo}
            >
              {no}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Runs an action; a failure is the source's own line. A save is the source's data copied out, not
 * an action on the source: its failure (or a picker wanting a new click) goes to the save notice,
 * as a monitor's save does, and the source stays as it is
 */
function act(id: string, a: SourceAction, confirmEmbed: (size: number) => Promise<boolean>): void {
  if (a === 'saveDataAs') {
    // Its offer is the source's as it is: an edit or a new file drops it
    settleSave(links.saveDataAs(id), () => {
      const s = useSourceStore.getState().sources[id];
      return [s?.ref, s?.value];
    });
    return;
  }
  const run: Record<SourceAction, () => unknown> = {
    reload: () => links.reload(id),
    locate: () => links.locate(id),
    grant: () => links.grant(id),
    allow: () => links.allow(id),
    allowAll: () => links.allowAll(),
    dontRead: () => links.dontRead(id),
    embed: () => links.embed(id, confirmEmbed),
    linkInstead: () => links.linkInstead(id),
    saveDataAs: () => undefined,
    removeLink: () => links.removeLink(id),
    retry: () => links.retry(id),
    pickAgain: () => links.pickAgain(id),
    update: () => updateFromFile(id),
    pickUpdate: () => updateFromFile(id),
    linkOrigin: () => linkToOrigin(id),
  };
  void Promise.resolve(run[a]()).catch(error =>
    useSourceStore.getState().patch(id, { state: 'error', value: null, detail: String(error) })
  );
}

/** Where the file lives: its path (selectable) or name, its size and time, Copy path, Show in folder */
function LocationBlock({ location }: { location: SourceLocation }) {
  const { t } = useTranslation();
  const copy = useCopyText();
  const refused = useClipboardRefusal(s => s.text);
  const tt = t as unknown as Tt;
  const [failure, setFailure] = useState<RevealFailure | null>(null);
  const [revealing, setRevealing] = useState(false);
  const { path } = location;
  /** Show in folder; a path the host doesn't know yet asks first, with the links' Allow (7.1) */
  const reveal = (approve: boolean) => {
    if (!path) return;
    setRevealing(true);
    setFailure(null);
    void (approve ? allowPath(path) : Promise.resolve())
      .then(() => revealPath(path))
      .catch(
        (error: unknown): RevealFailure => ({
          kind: 'failed',
          message: error instanceof Error ? error.message : String(error),
        })
      )
      .then(f => {
        setRevealing(false);
        // A refusal after the user allowed it is the host's last word, not a second ask
        setFailure(approve && f?.kind === 'refused' ? { ...f, kind: 'failed' } : f);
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
          {t('tools.bitsmixer.sources.location.browser')}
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
              {refused && <HoverHint hint={() => t('ui.clipboard.refused')} />}
            </button>
          )}
          {location.canReveal && path && (
            <button
              type="button"
              className={styles.action}
              data-bm-source-action="showInFolder"
              disabled={revealing}
              onClick={() => reveal(false)}
            >
              {t('tools.bitsmixer.sources.location.showInFolder')}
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

/**
 * Why a source has no value, in words: the popover's first line, shown in the
 * node's own body so the reason never hides behind a glyph. Null for a source that isn't in the
 * document (the node says that itself) and for one with nothing to say
 */
export function useSourceReason(sourceId: string | null): string | null {
  const { t } = useTranslation();
  const s = useSourceStore(st => (sourceId ? st.sources[sourceId] : undefined));
  const awaiting = useSourceStore(
    st => Object.values(st.sources).filter(x => x.state === 'awaiting-approval').length
  );
  if (!s) return null;
  // A text's encoding still loading, a link still being found: no reason yet
  if (s.state === 'resolving') return t('tools.bitsmixer.nodes.input.loading');
  const view = sourceView(s, {
    host: isVSCode ? 'vscode' : engineHost(),
    awaiting,
    size: formatSize,
    time: iso => new Date(iso).toLocaleString(),
    kept: false,
  });
  const line = view?.lines[0];
  if (!line) return t('tools.bitsmixer.nodes.input.noValueState', { state: s.state });
  return (t as unknown as Tt)(`tools.bitsmixer.sources.${line.key}` as TranslationKey, line.values);
}

interface SourceStatusProps {
  sourceId: string | null;
  /** In the header (a glyph when the source needs the user), or the body's mode label */
  variant: 'header' | 'mode';
  /** The mode label's text */
  children?: React.ReactNode;
  /** A label in a line of text (the File node's name and size): no padding of its
   * own, so the text stays where it was; a flex box whose parts may shrink (the name's cut) */
  flush?: boolean;
}

function SourceStatusComponent({ sourceId, variant, children, flush }: SourceStatusProps) {
  const { t } = useTranslation();
  const { openDialog, closeDialog } = useDialogSystem();
  const confirmEmbed = (size: number) =>
    new Promise<boolean>(resolve => {
      openDialog({
        title: t('tools.bitsmixer.sources.embedTitle'),
        content: t('tools.bitsmixer.sources.embedAsk', { size: formatSize(size) }),
        icon: 'warning',
        confirmText: t('tools.bitsmixer.sources.embedConfirm'),
        cancelText: t('tools.bitsmixer.sources.keepLink'),
        confirmButtonProps: { variant: 'outlined', color: 'neutral' },
        cancelButtonProps: { autoFocus: true, variant: 'solid', color: 'primary' },
        onConfirm: () => (closeDialog(), resolve(true)),
        onCancel: () => resolve(false),
        onClose: () => resolve(false),
      });
    });
  const s = useSourceStore(st => (sourceId ? st.sources[sourceId] : undefined));
  const awaiting = useSourceStore(
    st => Object.values(st.sources).filter(x => x.state === 'awaiting-approval').length
  );
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const host = isVSCode ? 'vscode' : engineHost();
  // The web: whether the browser kept the picked file's handle (Update, or Pick again…), known
  // before the popover opens so its actions don't change under the pointer
  const [kept, setKept] = useState(false);
  const ref = s?.ref;
  useEffect(() => {
    if (host !== 'web' || !sourceId || !ref) return;
    let live = true;
    void web.getHandle(documents.docId, sourceId).then(h => {
      if (live) setKept(!!h);
    });
    return () => {
      live = false;
    };
  }, [host, sourceId, ref, open]);
  // An action on the source's file: its question or note, shown until the next one
  const [answer, setAnswer] = useState<OriginOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) setAnswer(null);
  }, [open]);
  if (!s || !sourceId) return null;
  const view = sourceView(s, {
    host,
    awaiting,
    size: formatSize,
    time: iso => new Date(iso).toLocaleString(),
    kept,
  });
  const settle = (step: Promise<OriginOutcome>) => {
    setBusy(true);
    void step
      .catch(
        (error: unknown): OriginOutcome => ({
          kind: 'failed',
          key: 'raw',
          values: { text: error instanceof Error ? error.message : String(error) },
        })
      )
      .then(o => {
        setBusy(false);
        if (o.kind === 'cancelled' || (o.kind === 'done' && o.note !== 'unchanged')) {
          setAnswer(null);
          if (o.kind === 'done') setOpen(false);
          return;
        }
        setAnswer(o);
      });
  };
  if (!view) return variant === 'mode' ? <>{children}</> : null;
  if (variant === 'header' && !view.glyph) return null;
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const tt = t as unknown as Tt;
  const label = t('tools.bitsmixer.sources.label');
  return (
    <>
      <span
        ref={anchor}
        className={
          variant === 'header'
            ? cc([styles.icon, view.alert ? styles.alert : styles.quiet, open && styles.open])
            : cc([styles.modeLabel, flush && styles.flush, open && styles.open])
        }
        role="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-export="skip"
        data-bm-source-state={s.state}
        onMouseDown={stop}
        onClick={e => {
          e.stopPropagation();
          setOpen(o => !o);
        }}
      >
        {variant === 'header' && view.glyph ? <Glyph kind={view.glyph} /> : children}
      </span>
      <ContextMenu
        open={open}
        anchorEl={anchor.current}
        placement="bottom-start"
        onClose={() => setOpen(false)}
      >
        <ContextMenu.Surface>
          <div
            className={styles.popover}
            role="dialog"
            aria-label={label}
            onMouseDown={stop}
            data-bm-source-popover={s.state}
          >
            {view.lines.map((line, k) => (
              <div key={k} className={styles.line}>
                <span className={styles.lineGlyph}>
                  {k === 0 && view.glyph ? (
                    <Glyph kind={view.glyph} />
                  ) : (
                    <span className={styles.noGlyph} />
                  )}
                </span>
                <span className={styles.lineText}>
                  {tt(`tools.bitsmixer.sources.${line.key}` as TranslationKey, line.values)}
                </span>
              </div>
            ))}
            {view.location && <LocationBlock location={view.location} />}
            {view.actions.length > 0 && (
              <div className={styles.sourceActions}>
                {view.actions.map(a => (
                  <button
                    key={a}
                    type="button"
                    className={styles.action}
                    data-bm-source-action={a}
                    disabled={view.disabled?.includes(a) || busy}
                    onClick={() => {
                      const origin = ORIGIN_ACTIONS[a];
                      if (origin) {
                        setAnswer(null);
                        settle(origin(sourceId));
                        return;
                      }
                      setOpen(false);
                      act(sourceId, a, confirmEmbed);
                    }}
                  >
                    {tt(`tools.bitsmixer.sources.actions.${a}` as TranslationKey, {
                      size: formatSize(s.size ?? 0),
                      name: view.location?.name ?? '',
                    })}
                  </button>
                ))}
              </div>
            )}
            {answer?.kind === 'ask' && (
              <Answer
                text={tt(`tools.bitsmixer.sources.origin.${answer.ask}` as TranslationKey, {
                  path: answer.path,
                  real: answer.real ?? '',
                })}
                yes={
                  answer.ask === 'differs'
                    ? t('tools.bitsmixer.sources.origin.linkAnyway')
                    : t('tools.bitsmixer.sources.actions.allow')
                }
                no={
                  answer.ask === 'differs'
                    ? t('tools.bitsmixer.sources.origin.cancel')
                    : t('tools.bitsmixer.sources.actions.dontRead')
                }
                busy={busy}
                onYes={() => settle(answer.proceed())}
                onNo={() => setAnswer(null)}
              />
            )}
            {answer?.kind === 'done' && answer.note === 'unchanged' && (
              <Answer text={t('tools.bitsmixer.sources.origin.unchanged')} />
            )}
            {answer?.kind === 'failed' && (
              <Answer
                alert
                text={tt(`tools.bitsmixer.sources.${answer.key}` as TranslationKey, answer.values)}
              />
            )}
          </div>
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}

export const SourceStatus = memo(SourceStatusComponent);
