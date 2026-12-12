/**
 * A row's name or value with a wire in it: the source's label, and the text around it.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WireSource } from '@features/node-canvas/components/wire-cell';
import { InlineField } from '@ui/controls/inline-field/inline-field';
import { historyTyping } from '@/bitsmixer/stores/history';
import styles from './tree-node.module.scss';
import { TREE_WORDS } from './row-constants';
import type { TreeSourceLabel } from './source-label';

const K = TREE_WORDS;

interface WiredCellProps {
  word: 'key' | 'value';
  value?: string;
  source: TreeSourceLabel;
  label: string;
  disabled: boolean;
  multiline?: boolean;
  editRequest?: number;
  check: (text: string) => string | null;
  onDraft: (problem: string | null) => void;
  onChange: (text: string) => void;
  onUnwire: () => void;
  unwireLabel: string;
}

export function WiredCell({
  word,
  value,
  source,
  label,
  disabled,
  multiline,
  editRequest,
  check,
  onDraft,
  onChange,
  onUnwire,
  unwireLabel,
}: WiredCellProps) {
  const { t } = useTranslation();
  const token = '$' + '{' + word + '}';
  const text = value ?? token;
  const match = [...text.matchAll(/\$\$\{|\$\{[^}]*\}/g)].find(part => part[0] === token);
  const prefix = match ? text.slice(0, match.index) : text;
  const suffix = match ? text.slice(match.index + token.length) : '';
  const [prefixProblem, setPrefixProblem] = useState<string | null>(null);
  const [suffixProblem, setSuffixProblem] = useState<string | null>(null);
  useEffect(() => onDraft(prefixProblem ?? suffixProblem), [onDraft, prefixProblem, suffixProblem]);
  useEffect(() => () => onDraft(null), [onDraft]);
  return (
    <div className={styles.wiredCell} data-word={word}>
      <div className={styles.prefix} data-empty={!prefix || undefined}>
        <InlineField
          value={prefix}
          compact
          label={t(K + '.beforeSource', { label })}
          disabled={disabled}
          multiline={multiline}
          fixedHeight
          editRequest={editRequest}
          onTyping={historyTyping}
          check={part =>
            part.endsWith('$') ? t(K + '.escapedSource') : check(part + token + suffix)
          }
          onDraft={setPrefixProblem}
          onChange={part => onChange(part + token + suffix)}
        />
      </div>
      <WireSource
        label={source.title}
        portLabel={source.portLabel}
        unwireLabel={unwireLabel}
        onUnwire={disabled ? undefined : onUnwire}
      />
      <div className={styles.suffix} data-empty={!suffix || undefined}>
        <InlineField
          value={suffix}
          compact
          label={t(K + '.afterSource', { label })}
          disabled={disabled}
          multiline={multiline}
          fixedHeight
          onTyping={historyTyping}
          check={part => check(prefix + token + part)}
          onDraft={setSuffixProblem}
          onChange={part => onChange(prefix + token + part)}
        />
      </div>
    </div>
  );
}
