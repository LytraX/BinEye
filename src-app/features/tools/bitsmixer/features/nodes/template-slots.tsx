/**
 * The Template node's slot rows (projection/template.ts): one row per slot, its port at the left
 * edge, its name a chip whose menu renames it (every occurrence in the template, its wire kept),
 * its rules as quiet chips (escaping, bytes when bytes come in, what a missing value does). The
 * template itself is the node's editor (template-editor.tsx).
 */
import React, { useRef, type ReactNode } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { useEditPopper } from '@ui/edit-popper';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  TEMPLATE_BYTES,
  TEMPLATE_ESCAPES,
  TEMPLATE_MISSING,
  slotRenameProblem,
  type TemplateRule,
} from '@shared/tools/bitsmixer/projection/template';
import { slotWord, type SlotSyntax } from '@shared/tools/bitsmixer/projection/text-slots';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { EdgePill } from '@ui/controls/edge-frame/edge-frame';
import { ChoiceChip } from '../check/choice-chip';
import styles from './bm-node.module.scss';

const K = 'tools.bitsmixer.nodes.template';

/** The slot's name chip: its menu's *Rename slot…* asks for the new name in place */
function SlotName({
  nodeId,
  name,
  syntax,
  readOnly,
}: {
  nodeId: string;
  name: string;
  syntax: SlotSyntax;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const anchor = useRef<HTMLSpanElement>(null);
  const word = slotWord(name, syntax);
  const rename = () => {
    if (!anchor.current) return;
    openEditPopper({
      anchorEl: anchor.current,
      defaultValue: name,
      onConfirm: value => {
        const next = value.trim();
        if (next === name) {
          closeEditPopper();
          return;
        }
        const node = useSheetStore.getState().nodes.find(n => n.id === nodeId);
        const why = node?.kind === 'op' ? slotRenameProblem(node.params, next) : 'renameName';
        if (why === 'renameTaken')
          return { valid: false, error: t(`${K}.rename.taken`, { slot: slotWord(next, syntax) }) };
        if (why) return { valid: false, error: t(`${K}.rename.name`) };
        useSheetStore.getState().renameTemplateSlot(nodeId, name, next);
        closeEditPopper();
      },
      onClose: () => closeEditPopper(),
    });
  };
  return (
    <span ref={anchor} className={styles.slotNameChip}>
      <ChoiceChip
        label={word}
        choices={[
          {
            value: 'rename',
            label: t(`${K}.rename.menu`),
            detail: t(`${K}.rename.detail`, { slot: word }),
          },
        ]}
        current={null}
        data="template-slot-name"
        tone="quiet"
        verbatim
        disabled={readOnly}
        hint={t(`${K}.rename.hint`, { slot: word })}
        onPick={() => requestAnimationFrame(rename)}
      />
    </span>
  );
}

/**
 * A slot's row: its name chip, its rules' chips, and what's wired in (`typeView`, the op node's
 * input type words). `labelRef` is its port's anchor
 */
export function TemplateSlotRow({
  nodeId,
  rule,
  syntax,
  wiredType,
  typeView,
  labelRef,
  readOnly = false,
}: {
  nodeId: string;
  rule: TemplateRule;
  syntax: SlotSyntax;
  /** The type the slot's wire gives (after its converter), when it's wired */
  wiredType: string | undefined;
  typeView: ReactNode;
  labelRef: React.Ref<HTMLSpanElement>;
  readOnly?: boolean;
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
        <SlotName nodeId={nodeId} name={rule.name} syntax={syntax} readOnly={readOnly} />
      </span>
      <EdgePill inline className={styles.slotChips}>
        <ChoiceChip
          inPill
          label={t(`${K}.escape.${escape}`)}
          choices={TEMPLATE_ESCAPES.map(value => ({
            value,
            label: t(`${K}.escape.${value}`),
            detail: t(`${K}.escape.details.${value}`),
            hint: t(`${K}.escape.hints.${value}`),
          }))}
          current={escape}
          data="template-escape"
          tone="quiet"
          hint={t(`${K}.escape.hint`)}
          onPick={value => set({ escape: value })}
        />
        {(bytesIn || pending) && (
          <ChoiceChip
            inPill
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
          inPill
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
      </EdgePill>
      <span className={styles.inputType}>{typeView}</span>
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
export function NoSlotsNote({ syntax }: { syntax: SlotSyntax }) {
  const { t } = useTranslation();
  return (
    <div className={styles.slotsEmpty}>{t(`${K}.noSlots`, { slot: slotWord('name', syntax) })}</div>
  );
}
