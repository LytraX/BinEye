/**
 * An inner parameter row's menu inside a chain's definition (bitsmixer-chains.md 1.2, 5.2): a
 * right-click on the row's label. Its items:
 * - *Show on the chain*: the row becomes a promoted parameter of the chain, named as the row, its
 *   value at promotion the instances' default. Greyed while the row's port is wired here (a shown
 *   parameter takes the instance's value);
 * - *Use ‹Key› of the chain*: on a row of the same spec type and control as a shown one, it joins
 *   that one (one value into several ops);
 * - *Stop showing on the chain*: on a shown row; the instances' values for it go.
 *
 * A row that can't be shown at all (the Template's text and syntax: an instance's own would bypass
 * the slots its ports are) has the menu with its items greyed and the reason.
 *
 * Each is an edit of the definition (a new version, its instances following). Read-only in a
 * built-in chain: the items are shown, greyed with the reason. A shown row has the chain mark after
 * its label, its hover naming the chain's parameter.
 *
 * Opened from an instance, a shown row shows the value the engine uses there: the instance's own
 * value, or its wire into the parameter's port. It's read-only there: the value is set on the
 * chain. Opened on its own, it shows and edits the inner value (the default).
 */
import { useTranslation } from 'react-i18next';
import { LuComponent } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useMemo } from 'react';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { ParamForm } from '@shared/tools/bitsmixer/projection/sheet';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useChainsStore, versionOf } from '@/bitsmixer/stores/chains';
import {
  joinable,
  joinPromoted,
  promotionOf,
  showOnChain,
  stopShowing,
} from '@/bitsmixer/stores/chain-actions';
import styles from './bm-node.module.scss';

/** The definition shown, as the store holds it now (null on a tab) */
export function useShownDefinition() {
  const shown = useOpenChain(s => s.levels[s.levels.length - 1]?.chain ?? null);
  // A new version of the shown chain re-renders what reads it; on a tab nothing does
  useChainsStore(s => (shown ? s.revision : 0));
  return shown ? (versionOf(shown) ?? null) : null;
}

/** A shown row's value where the definition is opened from an instance */
export interface ChainValue {
  /** The instance's own value; absent, the default (the inner value) */
  value?: BmParam;
  form?: ParamForm;
  /** The instance's parameter port is wired: the wire's value is used */
  wired: boolean;
}

/**
 * The values the instance the shown definition is opened from gives a node's shown rows, by
 * parameter id. Empty on a tab and in a definition opened on its own
 */
export function useChainValues(nodeId: string): ReadonlyMap<string, ChainValue> {
  const definition = useShownDefinition();
  const instanceId = useOpenChain(s => s.levels[s.levels.length - 1]?.instance ?? null);
  const above = useOpenChain(s => s.above[s.above.length - 1] ?? null);
  return useMemo(() => {
    const map = new Map<string, ChainValue>();
    if (!definition || !instanceId || !above) return map;
    const instance = above.nodes.find(n => n.id === instanceId);
    if (instance?.kind !== 'chain') return map;
    for (const p of definition.params) {
      const wired = above.edges.some(e => e.to.node === instanceId && e.to.port === p.id);
      const value = instance.params[p.id];
      const form = instance.forms?.[p.id];
      for (const t of p.targets) {
        if (t.node !== nodeId) continue;
        map.set(t.param, {
          wired,
          ...(value !== undefined ? { value } : {}),
          ...(form !== undefined ? { form } : {}),
        });
      }
    }
    return map;
  }, [definition, instanceId, above, nodeId]);
}

/**
 * A node's values as the engine takes them where the definition is opened from an instance: a
 * shown row's value and form are the instance's where it sets its own, else the inner ones
 */
export function withChainValues(
  params: Record<string, BmParam>,
  forms: Record<string, ParamForm> | undefined,
  chainValues: ReadonlyMap<string, ChainValue>
): { params: Record<string, BmParam>; forms: Record<string, ParamForm> | undefined } {
  let nextParams = params;
  let nextForms = forms;
  for (const [id, v] of chainValues) {
    if (v.value === undefined) continue;
    nextParams = { ...nextParams, [id]: v.value };
    const { [id]: _inner, ...rest } = nextForms ?? {};
    void _inner;
    nextForms = v.form !== undefined ? { ...rest, [id]: v.form } : rest;
  }
  return { params: nextParams, forms: nextForms };
}

/**
 * The chain mark after a shown row's label, its hover naming the chain's parameter; `set`: the
 * row shows the instance's value, set on the chain
 */
export function PromotedMark({ name, set = false }: { name: string; set?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className={styles.promotedMark} data-bm-promoted={name}>
      <LuComponent aria-hidden />
      <HoverHint
        hint={() =>
          t(set ? 'tools.bitsmixer.promote.setOnChain' : 'tools.bitsmixer.promote.shown', { name })
        }
        placement="top"
      />
    </span>
  );
}

export function PromoteMenu({
  node,
  param,
  label,
  wired,
  blocked,
  at,
  onClose,
}: {
  node: OpNode;
  param: string;
  /** The row's label: a new promoted parameter's name */
  label: string;
  /** The row's port is wired here */
  wired: boolean;
  /** Why the row can't be shown on the chain at all (the Template's text): its items greyed */
  blocked?: string;
  at: { x: number; y: number } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const definition = useShownDefinition();
  if (!at || !definition) return null;
  const anchor = {
    getBoundingClientRect: () =>
      ({
        x: at.x,
        y: at.y,
        left: at.x,
        top: at.y,
        right: at.x,
        bottom: at.y,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  } as unknown as HTMLElement;
  const readOnly = isBuiltInChainId(definition.id);
  const promoted = promotionOf(definition, node.id, param);
  const others = promoted ? [] : joinable(definition, node, param);
  const off = blocked
    ? blocked
    : readOnly
      ? t('tools.bitsmixer.promote.readOnly')
      : wired
        ? t('tools.bitsmixer.promote.wiredInside')
        : null;
  return (
    <ContextMenu open anchorEl={anchor} placement="bottom-start" onClose={onClose}>
      {promoted ? (
        <ContextMenu.Item
          label={t('tools.bitsmixer.promote.stop')}
          disabled={readOnly}
          {...(readOnly ? { detail: t('tools.bitsmixer.promote.readOnly') } : {})}
          onAction={() => {
            onClose();
            stopShowing(node.id, param);
          }}
        />
      ) : (
        <ContextMenu.Item
          label={t('tools.bitsmixer.promote.show')}
          disabled={off !== null}
          {...(off !== null ? { detail: off } : {})}
          onAction={() => {
            onClose();
            showOnChain(node.id, param, label);
          }}
        />
      )}
      {others.map(p => (
        <ContextMenu.Item
          key={p.id}
          label={t('tools.bitsmixer.promote.use', { name: p.name })}
          disabled={off !== null}
          {...(off !== null ? { detail: off } : {})}
          onAction={() => {
            onClose();
            joinPromoted(p.id, node.id, param);
          }}
        />
      ))}
    </ContextMenu>
  );
}
