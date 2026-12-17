import { useTranslation } from 'react-i18next';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { findFreeNear } from '@features/node-canvas/placement/placement';
import type { FormatDetection } from '@shared/format/detection/types';
import { readFormatId } from '@shared/tools/bitsmixer/op-spec';
import { FormatBadge } from '@ui/controls/format-badge/format-badge';
import { allOps, opTitle } from '@shared/tools/bitsmixer/ops';
import { estimatedSize } from '@/bitsmixer/stores/node-sizes';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { FORMAT_READ, formatViewParams, openFormatView } from './open-format-view';

interface Props {
  node: string;
  port: string;
  formats: FormatDetection;
}

export function OutputFormatBadge({ node, port, formats }: Props) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const formatIds = formats.matches.flatMap(m => [m.id, ...m.chain.slice().reverse()]);
  const ops = allOps();
  // Read format is offered as a format view (with its Tree view), not as a reader of its own
  const view = formatViewParams(ops, formatIds);
  const readers = ops.flatMap(op => {
    if (op.id === FORMAT_READ) return [];
    const read = formatIds
      .map(id => op.reads?.find(read => readFormatId(read) === id))
      .find(read => read !== undefined);
    return read === undefined ? [] : [{ op, params: typeof read === 'string' ? {} : read.params }];
  });
  return (
    <FormatBadge
      {...formats}
      label={t('tools.bitsmixer.formatBadge.label')}
      evidence={(strength, offset) => t(`tools.bitsmixer.formatBadge.${strength}`, { offset })}
      emptyActionsLabel={t('tools.bitsmixer.formatBadge.noReader')}
      actions={[
        ...(view
          ? [
              {
                id: FORMAT_READ,
                label: t('tools.bitsmixer.formatBadge.openFormatView'),
                run: () => void openFormatView(engine, { node, port }, view),
              },
            ]
          : []),
        ...readers.map(({ op, params }) => ({
          id: op.id,
          label: t('tools.bitsmixer.formatBadge.readWith', { op: opTitle(op.id) }),
          run: () => {
            const source = engine.getNodeRect(node);
            const input = op.inputs.find(p => p.type === 'bytes');
            if (!source || !input) return;
            const store = useSheetStore.getState();
            const occupied = store.nodes.flatMap(n => engine.getNodeRect(n.id) ?? []);
            const reader = { kind: 'op', op: op.id, params } as const;
            const rect = engine.getContainerRect();
            const view = engine.getViewport();
            const within = rect
              ? {
                  left: -view.x / view.zoom,
                  top: -view.y / view.zoom,
                  right: (rect.width - view.x) / view.zoom,
                  bottom: (rect.height - view.y) / view.zoom,
                }
              : undefined;
            const position = findFreeNear(
              estimatedSize(reader),
              occupied,
              { x: Math.round(source.x + source.width + 60), y: Math.round(source.y) },
              { within }
            );
            const id = store.addNode(reader, position);
            if (store.connect({ node, port }, { node: id, port: input.id })) store.bringToFront(id);
            else store.removeNode(id);
          },
        })),
      ]}
    />
  );
}
