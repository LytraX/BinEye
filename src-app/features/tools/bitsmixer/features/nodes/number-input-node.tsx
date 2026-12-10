import { historyTyping } from '@/bitsmixer/stores/history';
/**
 * The Number input (UI.md, "The Number input"; bitsmixer-lists.md 5.4): one number typed
 * the calculator's way, in the calculator's own field (Words' CompactNumberInput): an integer with
 * its width chip, its sign chip and its base chip (decimal or hex; 0x, 0b and 0o typed are read
 * too), or a float (a 64-bit one). Its value is made from the node's text, width and reading
 * (projection/number-input.ts) and given on its port as a `number`; nothing but those is saved.
 */
import React, { memo, useMemo, useRef, useState } from 'react';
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
  integerPattern,
  integerText,
  INPUT_BITS,
  isFloatText,
  toFloatText,
  toIntegerText,
  type InputBits,
} from '@shared/tools/bitsmixer/projection/number-input';
import {
  FILE_OUT,
  type NumberInputNode as NumberInputModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { glyphOf } from './node-ports';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';

const WIDTH = 300;
const FIELD_WIDTH = 260;

function NumberInputNodeComponent(props: BmNodeProps<NumberInputModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState(10);
  const float = isFloatText(node.text);
  const set = (
    fields: Partial<Pick<NumberInputModel, 'text' | 'bits' | 'signed' | 'widthChosen'>>
  ) => useSheetStore.getState().setInputFields(node.id, fields);
  const pattern = integerPattern(node);
  const integer = node.signed ? BigInt.asIntN(node.bits, pattern) : pattern;
  const widthChosen = node.widthChosen === true;
  const chooseWidth = (choice: string) => {
    if (choice === 'auto') {
      set({ ...adaptedInteger(integer), text: integer.toString(), widthChosen: false });
    } else {
      const bits = Number(choice) as InputBits;
      set({ bits, text: integerText(integer, bits, node.signed), widthChosen: true });
    }
  };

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
        <div className={styles.inputBody} onMouseDown={e => e.stopPropagation()}>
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
                  if (v === 'float' && !float) set({ text: toFloatText(node) });
                  if (v === 'integer' && float) {
                    const text = toIntegerText(node);
                    set(widthChosen ? { text } : { text, ...adaptedInteger(BigInt(text)) });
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
                onChange={pattern => set({ text: floatText(pattern) })}
              />
            ) : (
              <CompactNumberInput
                onTyping={historyTyping}
                type="integer"
                base={base}
                intValue={integer}
                bits={widthChosen ? node.bits : undefined}
                displayBits={node.bits}
                displaySigned={node.signed}
                fullIntegerEntry
                showBits={widthChosen}
                showSign={widthChosen}
                widthChip={
                  <select
                    aria-label={t('tools.bitsmixer.nodes.numberInput.width')}
                    value={widthChosen ? node.bits : 'auto'}
                    onChange={event => chooseWidth(event.currentTarget.value)}
                  >
                    <option value="auto">{t('tools.bitsmixer.nodes.numberInput.autoWidth')}</option>
                    {INPUT_BITS.map(bits => (
                      <option key={bits} value={bits}>
                        {t('tools.bitsmixer.nodes.numberInput.widthBits', { bits })}
                      </option>
                    ))}
                  </select>
                }
                showBase
                fixedWidth={FIELD_WIDTH}
                noWrap
                onBaseChange={setBase}
                onSignChange={signed =>
                  set({ signed, text: integerText(pattern, node.bits, signed) })
                }
                onChange={(pattern, meta) => {
                  const bits = (
                    meta && INPUT_BITS.includes(meta.bits as InputBits) ? meta.bits : node.bits
                  ) as InputBits;
                  const signed = meta?.signed ?? node.signed;
                  const text = integerText(pattern, bits, signed);
                  set(
                    widthChosen ? { bits, signed, text } : { ...adaptedInteger(BigInt(text)), text }
                  );
                }}
              />
            )}
          </div>
        </div>
        <ResultStrip ref={outRef} nodeId={node.id} type="number" />
      </div>
    </BmNodeFrame>
  );
}

export const NumberInputNode = memo(NumberInputNodeComponent);
