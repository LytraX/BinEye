/** A frame's menu, from a right-click on its title or an edge */
import { useTranslation } from 'react-i18next';
import { fittedFrame, frameColour, nodesInFrame } from '@shared/domain/frames';
import { COLOUR_NAMES } from '@shared/format/common/colour-names';
import type { SheetFrame } from '@shared/format/common/frames';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { themeCssColor } from '@shared/theme/theme';
import { ColourSwatches } from '@ui/controls/colour-swatches/colour-swatches';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import type { CopyingSheet } from '../canvas/copy-nodes';
import { useNodeCanvasEngine } from '../engine/engine-context';
import { copyActions, selectionActionItem } from '../nodes/selection-actions';
import { renameFrame, type CanvasFrames } from './canvas-frames';

interface FrameMenuProps {
  frame: SheetFrame;
  frames: CanvasFrames;
  copying?: CopyingSheet;
  at: { x: number; y: number };
  onClose: () => void;
}

export function FrameMenu({ frame, frames, copying, at, onClose }: FrameMenuProps) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const readOnly = frames.readOnly() ?? undefined;
  const rects = engine.getNodeRects();
  const nodes = nodesInFrame(frame, rects);
  const empty = nodes.length === 0 ? t('ui.frames.noNodes') : undefined;
  const cantFit = readOnly ?? empty;
  const refused = cantFit === undefined ? undefined : { detail: cantFit };
  const copies = copying ? copyActions(nodes, copying, () => undefined, refused) : [];
  const { changeFrame, removeFrame } = frames.actions();
  const then = (act: () => void) => () => {
    onClose();
    act();
  };
  return (
    <ContextMenu open anchorEl={virtualAnchor(at)} placement="bottom-start" onClose={onClose}>
      <ContextMenu.Item
        label={t('ui.frames.rename')}
        disabled={readOnly !== undefined}
        detail={readOnly}
        keys={readOnly ? undefined : shortcutKeys('node.rename')}
        onAction={then(() => renameFrame(frames, frame.id))}
      />
      <ContextMenu.Surface>
        <ColourSwatches
          swatches={COLOUR_NAMES.map((value, i) => ({
            value,
            colour: themeCssColor(`nodeCanvas.colours.${value}`),
            hint: t('ui.colourN', { n: i + 1 }),
          }))}
          current={frameColour(frame)}
          disabled={readOnly !== undefined}
          inMenu
          onPick={colour => {
            onClose();
            changeFrame(frame.id, 'colourFrame', { colour });
          }}
        />
      </ContextMenu.Surface>
      <ContextMenu.Divider />
      <ContextMenu.Item
        label={t('ui.frames.fit')}
        disabled={cantFit !== undefined}
        detail={cantFit}
        onAction={then(() => {
          const room = fittedFrame(frame, rects, frames.list());
          if (room) changeFrame(frame.id, 'resizeFrame', room);
        })}
      />
      <ContextMenu.Item
        label={t('ui.frames.selectNodes')}
        disabled={empty !== undefined}
        detail={empty}
        onAction={then(() => frames.selectNodes(nodes))}
      />
      {copies.map(action => selectionActionItem(empty ? { ...action, refused } : action, onClose))}
      <ContextMenu.Divider />
      <ContextMenu.Item
        label={t('ui.frames.remove')}
        disabled={readOnly !== undefined}
        detail={readOnly}
        keys={readOnly ? undefined : shortcutKeys('selection.delete')}
        onAction={then(() => removeFrame(frame.id))}
      />
    </ContextMenu>
  );
}
