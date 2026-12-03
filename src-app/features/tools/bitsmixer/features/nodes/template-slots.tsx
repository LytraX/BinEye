/**
 * The Template node's own rows (projection/template.ts): its template's text, refused as it's typed
 * with the op's words, and one row per slot, its port at the left edge, its rules as quiet chips
 * (escaping, bytes when bytes come in, what a missing value does). The rest of the node is an op
 * node's.
 */
import React, { useCallback, type ReactNode } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { TextField, type TextFieldProps } from '@ui/controls/text-field/text-field';
import { opText } from '@/bitsmixer/engine/ops';
import { historyTyping } from '@/bitsmixer/stores/history';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  TEMPLATE_BYTES,
  TEMPLATE_ESCAPES,
  TEMPLATE_MISSING,
  TEMPLATE_OP,
  templateEdit,
  templateProblem,
  type TemplateRule,
} from '@shared/tools/bitsmixer/projection/template';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { ChoiceChip } from '../check/choice-chip';
import styles from './bm-node.module.scss';

const K = 'tools.bitsmixer.nodes.template';

/** A slot's name as the template writes it */
export function slotWord(name: string): string {
  return '${' + name + '}';
}

/**
 * A slot's row: `${name}`, its rules' chips, and what's wired in (`typeView`, the op node's input
 * type words). `labelRef` is its port's anchor
 */
export function TemplateSlotRow({
  nodeId,
  rule,
  wiredType,
  typeView,
  labelRef,
}: {
  nodeId: string;
  rule: TemplateRule;
  /** The type the slot's wire gives (after its converter), when it's wired */
  wiredType: string | undefined;
  typeView: ReactNode;
  labelRef: React.Ref<HTMLSpanElement>;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<Omit<TemplateRule, 'name'>>) =>
    useSheetStore.getState().setTemplateRule(nodeId, rule.name, patch);
  const escape = rule.escape ?? 'none';
  const missing = rule.missing ?? 'fail';
  const pending = rule.bytes === 'detect';
  // Bytes come in (one value, or a list's items): how they're written
  const bytesIn = wiredType !== undefined && (itemOf(wiredType) ?? wiredType) === 'bytes';
  return (
    <div
      className={cc([styles.inputRow, styles.slotRow])}
      data-node-canvas-port-row
      data-bm-template-slot={rule.name}
    >
      <span ref={labelRef} className={cc([styles.inputLabel, styles.slotName])}>
        {slotWord(rule.name)}
      </span>
      <span className={styles.slotChips}>
        <ChoiceChip
          label={t(`${K}.escape.${escape}`)}
          choices={TEMPLATE_ESCAPES.map(value => ({
            value,
            label: t(`${K}.escape.${value}`),
            detail: t(`${K}.escape.details.${value}`),
          }))}
          current={escape}
          data="template-escape"
          tone="quiet"
          hint={t(`${K}.escape.hint`)}
          onPick={value => set({ escape: value })}
        />
        {(bytesIn || pending) && (
          <ChoiceChip
            label={t(`${K}.bytes.${rule.bytes ?? 'base64'}`)}
            choices={TEMPLATE_BYTES.map(value => ({ value, label: t(`${K}.bytes.${value}`) }))}
            current={pending ? null : (rule.bytes ?? 'base64')}
            data="template-bytes"
            tone="quiet"
            hint={t(pending ? `${K}.bytes.detectHint` : `${K}.bytes.hint`)}
            onPick={value => set({ bytes: value })}
          />
        )}
        <ChoiceChip
          label={t(`${K}.missing.${missing}`)}
          choices={TEMPLATE_MISSING.map(value => ({
            value,
            label: t(`${K}.missing.${value}`),
            detail: t(`${K}.missing.details.${value}`),
          }))}
          current={missing}
          data="template-missing"
          tone="quiet"
          hint={t(`${K}.missing.hint`)}
          onPick={value => set({ missing: value })}
        />
      </span>
      <span className={styles.inputType}>{typeView}</span>
    </div>
  );
}

/** Whether a text would take away a slot that has a wire */
function dropsWire(nodeId: string, text: string): boolean {
  const { nodes, edges } = useSheetStore.getState();
  const node = nodes.find(n => n.id === nodeId);
  if (node?.kind !== 'op') return false;
  const edit = templateEdit(node.params, text);
  return !!edit?.removed.some(name => edges.some(e => e.to.node === nodeId && e.to.port === name));
}

/**
 * The template's field: several lines, refused as it's typed with the op's own words (an unclosed
 * slot, a name that isn't one, the limits). A pause in typing sends the text, as any field's does,
 * but never one that would take a wired slot away: that waits for the text to be confirmed
 */
export function TemplateTextRow({ nodeId, value }: { nodeId: string; value: string }) {
  const label = opText(TEMPLATE_OP, 'params.template.label');
  const hint = useCallback(() => opText(TEMPLATE_OP, 'params.template.tooltip'), []);
  const loads = useSheetStore(s => s.loads);
  const onDraft = useCallback(
    (problem: string | null, text: string | null) => {
      if (useSheetStore.getState().loads !== loads) return;
      useParamDrafts.getState().setDraft(nodeId, 'template', problem, text);
    },
    [loads, nodeId]
  );
  const check = useCallback((text: string) => {
    const problem = templateProblem(text);
    return problem ? opText(TEMPLATE_OP, `errors.${problem.error}`, problem.values) : null;
  }, []);
  const onTyping = useCallback<NonNullable<TextFieldProps['onTyping']>>(
    (field, confirm) =>
      historyTyping(field, () => {
        if (!dropsWire(nodeId, field.value)) confirm();
      }),
    [nodeId]
  );
  return (
    <div data-bm-param="template" className={styles.rowTall}>
      <span className={styles.paramLabel} data-bm-param-label>
        {label}
        <HoverHint hint={hint} placement="left" />
      </span>
      <span className={styles.control}>
        <TextField
          value={value}
          label={label}
          check={check}
          onDraft={onDraft}
          initialDraft={useParamDrafts.getState().texts[nodeId]?.template ?? null}
          onTyping={onTyping}
          onChange={text => useSheetStore.getState().editTemplate(nodeId, text)}
        />
      </span>
    </div>
  );
}

/** What an edit's side effect did to the node's wires, quiet, until the next edit */
export function WireNotice({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className ?? styles.wireNotice} role="status" data-bm-wire-notice>
      {text}
    </div>
  );
}

/** A template without slots: where its inputs come from */
export function NoSlotsNote() {
  const { t } = useTranslation();
  return <div className={styles.slotsEmpty}>{t(`${K}.noSlots`)}</div>;
}
