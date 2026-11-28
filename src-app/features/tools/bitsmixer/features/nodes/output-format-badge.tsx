import { useTranslation } from 'react-i18next';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { findFreeNear } from '@features/node-canvas/placement/placement';
import type { FormatDetection } from '@shared/format/detection/types';
import { FormatBadge } from '@ui/controls/format-badge/format-badge';
import { allOps, opTitle } from '@/bitsmixer/engine/ops';
import { estimatedSize } from '@/bitsmixer/features/sheets/bitsmixer-sheet/placement';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

interface Props {
  node: string;
  port: string;
  formats: FormatDetection;
}

export function OutputFormatBadge({ node, port, formats }: Props) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const readers = allOps().filter(op =>
    op.reads?.some(id => formats.matches.some(m => m.id === id || m.chain.includes(id)))
  );
  return (
    <FormatBadge
      {...formats}
      label={t('tools.bitsmixer.formatBadge.label')}
      evidence={(strength, offset) => t(`tools.bitsmixer.formatBadge.${strength}`, { offset })}
      actions={readers.map(op => ({
        id: op.id,
        label: t('tools.bitsmixer.formatBadge.readWith', { op: opTitle(op.id) }),
        run: () => {
          const source = engine.getNodeRect(node);
          const input = op.inputs.find(p => p.type === 'bytes');
          if (!source || !input) return;
          const store = useSheetStore.getState();
          const occupied = store.nodes.flatMap(n => engine.getNodeRect(n.id) ?? []);
          const reader = { kind: 'op', op: op.id } as const;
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
      }))}
    />
  );
}
