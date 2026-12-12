import { historyTyping } from '@/bitsmixer/stores/history';
/**
 * The Number input (UI.md, "The Number input"; bitsmixer-lists.md 5.4): one number typed
 * the calculator's way, in the calculator's own field (Words' CompactNumberInput): an integer with
 * its width chip, its sign chip and its base chip (decimal or hex; 0x, 0b and 0o typed are read
 * too), or a float (a 64-bit one). Its value is made from the node's text, width and reading
 * (projection/number-input.ts) and given on its port as a `number`; nothing but those is saved.
 */
import React, { memo, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import { Segmented } from '@ui/controls/segmented/segmented';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  adaptedInteger,
  floatPattern,
  floatText,
  isFloatText,
  numberInputInteger,
  toFloatText,
  toIntegerText,
} from '@shared/tools/bitsmixer/projection/number-input';
import {
  FILE_OUT,
  type NumberInputNode as NumberInputModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { glyphOf } from './node-ports';
import { ResultStrip } from './result-strip';
import { IntegerInput } from './integer-input';
import styles from './bm-node.module.scss';

const WIDTH = 300;
const FIELD_WIDTH = 260;

function NumberInputNodeComponent(props: BmNodeProps<NumberInputModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState(10);
  const [refusedText, setRefusedText] = useState<string | null>(null);
  const float = isFloatText(node.text);
  const showRefusal = float && refusedText === node.text;
  const set = (
    fields: Partial<Pick<NumberInputModel, 'text' | 'bits' | 'signed' | 'widthChosen'>>
  ) => useSheetStore.getState().setInputFields(node.id, fields);
  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[FILE_OUT, outRef]]),
    []
  );
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: FILE_OUT,
        type: 'transmitter',
        x: 1,
        y: 0.8,
        dataType: 'number',
        glyph: glyphOf('number'),
        description: { key: 'tools.bitsmixer.nodes.numberInput.output' as TranslationKey },
        positionMode: 'anchor',
        anchorId: FILE_OUT,
        anchorVerticalAlign: 'center',
      },
    ],
    []
  );

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.numberInput.title')}
      accent={categoryColor('input')}
      width={WIDTH}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.inputWrap} data-bm-number-input={node.id}>
        <div
          className={cc([styles.inputBody, styles.numberInputBody])}
          onMouseDown={e => e.stopPropagation()}
        >
          <div className={styles.row}>
            <span className={styles.paramLabel}>{t('tools.bitsmixer.nodes.numberInput.kind')}</span>
            <span className={styles.control}>
              <Segmented
                options={[
                  { value: 'integer', label: t('tools.bitsmixer.nodes.numberInput.integer') },
                  { value: 'float', label: t('tools.bitsmixer.nodes.numberInput.float') },
                ]}
                value={float ? 'float' : 'integer'}
                label={t('tools.bitsmixer.nodes.numberInput.kind')}
                onChange={v => {
                  // The number as the node reads it, kept as near as the other kind holds it
                  if (v === 'float' && !float) {
                    setRefusedText(null);
                    set({ text: toFloatText(node) });
                  }
                  if (v === 'integer' && float) {
                    const text = toIntegerText(node);
                    setRefusedText(text === null ? node.text : null);
                    if (text !== null)
                      set(node.widthChosen ? { text } : { text, ...adaptedInteger(BigInt(text)) });
                  }
                }}
              />
            </span>
          </div>
          <div className={styles.numberInputField} data-bm-number-input-field>
            {float ? (
              <CompactNumberInput
                onTyping={historyTyping}
                type="float"
                base={10}
                intValue={floatPattern(node.text)}
                bits={64}
                showBits={false}
                showBase
                fixedWidth={FIELD_WIDTH}
                noWrap
                invalid={showRefusal}
                onChange={pattern => {
                  setRefusedText(null);
                  set({ text: floatText(pattern) });
                }}
              />
            ) : (
              <IntegerInput
                onTyping={historyTyping}
                base={base}
                value={numberInputInteger(node)}
                reading={node}
                fixedWidth={FIELD_WIDTH}
                onBaseChange={setBase}
                onCommit={(value, { bits, signed, widthChosen }) =>
                  set({ text: value.toString(), bits, signed, widthChosen: widthChosen ?? false })
                }
              />
            )}
          </div>
          {showRefusal && (
            <div className={styles.fileFailure} role="alert">
              {t(
                Number.isFinite(Number(node.text))
                  ? 'tools.bitsmixer.nodes.numberInput.integerTooWide'
                  : 'tools.bitsmixer.nodes.numberInput.nonFiniteInteger'
              )}
            </div>
          )}
        </div>
        <ResultStrip ref={outRef} nodeId={node.id} type="number" />
      </div>
    </BmNodeFrame>
  );
}

export const NumberInputNode = memo(NumberInputNodeComponent);
