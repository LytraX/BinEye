/**
 * The Check monitor's Inputs section: each row shows the letter, its source's title and its value's
 * start; a letter stays while a row uses it, its port faded when its wire is gone.
 */
import React from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { CutHint } from '@ui/controls/hint-tooltip';
import { isList } from '@shared/tools/bitsmixer/list-types';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { wireIsEmpty } from '@/bitsmixer/stores/ports';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import { valueWords } from '@shared/tools/bitsmixer/check/check-words';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { typeWords } from '@shared/tools/bitsmixer/type-words';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import styles from './check.module.scss';

const K = 'tools.bitsmixer.nodes.check';

const INPUT_ROW_HEIGHT = 24;

export function InputsSection({
  check,
  letters,
  anchors,
  kept,
}: {
  check: string;
  letters: readonly string[];
  anchors: Map<string, React.RefObject<HTMLElement | null>>;
  kept: readonly string[];
}) {
  return (
    <div className={styles.inputs} data-bm-check-inputs={check}>
      {letters.map(l => (
        <InputRow
          key={l}
          check={check}
          letter={l}
          empty={!kept.includes(l)}
          anchorRef={anchors.get(l) ?? { current: null }}
        />
      ))}
    </div>
  );
}

function InputRow({
  check,
  letter,
  empty,
  anchorRef,
}: {
  check: string;
  letter: string;
  empty: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  // The wired output's own value: another output than the source's first (ML-KEM
  // encapsulate's secret, AES encrypt's Tag) by its own window, as an op's input row reads it
  const { source: src, result, value } = useWiredSource(check, letter);
  const from = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === check && x.to.port === letter);
    return e ? s.nodes.find(n => n.id === e.from.node) : undefined;
  });
  const nothing = useSheetStore(s => src !== null && wireIsEmpty(s, { node: check, port: letter }));
  let preview = '';
  if (nothing) preview = t(`${K}.inputs.noValue`);
  else if (src && value) {
    preview =
      isList(src.type) || src.type === 'record'
        ? ''
        : valueWords({ type: src.type, head: value.head, size: value.size });
  } else if (src && result?.error)
    preview =
      errorKind(result.error.key) === 'covered'
        ? t('tools.bitsmixer.covered.word')
        : t(`${K}.inputs.noValue`);
  return (
    <div
      ref={anchorRef as React.Ref<HTMLDivElement>}
      data-node-canvas-port-row
      className={cc([
        styles.inputRow,
        empty && styles.inputEmpty,
        !src && !empty && styles.inputKept,
      ])}
      style={{ height: INPUT_ROW_HEIGHT }}
      data-bm-check-input={letter}
    >
      <span className={styles.letter}>{empty ? '+' : letter}</span>
      {empty ? (
        <span className={styles.inputHint}>
          {t(`${K}.inputs.add`, { input: letter })}
          <CutHint />
        </span>
      ) : src ? (
        <>
          <span className={styles.inputSource}>
            {nodeTitle(from)}
            <CutHint />
          </span>
          <span className={styles.inputType}>{typeWords(t, src.type)}</span>
          <span
            className={cc([styles.inputValue, result?.isOld && nodeStyles.old])}
            data-bm-check-input-value={letter}
          >
            {preview}
            <CutHint />
          </span>
        </>
      ) : (
        <span className={styles.inputHint}>
          {t(`${K}.why.notWired`, { input: letter })}
          <CutHint note={t(`${K}.inputs.kept`, { input: letter })} />
        </span>
      )}
    </div>
  );
}
