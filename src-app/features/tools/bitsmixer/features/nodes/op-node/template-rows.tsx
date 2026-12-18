/**
 * The Template node's own parts: its slots' rows, and the notice of the wires an edit took away.
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { NoSlotsNote, TemplateSlotRow, WireNotice } from '../template-slots';
import { templatePortId, templateRules } from '@shared/tools/bitsmixer/projection/template';
import type { SlotSyntax } from '@shared/tools/bitsmixer/projection/text-slots';
import { templateRemovedWires } from '@shared/tools/bitsmixer/edit/template-edits';
import { InputType } from './input-type';

/** Template's slots: a row each, its port at the left edge; a note while there are none */
export function TemplateSlots({
  nodeId,
  params,
  syntax,
  types,
  anchorRefs,
}: {
  nodeId: string;
  params: Readonly<Record<string, BmParam>>;
  syntax: SlotSyntax;
  types: ReadonlyMap<string, string>;
  anchorRefs: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const rules = useMemo(() => templateRules(params), [params]);
  if (!rules.length) return <NoSlotsNote syntax={syntax} />;
  return (
    <>
      {rules.map(rule => {
        const port = templatePortId(rule.name);
        return (
          <TemplateSlotRow
            key={rule.name}
            nodeId={nodeId}
            rule={rule}
            syntax={syntax}
            wiredType={types.get(port)}
            labelRef={anchorRefs.get(port) as React.Ref<HTMLSpanElement>}
            typeView={<InputType nodeId={nodeId} port={port} type={types.get(port) ?? 'any'} />}
          />
        );
      })}
    </>
  );
}

/** The wires the last edit of the template took away, until the next edit */
export function TemplateWiresNotice({ params }: { params: object }) {
  const { t } = useTranslation();
  const removed = templateRemovedWires.get(params);
  return removed ? (
    <WireNotice text={t('tools.bitsmixer.nodes.template.wiresRemoved', { count: removed })} />
  ) : null;
}
