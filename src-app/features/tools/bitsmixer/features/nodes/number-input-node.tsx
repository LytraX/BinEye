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
import type { ConnectionPointDefinition } from '@shared/domain/ports';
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
import { isLinkedNumber, type LinkedNumberNode } from '@shared/tools/bitsmixer/links/words-link';
import { LuLink2 } from 'react-icons/lu';
import { CompactNumberView } from '@ui/controls/compact-number/compact-number-view';
import { breakLink } from '@/bitsmixer/features/document/words-links';
import { linkAnswer, useLinkAnswer, useLinkedValues } from '@/bitsmixer/stores/linked-values';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { linkView } from './status/link-model';
import { LinkStatus } from './status/link-status';
import { useOpenInWords } from './status/open-in-words';
import { useValuePicker } from './words-value-picker';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { inputHeader } from './input-header';
import { glyphOf } from './port-glyph';
import { ResultStrip } from './result-strip';
import { IntegerInput } from './integer-input';
import styles from './bm-node.module.scss';

const WIDTH = 300;
const FIELD_WIDTH = 260;

/** The number as it's typed: its kind, and its field */
function TypedNumber({ node }: { node: NumberInputModel }) {
  const { t } = useTranslation();
  const [base, setBase] = useState(10);
  const [refusedText, setRefusedText] = useState<string | null>(null);
  const float = isFloatText(node.text);
  const showRefusal = float && refusedText === node.text;
  const set = (
    fields: Partial<Pick<NumberInputModel, 'text' | 'bits' | 'signed' | 'widthChosen'>>
  ) => useSheetStore.getState().setInputFields(node.id, fields);
  return (
    <>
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
    </>
  );
}

/** The value of a Words document: read here, changed there */
function LinkedNumber({ node }: { node: LinkedNumberNode }) {
  const { t } = useTranslation();
  const { number, state, label } = useLinkAnswer(node);
  const why = state === 'float' || state === 'narrow' ? state : 'none';
  return (
    <>
      <div className={styles.row}>
        <span className={styles.paramLabel}>{t('tools.bitsmixer.link.row')}</span>
        <span className={styles.control}>
          <LinkStatus node={node} variant="mode">
            <LuLink2 className={styles.linkIcon} aria-hidden />
            <span className={styles.linkName}>{label}</span>
          </LinkStatus>
        </span>
      </div>
      <div className={styles.numberInputField} data-bm-number-input-field>
        <CompactNumberView
          type="integer"
          base={10}
          intValue={number ? numberInputInteger({ ...number, widthChosen: true }) : 0n}
          bits={number?.bits}
          signed={number?.signed}
          showBitDots={false}
          {...(!number && {
            placeholder: t('tools.bitsmixer.link.noValue'),
            caption: t(`tools.bitsmixer.link.caption.${why}`),
          })}
          rowWidth={FIELD_WIDTH}
        />
      </div>
    </>
  );
}

function NumberInputNodeComponent(props: BmNodeProps<NumberInputModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const linked = isLinkedNumber(node);
  // A chain reads no document
  const inChain = useOpenChain(s => s.levels.length > 0);
  const canLink = hasDesktopHost(globalThis) && !inChain;
  const openInWords = useOpenInWords();
  const inWords = useLinkedValues(
    s => linked && linkView(linkAnswer(node, s), node.link).actions.includes('openInWords')
  );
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
      {...inputHeader(node)}
      width={WIDTH}
      mark={linked && <LinkStatus node={node} variant="header" />}
      menuItems={[
        ...(linked && inWords
          ? [
              {
                label: t('tools.bitsmixer.link.actions.openInWords'),
                onAction: () => void openInWords(node),
              },
            ]
          : []),
        ...(canLink
          ? [
              {
                label: t(linked ? 'tools.bitsmixer.link.menuAnother' : 'tools.bitsmixer.link.menu'),
                onAction: () => void useValuePicker.getState().openFor(node.id),
              },
            ]
          : []),
        ...(linked
          ? [
              {
                label: t('tools.bitsmixer.link.actions.breakLink'),
                onAction: () => breakLink(node),
              },
            ]
          : []),
      ]}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.inputWrap} data-bm-number-input={node.id}>
        <div
          className={cc([styles.inputBody, styles.numberInputBody])}
          onMouseDown={e => e.stopPropagation()}
        >
          {linked ? <LinkedNumber node={node} /> : <TypedNumber node={node} />}
        </div>
        <ResultStrip ref={outRef} nodeId={node.id} type="number" />
      </div>
    </BmNodeFrame>
  );
}

export const NumberInputNode = memo(NumberInputNodeComponent);
