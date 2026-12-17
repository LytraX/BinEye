/**
 * The chain's properties (bitsmixer-chains.md 1.5, 5.3): the breadcrumb's last part's menu,
 * *Properties…*, opens them in the app's popover, by the part. They hold:
 * - **the card:** the name (required, up to `CHAIN_NAME_MAX` characters), the description's line
 *   and its longer text, the keywords, the category (none, or a built-in one), the colour (the
 *   category's, or one of the eight theme colours, never a free one). Outside the hash: no new
 *   version, but a change of the document, and every instance's header shows it at once;
 * - **the interface order:** the Chain inputs, the outputs and the promoted parameters, each a list
 *   whose rows are dragged by their handle, or moved by ↑ and ↓ (Alt+↑ and Alt+↓ too) on the
 *   focused handle. Presentation, outside the hash;
 * - **the pair for bypass and repeat:** which input passes to which output, of one type. Part of
 *   the hash: a new version. With none set, one input and one output of one type are the pair.
 *
 * Read-only for a built-in chain: shown, every control greyed. Escape or a press outside closes it;
 * a press outside first confirms the field being typed in, as a press outside any field does, and
 * a text its check refuses keeps them open, red, with its problem. It
 * takes the focus when it opens (its first field) and gives it back when it closes.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { LuGripVertical, LuCheck } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { TextField } from '@ui/controls/text-field/text-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import {
  CHAIN_COLOURS,
  CHAIN_NAME_MAX,
  cardCategory,
  cardColour,
  isBuiltInChainId,
  type ChainColour,
  type ChainDoc,
} from '@shared/format/bitsmixer/schema';
import { CATEGORIES } from '@shared/tools/bitsmixer/op-spec';
import { chainPorts } from '@shared/tools/bitsmixer/projection/chain-interface';
import { SectionHeading } from '@ui/section-heading';
import { ChoiceChip } from '@/bitsmixer/features/check/choice-chip';
import { categoryColor } from '@/bitsmixer/features/nodes/category-colour';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import { useChainsStore, versionOf } from '@/bitsmixer/stores/chains';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { setCard, setInterfaceOrder, setPair } from '@/bitsmixer/stores/chain-actions';
import { chainPortLabel } from '@shared/tools/bitsmixer/chain-texts';
import { typeWords } from '@/bitsmixer/features/nodes/type-words';
import styles from './chain-properties.module.scss';

/**
 * What's wrong with a chain's name, read trimmed as it's kept (the length chip counts it so too):
 * empty, or longer than the schema's limit; null when it's fine
 */
export function chainNameProblem(value: string, t: (key: string) => string): string | null {
  const name = value.trim();
  if (!name) return t('tools.bitsmixer.properties.nameNeeded');
  if ([...name].length > CHAIN_NAME_MAX) return t('tools.bitsmixer.properties.nameLong');
  return null;
}

type Card = ChainDoc['card'];

