/**
 * A source's state on its node (bitsmixer-sources.md 3.2; source-model.ts): the glyph in the
 * header beside the title when the source needs the user, and its popover (the app's menu surface,
 * as the status icon's) with one line and its actions. The node's mode label ("in the sheet",
 * "linked") opens the same popover while the source is ready, so the switch between embedded and
 * linked is one click away without a glyph on every node. The Input node opens this popover from its
 * quiet "from <name>" mark.
 */
import React, { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDialogSystem } from '@shared/ui/dialog-system';
import type { TranslationKey } from '@i18n';
import { engineHost } from '@/bitsmixer/engine/engine-client';
import { isVSCode } from '@utils/system';
import { originFacts, type OriginOutcome } from '@/bitsmixer/features/document/origin';
import { documents } from '@/bitsmixer/features/document/document';
import * as web from '@/bitsmixer/features/document/web-storage';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { formatSize } from '@shared/utils/format-size';
import { sourceView } from './source-model';
import { act, ORIGIN_ACTIONS } from './source-actions';
import { Answer } from './source-answer';
import { StatusPopover } from './status-popover';

type Tt = (key: TranslationKey, v?: Record<string, unknown>) => string;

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
  const host = isVSCode ? 'vscode' : engineHost();
  // The web: whether the browser kept the picked file's handle (Update, or Pick again…), known
  // before the popover opens so its actions don't change under the pointer
  const [kept, setKept] = useState(false);
  const ref = s?.ref;
  useEffect(() => {
    if (host !== 'web' || !sourceId || !ref) return;
    const facts = originFacts(ref);
    if (!facts) return;
    let live = true;
    void web.getLinkHandle(documents.docId, sourceId, facts).then(one => {
      if (live) setKept(!!one?.known);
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
  const tt = t as unknown as Tt;
  return (
    <StatusPopover
      variant={variant}
      flush={flush}
      label={t('tools.bitsmixer.sources.label')}
      state={s.state}
      glyph={view.glyph}
      alert={view.alert}
      lines={view.lines.map(line =>
        tt(`tools.bitsmixer.sources.${line.key}` as TranslationKey, line.values)
      )}
      location={view.location}
      actions={view.actions.map(a => ({
        id: a,
        label: tt(`tools.bitsmixer.sources.actions.${a}` as TranslationKey, {
          size: formatSize(s.size ?? 0),
          name: view.location?.name ?? '',
        }),
        disabled: view.disabled?.includes(a) || busy,
        run: () => {
          const origin = ORIGIN_ACTIONS[a];
          if (origin) {
            setAnswer(null);
            settle(origin(sourceId));
            return;
          }
          setOpen(false);
          act(sourceId, a, confirmEmbed);
        },
      }))}
      open={open}
      onOpen={setOpen}
      answer={
        <>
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
        </>
      }
    >
      {children}
    </StatusPopover>
  );
}

export const SourceStatus = memo(SourceStatusComponent);
