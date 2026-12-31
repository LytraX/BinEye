/**
 * A view on a covered value (ENGINE.md, "The cover"): in place of the value, what it was made with
 * and *Show*. The view isn't drawn until then, so nothing of it asks for the value.
 */
import { useCallback, useEffect, useMemo, useRef, type ComponentType, type ReactNode } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuEyeOff } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import type { MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { MonitorSaveButton } from '@/bitsmixer/features/save/monitor-save-button';
import {
  coveredText,
  coverView,
  secretMarks,
  showView,
  shownViewKey,
  shows,
  useCoversInto,
  useShownViews,
  wiredInto,
  type SecretIds,
} from './covers';
import { useViewShows, ViewShowsContext } from './view-shows';

/** The bar over the view, in CSS px, as each view's own */
const BAR_HEIGHT = 30;

/** *Cover again*, in the bar of a view that shows a covered value */
export function CoverAgain() {
  const { t } = useTranslation();
  const shows = useViewShows();
  if (!shows) return null;
  const label = t('tools.bitsmixer.covered.coverAgain');
  return (
    <button
      type="button"
      className={nodeStyles.monitorIcon}
      aria-label={label}
      data-bm-cover-again
      onMouseDown={e => e.stopPropagation()}
      onClick={shows.cover}
    >
      <LuEyeOff />
      <HoverHint kind="help" hint={() => label} />
    </button>
  );
}

/** Whether a view shows what its wires bring, and what they're made with */
function useViewCover(node: string, input: CoverProps['input']) {
  const ids = useCoversInto(node, input);
  const key = shownViewKey(node);
  const of = useSheetStore(() => (ids.length ? wiredInto(node) : ''));
  useSheetStore(() => secretMarks(ids));
  const shown = useShownViews(s => s.views[key]);
  const isShown = shown?.of === of && shows(shown, node, ids);
  // Wired elsewhere: covered, also when it's wired back
  useEffect(() => {
    if (shown && ids.length && !isShown) coverView(key);
  }, [shown, ids, isShown, key]);
  return {
    ids,
    isShown,
    show: () => showView(key, of, ids),
    cover: useCallback(() => coverView(key), [key]),
  };
}

/** What a covered view takes of the view's own */
type CoverProps = Pick<
  MonitorViewProps<{ id: string }>,
  'node' | 'place' | 'input' | 'visible' | 'size' | 'barRef' | 'corner'
>;

/** The rows of a view that stay when it's covered, as they have ports: under its bar, and at its end */
interface KeptRows<P> {
  head?: (props: P) => ReactNode;
  foot?: (props: P) => ReactNode;
}

/** A view that covers what its wires bring when it's made with a secret */
export function coverable<P extends CoverProps>(View: ComponentType<P>, rows: KeptRows<P> = {}) {
  return function CoverableView(props: P) {
    const { t } = useTranslation();
    const { node, input, place, visible } = props;
    const { ids, isShown, show, cover } = useViewCover(node.id, input);
    const shows = useMemo(() => ({ ids, cover }), [ids, cover]);
    if (!ids.length || visible === false) return <View {...props} />;
    // A report says that it's covered, whatever its reader pressed elsewhere
    if (!isShown || place === 'slot')
      return (
        <CoveredView
          {...props}
          ids={ids}
          onShow={place === 'slot' ? undefined : show}
          head={rows.head?.(props)}
          foot={rows.foot?.(props)}
        />
      );
    return (
      <ViewShowsContext.Provider value={shows}>
        <div data-export-text={t('tools.bitsmixer.covered.written')}>
          <View {...props} />
        </div>
      </ViewShowsContext.Provider>
    );
  };
}

function CoveredView({
  node,
  input,
  size,
  barRef: nodeBar,
  corner,
  ids,
  onShow,
  head,
  foot,
}: CoverProps & {
  ids: SecretIds;
  onShow?: () => void;
  head?: ReactNode;
  foot?: ReactNode;
}) {
  const { t } = useTranslation();
  const ownBar = useRef<HTMLDivElement>(null);
  const body = (
    <div className={nodeStyles.monitorBody} style={{ height: size.height }} data-bm-covered>
      <div
        ref={nodeBar ?? ownBar}
        data-node-canvas-port-row
        className={nodeStyles.monitorBar}
        style={{ height: BAR_HEIGHT }}
      >
        <span className={nodeStyles.monitorTools} data-monitor-tools>
          {onShow && <MonitorSaveButton node={node.id} input={input} />}
        </span>
      </div>
      {head}
      <div
        className={cc([nodeStyles.monitorEmpty, nodeStyles.monitorCovered])}
        data-export-text={t('tools.bitsmixer.covered.written')}
      >
        {coveredText(ids)}
        {onShow && (
          <NodeActionButton onClick={onShow}>{t('tools.bitsmixer.covered.show')}</NodeActionButton>
        )}
      </div>
      {corner}
    </div>
  );
  return foot ? (
    <div>
      {body}
      {foot}
    </div>
  ) : (
    body
  );
}