/** One list of the interface, its rows dragged by their handle to a new place */
function OrderList({
  kind,
  rows,
  readOnly,
}: {
  kind: 'inputs' | 'outputs' | 'params';
  rows: { id: string; label: string; detail?: string }[];
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ id: string; to: number; dy: number } | null>(null);
  if (!rows.length) {
    return <div className={styles.none}>{t('tools.bitsmixer.properties.none')}</div>;
  }
  const start = (e: React.MouseEvent, id: string) => {
    if (readOnly || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const items = [...(listRef.current?.children ?? [])] as HTMLElement[];
    const tops = items.map(el => el.getBoundingClientRect());
    const from = rows.findIndex(r => r.id === id);
    const y0 = e.clientY;
    let to = from;
    const move = (ev: MouseEvent) => {
      const dy = ev.clientY - y0;
      const centre = tops[from].top + tops[from].height / 2 + dy;
      to = tops.findIndex(r => centre < r.bottom);
      if (to < 0) to = tops.length - 1;
      setDrag({ id, to, dy });
    };
    const end = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      setDrag(null);
      if (to === from) return;
      const ids = rows.map(r => r.id).filter(x => x !== id);
      ids.splice(to, 0, id);
      setInterfaceOrder(kind, ids);
    };
    setDrag({ id, to: from, dy: 0 });
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
  };
  /** ↑ or ↓ on a focused handle: its row one place up or down, the focus kept on its handle */
  const onKey = (e: React.KeyboardEvent, id: string) => {
    if (readOnly || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    // ↑ and ↓, or with Alt: never with Ctrl, Shift or Meta, which other keys take
    if (e.ctrlKey || e.shiftKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const from = rows.findIndex(r => r.id === id);
    const to = from + (e.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= rows.length) return;
    const ids = rows.map(r => r.id).filter(x => x !== id);
    ids.splice(to, 0, id);
    setInterfaceOrder(kind, ids);
    const list = listRef.current;
    requestAnimationFrame(() =>
      list?.querySelector<HTMLElement>(`[data-bm-order-handle="${CSS.escape(id)}"]`)?.focus()
    );
  };
  // While dragging: the dragged row follows the pointer, the others make room where it would land
  const from = drag ? rows.findIndex(r => r.id === drag.id) : -1;
  const height = 28;
  return (
    <ol ref={listRef} className={styles.order} data-bm-order={kind}>
      {rows.map((row, k) => {
        let shift = 0;
        if (drag && row.id === drag.id) shift = drag.dy;
        else if (drag && from < drag.to && k > from && k <= drag.to) shift = -height;
        else if (drag && from > drag.to && k < from && k >= drag.to) shift = height;
        return (
          <li
            key={row.id}
            className={cc([styles.orderRow, drag?.id === row.id && styles.dragging])}
            style={shift ? { transform: `translateY(${shift}px)` } : undefined}
            data-bm-order-row={row.id}
          >
            <span
              className={cc([styles.handle, readOnly && styles.handleOff])}
              aria-label={t('tools.bitsmixer.properties.drag')}
              role="button"
              tabIndex={readOnly ? -1 : 0}
              aria-disabled={readOnly || undefined}
              data-bm-order-handle={row.id}
              onMouseDown={e => start(e, row.id)}
              onKeyDown={e => onKey(e, row.id)}
            >
              <LuGripVertical aria-hidden />
            </span>
            <span className={styles.orderLabel}>{row.label}</span>
            {row.detail && <span className={styles.orderDetail}>{row.detail}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function ColourSwatches({
  card,
  readOnly,
  onPick,
}: {
  card: Card;
  readOnly: boolean;
  onPick: (colour: ChainColour | null) => void;
}) {
  const { t } = useTranslation();
  const category = cardCategory(card);
  const options: { value: ChainColour | null; colour: string; hint: string }[] = [
    category
      ? {
          value: null,
          colour: categoryColor(category),
          hint: t('tools.bitsmixer.properties.colourCategory'),
        }
      : null,
    ...CHAIN_COLOURS.map((c, k) => ({
      value: c,
      colour: chainColor({ colour: c }),
      hint:
        k === 0 && !category
          ? t('tools.bitsmixer.properties.colourChains')
          : t('tools.bitsmixer.properties.colourN', { n: k + 1 }),
    })),
  ].filter((o): o is NonNullable<typeof o> => !!o);
  // No category and no colour: the chains' own, the first
  const current = cardColour(card) ?? (category ? null : 'c1');
  return (
    <span className={styles.swatches} data-bm-colours>
      {options.map(o => (
        <button
          key={o.value ?? 'category'}
          type="button"
          className={cc([styles.swatch, current === o.value && styles.swatchOn])}
          style={{ '--swatch': o.colour } as React.CSSProperties}
          disabled={readOnly}
          aria-label={o.hint}
          aria-pressed={current === o.value}
          data-bm-colour={o.value ?? 'category'}
          onClick={() => onPick(o.value)}
        >
          {current === o.value && <LuCheck aria-hidden />}
          <HoverHint hint={() => o.hint} placement="top" />
        </button>
      ))}
    </span>
  );
}

/**
 * The card's fields (1.5): the name, the description's line and its longer text, the keywords, the
 * category, the colour. Each change gives the whole card, its empty fields left out; `onHeld`
 * hears a field whose typed text its check refuses. The chain's properties and the library's place
 * both edit a card with them
 */
export function CardFields({
  card,
  readOnly,
  onChange,
  onHeld,
}: {
  card: Card;
  readOnly: boolean;
  onChange: (card: Card) => void;
  onHeld?: (field: string) => (problem: string | null) => void;
}) {
  const { t } = useTranslation();
  const category = cardCategory(card);
  const put = (patch: Partial<Card>) => {
    const next: Card = { ...card, ...patch };
    for (const key of Object.keys(next))
      if (next[key] === undefined || next[key] === '') delete next[key];
    onChange(next);
  };
  return (
    <>
      <div className={styles.row} data-bm-prop="name">
        <span className={styles.label}>{t('tools.bitsmixer.properties.name')}</span>
        <span className={styles.control}>
          <TextField
            value={card.name}
            label={t('tools.bitsmixer.properties.name')}
            onDraft={onHeld?.('name')}
            disabled={readOnly}
            lines={false}
            max={CHAIN_NAME_MAX}
            // The name is kept trimmed: the count and the check both read it so
            trim
            check={v => chainNameProblem(v, t)}
            onChange={v => {
              const name = v.trim();
              if (!chainNameProblem(name, t) && name !== card.name) put({ name });
            }}
          />
        </span>
      </div>
      <div className={styles.row} data-bm-prop="description">
        <span className={styles.label}>
          {t('tools.bitsmixer.properties.description')}
          <HoverHint hint={() => t('tools.bitsmixer.properties.descriptionHint')} />
        </span>
        <span className={styles.control}>
          <TextField
            value={card.description ?? ''}
            label={t('tools.bitsmixer.properties.description')}
            onDraft={onHeld?.('description')}
            disabled={readOnly}
            lines={false}
            onChange={v => put({ description: v.replace(/\s*\n\s*/g, ' ') })}
          />
        </span>
      </div>
      <div className={styles.row} data-bm-prop="detail">
        <span className={styles.label}>
          {t('tools.bitsmixer.properties.detail')}
          <HoverHint hint={() => t('tools.bitsmixer.properties.detailHint')} />
        </span>
        <span className={styles.control}>
          <TextField
            value={card.detail ?? ''}
            label={t('tools.bitsmixer.properties.detail')}
            onDraft={onHeld?.('detail')}
            disabled={readOnly}
            lines
            onChange={v => put({ detail: v })}
          />
        </span>
      </div>
      <div className={styles.row} data-bm-prop="keywords">
        <span className={styles.label}>
          {t('tools.bitsmixer.properties.keywords')}
          <HoverHint hint={() => t('tools.bitsmixer.properties.keywordsHint')} />
        </span>
        <span className={styles.control}>
          <TextField
            value={(card.aliases ?? []).join(', ')}
            label={t('tools.bitsmixer.properties.keywords')}
            onDraft={onHeld?.('keywords')}
            disabled={readOnly}
            lines={false}
            onChange={v => {
              const aliases = v
                .split(',')
                .map(x => x.trim())
                .filter(Boolean);
              put({ aliases: aliases.length ? aliases : undefined });
            }}
          />
        </span>
      </div>
      <div className={styles.row} data-bm-prop="category">
        <span className={styles.label}>{t('tools.bitsmixer.properties.category')}</span>
        <span className={styles.chipControl}>
          <ChoiceChip
            label={
              category
                ? t(`tools.bitsmixer.picker.categories.${category}`)
                : t('tools.bitsmixer.properties.noCategory')
            }
            choices={[
              { value: 'none', label: t('tools.bitsmixer.properties.noCategory') },
              ...CATEGORIES.map(c => ({
                value: c,
                label: t(`tools.bitsmixer.picker.categories.${c}`),
              })),
            ]}
            current={category ?? 'none'}
            disabled={readOnly}
            data="category"
            onPick={v => {
              if (v === 'none') put({ category: undefined, colour: card.colour ?? undefined });
              // A category gives its colour, unless one of the eight is chosen
              else put({ category: v as Card['category'] });
            }}
          />
        </span>
      </div>
      <div className={styles.row} data-bm-prop="colour">
        <span className={styles.label}>{t('tools.bitsmixer.properties.colour')}</span>
        <span className={styles.control}>
          <ColourSwatches
            card={card}
            readOnly={readOnly}
            onPick={colour => put({ colour: colour ?? undefined })}
          />
        </span>
      </div>
    </>
  );
}

export function ChainProperties({
  anchorEl,
  returnFocus = null,
  onClose,
}: {
  anchorEl: HTMLElement;
  /** What takes the focus back once closed (the control that opened it), else what had it */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const shown = useOpenChain(s => s.levels[s.levels.length - 1]?.chain ?? null);
  useChainsStore(s => s.revision);
  /** Closes once, whichever way it's asked (the window's press, the menu's own click-away, Escape) */
  const closed = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  }, [onClose]);
  /**
   * The fields this popover holds a text in that their check refuses: what the user typed here and
   * left wrong (a stored value that fails its check shows its problem, but is never held here)
   */
  const held = useRef(new Set<string>());
  const onHeld = useCallback(
    (field: string) => (problem: string | null) => {
      if (problem !== null) held.current.add(field);
      else held.current.delete(field);
    },
    []
  );
  /**
   * A press outside: the field being typed in confirms on its blur, before the popover goes with
   * it. A text the user typed that its check refuses (an empty name) is kept, red, with its
   * problem: the popover stays, as Enter leaves it, so nothing typed is lost without a word
   */
  const closeOutside = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && box.current?.contains(active)) active.blur();
    requestAnimationFrame(() => {
      if (!held.current.size) close();
    });
  }, [close]);
  useEffect(
    () => () => {
      // Gone: a close asked before it went does nothing more
      closed.current = true;
    },
    []
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) &&
        box.current?.contains(e.target);
      // A chip's list open takes Escape itself
      const list = [...document.querySelectorAll('[role="listbox"]')].some(
        el => el.getClientRects().length > 0
      );
      if (e.key === 'Escape' && !typing && !list) {
        // The popover's own Escape: the level shown stays
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      // A chip's own popover is rendered at the page's root
      if (target.closest?.('[role="listbox"], [data-bm-popover-keep]')) return;
      if (!box.current || box.current.contains(target)) return;
      closeOutside();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [close, closeOutside]);
  // The focus: on the first field once open, back where it was once closed
  useEffect(() => {
    const before = document.activeElement;
    // A built-in chain's controls take no focus: the popover itself does
    const frame = requestAnimationFrame(() =>
      (
        box.current?.querySelector<HTMLElement>('[role="button"][tabindex="0"], input') ??
        box.current
      )?.focus()
    );
    return () => {
      cancelAnimationFrame(frame);
      const back = returnFocus?.isConnected ? returnFocus : before;
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, [returnFocus]);
  const version = shown ? versionOf(shown) : undefined;
  if (!version || !shown) return null;
  const readOnly = isBuiltInChainId(version.id);
  const card = version.card;
  const ref = { id: version.id, hash: version.hash };
  const { inputs, outputs } = chainPorts(version);
  // An absent order is the parameter's place
  const params = version.params
    .map((p, i) => ({ p, order: p.order ?? i }))
    .sort((a, b) => a.order - b.order)
    .map(x => x.p);
  const label = (p: { port: string; name: string }, param = false) =>
    chainPortLabel(version, { ...p, param });
  // The pairs: an input and an output of one type
  const pairs = inputs.flatMap(i =>
    outputs.filter(o => o.valueType === i.valueType).map(o => ({ from: i, to: o }))
  );
  const inferred = !version.pair && inputs.length === 1 && outputs.length === 1 && pairs.length;
  const pairValue = version.pair ? `${version.pair.from}>${version.pair.to}` : 'none';
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={closeOutside}>
      <ContextMenu.Surface>
        <div
          ref={box}
          className={styles.popover}
          role="dialog"
          tabIndex={-1}
          aria-label={t('tools.bitsmixer.properties.title')}
          data-bm-chain-properties={version.id}
          onMouseDown={stop}
        >
          <div className={styles.title}>
            {t('tools.bitsmixer.properties.title')}
            {readOnly && (
              <span className={styles.readOnly}>{t('tools.bitsmixer.properties.readOnly')}</span>
            )}
          </div>
          <SectionHeading>{t('tools.bitsmixer.properties.card')}</SectionHeading>
          <CardFields
            card={card}
            readOnly={readOnly}
            onHeld={onHeld}
            onChange={next => setCard(ref, next)}
          />

          <SectionHeading hint={() => t('tools.bitsmixer.properties.orderHint')}>
            {t('tools.bitsmixer.properties.order')}
          </SectionHeading>
          <div className={styles.group}>{t('tools.bitsmixer.properties.inputs')}</div>
          <OrderList
            kind="inputs"
            readOnly={readOnly}
            rows={inputs.map(p => ({
              id: p.port,
              label: label(p),
              detail: typeWords(t, p.valueType),
            }))}
          />
          <div className={styles.group}>{t('tools.bitsmixer.properties.outputs')}</div>
          <OrderList
            kind="outputs"
            readOnly={readOnly}
            rows={outputs.map(p => ({
              id: p.port,
              label: label(p),
              detail: typeWords(t, p.valueType),
            }))}
          />
          <div className={styles.group}>{t('tools.bitsmixer.properties.params')}</div>
          <OrderList
            kind="params"
            readOnly={readOnly}
            rows={params.map(p => ({ id: p.id, label: label({ port: p.id, name: p.name }, true) }))}
          />

          <SectionHeading hint={() => t('tools.bitsmixer.properties.pairHint')}>
            {t('tools.bitsmixer.properties.pair')}
          </SectionHeading>
          <div className={styles.row} data-bm-prop="pair">
            <span className={styles.label}>{t('tools.bitsmixer.properties.pairLabel')}</span>
            <span className={styles.chipControl}>
              <ChoiceChip
                label={
                  version.pair
                    ? `${label(inputs.find(i => i.port === version.pair?.from) ?? { port: version.pair.from, name: version.pair.from })} → ${label(outputs.find(o => o.port === version.pair?.to) ?? { port: version.pair.to, name: version.pair.to })}`
                    : inferred
                      ? t('tools.bitsmixer.properties.pairInferred', {
                          from: label(pairs[0].from),
                          to: label(pairs[0].to),
                        })
                      : t('tools.bitsmixer.properties.pairNone')
                }
                hint={t('tools.bitsmixer.properties.pairNewVersion')}
                choices={[
                  { value: 'none', label: t('tools.bitsmixer.properties.pairNone') },
                  ...pairs.map(p => ({
                    value: `${p.from.port}>${p.to.port}`,
                    label: `${label(p.from)} → ${label(p.to)}`,
                    detail: typeWords(t, p.from.valueType),
                  })),
                ]}
                current={pairValue}
                disabled={readOnly}
                data="pair"
                onPick={v => {
                  if (v === pairValue) return;
                  if (v === 'none') setPair(null);
                  else {
                    const [from, to] = v.split('>');
                    setPair({ from, to });
                  }
                }}
              />
            </span>
          </div>
        </div>
      </ContextMenu.Surface>
    </ContextMenu>
  );
}
