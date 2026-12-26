/** A linked Number's mark in the header when it needs the user, and its popover (link-model.ts) */
import { memo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { linkedFileKey, type LinkedNumberNode } from '@shared/tools/bitsmixer/links/words-link';
import {
  allowDocument,
  breakLink,
  dontReadDocument,
  locateDocument,
  retryDocument,
} from '@/bitsmixer/features/document/words-links';
import { useLinkAnswer } from '@/bitsmixer/stores/linked-values';
import { linkView, type LinkAction } from './link-model';
import { sayNotWords, useValuePicker } from '../words-value-picker';
import { StatusPopover } from './status-popover';
import { useOpenInWords } from './open-in-words';

const LABELS = {
  openInWords: 'link.actions.openInWords',
  menuAnother: 'link.menuAnother',
  breakLink: 'link.actions.breakLink',
  allow: 'sources.actions.allow',
  dontRead: 'sources.actions.dontRead',
  retry: 'sources.actions.retry',
  locate: 'sources.actions.locate',
} as const satisfies Record<LinkAction, string>;

type Tt = (key: string, values?: Record<string, unknown>) => string;

interface LinkStatusProps {
  node: LinkedNumberNode;
  variant: 'header' | 'mode';
  children?: ReactNode;
}

function LinkStatusComponent({ node, variant, children }: LinkStatusProps) {
  const { t } = useTranslation();
  const tt = t as unknown as Tt;
  const [open, setOpen] = useState(false);
  const openInWords = useOpenInWords();
  const { link } = node;
  const answer = useLinkAnswer(node);
  const view = linkView(answer, link);
  if (variant === 'header' && !view.glyph) return null;
  const key = linkedFileKey(link);
  const run: Record<LinkAction, () => unknown> = {
    openInWords: () => openInWords(node),
    allow: () => allowDocument(key),
    dontRead: () => dontReadDocument(key),
    retry: () => retryDocument(key),
    locate: () => locateDocument(key).then(file => file === 'notWords' && sayNotWords()),
    menuAnother: () => useValuePicker.getState().openFor(node.id),
    breakLink: () => breakLink(node),
  };
  return (
    <StatusPopover
      variant={variant}
      flush={variant === 'mode'}
      label={t('tools.bitsmixer.link.label')}
      state={answer.state}
      glyph={view.glyph}
      alert={view.alert}
      lines={view.lines.map(line => tt(`tools.bitsmixer.${line.key}`, line.values))}
      location={view.location}
      actions={view.actions.map(id => ({
        id,
        label: t(`tools.bitsmixer.${LABELS[id]}`),
        run: () => {
          setOpen(false);
          void run[id]();
        },
      }))}
      open={open}
      onOpen={setOpen}
    >
      {children}
    </StatusPopover>
  );
}

export const LinkStatus = memo(LinkStatusComponent);
