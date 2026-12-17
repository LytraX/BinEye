import i18n from 'i18next';
import { formatSize } from '@shared/utils/format-size';
import { formatName, type RecordFacts } from './record-facts';

/** The view's line, from the facts */
export function recordLineText(facts: RecordFacts): string {
  const t = i18n.t.bind(i18n);
  if (facts.matches !== null) {
    return t('tools.bitsmixer.record.matches', {
      count: facts.matches,
      n: facts.matches.toLocaleString('en-US'),
    });
  }
  if (facts.built) {
    return t('tools.bitsmixer.record.built', {
      count: facts.items,
      n: facts.items.toLocaleString('en-US'),
    });
  }
  return t('tools.bitsmixer.record.parsed', {
    count: facts.items,
    n: facts.items.toLocaleString('en-US'),
    format: formatName(facts.format, facts.dialect),
    size: formatSize(facts.text),
  });
}
