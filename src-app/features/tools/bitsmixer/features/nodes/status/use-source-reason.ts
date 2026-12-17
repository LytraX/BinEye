/**
 * A source's reason for having no value, for the node's own body.
 */
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import { engineHost } from '@/bitsmixer/engine/engine-client';
import { isVSCode } from '@utils/system';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { formatSize } from '@shared/utils/format-size';
import { sourceView } from './source-model';

type Tt = (key: TranslationKey, v?: Record<string, unknown>) => string;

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
