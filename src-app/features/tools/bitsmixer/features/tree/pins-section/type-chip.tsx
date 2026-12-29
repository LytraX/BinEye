/**
 * A pin's type, and the menu that changes it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCheck } from 'react-icons/lu';
import cc from 'classcat';
import { Popover } from '@ui/popover/popover';
import { layers } from '@ui/layers';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ListItem } from '@shared/tools/bitsmixer/list-types';
import type { PinType, TreePin } from '@shared/tools/bitsmixer/projection/sheet';
import { numberWidth } from '../pin-model';
import styles from '../pins.module.scss';
import { ownerDocumentOf } from '@ui/owner-window';

const TYPES: readonly PinType[] = [
  'text',
  'number',
  'bool',
  'record',
  'bytes',
  // An array's items as a list
  'list<text>',
  'list<number>',
  'list<bool>',
  'list<bytes>',
];

/**
 * The pin's type: a chip opening a menu above the canvas (a Popper at the page's root, as the
 * encoding control's panel), placed by the chip and flipped up when there's no room below, so a
 * node's edge never cuts it. The current type is marked; Up and Down move, Enter
 * picks, Escape closes (the focus back on the chip); a press outside closes it.
 */
export function TypeChip({ tree, pin, item }: { tree: string; pin: TreePin; item?: ListItem }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const chipRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const result = useEngineStore(s => s.results[pinNodeId(tree, pin.id)]);
  const shownType = item ?? pin.type;
  const width = shownType === 'number' && result && !result.error ? numberWidth(result.head) : null;

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) chipRef.current?.focus();
  };
  const pick = (k: PinType) => {
    if (k !== pin.type) useSheetStore.getState().updatePin(tree, pin.id, { type: k });
    close(true);
  };

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, TYPES.indexOf(pin.type)));
    // Only on opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A press outside the menu and its chip closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || menuRef.current?.contains(target) || chipRef.current?.contains(target)) {
        return;
      }
      close(false);
    };
    // The document the chip is in: drawn in another window, the presses are there
    const doc = ownerDocumentOf(chipRef.current);
    doc.addEventListener('pointerdown', onDown, true);
    return () => doc.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const by = e.key === 'ArrowDown' ? 1 : -1;
      setActive(i => (i + by + TYPES.length) % TYPES.length);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActive(e.key === 'Home' ? 0 : TYPES.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(TYPES[active]);
    }
  };

  // An item of a list: its type is the list's, nothing to choose
  if (item) {
    return (
      <span className={styles.typeWrap} onMouseDown={e => e.stopPropagation()}>
        <span className={styles.type} data-bm-pin-type={pin.id} data-bm-pin-type-fixed>
          {width ?? t(`tools.bitsmixer.nodes.tree.pins.types.${item}`)}
          <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.tree.pins.itemTypeHint')} />
        </span>
      </span>
    );
  }
  return (
    <span className={styles.typeWrap} onMouseDown={e => e.stopPropagation()}>
      <button
        ref={chipRef}
        type="button"
        className={cc([styles.type, open && styles.typeOpen])}
        data-bm-pin-type={pin.id}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={e => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
      >
        {width ?? t(`tools.bitsmixer.nodes.tree.pins.types.${pin.type}`)}
        <span className={styles.caret} aria-hidden>
          ▾
        </span>
        {!open && (
          <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.tree.pins.typeHint')} />
        )}
      </button>
      <Popover
        onDismiss={() => close(false)}
        open={open}
        anchorEl={chipRef.current}
        placement="bottom-end"
        className={styles.menuPopper}
        slotProps={{ root: { style: { zIndex: layers.valuePopover } } }}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          {
            name: 'flip',
            options: { fallbackPlacements: ['top-end', 'bottom-start', 'top-start'] },
          },
        ]}
      >
        <div
          ref={el => {
            // The portal mounts after the effects run: the menu takes the focus as it appears
            if (el && menuRef.current !== el) el.focus({ preventScroll: true });
            menuRef.current = el;
          }}
          className={styles.menu}
          role="listbox"
          tabIndex={-1}
          aria-label={t('tools.bitsmixer.nodes.tree.pins.typeHint')}
          aria-activedescendant={`${tree}-${pin.id}-type-${TYPES[active]}`}
          data-bm-pin-type-menu={pin.id}
          onKeyDown={onKeyDown}
          onMouseDown={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
        >
          {TYPES.map((k, i) => (
            <div
              key={k}
              id={`${tree}-${pin.id}-type-${k}`}
              role="option"
              aria-selected={k === pin.type}
              className={cc([
                styles.menuItem,
                i === active && styles.menuItemActive,
                k === pin.type && styles.menuItemOn,
              ])}
              data-bm-pin-type-item={k}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => pick(k)}
            >
              <span className={styles.menuCheck} aria-hidden>
                {k === pin.type ? <LuCheck /> : null}
              </span>
              {t(`tools.bitsmixer.nodes.tree.pins.types.${k}`)}
            </div>
          ))}
        </div>
      </Popover>
    </span>
  );
}
