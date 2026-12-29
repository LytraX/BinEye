/** The encoding that Read QR's Text is read in, on its strip; the hover says why it is that one */
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import stripStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import type { QrFacts } from './qr-facts';

export function QrEncodingNote({ facts }: { facts: QrFacts | null }) {
  const { t, i18n } = useTranslation();
  const K = 'tools.bitsmixer.nodes.qr' as const;
  const { rule, encodings = [], wrong = 0 } = facts ?? {};
  if (!encodings.length || !rule || rule === 'unknown' || rule === 'bytes') return null;
  const why = [
    t(`${K}.why.${rule}`),
    encodings.length > 1 && (rule === 'utf8' || rule === 'latin1') && t(`${K}.ownPart`),
    wrong > 0 && t(`${K}.wrong`, { count: wrong, n: wrong.toLocaleString(i18n.language) }),
  ];
  return (
    <span className={stripStyles.stripNote} data-bm-own-hint data-bm-qr-encoding={rule}>
      {encodings.map(id => encodingOf(id)?.short ?? id).join(' + ')}
      <HoverHint kind="state" hint={() => why.filter(Boolean).join('. ')} />
    </span>
  );
}
