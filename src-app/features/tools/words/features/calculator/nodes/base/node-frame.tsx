import { themeCssColor } from '@shared/theme/theme';
import { NodeShell, type NodeShellProps } from '@features/node-canvas/nodes/node-shell';
import { selectedOutline } from '@features/node-canvas/nodes/selected-outline';
import { useCalculatorStore } from '@/words/stores/calculator-store';

export const SELECTED = themeCssColor('tools.words.sheets.calculator.nodes.selected');

export const useSelected = (id: string): boolean =>
  useCalculatorStore(state => state.selected.includes(id));

/**
 * Every calculator node's root: the node canvas's, outlined while the node is selected. It reads
 * the selection itself, so a click draws the frame again and not what is in it
 */
export function NodeFrame({ style, ...props }: NodeShellProps) {
  const selected = useSelected(props.node.id);
  return (
    <NodeShell {...props} style={selected ? { ...style, ...selectedOutline(SELECTED) } : style} />
  );
}
