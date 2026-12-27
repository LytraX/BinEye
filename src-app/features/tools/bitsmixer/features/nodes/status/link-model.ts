/**
 * A linked Number's state as its node shows it: its glyph, its lines and its actions, a linked
 * file's (source-model.ts) where the document can't be read. Pure: the view draws what it returns
 */
import { unreadSourceLine, type SourceLine } from '@shared/tools/bitsmixer/links/unread-source';
import type { WordsLink } from '@shared/format/bitsmixer/schema';
import { valuesNow, type LinkAnswer } from '@/bitsmixer/stores/linked-values';
import type { SourceGlyph, SourceLocation } from './source-model';

export type LinkAction =
  | 'openInWords'
  | 'allow'
  | 'dontRead'
  | 'retry'
  | 'locate'
  | 'menuAnother'
  | 'breakLink';

export interface LinkView {
  /** In the header: what needs the user. A link that works shows none */
  glyph: SourceGlyph | null;
  alert: boolean;
  /** Each a key under `tools.bitsmixer`, with its values */
  lines: SourceLine[];
  actions: LinkAction[];
  location: SourceLocation | null;
}

const line = (key: string, values: SourceLine['values'] = {}): SourceLine => ({ key, values });

const sourceLine = ({ key, values }: SourceLine) => line(`sources.${key}`, values);

export function linkView({ state, label, from, document }: LinkAnswer, link: WordsLink): LinkView {
  const { name } = link;
  const where = document?.read?.path ?? document?.path ?? link.path?.absolute ?? null;
  const location: SourceLocation | null = document?.read
    ? {
        name,
        path: document.read.path,
        size: document.read.size,
        loadedAt: null,
        linked: true,
        browser: false,
        canReveal: true,
      }
    : null;
  const ref = {
    id: name,
    kind: 'file',
    name,
    path: document?.read ? { absolute: document.read.path } : link.path,
  };
  const works = { glyph: null, alert: false, location };
  const kept = line('link.kept');
  switch (state) {
    case 'ready':
    case 'resolving':
      return {
        ...works,
        lines: [line(from === 'open' ? 'link.fromOpen' : 'link.from', { label, name })],
        actions: state === 'ready' ? ['openInWords', 'menuAnother', 'breakLink'] : ['breakLink'],
      };
    case 'unread':
      return { ...works, lines: [line('link.unread', { label, name })], actions: ['breakLink'] };
    case 'none':
    case 'float':
    case 'narrow':
      return {
        ...works,
        glyph: 'dot',
        lines: [line(`link.now.${state}`, { label, name })],
        actions: ['openInWords', 'menuAnother', 'breakLink'],
      };
    case 'gone':
      return {
        ...works,
        glyph: 'brokenLink',
        alert: true,
        lines: [line('link.gone', { label, name }), kept],
        actions: [
          ...(document && valuesNow(document)?.hasSheet(link.sheet)
            ? (['openInWords'] as const)
            : []),
          'menuAnother',
          'breakLink',
        ],
      };
    case 'missing':
      return {
        glyph: 'brokenLink',
        alert: true,
        lines: [sourceLine(unreadSourceLine({ ref, state })), kept],
        actions: ['locate', 'breakLink'],
        location: null,
      };
    case 'awaiting-approval': {
      const { detail, network } = document ?? {};
      const real = detail?.startsWith('real:') ? detail.slice('real:'.length) : null;
      let asked = line('awaiting', { path: where ?? name });
      if (detail === 'dontRead') asked = line('dontRead');
      else if (real) asked = line('awaitingReal', { real });
      else if (network) asked = line('awaitingNetwork', { path: where ?? name });
      return {
        glyph: 'shield',
        alert: false,
        lines: [sourceLine(asked), kept],
        actions: detail === 'dontRead' ? ['allow', 'breakLink'] : ['allow', 'dontRead'],
        location: null,
      };
    }
    case 'unsupported-here': {
      const why = document?.detail;
      const said =
        why === 'tooLarge'
          ? line('link.tooLarge', { name })
          : sourceLine(unreadSourceLine({ ref, state, why, path: document?.path }));
      return {
        glyph: 'dimLink',
        alert: false,
        lines: [said, kept],
        actions: ['locate', 'breakLink'],
        location: null,
      };
    }
    case 'blocked':
      return {
        glyph: 'warning',
        alert: true,
        lines: [sourceLine(unreadSourceLine({ ref, state, why: document?.detail })), kept],
        actions: ['retry', 'breakLink'],
        location,
      };
    case 'error':
      return {
        glyph: 'warning',
        alert: true,
        lines: [
          document?.detail === 'notWords'
            ? line('link.notWords', { name })
            : sourceLine(line('raw', { text: document?.detail ?? '' })),
          kept,
        ],
        actions: ['locate', 'retry', 'breakLink'],
        location,
      };
  }
}
