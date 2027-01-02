/** The Secret node: a value that the sheet doesn't have, under its name (secret-value.tsx) */
import React, { memo, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { FIELD_BAR_HEIGHT } from '@shared/tools/bitsmixer/input-field-layout';
import {
  SECRET_FORMS,
  secretType,
  type SecretForm,
} from '@shared/tools/bitsmixer/projection/secret';
import {
  FILE_OUT,
  type SecretNode as SecretNodeModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { Segmented } from '@ui/controls/segmented/segmented';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { inputHeader } from '@/bitsmixer/features/nodes/input-header';
import { glyphOf } from '@/bitsmixer/features/nodes/port-glyph';
import { ResultStrip } from '@/bitsmixer/features/nodes/result-strip';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSecretValue } from './secret-value';

const K = 'tools.bitsmixer.nodes.secret';
const WIDTH = 300;

function SecretNodeComponent(props: BmNodeProps<SecretNodeModel>) {
  const { node } = props;
  const { id, name, form } = node;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const { isSet, isGiven, items, body } = useSecretValue(name, form);

  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[FILE_OUT, outRef]]),
    []
  );
  const type = secretType(form);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: FILE_OUT,
        type: 'transmitter',
        x: 1,
        y: 0.8,
        dataType: type,
        glyph: glyphOf(type),
        description: { key: `${K}.output` satisfies TranslationKey },
        positionMode: 'anchor',
        anchorId: FILE_OUT,
        anchorVerticalAlign: 'center',
      },
    ],
    [type]
  );

  return (
    <BmNodeFrame
      {...props}
      {...inputHeader(node)}
      width={WIDTH}
      menuItems={items}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={nodeStyles.inputWrap} data-bm-secret={isSet ? 'set' : 'empty'}>
        <div className={nodeStyles.inputBody} onMouseDown={e => e.stopPropagation()}>
          <div className={nodeStyles.monitorBar} style={{ height: FIELD_BAR_HEIGHT }}>
            <span className={nodeStyles.monitorTools} data-monitor-tools>
              <span className={nodeStyles.entropyMode} data-node-control>
                <Segmented<SecretForm>
                  options={SECRET_FORMS.map(value => ({ value, label: t(`${K}.forms.${value}`) }))}
                  value={form}
                  label={t(`${K}.form`)}
                  onChange={form => useSheetStore.getState().setInputFields(id, { form })}
                />
              </span>
            </span>
          </div>
          {body}
        </div>
        <ResultStrip
          ref={outRef}
          nodeId={id}
          type={type}
          idleText={isGiven ? undefined : t(`${K}.none`)}
        />
      </div>
    </BmNodeFrame>
  );
}

export const SecretNode = memo(SecretNodeComponent);
