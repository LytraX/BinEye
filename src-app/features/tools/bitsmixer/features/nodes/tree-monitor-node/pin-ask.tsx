/**
 * The question a pin inside an array asks, under its row: by position, or by a key.
 */
import type { useTranslation } from 'react-i18next';
import cc from 'classcat';
import pinStyles from '@/bitsmixer/features/tree/pins.module.scss';
import type { Ask, useRowPins } from './use-row-pins';

/** What the view draws in place, not a component of its own */
export function pinAsk({
  t,
  ask,
  bodySize,
  setAsk,
  addPin,
}: {
  t: ReturnType<typeof useTranslation>['t'];
  ask: Ask;
  bodySize: { height: number };
  setAsk: ReturnType<typeof useRowPins>['setAsk'];
  addPin: ReturnType<typeof useRowPins>['addPin'];
}) {
  return (
    <div
      className={pinStyles.ask}
      style={{ left: 40, top: Math.min(ask.y, bodySize.height - 90) }}
      data-bm-pin-ask
      tabIndex={-1}
      ref={el => el?.focus({ preventScroll: true })}
      onMouseDown={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') setAsk(null);
        if (e.key === 'Enter' && !ask.loading) {
          const path = ask.preselect === 'key' && ask.byKey ? ask.byKey : ask.position;
          addPin(path, ask.name, ask.type, ask.row);
        }
      }}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAsk(null);
      }}
    >
      <span className={pinStyles.askTitle}>{t('tools.bitsmixer.nodes.tree.pins.askTitle')}</span>
      <button
        type="button"
        className={cc([
          pinStyles.askOption,
          ask.preselect === 'position' && pinStyles.askPreselected,
        ])}
        data-bm-pin-by="position"
        onClick={() => addPin(ask.position, ask.name, ask.type, ask.row)}
      >
        {t('tools.bitsmixer.nodes.tree.pins.byPosition')}
        <code>{ask.position}</code>
      </button>
      <button
        type="button"
        className={cc([pinStyles.askOption, ask.preselect === 'key' && pinStyles.askPreselected])}
        data-bm-pin-by="key"
        disabled={!ask.byKey}
        onClick={() => ask.byKey && addPin(ask.byKey, ask.name, ask.type, ask.row)}
      >
        {t('tools.bitsmixer.nodes.tree.pins.byKey')}
        <code>{ask.loading ? '…' : (ask.byKey ?? t('tools.bitsmixer.nodes.tree.pins.noKey'))}</code>
      </button>
    </div>
  );
}
